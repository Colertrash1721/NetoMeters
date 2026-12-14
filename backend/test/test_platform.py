import asyncio
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

from contextlib import AsyncExitStack

from httpx import ASGITransport, AsyncClient

TEST_ROOT = tempfile.TemporaryDirectory()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{Path(TEST_ROOT.name) / 'test.db'}")
os.environ.setdefault("STATE_DIR", str(Path(TEST_ROOT.name) / "state"))

from main import app
from modules.auth import digest, hasher
from modules.catalog import UNITS
from modules.meters import Measurement


def checked(response, expected=200):
    if response.status_code != expected:
        raise AssertionError(f"{response.request.method} {response.request.url}: expected {expected}, got {response.status_code}: {response.text}")
    return response.json() if response.content else None


def registration(label, email, password, services):
    return {"company": label, "name": f"Admin {label}", "email": email, "contact": "809-555-0100",
            "password": password, "confirm_password": password, "services": services}


class ValidationTests(unittest.TestCase):
    def test_requires_aware_time_and_finite_measurement(self):
        baseline = {"meter_id": "meter", "timestamp": "2026-01-01T00:00:00Z", "measurement_type": "consumption",
                    "value": 1.5, "unit": "m³"}
        self.assertEqual(Measurement.model_validate(baseline).value, 1.5)
        for replacement in ({"timestamp": "2026-01-01T00:00:00"}, {"value": float("inf")}, {"value": float("nan")}):
            with self.assertRaises(ValueError):
                Measurement.model_validate({**baseline, **replacement})

    def test_tokens_and_password_storage(self):
        password = token_urlsafe(24)
        encoded = hasher.hash(password)
        self.assertTrue(hasher.verify(encoded, password))
        self.assertTrue(encoded.startswith("$argon2id$"))
        self.assertEqual(len(digest(password)), 64)
        self.assertNotIn(password, encoded)


class PlatformTests(unittest.IsolatedAsyncioTestCase):
    async def test_tenant_lifecycle(self):
        external = os.getenv("NETOMETERS_TEST_URL")
        async with AsyncExitStack() as stack:
            if not external:
                await stack.enter_async_context(app.router.lifespan_context(app))
            clients = [await stack.enter_async_context(AsyncClient(
                base_url=external or "http://testserver", timeout=15,
                transport=None if external else ASGITransport(app=app),
            )) for _ in range(4)]
            await self.lifecycle(*clients, external)

    async def lifecycle(self, tenant, other, operator, device, external):
        test_id = uuid4().hex
        password = token_urlsafe(24)
        email = f"admin-{test_id}@example.test"
        other_email = f"other-{test_id}@example.test"
        operator_email = f"operator-{test_id}@example.test"
        first = registration("Empresa A", email, password, list(UNITS))
        checked(await tenant.post("/api/auth/register", json={**first, "company_id": "forged"}), 422)
        account = checked(await tenant.post("/api/auth/register", json=first), 201)
        self.assertEqual(account["user"]["role"], "admin")
        identity = checked(await tenant.get("/api/auth/me"))
        company_id = identity["company"]["id"]
        checked(await other.post("/api/auth/register", json=registration("Empresa B", other_email, password, ["gas"])), 201)
        self.assertNotEqual(checked(await other.get("/api/auth/me"))["company"]["id"], company_id)
        self.assertEqual(checked(await tenant.get("/api/meters")), [])
        self.assertEqual(checked(await other.get("/api/meters")), [])

        user = checked(await tenant.post("/api/users", json={"name": "Operator", "email": operator_email,
                                                      "password": password, "role": "operator"}), 201)
        credentials = checked(await operator.post("/api/auth/login", json={"email": operator_email, "password": password}))
        checked(await operator.get("/api/users"), 403)
        checked(await operator.get("/api/company"), 200)
        checked(await tenant.get("/api/platform/companies"), 403)
        checked(await other.put(f"/api/users/{user['id']}", json={}), 422)
        checked(await other.delete(f"/api/users/{user['id']}"), 404)
        checked(await tenant.delete(f"/api/users/{account['user']['id']}"), 409)

        baseline = {"name": "Principal", "code": "NT-001", "location": "Laboratorio",
                    "installed_on": "2025-01-01", "latitude": 18.48, "longitude": -69.9}
        for service, units in UNITS.items():
            meter_payload = {**baseline, "code": f"NT-{service}", "service": service}
            meter = checked(await tenant.post("/api/meters", json=meter_payload), 201)
            checked(await operator.post("/api/meters", json=meter_payload), 403)
            checked(await other.get(f"/api/meters/{meter['id']}"), 404)
            checked(await other.delete(f"/api/meters/{meter['id']}"), 404)
            self.assertEqual(checked(await other.get("/api/readings", params={"meter_id": meter["id"]})), [])
            rule = {"meter_id": meter["id"], "kind": "excess", "limit": 5}
            checked(await other.post("/api/alert-rules", json=rule), 404)
            checked(await tenant.post("/api/alert-rules", json=rule), 201)
            stamp = datetime.now(timezone.utc) - timedelta(minutes=1)
            headers = {"Authorization": f"Bearer {meter['device_token']}"}
            payload = {"meter_id": meter["id"], "timestamp": stamp.isoformat(), "measurement_type": "consumption",
                       "unit": units["consumption"], "value": 11.5, "metadata": {"test": True}}
            checked(await device.post("/api/telemetry", json=payload), 401)
            saved = checked(await device.post("/api/telemetry", json=payload, headers=headers))
            duplicate = checked(await device.post("/api/telemetry", json=payload, headers=headers))
            self.assertEqual(duplicate, {"id": saved["id"], "duplicate": True})
            checked(await device.post("/api/telemetry", json={**payload, "value": 9}, headers=headers), 409)
            checked(await device.post("/api/telemetry", json={**payload, "unit": "wrong"}, headers=headers), 422)
            for offset, (metric, unit) in enumerate(list(units.items())[1:], start=1):
                secondary = {**payload, "timestamp": (stamp + timedelta(seconds=offset)).isoformat(),
                             "measurement_type": metric, "unit": unit, "value": 0.9}
                checked(await device.post("/api/telemetry", json=secondary, headers=headers))
            readings = checked(await tenant.get("/api/readings", params={
                "service": service, "location": baseline["location"], "measurement_type": "consumption",
                "start": (stamp - timedelta(minutes=1)).isoformat(), "end": (stamp + timedelta(minutes=1)).isoformat(),
            }))
            self.assertEqual([reading["value"] for reading in readings], [11.5])
            self.assertEqual(checked(await operator.get("/api/readings", params={"meter_id": meter["id"], "limit": 2}))[0]["meter_id"], meter["id"])
            overview = checked(await tenant.get("/api/analysis", params={"service": service, "days": 1}))
            self.assertEqual(overview["total"], 11.5)
            self.assertEqual(overview["readingCount"], 1)
            self.assertEqual(overview["history"][0]["value"], 11.5)
            self.assertEqual(checked(await other.get("/api/readings")), [])

        alarms = checked(await tenant.get("/api/alerts"))
        self.assertEqual(len(alarms), 6)
        self.assertEqual(checked(await other.get("/api/alerts")), [])
        alert = f"/api/alerts/{alarms[0]['id']}/resolve"
        checked(await operator.post(alert), 403)
        checked(await other.post(alert), 404)
        checked(await tenant.post(alert), 204)
        self.assertIn("resolvedAt", checked(await tenant.get("/api/alerts"))[0])
        self.assertEqual(checked(await tenant.get("/api/dashboard"))["meters"], 3)
        self.assertEqual(checked(await tenant.get("/api/dashboard"))["users"], 2)
        filters = {"resource": service, "start": overview["start"], "end": overview["end"], "type": "summary"}
        checked(await tenant.post("/api/reports/activity", json={"action": "download", "filters": filters}), 201)
        self.assertEqual(len(checked(await tenant.get("/api/reports/activity"))), 1)
        self.assertEqual(checked(await other.get("/api/reports/activity")), [])

        company = checked(await tenant.get("/api/company"))
        change = {key: company[key] for key in ("name", "contact", "tax_id", "settings")}
        checked(await tenant.put("/api/company", json={**change, "services": ["electricity"]}))
        self.assertEqual(len(checked(await tenant.get("/api/meters"))), 1)
        self.assertEqual(len(checked(await tenant.get("/api/meters?include_disabled=true"))), 3)
        checked(await operator.get("/api/meters?include_disabled=true"), 403)
        checked(await device.post("/api/telemetry", json=payload, headers=headers), 403)
        checked(await tenant.put("/api/company", json={**change, "services": list(UNITS)}))

        if external:
            scheduled = checked(await tenant.post("/api/reports/activity", json={
                "action": "schedule", "filters": filters,
                "scheduledFor": (datetime.now(timezone.utc) + timedelta(seconds=3)).isoformat(),
            }), 201)
            route = f"/api/reports/activity/{scheduled['id']}"
            for _ in range(38):
                response = await tenant.get(route)
                if response.status_code == 200:
                    self.assertEqual(response.json()["total"], 11.5)
                    break
                checked(response, 409)
                await asyncio.sleep(1)
            else:
                self.fail("No se generó el reporte programado")
        else:
            await self.assert_background_work(tenant, meter["id"], filters)
            self.assert_demo_seed()

        rotated = checked(await operator.post("/api/auth/refresh", json={"refresh_token": credentials["refresh_token"]}))
        self.assertNotEqual(rotated["refresh_token"], credentials["refresh_token"])
        checked(await operator.post("/api/auth/refresh", json={"refresh_token": credentials["refresh_token"]}), 401)
        checked(await tenant.delete(f"/api/users/{user['id']}"), 204)
        checked(await operator.get("/api/auth/me"), 401)
        checked(await tenant.put(f"/api/users/{user['id']}", json={"name": user["name"], "email": user["email"],
                                                           "role": "viewer", "active": True}))
        temporary = checked(await tenant.post(f"/api/users/{user['id']}/recovery"))["recovery_code"]
        checked(await operator.post("/api/auth/recover", json={"code": temporary, "password": password}))
        login = checked(await operator.post("/api/auth/login", json={"email": operator_email, "password": password}))
        self.assertEqual(login["user"]["role"], "viewer")
        checked(await operator.get("/api/users"), 403)
        checked(await operator.post("/api/auth/logout"), 204)
        checked(await operator.get("/api/auth/me"), 401)
        checked(await tenant.post("/api/auth/recover", json={"code": account["recovery_code"], "password": password}))
        checked(await tenant.get("/api/auth/me"), 401)
        checked(await tenant.post("/api/auth/recover", json={"code": account["recovery_code"], "password": password}), 400)
        checked(await tenant.post("/api/auth/login", json={"email": email, "password": password}))
        self.assertEqual(len(checked(await tenant.get("/api/readings", params={"measurement_type": "consumption"}))), 3)

    async def assert_background_work(self, tenant, meter_id, filters):
        from infra.db import Meter, ReportActivity, Session, engine, now
        from modules.alerts import monitor
        from modules.analytics import generate_scheduled

        scheduled = checked(await tenant.post("/api/reports/activity", json={
            "action": "schedule", "filters": filters, "scheduledFor": (now() + timedelta(hours=1)).isoformat(),
        }), 201)
        route = f"/api/reports/activity/{scheduled['id']}"
        checked(await tenant.get(route), 409)
        with Session(engine) as session:
            stored_meter = session.get(Meter, meter_id)
            stored_meter.last_seen = now() - timedelta(hours=3)
            report = session.get(ReportActivity, scheduled["id"])
            report.details = {**report.details, "scheduledFor": (now() - timedelta(seconds=1)).isoformat()}
            session.commit()
        monitor()
        generate_scheduled()
        self.assertEqual(checked(await tenant.get(route))["total"], 11.5)
        self.assertEqual(checked(await tenant.get(f"/api/meters/{meter_id}"))["state"], "disconnected")
        self.assertIn("Pérdida de comunicación", {alert["title"] for alert in checked(await tenant.get("/api/alerts"))})

    def assert_demo_seed(self):
        from sqlalchemy import func, select

        from infra.admin import seed_demo
        from infra.db import Company, Meter, Reading, Session, engine

        with Session(engine) as session:
            company = Company(name="Demo", contact="demo@example.test")
            session.add(company)
            session.flush()
            seed_demo(session, company)
            session.flush()
            counts = dict(session.execute(select(Meter.service, func.count(Reading.id))
                          .join(Reading).where(Meter.company_id == company.id).group_by(Meter.service)).all())
            self.assertEqual(set(counts), set(UNITS))
            self.assertTrue(all(count > 10 for count in counts.values()))
            session.rollback()


if __name__ == "__main__":
    unittest.main()
