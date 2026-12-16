import os
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import (
    Boolean, Column, DateTime, Float, ForeignKey, Index, Integer, JSON,
    String, UniqueConstraint, create_engine, event,
)
from sqlalchemy.orm import Session, declarative_base

Base = declarative_base()
engine = create_engine(os.getenv("DATABASE_URL", "sqlite:///netometers.db"), pool_pre_ping=True)

if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")


def db():
    with Session(engine) as session:
        yield session


def now():
    return datetime.now(timezone.utc)


def aware(value):
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def identifier():
    return Column(String(36), primary_key=True, default=lambda: str(uuid4()))


def created():
    return Column(DateTime(timezone=True), nullable=False, default=now)


class Company(Base):
    __tablename__ = "companies"
    id = identifier()
    name = Column(String(200), nullable=False)
    tax_id = Column(String(80))
    contact = Column(String(200), nullable=False)
    active = Column(Boolean, nullable=False, default=True)
    settings = Column(JSON, nullable=False, default=dict)
    created_at = created()


class Role(Base):
    __tablename__ = "roles"
    name = Column(String(32), primary_key=True)


class Permission(Base):
    __tablename__ = "permissions"
    role = Column(ForeignKey("roles.name"), primary_key=True)
    action = Column(String(32), primary_key=True)


class User(Base):
    __tablename__ = "users"
    id = identifier()
    company_id = Column(ForeignKey("companies.id"), index=True)
    role = Column(ForeignKey("roles.name"), nullable=False)
    name = Column(String(200), nullable=False)
    email = Column(String(254), nullable=False, unique=True)
    password = Column(String(256), nullable=False)
    active = Column(Boolean, nullable=False, default=True)
    created_at = created()


class LoginSession(Base):
    __tablename__ = "sessions"
    id = identifier()
    user_id = Column(ForeignKey("users.id"), nullable=False, index=True)
    refresh_hash = Column(String(64), nullable=False, unique=True)
    expires = Column(DateTime(timezone=True), nullable=False)
    created_at = created()


class Recovery(Base):
    __tablename__ = "password_recovery"
    token_hash = Column(String(64), primary_key=True)
    user_id = Column(ForeignKey("users.id"), nullable=False, index=True)
    expires = Column(DateTime(timezone=True), nullable=False)
    created_at = created()


class MeterType(Base):
    __tablename__ = "meter_types"
    name = Column(String(20), primary_key=True)
    unit = Column(String(20), nullable=False)


class CompanyService(Base):
    __tablename__ = "company_services"
    company_id = Column(ForeignKey("companies.id"), primary_key=True)
    service = Column(ForeignKey("meter_types.name"), primary_key=True)


class Meter(Base):
    assignee_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"))
    __tablename__ = "meters"
    __table_args__ = (UniqueConstraint("company_id", "code"),)
    id = identifier()
    company_id = Column(ForeignKey("companies.id"), nullable=False, index=True)
    service = Column(ForeignKey("meter_types.name"), nullable=False)
    name = Column(String(200), nullable=False)
    code = Column(String(80), nullable=False)
    location = Column(String(200), nullable=False)
    latitude = Column(Float)
    longitude = Column(Float)
    status = Column(String(20), nullable=False, default="active")
    installed_on = Column(String(10), nullable=False)
    deleted = Column(Boolean, nullable=False, default=False)
    last_seen = Column(DateTime(timezone=True))
    last_report_at = Column(DateTime(timezone=True))
    gas_status = Column(Integer)
    gas_alarm = Column(Integer)
    created_at = created()


class MeterConfiguration(Base):
    __tablename__ = "meter_configurations"
    meter_id = Column(ForeignKey("meters.id"), primary_key=True)
    source = Column(String(250))
    options = Column(JSON, nullable=False, default=dict)


class DeviceCredential(Base):
    __tablename__ = "device_credentials"
    meter_id = Column(ForeignKey("meters.id"), primary_key=True)
    token_hash = Column(String(64), nullable=False, unique=True)
    created_at = created()


class Reading(Base):
    __tablename__ = "meter_readings"
    __table_args__ = (
        UniqueConstraint("meter_id", "timestamp", "measurement_type"),
        Index("ix_readings_meter_kind_timestamp", "meter_id", "measurement_type", "timestamp"),
    )
    id = Column(Integer, primary_key=True)
    meter_id = Column(ForeignKey("meters.id"), nullable=False)
    timestamp = Column(DateTime(timezone=True), nullable=False)
    measurement_type = Column(String(32), nullable=False)
    value = Column(Float, nullable=False)
    unit = Column(String(20), nullable=False)
    details = Column(JSON, nullable=False, default=dict)
    created_at = created()


class AlertRule(Base):
    __tablename__ = "alert_rules"
    id = identifier()
    company_id = Column(ForeignKey("companies.id"), nullable=False, index=True)
    meter_id = Column(ForeignKey("meters.id"), index=True)
    kind = Column(String(32), nullable=False)
    measurement_type = Column(String(32), nullable=False)
    limit = Column(Float, nullable=False)
    created_at = created()


class Alert(Base):
    __tablename__ = "alerts"
    id = identifier()
    meter_id = Column(ForeignKey("meters.id"), nullable=False, index=True)
    kind = Column(String(32), nullable=False)
    rule_id = Column(ForeignKey("alert_rules.id", ondelete="SET NULL"), index=True)
    message = Column(String(250), nullable=False)
    severity = Column(String(20), nullable=False)
    resolved_at = Column(DateTime(timezone=True))
    created_at = created()


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = identifier()
    company_id = Column(ForeignKey("companies.id"), index=True)
    actor_id = Column(ForeignKey("users.id"))
    action = Column(String(80), nullable=False)
    target = Column(String(100))
    created_at = created()


class ReportActivity(Base):
    __tablename__ = "report_activity"
    id = identifier()
    company_id = Column(ForeignKey("companies.id"), nullable=False, index=True)
    details = Column(JSON, nullable=False)
    created_at = created()

class GasQuery(Base):
    __tablename__ = "gas_queries"
    id = identifier()
    meter_id = Column(ForeignKey("meters.id"), nullable=False, index=True)
    user_id = Column(ForeignKey("users.id"), nullable=False)
    kind = Column(String(16), nullable=False)
    fid = Column(Integer, nullable=False)
    created_at = created()
    sent_at = Column(DateTime(timezone=True))
    received_at = Column(DateTime(timezone=True))
    result = Column(JSON)


class GasDiscovery(Base):
    __tablename__ = "gas_discoveries"
    code = Column(String(14), primary_key=True)
    source = Column(String(45), nullable=False)
    last_seen = Column(DateTime(timezone=True), nullable=False)
    details = Column(JSON, nullable=False)
    meter_id = Column(ForeignKey("meters.id"), unique=True)
