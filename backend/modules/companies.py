import os
from fastapi import APIRouter, HTTPException
from pydantic import Field
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from infra.db import Company, CompanyService, LoginSession, Meter, User
from modules.auth import Actor, DB, Email, Input, Name, Password, Service, TenantRole, hasher, public_user, recovery_code, require
from modules.catalog import audit, services

router = APIRouter(prefix="/api", tags=["companies and users"])


def public_company(db, company):
    return {**{key: getattr(company, key) for key in ("id", "name", "tax_id", "contact", "settings", "active")},
            "services": services(db, company.id)}


class CompanyInput(Input):
    name: Name
    tax_id: str | None = Field(default=None, max_length=80)
    contact: Name
    services: set[Service] = Field(min_length=1, max_length=3)
    settings: dict = Field(default_factory=dict)


@router.get("/company")
def company(user: Actor, db: DB):
    require(db, user, "read")
    return dict(public_company(db, db.get(Company, user.company_id)), fleet_admin=is_fleet_admin(user))


@router.put("/company")
def edit_company(body: CompanyInput, user: Actor, db: DB):
    require(db, user, "manage")
    company = db.get(Company, user.company_id, with_for_update=True)
    current = set(services(db, company.id))
    for service in current - body.services:
        db.delete(db.get(CompanyService, (company.id, service)))
    db.add_all(CompanyService(company_id=company.id, service=service) for service in body.services - current)
    company.name = body.name
    company.tax_id = body.tax_id
    company.contact = body.contact
    company.settings = body.settings
    audit(db, "company.update", user, company.id)
    db.commit()
    return public_company(db, company)


@router.get("/platform/companies")
def companies(user: Actor, db: DB):
    require(db, user, "platform")
    return [public_company(db, company) for company in db.scalars(select(Company).order_by(Company.name))]


class CompanyStatus(Input):
    active: bool


@router.patch("/platform/companies/{company_id}")
def set_company_status(company_id: str, body: CompanyStatus, user: Actor, db: DB):
    require(db, user, "platform")
    company = db.get(Company, company_id, with_for_update=True)
    if not company:
        raise HTTPException(404, "Empresa no encontrada")
    company.active = body.active
    if not body.active:
        db.execute(delete(LoginSession).where(LoginSession.user_id.in_(select(User.id).where(User.company_id == company.id))))
    audit(db, "company.status", user, company.id, company.id)
    db.commit()
    return public_company(db, company)


class NewUser(Email):
    name: Name
    password: Password
    role: TenantRole


class EditUser(Email):
    name: Name
    role: TenantRole
    active: bool = True


def tenant_user(db, actor, user_id):
    user = db.scalar(select(User).where(User.id == user_id, User.company_id == actor.company_id))
    if not user:
        raise HTTPException(404, "Usuario no encontrado")
    return user


def commit_user(db):
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "El correo ya está registrado")


@router.get("/users")
def users(actor: Actor, db: DB):
    require(db, actor, "manage")
    return [public_user(user) for user in db.scalars(select(User).where(
        User.company_id == actor.company_id).order_by(User.name))]


@router.post("/users", status_code=201)
def create_user(body: NewUser, actor: Actor, db: DB):
    require(db, actor, "manage")
    user = User(company_id=actor.company_id, email=body.email, name=body.name, role=body.role,
                password=hasher.hash(body.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise HTTPException(409, "El correo ya está registrado")
    code = recovery_code(db, user)
    audit(db, "user.create", actor, user.id)
    commit_user(db)
    return {**public_user(user), "recovery_code": code}


def update_access(db, actor, user_id, active, role=None):
    db.get(Company, actor.company_id, with_for_update=True)
    user = tenant_user(db, actor, user_id)
    if user.role == "admin" and user.active and (not active or (role and role != "admin")):
        count = db.scalar(select(func.count()).select_from(User).where(
            User.company_id == actor.company_id, User.role == "admin", User.active.is_(True)))
        if count <= 1:
            raise HTTPException(409, "La empresa requiere un administrador activo")
    if user.active != active or (role and role != user.role):
        db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    user.active = active
    if role:
        user.role = role
    return user


@router.put("/users/{user_id}")
def edit_user(user_id: str, body: EditUser, actor: Actor, db: DB):
    require(db, actor, "manage")
    user = update_access(db, actor, user_id, body.active, body.role)
    user.email, user.name = body.email, body.name
    audit(db, "user.update", actor, user.id)
    commit_user(db)
    return public_user(user)


@router.delete("/users/{user_id}", status_code=204)
def revoke(user_id: str, actor: Actor, db: DB):
    require(db, actor, "manage")
    user = update_access(db, actor, user_id, False)
    audit(db, "user.revoke", actor, user.id)
    db.commit()


@router.post("/users/{user_id}/recovery")
def issue_recovery(user_id: str, actor: Actor, db: DB):
    from datetime import timedelta

    require(db, actor, "manage")
    user = tenant_user(db, actor, user_id)
    code = recovery_code(db, user, timedelta(minutes=30))
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    audit(db, "user.recovery", actor, user.id)
    db.commit()
    return {"recovery_code": code}


def is_fleet_admin(user):
    return bool(user.active and user.role == "admin" and user.company_id
                and user.company_id == os.getenv("FLEET_COMPANY_ID"))


def require_fleet(db, user):
    require(db, user, "manage")
    if not is_fleet_admin(user):
        raise HTTPException(403, "Acceso restringido al inventario global")


@router.get("/fleet")
def fleet(user: Actor, db: DB):
    require_fleet(db, user)
    from modules.meters import meter_data
    return {
        "companies": [dict(id=c.id, name=c.name, active=c.active, services=services(db, c.id))
                      for c in db.scalars(select(Company).order_by(Company.name))],
        "users": [dict(id=u.id, name=u.name, email=u.email, company_id=u.company_id)
                  for u in db.scalars(select(User).where(User.active.is_(True),
                                      User.company_id.is_not(None)).order_by(User.name))],
        "meters": [dict(meter_data(m), company_id=m.company_id, assignee_id=m.assignee_id)
                   for m in db.scalars(select(Meter).where(Meter.deleted.is_(False)).order_by(Meter.code))]
    }


class Assignment(Input):
    previous_company: str
    previous_user: str | None
    company_id: str
    assignee_id: str | None


@router.put("/fleet/{mid}")
def assign(mid: str, body: Assignment, user: Actor, db: DB):
    from infra.db import AlertRule, DeviceCredential, GasQuery, MeterConfiguration
    from modules.gas_queries import state
    require_fleet(db, user)
    meter = db.get(Meter, mid, with_for_update=True)
    if not meter or meter.deleted:
        raise HTTPException(404, "Medidor no encontrado")
    if (meter.company_id, meter.assignee_id) != (body.previous_company, body.previous_user):
        raise HTTPException(409, "La asignación cambió. Actualiza el inventario.")
    company = db.get(Company, body.company_id, with_for_update=True)
    if not company or not company.active or not db.get(CompanyService, (company.id, meter.service)):
        raise HTTPException(422, "La empresa debe estar activa y tener habilitado el servicio")
    if body.assignee_id is not None:
        owner = db.get(User, body.assignee_id, with_for_update=True)
        if not owner or not owner.active or owner.company_id != company.id:
            raise HTTPException(422, "Selecciona un usuario activo de la empresa")
    if meter.company_id != company.id:
        for q in db.scalars(select(GasQuery).where(GasQuery.meter_id == mid)):
            status = q.result["state"] if q.kind in ("credit", "valve") else state(q)
            if status in ("waiting", "sent", "attempted", "review"):
                raise HTTPException(409, "Hay comandos pendientes de envío o verificación")
        if db.scalar(select(AlertRule.id).where(AlertRule.meter_id == mid).limit(1)):
            raise HTTPException(409, "Retira las reglas específicas del medidor antes de transferirlo")
        db.execute(delete(DeviceCredential).where(DeviceCredential.meter_id == mid))
        config = db.get(MeterConfiguration, mid)
        if config:
            config.options = {}
        audit(db, "meter.transfer.out", user, mid, meter.company_id)
        meter.company_id = company.id
    meter.assignee_id = body.assignee_id
    audit(db, "meter.assign", user, f"{mid}:{body.assignee_id or '-'}", company.id)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Ese código ya existe en la empresa de destino")
    return {"ok": True}


@router.get("/discoveries")
def discoveries(user: Actor, db: DB):
    from infra.db import GasDiscovery
    require_fleet(db, user)
    rows = db.scalars(select(GasDiscovery).where(GasDiscovery.meter_id.is_(None))
                      .order_by(GasDiscovery.last_seen.desc()))
    return [dict(code=row.code, source=row.source, last_seen=row.last_seen,
                 total=row.details["total_l"]) for row in rows]


class Registration(Input):
    name: Name
    location: Name
    source: str
    company_id: str


@router.post("/discoveries/{code}", status_code=201)
def register_discovery(code: str, body: Registration, user: Actor, db: DB):
    from infra.db import GasDiscovery, MeterConfiguration, Reading, aware, now
    from zoneinfo import ZoneInfo
    require_fleet(db, user)
    item = db.get(GasDiscovery, code, with_for_update=True)
    if not item or item.meter_id or item.source != body.source:
        raise HTTPException(409, "La detección cambió. Actualiza el inventario.")
    company = db.get(Company, body.company_id, with_for_update=True)
    if not company or not company.active or not db.get(CompanyService, (company.id, "gas")):
        raise HTTPException(422, "Selecciona una empresa activa con servicio de gas")
    if db.scalar(select(Meter.id).where(Meter.service=="gas", Meter.code==code).limit(1)):
        raise HTTPException(409, "Este código ya existe. Revisa el inventario antes de vincularlo.")
    meter = Meter(company_id=company.id, service="gas", code=code, name=body.name,
                  location=body.location, installed_on=now().astimezone(ZoneInfo("America/Santo_Domingo")).date().isoformat(),
                  last_seen=item.last_seen, last_report_at=item.last_seen,
                  status="active" if (now()-aware(item.last_seen)).total_seconds() <= 93600 else "disconnected",
                  gas_status=item.details["status"], gas_alarm=item.details["alarm"])
    db.add(meter)
    db.flush()
    item.meter_id = meter.id
    db.add(MeterConfiguration(meter_id=meter.id, source=item.source))
    db.add(Reading(meter_id=meter.id, timestamp=item.last_seen, measurement_type="consumption",
                   value=0, unit="m³", details=item.details))
    audit(db, "gas.register", user, meter.id, company.id)
    db.commit()
    return {"id": meter.id}
