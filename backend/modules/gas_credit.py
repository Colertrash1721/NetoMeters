"""One-shot gas credits and valve operations on explicitly authorized meters."""
import os
import secrets
import struct
from uuid import UUID
from datetime import timedelta
from typing import Literal
from fastapi import HTTPException
from pydantic import Field, StrictBool
from sqlalchemy import select
from infra.db import GasQuery, Reading, Meter, Company, CompanyService, User, Session, engine, now, aware
from modules.auth import Actor, DB, Input
from modules.catalog import audit
from modules.gas_queries import router, allowed


class Credit(Input):
    request_id: UUID
    code: str
    amount: int = Field(strict=True, ge=1, le=2147483647)
    purchase: int = Field(strict=True, ge=0, le=4294967295)
    confirmed: StrictBool


class Valve(Input):
    request_id: UUID
    code: str
    action: Literal["open","close"]
    confirmed: StrictBool


class Approval(Input):
    code: str
    onsite: StrictBool


WRITES = ("credit", "valve")


def authorization(code):
    matches = [(mode, host) for mode in ("SERVICE", "BENCH")
               for entry in os.getenv(f"GAS_{mode}_ORIGINS", "").split()
               for key, _, host in [entry.partition("=")] if key == code and host]
    return matches[0] if len(matches) == 1 else (None, None)


def can_open(data):
    return (data.get("status", -1) & 7 == 1 and data.get("alarm") == 0
            and data.get("purchase_l",0) > data.get("total_l",0))


def history(db, mid, limit=1):
    return db.scalars(select(GasQuery).where(GasQuery.meter_id==mid, GasQuery.kind.in_(WRITES))
                      .order_by(GasQuery.created_at.desc()).limit(limit)).all()


def view(q):
    data = dict(q.result, id=q.id, created=q.created_at,kind=q.kind,sent=q.sent_at,received=q.received_at)
    return data


def baseline(db, mid):
    return db.scalar(select(Reading.details).where(Reading.meter_id==mid,
        Reading.measurement_type=="consumption", Reading.details["protocol"].as_string()=="ZYMSG")
        .order_by(Reading.id.desc()).limit(1)) or {}


@router.get("/{mid}/gas-credit")
def credits(mid: str, user: Actor, db: DB):
    m,linked=allowed(db,user,mid)
    data=baseline(db,mid)
    mode,host=authorization(m.code)
    rows=history(db,mid,10)
    return dict(enabled=bool(linked and host),mode=mode,can_approve=bool(rows and rows[0].user_id!=user.id),
                valve=None if m.gas_status is None else m.gas_status & 3,
                can_open=can_open(dict(data,status=m.gas_status or 0,alarm=m.gas_alarm)),purchase=data.get("purchase_l"),
                total=data.get("total_l"),rows=[view(q) for q in rows])


@router.post("/{mid}/gas-credit",status_code=202)
def create_credit(mid: str, body: Credit, user: Actor, db: DB):
    return enqueue(mid,body,user,db)


@router.post("/{mid}/gas-valve",status_code=202)
def create_valve(mid: str, body: Valve, user: Actor, db: DB):
    return enqueue(mid,body,user,db)


def enqueue(mid,body,user,db):
    m,linked=allowed(db,user,mid)
    mode,host=authorization(m.code)
    if not body.confirmed or body.code!=m.code or not linked or not host:
        raise HTTPException(409,"Equipo, origen o confirmación no válidos")
    credit=isinstance(body,Credit)
    kind="credit" if credit else "valve"
    args=body.model_dump(exclude={"request_id","confirmed"})
    old=db.get(GasQuery,str(body.request_id))
    if old:
        if (old.kind==kind and old.meter_id==mid and old.user_id==user.id
                and all(old.result.get(k)==v for k,v in args.items())):
            return view(old)
        raise HTTPException(409,"Identificador utilizado")
    last=history(db,mid)
    if last and last[0].result["state"] in ("waiting","attempted","review"):
        raise HTTPException(409,"Hay una operación física pendiente de verificación")
    data=baseline(db,mid)
    if not data:
        raise HTTPException(409,"Falta el reporte inicial")
    if credit:
        target=body.purchase+body.amount
        if target>4294967295 or data["purchase_l"]!=body.purchase:
            raise HTTPException(409,"Revisa el volumen comprado y la cantidad")
    else:
        target=0 if body.action=="open" else 1
        if m.gas_status is None or m.gas_status & 3 == target:
            raise HTTPException(409,"Estado desconocido o ya alcanzado")
        if target==0 and not can_open(dict(data,status=m.gas_status,alarm=m.gas_alarm)):
            raise HTTPException(409,"Apertura bloqueada por saldo, estado o alarma")
    q=GasQuery(id=str(body.request_id),meter_id=mid,user_id=user.id,kind=kind,
        fid=secrets.randbelow(255)+1,result=dict(args,state="waiting",mode=mode,origin=host,target=target))
    db.add(q)
    audit(db,f"gas.{kind}.request",user,q.id)
    db.commit()
    return view(q)


@router.post("/{mid}/gas-credit/{qid}/approve")
def approve(mid: str,qid: str,body: Approval,user: Actor,db: DB):
    m,linked=allowed(db,user,mid)
    q=db.get(GasQuery,qid)
    if (not linked or not body.onsite or body.code!=m.code or not q or q.meter_id!=mid
            or q.kind not in WRITES or q.result["state"]!="waiting" or q.user_id==user.id
            or q.result.get("mode")!="SERVICE" or authorization(m.code)!=("SERVICE",q.result["origin"])):
        raise HTTPException(403,"Se requiere otro administrador y verificación presencial")
    q.result=dict(q.result,approver=user.id,until=(now()+timedelta(minutes=5)).timestamp())
    audit(db,f"gas.{q.kind}.approve",user,q.id)
    db.commit()
    return view(q)


@router.post("/{mid}/gas-credit/{qid}/cancel")
def cancel(mid: str,qid: str,user: Actor,db: DB):
    allowed(db,user,mid)
    q=db.get(GasQuery,qid)
    if not q or q.kind not in WRITES or q.meter_id!=mid or view(q)["state"]!="waiting":
        raise HTTPException(409,"Ya no se puede cancelar")
    q.result=dict(q.result,state="cancelled")
    audit(db,f"gas.{q.kind}.cancel",user,q.id)
    db.commit()
    return view(q)


def observe_valve(db, meter, host, stamp, fid=0):
    """Record only an observed position, never send or retry from a status packet."""
    rows = history(db, meter.id)
    if not rows or rows[0].kind != "valve":
        return False
    q = rows[0]
    r = q.result
    if (r["state"] not in ("attempted", "review") or not q.sent_at
            or aware(stamp) <= aware(q.sent_at) or r["code"] != meter.code
            or r["origin"] != host or (fid and fid != q.fid)):
        return False
    observed = meter.gas_status & 3
    if r.get("observed") != observed:
        state = "confirmed" if observed == r["target"] else "review"
        q.result = dict(r, state=state, observed=observed)
        q.received_at = stamp
        audit(db, "gas.valve."+state, target=q.id, company_id=meter.company_id)
    return True


def on_report(sock,peer,code,mid,data,pending):
    mode,host=authorization(code)
    if peer[0]!=host:
        return False
    with Session(engine) as db:
        m=db.get(Meter,mid,with_for_update=True)
        rows=history(db,mid)
        if not rows or not m or m.deleted or m.code!=code or m.service!="gas":
            return False
        q=rows[0]
        credit=q.kind=="credit"
        r=q.result
        state=view(q)["state"]
        if r["code"]!=code:
            return False
        if state in ("attempted","review"):
            observed=data["purchase_l"] if credit else data["status"] & 3
            status="confirmed" if observed==r["target"] else "review"
            if r.get("observed")!=observed:
                q.result=dict(r,state=status,observed=observed)
                q.received_at=now()
                audit(db,f"gas.{q.kind}."+status,target=q.id,company_id=m.company_id)
                db.commit()
            return False
        if state!="waiting":
            return False
        actor=db.get(User,q.user_id)
        if (not actor or actor.company_id!=m.company_id or not actor.active or actor.role!="admin"
            or not db.get(Company,m.company_id).active or not db.get(CompanyService,(m.company_id,"gas"))
            or m.status=="inactive" or (r.get("mode","BENCH"),r.get("origin",host))!=(mode,host)
            or (credit and data["purchase_l"]!=r["purchase"])
            or (not credit and (data["status"] & 3 == r["target"] or (r["target"]==0 and not can_open(data))))
            or (credit and mode=="SERVICE" and (data["alarm"] & ~16 or data["status"] & 7 not in (0,1)))):
            q.result=dict(r,state="changed")
            audit(db,f"gas.{q.kind}.changed",target=q.id,company_id=m.company_id)
            db.commit()
            return False
        if mode=="SERVICE":
            if r.get("until",0)<=now().timestamp():
                return False
            approver=db.get(User,r["approver"])
            if (not approver or approver.id==actor.id or approver.company_id!=m.company_id
                    or not approver.active or approver.role!="admin"):
                return False
        frame=(struct.pack("<BiB",12,r["amount"],q.fid) if credit
               else bytes([4,0x55 if r["target"]==0 else 0x99,q.fid]))
        q.sent_at=now()
        q.result=dict(r,state="attempted")
        audit(db,f"gas.{q.kind}.attempt",actor,q.id)
        # Persist before I/O. A crash or missing reply must never trigger a retry.
        db.commit()
    pending.pop(mid,None)
    sock.sendto(frame,peer)
    return True
