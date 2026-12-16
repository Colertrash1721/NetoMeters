"""One-shot gas credits for explicitly configured isolated meters."""
import os
import secrets
import struct
from datetime import timedelta
from uuid import UUID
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


def origin(code):
    return dict(pair.split("=") for pair in os.getenv("GAS_BENCH_ORIGINS","").split()).get(code)


def history(db, mid, limit=1):
    return db.scalars(select(GasQuery).where(GasQuery.meter_id==mid, GasQuery.kind=="credit")
                      .order_by(GasQuery.created_at.desc()).limit(limit)).all()


def view(q):
    data = dict(q.result, id=q.id, created=q.created_at)
    if data["state"]=="waiting" and now()-aware(q.created_at)>=timedelta(minutes=15):
        data["state"]="expired"
    return data


def baseline(db, mid):
    return db.scalar(select(Reading.details).where(Reading.meter_id==mid,
        Reading.measurement_type=="consumption", Reading.details["protocol"].as_string()=="ZYMSG")
        .order_by(Reading.id.desc()).limit(1)) or {}


@router.get("/{mid}/gas-credit")
def credits(mid: str, user: Actor, db: DB):
    m,linked=allowed(db,user,mid)
    data=baseline(db,mid)
    return dict(enabled=bool(linked and origin(m.code)),purchase=data.get("purchase_l"),
                total=data.get("total_l"),rows=[view(q) for q in history(db,mid,10)])


@router.post("/{mid}/gas-credit",status_code=202)
def create_credit(mid: str, body: Credit, user: Actor, db: DB):
    m,linked=allowed(db,user,mid)
    if not body.confirmed or body.code!=m.code or not linked or not origin(m.code):
        raise HTTPException(409,"Equipo o confirmación no válidos")
    old=db.get(GasQuery,str(body.request_id))
    if old:
        if (old.kind=="credit" and old.meter_id==mid and old.user_id==user.id and
            old.result["amount"]==body.amount and old.result["purchase"]==body.purchase):
            return view(old)
        raise HTTPException(409,"Identificador utilizado")
    last=history(db,mid)
    if last and view(last[0])["state"] in ("waiting","attempted","review"):
        raise HTTPException(409,"Hay una recarga pendiente de verificación")
    target=body.purchase+body.amount
    if target>4294967295 or baseline(db,mid).get("purchase_l")!=body.purchase:
        raise HTTPException(409,"Revisa el volumen comprado y la cantidad")
    q=GasQuery(id=str(body.request_id),meter_id=mid,user_id=user.id,kind="credit",
        fid=secrets.randbelow(255)+1,result=dict(state="waiting",code=m.code,amount=body.amount,
        purchase=body.purchase,target=target))
    db.add(q)
    audit(db,"gas.credit.request",user,q.id)
    db.commit()
    return view(q)


@router.post("/{mid}/gas-credit/{qid}/cancel")
def cancel(mid: str,qid: str,user: Actor,db: DB):
    allowed(db,user,mid)
    q=db.get(GasQuery,qid)
    if not q or q.kind!="credit" or q.meter_id!=mid or view(q)["state"]!="waiting":
        raise HTTPException(409,"Ya no se puede cancelar")
    q.result=dict(q.result,state="cancelled")
    audit(db,"gas.credit.cancel",user,q.id)
    db.commit()
    return view(q)


def on_report(sock,peer,code,mid,data,pending):
    if peer[0]!=origin(code):
        return False
    with Session(engine) as db:
        m=db.get(Meter,mid,with_for_update=True)
        rows=history(db,mid)
        if not rows or not m or m.deleted or m.code!=code or m.service!="gas":
            return False
        q=rows[0]
        r=q.result
        state=view(q)["state"]
        if r["code"]!=code:
            return False
        if state in ("attempted","review"):
            observed=data["purchase_l"]
            status="confirmed" if observed==r["target"] else "review"
            if r.get("observed")!=observed:
                q.result=dict(r,state=status,observed=observed)
                q.received_at=now()
                audit(db,"gas.credit."+status,target=q.id,company_id=m.company_id)
                db.commit()
            return False
        if state!="waiting":
            return False
        actor=db.get(User,q.user_id)
        if (not actor or actor.company_id!=m.company_id or not actor.active or actor.role!="admin"
            or not db.get(Company,m.company_id).active or not db.get(CompanyService,(m.company_id,"gas"))
            or m.status=="inactive" or data["purchase_l"]!=r["purchase"]):
            q.result=dict(r,state="changed")
            audit(db,"gas.credit.changed",target=q.id,company_id=m.company_id)
            db.commit()
            return False
        frame=struct.pack("<BiB",12,r["amount"],q.fid)
        q.sent_at=now()
        q.result=dict(r,state="attempted")
        audit(db,"gas.credit.attempt",actor,q.id)
        # Persist before I/O. A crash or missing reply must never trigger a retry.
        db.commit()
    pending.pop(mid,None)
    sock.sendto(frame,peer)
    return True
