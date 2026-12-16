import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress
from ipaddress import ip_network

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from infra.db import Session, engine
from infra.secret import jwt_secret
from modules import alerts, analytics, auth, companies, gas_queries, live, meters
from modules import gas_credit  # register credit endpoints on gas_queries.router
from modules.catalog import UNITS, populate

logger = logging.getLogger(__name__)


async def background_tasks():
    while True:
        for task in (alerts.monitor, analytics.generate_scheduled):
            try:
                await asyncio.to_thread(task)
            except Exception:
                logger.exception("Falló la tarea %s", task.__name__)
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app):
    for service in UNITS:
        for network in os.getenv(f"{service.upper()}_SOURCE_NETWORKS", "").split():
            ip_network(network, strict=False)
    app.state.jwt_secret = jwt_secret()
    app.state.secure_cookies = os.getenv("SECURE_COOKIES", "0") == "1"
    command.upgrade(Config("alembic.ini"), "head")
    with Session(engine) as db:
        populate(db)
        db.commit()
    listener = asyncio.create_task(live.listen())
    task = asyncio.create_task(background_tasks())
    try:
        yield
    finally:
        listener.cancel()
        with suppress(asyncio.CancelledError):
            await listener
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="NetoMeters API", version="1.0.0", lifespan=lifespan)
for module in (auth, companies, gas_queries, live, meters, alerts, analytics):
    app.include_router(module.router)


@app.middleware("http")
async def private_responses(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.cookies.get("nm_access"):
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Origen no autorizado"}, status_code=403)
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def request_invalid(request, exc):
    if request.url.path == "/api/telemetry":
        logger.warning("Formato de telemetría inválido desde %s", request.client.host if request.client else "desconocido")
        await asyncio.to_thread(meters.audit_invalid_payload, exc.body, request.headers.get("Authorization", ""))
    return JSONResponse({"detail": [{"loc": error["loc"], "msg": error["msg"]} for error in exc.errors()]},
                        status_code=422)


@app.get("/health", tags=["health"])
def health():
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return {"status": "ok"}
