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
    return public_company(db, db.get(Company, user.company_id))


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
