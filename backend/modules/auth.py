import hashlib
import re
from datetime import timedelta
from secrets import token_urlsafe
from threading import Lock
from time import monotonic
from typing import Annotated, Literal

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response, Security
from fastapi.security import APIKeyCookie, HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from infra.db import Company, CompanyService, LoginSession, Permission, Recovery, User, aware, db, now
from modules.catalog import audit, services

router = APIRouter(prefix="/api/auth", tags=["auth"])
DB = Annotated[Session, Depends(db)]
Service = Literal["electricity", "water", "gas"]
TenantRole = Literal["admin", "operator", "viewer"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Password = Annotated[str, StringConstraints(min_length=12, max_length=128)]
hasher = PasswordHasher()
dummy_hash = hasher.hash(token_urlsafe())
ACCESS_AGE = 900
attempts = {}
attempt_lock = Lock()
access_bearer = HTTPBearer(scheme_name="User JWT", auto_error=False)
access_cookie = APIKeyCookie(name="nm_access", scheme_name="Browser session", auto_error=False)
AccessToken = Annotated[HTTPAuthorizationCredentials | None, Security(access_bearer)]
SessionCookie = Annotated[str | None, Security(access_cookie)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Email(Input):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def email_format(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            raise ValueError("Correo electrónico inválido")
        return value


class Login(Email):
    password: str = Field(max_length=128)
    remember: bool = False


class Registration(Email):
    company: Name
    tax_id: str | None = Field(default=None, max_length=80)
    name: Name
    contact: Name
    password: Password
    confirm_password: Password
    services: set[Service] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def same_passwords(self):
        if self.password != self.confirm_password:
            raise ValueError("Las contraseñas no coinciden")
        return self


class Reset(Input):
    code: str = Field(min_length=32, max_length=128)
    password: Password


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def throttled(request: Request):
    key = (request.client.host if request.client else "", request.url.path)
    instant = monotonic()
    with attempt_lock:
        if len(attempts) > 1000:
            for stale in [k for k, (_, end) in attempts.items() if instant >= end]:
                attempts.pop(stale)
        count, end = attempts.get(key, (0, instant + 60))
        if instant >= end:
            count, end = 0, instant + 60
        if count >= 20 or (key not in attempts and len(attempts) >= 10000):
            raise HTTPException(429, "Demasiadas solicitudes. Intente en un minuto.")
        attempts[key] = count + 1, end


def recovery_code(db, user, lifetime=timedelta(days=3650)):
    db.execute(delete(Recovery).where(Recovery.user_id == user.id))
    token = token_urlsafe(32)
    db.add(Recovery(token_hash=digest(token), user_id=user.id, expires=now() + lifetime))
    return token


def public_user(user):
    return {name: getattr(user, name) for name in ("id", "company_id", "name", "email", "role", "active", "created_at")}


def authenticated_user(db, user_id):
    user = db.get(User, user_id)
    if not user or not user.active:
        raise HTTPException(401, "Sesión inválida")
    if user.company_id and not db.get(Company, user.company_id).active:
        raise HTTPException(401, "Empresa inactiva")
    return user


def current_user(request: Request, db: DB, bearer: AccessToken, cookie: SessionCookie):
    token = bearer.credentials if bearer else cookie
    try:
        claims = jwt.decode(token or "", request.app.state.jwt_secret, algorithms=["HS256"],
                            options={"require": ["sub", "sid", "exp"]})
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Sesión inválida")
    session = db.get(LoginSession, claims["sid"])
    if not session or session.user_id != claims["sub"] or aware(session.expires) <= now():
        raise HTTPException(401, "Sesión inválida")
    return authenticated_user(db, session.user_id)


Actor = Annotated[User, Depends(current_user)]


def require(db, user, permission):
    if not db.get(Permission, (user.role, permission)):
        raise HTTPException(403, "Acceso denegado")
    if permission != "platform" and not user.company_id:
        raise HTTPException(403, "Se requiere una empresa")


def credentials(request, response, user, session, refresh):
    access = jwt.encode({"sub": user.id, "sid": session.id, "exp": now() + timedelta(seconds=ACCESS_AGE)},
                        request.app.state.jwt_secret, algorithm="HS256")
    secure = request.url.scheme == "https" or request.app.state.secure_cookies
    response.set_cookie("nm_access", access, max_age=ACCESS_AGE, httponly=True, samesite="strict", secure=secure)
    remaining = (aware(session.expires) - now()).total_seconds()
    response.set_cookie("nm_refresh", refresh, path="/api/auth", max_age=int(remaining) if remaining > 86400 else None,
                        httponly=True, samesite="strict", secure=secure)
    return {"user": public_user(user), "access_token": access, "refresh_token": refresh, "token_type": "bearer"}


def new_session(request, response, db, user, remember=False):
    refresh = token_urlsafe(48)
    session = LoginSession(user_id=user.id, refresh_hash=digest(refresh),
                           expires=now() + timedelta(days=30 if remember else 1))
    db.add(session)
    db.commit()
    return credentials(request, response, user, session, refresh)


@router.post("/register", status_code=201, dependencies=[Depends(throttled)])
def register(data: Registration, request: Request, response: Response, db: DB):
    company = Company(name=data.company, tax_id=data.tax_id, contact=data.contact)
    db.add(company)
    db.flush()
    user = User(company_id=company.id, email=data.email, name=data.name,
                role="admin", password=hasher.hash(data.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        raise HTTPException(409, "El correo ya está registrado")
    db.add_all(CompanyService(company_id=company.id, service=service) for service in data.services)
    code = recovery_code(db, user)
    audit(db, "company.register", user, company.id)
    return {**new_session(request, response, db, user), "recovery_code": code}


@router.post("/login", dependencies=[Depends(throttled)])
def login(data: Login, request: Request, response: Response, db: DB):
    user = db.scalar(select(User).where(User.email == data.email))
    try:
        hasher.verify(user.password if user else dummy_hash, data.password)
    except VerificationError:
        raise HTTPException(401, "Credenciales inválidas")
    if not user:
        raise HTTPException(401, "Credenciales inválidas")
    authenticated_user(db, user.id)
    audit(db, "auth.login", user)
    return new_session(request, response, db, user, data.remember)


class Refresh(Input):
    refresh_token: str | None = Field(default=None, max_length=128)


@router.post("/refresh")
def refresh(request: Request, response: Response, db: DB, data: Refresh | None = None):
    old = (data.refresh_token if data else None) or request.cookies.get("nm_refresh", "")
    session = db.scalar(select(LoginSession).where(LoginSession.refresh_hash == digest(old)))
    if not session or aware(session.expires) <= now():
        raise HTTPException(401, "Sesión vencida")
    user = authenticated_user(db, session.user_id)
    token = token_urlsafe(48)
    changed = db.execute(update(LoginSession).where(LoginSession.id == session.id,
                                                    LoginSession.refresh_hash == digest(old))
                         .values(refresh_hash=digest(token)))
    if not changed.rowcount:
        raise HTTPException(401, "Sesión inválida")
    db.commit()
    return credentials(request, response, user, session, token)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: DB, data: Refresh | None = None):
    token = (data.refresh_token if data else None) or request.cookies.get("nm_refresh", "")
    db.execute(delete(LoginSession).where(LoginSession.refresh_hash == digest(token)))
    db.commit()
    response.delete_cookie("nm_access")
    response.delete_cookie("nm_refresh", path="/api/auth")


@router.get("/me")
def me(user: Actor, db: DB):
    company = db.get(Company, user.company_id) if user.company_id else None
    return {"user": public_user(user), "company": {"id": company.id, "name": company.name,
            "services": services(db, company.id)} if company else None}


@router.post("/recover", dependencies=[Depends(throttled)])
def recover(data: Reset, db: DB):
    code = db.get(Recovery, digest(data.code))
    if not code or aware(code.expires) <= now():
        raise HTTPException(400, "Código inválido o vencido")
    user = authenticated_user(db, code.user_id)
    if not db.execute(delete(Recovery).where(Recovery.token_hash == code.token_hash)).rowcount:
        raise HTTPException(400, "Código ya utilizado")
    user.password = hasher.hash(data.password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    replacement = recovery_code(db, user)
    audit(db, "auth.recover", user)
    db.commit()
    return {"recovery_code": replacement}
