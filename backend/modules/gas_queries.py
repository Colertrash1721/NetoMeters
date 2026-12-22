"""Read-only ZYMSG queries. No user-supplied addresses, arguments or raw commands."""
import os
import secrets
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException
from sqlalchemy import select
from infra.db import GasDiscovery, GasQuery, Meter, Session, engine, now, aware, Company, CompanyService, User
from modules.auth import Actor, DB, Input, require
from modules.catalog import audit
from modules.meters import owned_meter, mark_contact

router = APIRouter(prefix="/api/meters", tags=["gas"])
OP = {"report": 2, "purchase": 12, "policy": 8, "period": 6, "window": 7, "firmware": 11, "clock": 14, "pulse": 15}


def state(q):
    if q.received_at:
        return "answered"
    if q.sent_at:
        return "sent" if now() - aware(q.sent_at) < timedelta(seconds=20) else "timeout"
    return (q.result or {}).get("state", "waiting")


def latest(db, mid):
    return db.scalar(select(GasQuery).where(GasQuery.meter_id == mid, GasQuery.kind.in_(tuple(OP)))
                     .order_by(GasQuery.created_at.desc()).limit(1))


def describe(q):
    if q:
        return dict(id=q.id, fid=q.fid, kind=q.kind, status=state(q), requested=q.created_at,
                    sent=q.sent_at, received=q.received_at, result=q.result)


def allowed(db, user, mid):
    require(db, user, "manage")
    m = owned_meter(db, user, mid, lock=True)
    routes = dict(x.split("=") for x in os.getenv("ZYMSG_ROUTES", "").split())
    if m.service != "gas" or m.status == "inactive" or not db.get(CompanyService,(m.company_id,"gas")):
        raise HTTPException(409, "Gas o equipo inactivo")
    item = db.get(GasDiscovery, m.code)
    return m, routes.get(m.code, item.meter_id if item else None) == mid


class Query(Input):
    kind: Literal["report", "purchase", "policy", "period", "window", "firmware", "clock", "pulse"]


@router.get("/{mid}/gas-query")
def status(mid: str, user: Actor, db: DB):
    _, linked = allowed(db,user,mid)
    rows = db.scalars(select(GasQuery).where(GasQuery.meter_id == mid, GasQuery.kind.in_(tuple(OP)))
                      .order_by(GasQuery.created_at.desc()).limit(10)).all()
    return {"pending": [describe(q) for q in queue(db, mid) if state(q) == "waiting"], "linked": linked, "query": describe(rows[0]) if rows else None,
            "history": [describe(row) for row in rows[1:]]}


@router.post("/{mid}/gas-query", status_code=202)
def enqueue(mid: str, body: Query, user: Actor, db: DB):
    m, linked = allowed(db,user,mid)
    if not linked:
        raise HTTPException(409, "Sin ruta ZYMSG")
    old = latest(db, mid)
    if any(q.kind == body.kind and state(q) in ("waiting","sent") for q in queue(db, mid)):
        raise HTTPException(409, "Esta consulta ya está pendiente")
    fid = old.fid % 255 + 1 if old else secrets.randbelow(255)+1
    q = GasQuery(meter_id=mid, user_id=user.id, kind=body.kind, fid=fid)
    db.add(q)
    audit(db,"gas.query."+body.kind,user,mid)
    db.commit()
    return describe(q)


def queue(db, mid):
    return db.scalars(select(GasQuery).where(GasQuery.meter_id == mid,
        GasQuery.kind.in_(tuple(OP)), GasQuery.received_at.is_(None))
        .order_by(GasQuery.created_at, GasQuery.id)).all()


def dispatch(sock, peer, code, mid, pending):
    with Session(engine) as db:
        meter = db.get(Meter,mid,with_for_update=True)
        rows = queue(db, mid)
        if not meter or any(state(row) == "sent" for row in rows):
            return
        q = next((row for row in rows if state(row) == "waiting"), None)
        if not q:
            return
        actor = db.get(User,q.user_id)
        if (not actor or not actor.active or actor.role != "admin" or actor.company_id != meter.company_id
                or meter.service != "gas" or meter.code != code or meter.deleted or meter.status == "inactive"
                or not db.get(Company,meter.company_id).active or not db.get(CompanyService,(meter.company_id,"gas"))):
            q.result = {"state": "cancelled"}
            db.commit()
            return
        frame = bytes([OP[q.kind],q.fid])
        query_id = q.id
        q.sent_at = now()
        db.commit()
    # One attempt from the listening socket to the sender of this validated report.
    sock.sendto(frame,peer)
    pending[mid] = (peer, query_id, frame)


def receive_reply(frame, peer, pending, event=None):
    matches = [(mid, item) for mid,item in pending.items() if item[0]==peer and
               len(frame)>1 and frame[0]==item[2][0] and frame[-1]==item[2][1]]
    if len(matches)!=1:
        return False
    mid, (_,qid,request) = matches[0]
    with Session(engine) as db:
        m=db.get(Meter,mid,with_for_update=True)
        q=db.get(GasQuery,qid)
        if not q or state(q)!="sent" or not m or m.deleted or m.status=="inactive" or m.service!="gas":
            return False
        if not db.get(Company,m.company_id).active or not db.get(CompanyService,(m.company_id,"gas")):
            return False
        # TestGas ZYMSG fixed-length replies, correlated by endpoint, FID and command.
        arg = frame[1:-1]
        if request[0] == 6 and len(arg) == 2:
            result = {"period_min": int.from_bytes(arg, "little")}
        elif request[0] == 7 and len(arg) in (2, 8) and max(arg[:2]) <= 23:
            result = {"start_hour": arg[0], "end_hour": arg[1]}
        elif request[0] == 11 and len(arg) == 3:
            result = {"firmware": ".".join(map(str, arg))}
        elif request[0] == 14 and len(arg) == 6:
            try:
                result = {"device_time": datetime(2000 + arg[0], *arg[1:]).isoformat(" ")}
            except ValueError:
                return False
        elif request[0] == 15 and len(arg) == 4:
            result = {"unit_volume": int.from_bytes(arg, "little")}
        elif request[0]==12 and len(frame)==6:
            result={"purchase_l":int.from_bytes(frame[1:5],"little")}
        elif request[0]==8 and len(frame)==4:
            result={"open_mask":frame[1],"close_mask":frame[2]}
        elif request[0]==2 and len(frame) in (30,38) and frame[1:15]==m.code.encode():
            result={"total_l":int.from_bytes(frame[15:19],"little"),
                    "purchase_l":int.from_bytes(frame[19:23],"little"),
                    "status":frame[23],"alarm":frame[24],
                    "battery_v":int.from_bytes(frame[25:27],"little")/100,
                    "rssi":int.from_bytes(frame[27:28],"little",signed=True),
                    "snr":int.from_bytes(frame[28:29],"little",signed=True)}
            m.gas_status, m.gas_alarm = frame[23], frame[24]
            from modules.gas_credit import observe_valve
            observe_valve(db, m, peer[0], now())
        else:
            return False
        q.received_at=now()
        q.result=result
        mark_contact(db,m,report=False)
        db.commit()
        if event is not None:
            event.update(meter=m.code, reply=result)
    del pending[mid]
    return True


@router.post("/{mid}/gas-query/{qid}/cancel")
def cancel_query(mid: str, qid: str, user: Actor, db: DB):
    allowed(db, user, mid)
    q = db.get(GasQuery, qid)
    if not q or q.meter_id != mid or q.kind not in OP or state(q) != "waiting":
        raise HTTPException(409, "La consulta ya no está en cola")
    q.result = {"state": "cancelled"}
    audit(db, "gas.query.cancel", user, q.id)
    db.commit()
    return describe(q)
