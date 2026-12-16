from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import FiniteFloat
from sqlalchemy import select

from infra.db import Alert, AlertRule, Company, CompanyService, Meter, Session, aware, engine, now
from modules.auth import Actor, DB, Input, require
from modules.catalog import UNITS, audit
from modules.meters import owned_meter, raise_alert, rules_for

router = APIRouter(prefix="/api", tags=["alerts"])
TITLES = {"offline": "Pérdida de comunicación", "invalid_reading": "Lectura inválida", "above": "Valor sobre el límite",
          "below": "Valor bajo el límite", "excess": "Consumo excesivo", "anomaly": "Consumo anormal"}


def monitor():
    with Session(engine) as db:
        instant = now()
        query = select(Meter).join(Company, Company.id == Meter.company_id).join(
            CompanyService, (CompanyService.company_id == Meter.company_id) & (CompanyService.service == Meter.service)
        ).where(Company.active.is_(True), Meter.deleted.is_(False), Meter.status != "inactive")
        for meter in db.scalars(query.with_for_update(of=Meter, skip_locked=True)):
            thresholds = [rule.limit for rule in rules_for(db, meter) if rule.kind == "offline"]
            last_seen = aware(meter.last_seen or meter.created_at)
            seconds = min(thresholds, default=3600)
            if meter.service == "gas":
                seconds = max(seconds, 26 * 3600)
                if instant - last_seen <= timedelta(seconds=seconds):
                    if meter.status == "disconnected" and meter.last_seen:
                        meter.status = "active"
                        for alert in db.scalars(select(Alert).where(Alert.meter_id == meter.id,
                                Alert.kind == "offline", Alert.resolved_at.is_(None))):
                            alert.resolved_at = instant
                    continue
            if meter.status == "disconnected" or instant - last_seen > timedelta(seconds=seconds):
                meter.status = "disconnected"
                raise_alert(db, meter, "offline", "El medidor dejó de enviar lecturas", "critical")
        db.commit()


@router.get("/alerts")
def list_alerts(user: Actor, db: DB, limit: int = Query(default=500, ge=1, le=5000)):
    require(db, user, "read")
    return [{"id": alert.id, "meter": meter.name, "resource": meter.service, "zone": meter.location,
             "severity": alert.severity, "title": TITLES[alert.kind], "detail": alert.message,
             "occurredAt": int(aware(alert.created_at).timestamp() * 1000),
             **({"resolvedAt": int(aware(alert.resolved_at).timestamp() * 1000)} if alert.resolved_at else {})}
            for alert, meter in db.execute(select(Alert, Meter).join(Meter).where(
                Meter.company_id == user.company_id).order_by(Alert.created_at.desc()).limit(limit))]


@router.post("/alerts/{alert_id}/resolve", status_code=204)
def resolve(alert_id: str, user: Actor, db: DB):
    require(db, user, "resolve")
    alert = db.scalar(select(Alert).join(Meter).where(Alert.id == alert_id, Meter.company_id == user.company_id))
    if not alert:
        raise HTTPException(404, "Alarma no encontrada")
    meter = db.get(Meter, alert.meter_id, with_for_update=True)
    alert.resolved_at = alert.resolved_at or now()
    pending = db.scalar(select(Alert.id).where(Alert.meter_id == meter.id, Alert.resolved_at.is_(None)).limit(1))
    if meter.status == "error" and not pending:
        meter.status = "active"
    audit(db, "alert.resolve", user, alert.id)
    db.commit()


class Rule(Input):
    meter_id: str | None = None
    kind: Literal["above", "below", "excess", "anomaly", "offline"]
    measurement_type: str = "consumption"
    limit: FiniteFloat


def rule_data(rule):
    return {key: getattr(rule, key) for key in ("id", "meter_id", "kind", "measurement_type", "limit")}


@router.get("/alert-rules")
def list_rules(user: Actor, db: DB):
    require(db, user, "manage")
    return [rule_data(rule) for rule in db.scalars(select(AlertRule).where(AlertRule.company_id == user.company_id))]


@router.post("/alert-rules", status_code=201)
def add_rule(body: Rule, user: Actor, db: DB):
    require(db, user, "manage")
    meter = owned_meter(db, user, body.meter_id) if body.meter_id else None
    units = UNITS[meter.service] if meter else set().union(*[set(units) for units in UNITS.values()])
    if body.measurement_type not in units or (body.kind in {"offline", "anomaly"} and not 1 <= body.limit <= 31_536_000):
        raise HTTPException(422, "Revise la medición o el límite")
    if body.kind in {"anomaly", "excess"} and body.measurement_type != "consumption":
        raise HTTPException(422, "La regla requiere una medición de consumo")
    rule = AlertRule(company_id=user.company_id, **body.model_dump())
    db.add(rule)
    db.flush()
    audit(db, "rule.create", user, rule.id)
    db.commit()
    return rule_data(rule)


@router.delete("/alert-rules/{rule_id}", status_code=204)
def delete_rule(rule_id: str, user: Actor, db: DB):
    require(db, user, "manage")
    rule = db.get(AlertRule, rule_id)
    if not rule or rule.company_id != user.company_id:
        raise HTTPException(404, "Regla no encontrada")
    audit(db, "rule.delete", user, rule.id)
    db.delete(rule)
    db.commit()
