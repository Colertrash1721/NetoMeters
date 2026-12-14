from datetime import date, datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime, Field
from sqlalchemy import func, select

from infra.db import Alert, Company, Meter, Reading, ReportActivity, Session, User, aware, engine, now
from modules.auth import Actor, DB, Input, Service, require
from modules.catalog import services

router = APIRouter(prefix="/api", tags=["analytics and reports"])
LOCAL = ZoneInfo("America/Santo_Domingo")


def boundary(day):
    return datetime.combine(day, time.min, LOCAL).astimezone(timezone.utc)


def consumption(company_id, service, zone=None):
    conditions = [Meter.company_id == company_id, Meter.service == service, Reading.measurement_type == "consumption"]
    if zone:
        conditions.append(Meter.location == zone)
    return conditions


def summarize(db, company_id, service, days, end, zone):
    conditions = consumption(company_id, service, zone)
    latest = db.scalar(select(func.max(Reading.timestamp)).join(Meter).where(*conditions))
    latest_day = aware(latest).astimezone(LOCAL).date() if latest else None
    end = end or latest_day or now().astimezone(LOCAL).date()
    if not date(1900, 1, 1) <= end <= date(2200, 1, 1):
        raise HTTPException(422, "Fecha de fin fuera de rango")
    start = end - timedelta(days=days - 1)
    start_at, end_at = boundary(start), boundary(end + timedelta(days=1))
    local_time = (func.timezone("America/Santo_Domingo", Reading.timestamp)
                  if db.bind.dialect.name == "postgresql" else func.datetime(Reading.timestamp, "-4 hours"))
    hourly = days == 1
    bucket = (func.to_char(local_time, "YYYY-MM-DD\"T\"HH24:00" if hourly else "YYYY-MM-DD")
              if db.bind.dialect.name == "postgresql" else func.strftime("%Y-%m-%dT%H:00" if hourly else "%Y-%m-%d", local_time))
    selected = [*conditions, Reading.timestamp >= start_at, Reading.timestamp < end_at]

    def group(column, label):
        total = func.sum(Reading.value)
        return [{label: value, "value": amount} for value, amount in db.execute(
            select(column, total).select_from(Reading).join(Meter).where(*selected)
            .group_by(column).order_by(column if label == "time" else total.desc()))]

    history = group(bucket, "time")
    count, total = db.execute(select(func.count(), func.coalesce(func.sum(Reading.value), 0.0))
                              .select_from(Reading).join(Meter).where(*selected)).one()
    prior = db.scalar(select(func.sum(Reading.value)).join(Meter).where(
        *conditions, Reading.timestamp >= boundary(start - timedelta(days=days)), Reading.timestamp < start_at))
    meter_total = func.sum(Reading.value)
    ranking = [{"name": f"{name} ({code})" if name != code else name, "value": value}
               for name, code, value in db.execute(select(Meter.name, Meter.code, meter_total)
                   .join_from(Reading, Meter).where(*selected).group_by(Meter.id, Meter.name, Meter.code)
                   .order_by(meter_total.desc(), Meter.code))]
    return {"start": start, "end": end, "latest": latest_day, "history": history, "ranking": ranking,
            "zones": group(Meter.location, "name"), "total": total,
            "change": (total / prior - 1) * 100 if prior and count else None,
            "peak": max(history, key=lambda item: item["value"], default=None), "hourly": hourly,
            "daysWithReadings": len({item["time"][:10] for item in history}), "readingCount": count}


@router.get("/analysis")
def analysis(user: Actor, db: DB, service: Service, days: int = Query(default=30, ge=1, le=366),
             end: date | None = None, zone: str | None = None):
    require(db, user, "read")
    if service not in services(db, user.company_id):
        raise HTTPException(404, "Servicio no habilitado")
    return summarize(db, user.company_id, service, days, end, zone)


@router.get("/dashboard")
def dashboard(user: Actor, db: DB):
    require(db, user, "read")
    company_id = user.company_id
    today = now().astimezone(LOCAL).date()
    enabled = services(db, company_id)
    meters = db.scalar(select(func.count()).select_from(Meter).where(
        Meter.company_id == company_id, Meter.deleted.is_(False), Meter.service.in_(enabled)))
    active_alerts = db.scalar(select(func.count()).select_from(Alert).join(Meter).where(
        Meter.company_id == company_id, Alert.resolved_at.is_(None)))
    users = db.scalar(select(func.count()).select_from(User).where(User.company_id == company_id, User.active.is_(True)))
    return {"meters": meters, "alerts": active_alerts, "users": users,
            "today": {service: summarize(db, company_id, service, 1, today, None)["total"] for service in enabled}}


class Filters(Input):
    resource: Service
    start: date
    end: date
    zone: str = Field(default="", max_length=200)
    type: Literal["summary", "zones", "history"]


class Activity(Input):
    action: Literal["download", "schedule"]
    filters: Filters
    scheduledFor: AwareDatetime | None = None


def activity_data(record):
    data = {key: value for key, value in record.details.items() if key != "report"}
    return {"id": record.id, "createdAt": aware(record.created_at), **data}


@router.get("/reports/activity")
def activity(user: Actor, db: DB):
    require(db, user, "read")
    return [activity_data(record) for record in db.scalars(select(ReportActivity)
            .where(ReportActivity.company_id == user.company_id).order_by(ReportActivity.created_at.desc()).limit(50))]


@router.post("/reports/activity", status_code=201)
def save_activity(body: Activity, user: Actor, db: DB):
    require(db, user, "manage" if body.action == "schedule" else "read")
    filters = body.filters
    if filters.resource not in services(db, user.company_id) or not 0 <= (filters.end - filters.start).days < 366:
        raise HTTPException(422, "Servicio o rango inválido")
    if not date(1900, 1, 1) <= filters.start <= filters.end <= date(2200, 1, 1):
        raise HTTPException(422, "Fecha fuera de rango")
    if body.action == "schedule" and (body.scheduledFor is None or body.scheduledFor <= now()):
        raise HTTPException(422, "Seleccione una fecha futura")
    details = body.model_dump(mode="json")
    details["status"] = "pending" if body.action == "schedule" else "downloaded"
    record = ReportActivity(company_id=user.company_id, details=details)
    db.add(record)
    db.commit()
    return activity_data(record)


@router.get("/reports/activity/{report_id}")
def scheduled_report(report_id: str, user: Actor, db: DB):
    require(db, user, "read")
    record = db.get(ReportActivity, report_id)
    if not record or record.company_id != user.company_id:
        raise HTTPException(404, "Reporte no encontrado")
    if record.details.get("status") != "ready":
        raise HTTPException(409, "El reporte aún no está disponible")
    return record.details["report"]


def generate_scheduled():
    with Session(engine) as db:
        pending = db.scalars(select(ReportActivity).where(ReportActivity.details["status"].as_string() == "pending")
                             .with_for_update(skip_locked=True))
        for record in pending:
            if datetime.fromisoformat(record.details["scheduledFor"]) > now():
                continue
            filters = Filters.model_validate(record.details["filters"])
            if not db.get(Company, record.company_id).active or filters.resource not in services(db, record.company_id):
                record.details = {**record.details, "status": "unavailable"}
                continue
            data = summarize(db, record.company_id, filters.resource, (filters.end - filters.start).days + 1,
                             filters.end, filters.zone)
            for key in ("start", "end", "latest"):
                data[key] = data[key].isoformat() if data[key] else None
            record.details = {**record.details, "report": data, "status": "ready"}
        db.commit()
