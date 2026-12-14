from infra.db import AuditLog, CompanyService, MeterType, Permission, Role

UNITS = {
    "electricity": {"consumption": "kWh", "voltage": "V", "current": "A", "power": "kW", "power_factor": "1", "temperature": "°C", "humidity": "%"},
    "water": {"consumption": "m³", "flow": "m³/h", "pressure": "bar"},
    "gas": {"consumption": "m³", "flow": "m³/h", "pressure": "bar"},
}
ROLES = {
    "superadmin": ["platform"],
    "admin": ["read", "manage", "resolve"],
    "operator": ["read"],
    "viewer": ["read"],
}


def populate(db):
    for service, units in UNITS.items():
        db.merge(MeterType(name=service, unit=units["consumption"]))
    for role in ROLES:
        db.merge(Role(name=role))
    db.flush()
    for role, actions in ROLES.items():
        for action in actions:
            db.merge(Permission(role=role, action=action))


def services(db, company_id):
    return list(db.scalars(CompanyService.__table__.select()
                          .with_only_columns(CompanyService.service)
                          .where(CompanyService.company_id == company_id)
                          .order_by(CompanyService.service)))


def audit(db, action, user=None, target=None, company_id=None):
    db.add(AuditLog(company_id=company_id or (user.company_id if user else None),
                    actor_id=user.id if user else None, action=action, target=target))
