"""Provision a platform superadmin or load an isolated demonstration tenant."""
import argparse
import json
from datetime import datetime, timedelta
from getpass import getpass
from pathlib import Path

from sqlalchemy import select

from infra.db import Alert, Company, CompanyService, Meter, MeterConfiguration, Reading, Session, User, engine, now
from modules.auth import hasher, recovery_code
from modules.catalog import UNITS, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["superadmin", "demo"])
    parser.add_argument("email")
    args = parser.parse_args()
    email = args.email.strip().lower()
    password = getpass("Contraseña inicial (mínimo 12 caracteres): ")
    if not 12 <= len(password) <= 128:
        parser.error("La contraseña debe contener entre 12 y 128 caracteres")
    with Session(engine) as db:
        if db.scalar(select(User.id).where(User.email == email)):
            parser.error("El correo ya está registrado")
        company = None
        if args.mode == "demo":
            company = Company(name="NetoMeters Demo", contact=email)
            db.add(company)
            db.flush()
            seed_demo(db, company)
        user = User(name="Administrador", email=email, password=hasher.hash(password),
                    role="admin" if company else "superadmin", company_id=company.id if company else None)
        db.add(user)
        db.flush()
        code = recovery_code(db, user)
        audit(db, "cli.provision", user)
        db.commit()
        print(f"Código de recuperación de un solo uso: {code}")


def seed_demo(db, company):
    db.add_all(CompanyService(company_id=company.id, service=name) for name in UNITS)
    instant = now()
    source = json.loads(Path(__file__).with_name("demo_meters.json").read_text())["meters"]
    for item in source:
        latitude, longitude = map(float, item["location"].split(","))
        meter = Meter(company_id=company.id, service="electricity", name=item["name"], code=item["name"],
                      status="error" if item["status"] == "Alerta" else "active", latitude=latitude,
                      longitude=longitude, location=item["location"], last_seen=instant, installed_on=item["instlationDate"])
        db.add(meter)
        db.flush()
        db.add(MeterConfiguration(meter_id=meter.id))
        readings = item["datas"]
        if readings:
            latest = max(datetime.fromisoformat(row["timestamp"]) for row in readings)
            for row in readings:
                timestamp = instant - (latest - datetime.fromisoformat(row["timestamp"]))
                db.add(Reading(meter_id=meter.id, timestamp=timestamp,
                               measurement_type="consumption", value=row["value"], unit="kWh"))
        for key in ("voltage", "current", "power", "temperature", "humidity"):
            unit = UNITS["electricity"][key]
            db.add(Reading(meter_id=meter.id, timestamp=instant, measurement_type=key,
                           value=float(item[key].removesuffix(unit)), unit=unit))
        if meter.status == "error":
            db.add(Alert(meter_id=meter.id, kind="excess", message="Consumo sobre el umbral", severity="warning"))
    zones = ["Edificio A", "Edificio B", "Planta Norte"]
    profiles = [124, 138, 132, 148, 121, 116, 142, 154, 146, 163, 150, 137, 129]
    for service, weights in (("water", [0.32, 0.41, 0.26]), ("gas", [0.19, 0.13, 0.08])):
        for index, zone in enumerate(zones):
            meter = Meter(company_id=company.id, service=service, name=zone, code=f"{service}-{index}",
                          location=zone, last_seen=instant, installed_on=instant.date().isoformat())
            db.add(meter)
            db.flush()
            db.add(MeterConfiguration(meter_id=meter.id))
            db.add_all(Reading(meter_id=meter.id, timestamp=instant - timedelta(days=729 - day),
                               measurement_type="consumption", value=round(profiles[(day + index * 3) % len(profiles)] * weights[index], 1),
                               unit="m³") for day in range(730))


if __name__ == "__main__":
    main()
