"""Offline test. Run against a temporary SQLite database only."""
import os
import tempfile
from pathlib import Path
import struct
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as tmp:
    os.environ["DATABASE_URL"] = "sqlite:///" + tmp + "/activity.db"
    os.environ["STATE_DIR"] = tmp
    from infra.db import Base, Company, CompanyService, MeterConfiguration, Session, Meter, Reading, engine
    import zymsg as z
    Base.metadata.create_all(engine)
    code = "20260618000002"
    with Session(engine) as db:
        from modules.catalog import populate
        populate(db)
        db.commit()
        c = Company(name="Test", contact="test")
        db.add(c)
        db.flush()
        m = Meter(company_id=c.id, service="gas", name="Test", code=code, location="Test", installed_on="2026-01-01")
        db.add_all([m, CompanyService(company_id=c.id, service="gas")])
        db.flush()
        routes = {code:m.id}
        db.add(MeterConfiguration(meter_id=m.id))
        db.commit()
    peers = {}
    def send(frame, port=1234):
        return z.process(z.HEADER+frame,"127.0.0.1",routes,peer=("127.0.0.1",port),peers=peers)
    def state():
        with Session(engine) as db:
            m = db.get(Meter,routes[code])
            return m.last_report_at, m.last_seen, m.gas_status, m.gas_alarm, db.query(Reading).count()
    report = bytes([2])+code.encode()+struct.pack("<IIBBHbbB",70,65,1,16,355,-66,0,0)
    assert send(bytes([9,0,0]))=="unidentified"
    assert send(report)=="baseline"
    initial=state()
    assert send(report)=="unchanged"
    repeated=state()
    assert repeated[0]>initial[0] and repeated[0]==repeated[1]
    assert send(bytes([9,0,0]),9999)=="unidentified"
    assert send(bytes([9,0,0]))=="status"
    assert send(bytes([10,2,0]))=="alarm"
    final=state()
    assert final[0]==repeated[0] and final[1]>final[0] and final[2:]==(0,2,1)
    assert send(bytes([1,12,1]))=="unsupported"
    assert state()==final
    print("Activity checks OK")

    from infra.db import User
    from modules.gas_queries import enqueue, Query, dispatch, receive_reply, status
    import socket
    mid = routes[code]
    os.environ["ZYMSG_ROUTES"] = code+"="+mid
    pending = {}
    with Session(engine) as db, socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as client, socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as server:
        user=User(company_id=db.get(Meter,mid).company_id,role="admin",email="admin@example.test",password="disabled",name="Test")
        db.add(user)
        db.commit()
        client.bind(("127.0.0.1",0))
        client.settimeout(2)
        peer=client.getsockname()
        for kind,payload in [("report",report[:-1]),("purchase",bytes([12,65,0,0,0])),("policy",bytes([8,3,7])),
                             ("period",bytes([6,160,5])), ("firmware", bytes([11,4,0,3])),
                             ("window",bytes([7,1,12])), ("clock",bytes([14,26,12,16,5,6,7])),
                             ("pulse",bytes([15,10,0,0,0]))]:
            enqueue(mid,Query(kind=kind),user,db)
            db.commit()
            dispatch(server,peer,code,mid,pending)
            packet=client.recv(64)
            assert packet[0] == payload[0]
            assert len(packet)==2 and packet[0]==payload[0] and packet[1]>0
            reply=payload+packet[1:]
            assert not receive_reply(reply,("127.0.0.1",1),pending)
            assert not receive_reply(payload+bytes([0]),peer,pending)
            assert receive_reply(reply,peer,pending)
            assert not receive_reply(reply,peer,pending)
            assert status(mid,user,db)["query"]["status"]=="answered"
            db.commit()
        assert state()[-1]==1
        log=status(mid,user,db)
        assert len(log["history"]) == 7
        assert log["query"]["result"]["unit_volume"] == 10
        assert log["history"][0]["result"]["device_time"] == "2026-12-16 05:06:07"
        assert log["history"][2]["result"]["firmware"] == "4.0.3"
        assert log["history"][3]["result"]["period_min"] == 1440
        print("8 UDP queries and history OK")

        from modules.gas_credit import Credit, create_credit, cancel, credits, on_report
        from uuid import uuid4
        from unittest.mock import Mock
        from fastapi import HTTPException
        os.environ["GAS_BENCH_ORIGINS"]=code+"=127.0.0.1"
        def request():
            return Credit(request_id=uuid4(),code=code,amount=500,purchase=65,confirmed=True)
        sock=Mock()
        data={"purchase_l":65}
        def apply(value):
            return on_report(sock,peer,code,mid,{"purchase_l":value},pending)
        req=request()
        row=create_credit(mid,req,user,db)
        cancel(mid,row["id"],user,db)
        assert not apply(65)
        create_credit(mid,request(),user,db)
        assert not apply(67)
        db.expire_all()
        req=request()
        first=create_credit(mid,req,user,db)
        assert create_credit(mid,req,user,db)==first
        try:
            create_credit(mid,request(),user,db)
            raise AssertionError("duplicate")
        except HTTPException as exc:
            assert exc.status_code==409
        db.rollback()
        assert not on_report(sock,("127.0.0.2",1),code,mid,data,pending)
        assert apply(65)
        assert not apply(65)
        assert not apply(565)
        db.expire_all()
        assert credits(mid,user,db)["rows"][0]["state"]=="confirmed"
        assert status(mid,user,db)["query"]["kind"]=="pulse"
        sock.sendto.assert_called_once()
        assert sock.sendto.call_args.args[0][:5]==bytes.fromhex("0c f4 01 00 00")
        print("Credit checks OK")
