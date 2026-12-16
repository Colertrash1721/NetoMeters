from datetime import date, timedelta, timezone
from ipaddress import ip_address, ip_network
import logging
import os
from secrets import compare_digest, token_urlsafe
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import AwareDatetime, Field, FiniteFloat, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from infra.db import Alert, AlertRule, Company, CompanyService, DeviceCredential, Meter, MeterConfiguration, Reading, aware, now
from modules.auth import Actor, DB, Input, Name, Service, digest, require
from modules.catalog import UNITS, audit, services

router = APIRouter(prefix="/api", tags=["meters and telemetry"])
logger = logging.getLogger(__name__)
device_bearer = HTTPBearer(scheme_name="Device credential", auto_error=False)
DeviceToken = Annotated[HTTPAuthorizationCredentials | None, Security(device_bearer)]
STATUS = {"active": "Activo", "inactive": "Inactivo", "disconnected": "Desconectado", "error": "Alerta"}


class MeterInput(Input):
    name: Name
    code: Name = Field(max_length=80)
    service: Service
    location: Name
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    status: Literal["active", "inactive", "disconnected", "error"] = "active"
    installed_on: date
    source: str | None = Field(default=None, max_length=250)
    options: dict = Field(default_factory=dict)

    @field_validator("source")
    @classmethod
    def source_format(cls, value):
        if value:
            try:
                ip_network(value, strict=False)
            except ValueError:
                try:
                    url = urlsplit(value)
                    if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password:
                        raise ValueError
                except ValueError:
                    raise ValueError("Indique una IP, red CIDR o URL HTTP(S)")
        return value or None


def owned_meter(db, user, meter_id, lock=False):
    query = select(Meter).where(Meter.id == meter_id, Meter.company_id == user.company_id, Meter.deleted.is_(False))
    meter = db.scalar(query.with_for_update() if lock else query)
    if not meter:
        raise HTTPException(404, "Medidor no encontrado")
    return meter


def meter_data(meter, latest=None):
    return {key: getattr(meter, key) for key in ("id", "name", "code", "location", "latitude", "longitude",
                                                 "service", "installed_on", "last_seen", "last_report_at", "gas_status", "gas_alarm")} | {
        "state": meter.status, "status": STATUS[meter.status], "unit": UNITS[meter.service]["consumption"],
        "lastLecture": aware(meter.last_seen).isoformat() if meter.last_seen else "—",
        "consumeToday": f"{latest.value:g} {latest.unit}" if latest else "—",
    }


@router.get("/meters")
def list_meters(user: Actor, db: DB, include_disabled: bool = False):
    require(db, user, "manage" if include_disabled else "read")
    latest = (select(Reading.id).where(Reading.meter_id == Meter.id, Reading.measurement_type == "consumption")
              .order_by(Reading.timestamp.desc()).limit(1).correlate(Meter).scalar_subquery())
    query = select(Meter, Reading).outerjoin(Reading, Reading.id == latest).where(
        Meter.company_id == user.company_id, Meter.deleted.is_(False))
    if not include_disabled:
        query = query.where(Meter.service.in_(services(db, user.company_id)))
    rows = db.execute(query.order_by(Meter.name))
    return [meter_data(meter, reading) for meter, reading in rows]


@router.get("/meters/{meter_id}")
def get_meter(meter_id: str, user: Actor, db: DB):
    require(db, user, "read")
    meter = owned_meter(db, user, meter_id)
    if user.role == "admin":
        configuration = db.get(MeterConfiguration, meter.id)
        return {**meter_data(meter), "source": configuration.source, "options": configuration.options}
    return meter_data(meter)


def save_meter(db, user, body, meter):
    db.get(Company, user.company_id, with_for_update=True)
    if meter.service != body.service and not db.get(CompanyService, (user.company_id, body.service)):
        raise HTTPException(422, "Servicio deshabilitado")
    if meter.service and meter.service != body.service and db.scalar(select(Reading.id).where(Reading.meter_id == meter.id).limit(1)):
        raise HTTPException(409, "El tipo de un medidor con lecturas es fijo")
    for key, value in body.model_dump(mode="json", exclude={"source", "options"}).items():
        setattr(meter, key, value)
    try:
        db.flush()
    except IntegrityError:
        raise HTTPException(409, "Ese código ya está registrado en la empresa")
    db.merge(MeterConfiguration(meter_id=meter.id, source=body.source, options=body.options))


def rotate(db, meter):
    token = token_urlsafe(48)
    db.merge(DeviceCredential(meter_id=meter.id, token_hash=digest(token), created_at=now()))
    return token


@router.post("/meters", status_code=201)
def create_meter(body: MeterInput, user: Actor, db: DB):
    require(db, user, "manage")
    meter = Meter(company_id=user.company_id)
    db.add(meter)
    with db.no_autoflush:
        save_meter(db, user, body, meter)
    token = rotate(db, meter)
    audit(db, "meter.create", user, meter.id)
    db.commit()
    return {**meter_data(meter), "device_token": token}


@router.put("/meters/{meter_id}")
def update_meter(meter_id: str, body: MeterInput, user: Actor, db: DB):
    require(db, user, "manage")
    meter = owned_meter(db, user, meter_id, lock=True)
    save_meter(db, user, body, meter)
    audit(db, "meter.update", user, meter.id)
    db.commit()
    return meter_data(meter)


@router.post("/meters/{meter_id}/credential")
def rotate_meter(meter_id: str, user: Actor, db: DB):
    require(db, user, "manage")
    meter = owned_meter(db, user, meter_id, lock=True)
    token = rotate(db, meter)
    audit(db, "meter.credential", user, meter.id)
    db.commit()
    return {"device_token": token}


@router.delete("/meters/{meter_id}", status_code=204)
def retire_meter(meter_id: str, user: Actor, db: DB):
    require(db, user, "manage")
    meter = owned_meter(db, user, meter_id, lock=True)
    meter.deleted = True
    meter.status = "inactive"
    credential = db.get(DeviceCredential, meter.id)
    if credential:
        db.delete(credential)
    audit(db, "meter.retire", user, meter.id)
    db.commit()


class Measurement(Input):
    meter_id: str = Field(min_length=1, max_length=36)
    timestamp: AwareDatetime
    measurement_type: str = Field(min_length=1, max_length=32)
    value: FiniteFloat
    unit: str = Field(min_length=1, max_length=20)
    metadata: dict = Field(default_factory=dict)


def raise_alert(db, meter, kind, message, severity="warning", rule_id=None):
    existing = db.scalar(select(Alert.id).where(Alert.meter_id == meter.id, Alert.kind == kind, Alert.rule_id == rule_id,
                                               Alert.resolved_at.is_(None)).limit(1))
    if not existing:
        db.add(Alert(meter_id=meter.id, kind=kind, rule_id=rule_id, message=message, severity=severity))


def rules_for(db, meter):
    return db.scalars(select(AlertRule).where(AlertRule.company_id == meter.company_id,
                                              (AlertRule.meter_id == meter.id) | AlertRule.meter_id.is_(None)))


def evaluate(db, meter, reading):
    for rule in rules_for(db, meter):
        if rule.measurement_type != reading.measurement_type or rule.kind == "offline":
            continue
        kind = rule.kind
        if kind == "anomaly":
            baseline = list(db.scalars(select(Reading.value).where(
                Reading.meter_id == meter.id, Reading.measurement_type == reading.measurement_type,
                Reading.timestamp < reading.timestamp).order_by(Reading.timestamp.desc()).limit(20)))
            average = sum(baseline) / len(baseline) if len(baseline) >= 5 else 0
            exceeded = average > 0 and abs(reading.value - average) / average * 100 > rule.limit
        else:
            exceeded = reading.value < rule.limit if kind == "below" else reading.value > rule.limit
        if exceeded:
            raise_alert(db, meter, kind, f"{reading.measurement_type}: {reading.value:g} {reading.unit}",
                        "critical" if kind == "excess" else "warning", rule.id)
            meter.status = "error"


def mark_contact(db, meter, report=True):
    received = now()
    meter.last_seen = received
    if report:
        meter.last_report_at = received
    if meter.status == "disconnected":
        meter.status = "active"
    for alarm in db.scalars(select(Alert).where(Alert.meter_id == meter.id, Alert.kind == "offline", Alert.resolved_at.is_(None))):
        alarm.resolved_at = received


def ingest(db, meter, body):
    """Validate and persist an authenticated reading from any transport."""
    timestamp = body.timestamp.astimezone(timezone.utc)
    expected = UNITS[meter.service].get(body.measurement_type)
    invalid = (expected != body.unit or timestamp > now() + timedelta(minutes=5)
               or (body.value < 0 and body.measurement_type != "temperature")
               or (body.measurement_type == "power_factor" and body.value > 1)
               or (body.measurement_type == "humidity" and body.value > 100))
    if invalid:
        raise_alert(db, meter, "invalid_reading", "Unidad, valor o fecha inválidos")
        meter.status = "error"
        audit(db, "telemetry.invalid", target=meter.id, company_id=meter.company_id)
        db.commit()
        raise HTTPException(422, "Unidad, valor o fecha inválidos para este medidor")
    previous = db.scalar(select(Reading).where(Reading.meter_id == meter.id, Reading.timestamp == timestamp,
                                               Reading.measurement_type == body.measurement_type))
    if previous:
        if (previous.value, previous.unit, previous.details) != (body.value, body.unit, body.metadata):
            audit(db, "telemetry.conflict", target=meter.id, company_id=meter.company_id)
            db.commit()
            raise HTTPException(409, "Ya existe una lectura distinta para esta fecha y medición")
        mark_contact(db, meter)
        db.commit()
        return {"id": previous.id, "duplicate": True}
    reading = Reading(meter_id=meter.id, timestamp=timestamp, measurement_type=body.measurement_type,
                      value=body.value, unit=body.unit, details=body.metadata)
    db.add(reading)
    mark_contact(db, meter)
    evaluate(db, meter, reading)
    db.commit()
    return {"id": reading.id, "duplicate": False}


def verify_device(db, meter_id, token):
    meter = db.get(Meter, meter_id, with_for_update=True)
    credential = db.get(DeviceCredential, meter_id) if meter else None
    if credential and token and compare_digest(credential.token_hash, digest(token)):
        return meter
    return None


def audit_invalid_payload(payload, authorization):
    if not isinstance(payload, dict):
        return
    meter_id = payload.get("meter_id")
    scheme, _, token = authorization.partition(" ")
    if not isinstance(meter_id, str) or len(meter_id) != 36 or scheme.lower() != "bearer":
        return
    from infra.db import Session, engine
    with Session(engine) as db:
        meter = verify_device(db, meter_id, token)
        if meter:
            audit(db, "telemetry.invalid_format", target=meter.id, company_id=meter.company_id)
            db.commit()


@router.post("/telemetry")
def receive(body: Measurement, request: Request, db: DB, token: DeviceToken):
    meter = verify_device(db, body.meter_id, token.credentials if token else None)
    if not meter:
        logger.warning("Credencial de telemetría inválida desde %s", request.client.host if request.client else "desconocido")
        raise HTTPException(401, "Credencial de medidor inválida", headers={"WWW-Authenticate": "Bearer"})
    company = db.get(Company, meter.company_id, with_for_update={"read": True})
    if meter.deleted or meter.status == "inactive" or not company.active or not db.get(CompanyService, (meter.company_id, meter.service)):
        raise HTTPException(403, "Medidor o servicio inactivo")
    configuration = db.get(MeterConfiguration, meter.id)
    networks = os.getenv(f"{meter.service.upper()}_SOURCE_NETWORKS", "").split()
    groups = [networks] if networks else []
    if configuration.source and "://" not in configuration.source:
        groups.append([configuration.source])
    try:
        client_ip = ip_address(request.client.host) if request.client else None
    except ValueError:
        client_ip = None
    if not all(client_ip and any(client_ip in ip_network(network, strict=False) for network in group) for group in groups):
        audit(db, "telemetry.source_denied", target=meter.id, company_id=meter.company_id)
        db.commit()
        raise HTTPException(403, "Origen no autorizado")
    return ingest(db, meter, body)


@router.get("/readings")
def readings(user: Actor, db: DB, meter_id: str | None = None, service: Service | None = None,
             location: str | None = None, start: AwareDatetime | None = None, end: AwareDatetime | None = None,
             measurement_type: str | None = None, before_id: int | None = None,
             limit: int = Query(default=250, ge=1, le=5000)):
    require(db, user, "read")
    query = select(Reading, Meter).join(Meter).where(Meter.company_id == user.company_id,
                                                    Meter.service.in_(services(db, user.company_id)))
    for column, value in ((Reading.meter_id, meter_id), (Meter.service, service),
                          (Meter.location, location), (Reading.measurement_type, measurement_type)):
        if value is not None:
            query = query.where(column == value)
    if start:
        query = query.where(Reading.timestamp >= start.astimezone(timezone.utc))
    if end:
        query = query.where(Reading.timestamp < end.astimezone(timezone.utc))
    if before_id is not None:
        query = query.where(Reading.id < before_id)
    return [{"id": reading.id, "meter_id": meter.id, "meter": meter.name, "zone": meter.location,
             "timestamp": aware(reading.timestamp), "measurement_type": reading.measurement_type,
             "value": reading.value, "unit": reading.unit, "metadata": reading.details}
            for reading, meter in db.execute(query.order_by(Reading.id.desc()).limit(limit))]
