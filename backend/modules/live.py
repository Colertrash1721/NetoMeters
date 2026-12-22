import asyncio
import logging
from collections import defaultdict
from time import monotonic

import psycopg
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from infra.db import Session, engine
from modules.auth import current_user, require

router = APIRouter()
subscribers = defaultdict(set)
connected = asyncio.Event()


async def listen():
    if engine.dialect.name != "postgresql":
        return
    dsn = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
    while True:
        try:
            async with await psycopg.AsyncConnection.connect(dsn, autocommit=True, connect_timeout=5,
                    keepalives_idle=20, keepalives_interval=5, keepalives_count=3) as conn:
                await conn.execute("LISTEN nm_change")
                await conn.execute("LISTEN nm_gas_log")
                connected.set()
                async for notice in conn.notifies():
                    if notice.channel == "nm_gas_log":
                        logging.getLogger("uvicorn.error").info("GAS UDP %s", notice.payload)
                        continue
                    for event in subscribers.get(notice.payload, ()):
                        event.set()
        except Exception:
            logging.exception("Error en escucha de cambios")
        finally:
            connected.clear()
            for group in subscribers.values():
                for event in group:
                    event.set()
        await asyncio.sleep(2)


def identity(request):
    with Session(engine) as db:
        user = current_user(request, db, None, request.cookies.get("nm_access"))
        require(db, user, "read")
        return user.company_id


@router.get("/api/live")
async def live(request: Request):
    company = await asyncio.to_thread(identity, request)
    if not connected.is_set():
        raise HTTPException(503, "Reconectando")

    async def events():
        signal = asyncio.Event()
        subscribers[company].add(signal)
        try:
            check = monotonic() + 15
            yield "data: ready\n\n"
            while connected.is_set():
                try:
                    await asyncio.wait_for(signal.wait(), max(0.01, check - monotonic()))
                except asyncio.TimeoutError:
                    pass
                if not connected.is_set():
                    return
                if monotonic() >= check:
                    try:
                        if await asyncio.to_thread(identity, request) != company:
                            return
                    except HTTPException:
                        return
                    check = monotonic() + 15
                    yield ": heartbeat\n\n"
                if signal.is_set():
                    signal.clear()
                    yield "data: update\n\n"
        finally:
            subscribers[company].discard(signal)
            if not subscribers[company]:
                del subscribers[company]

    return StreamingResponse(events(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
