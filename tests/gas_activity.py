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
        from datetime import timedelta
        from infra.db import GasQuery, now
        # Age all requests equally so the latest credit stays last.
        for item in db.query(GasQuery).filter_by(kind="credit"):
            item.created_at -= timedelta(days=2)
        db.commit()
        first=credits(mid,user,db)["rows"][0]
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

        from datetime import timedelta
        from infra.db import GasQuery, now
        from modules.alerts import monitor
        from modules.companies import fleet, assign, Assignment
        from modules.gas_queries import cancel_query
        os.environ["FLEET_COMPANY_ID"] = user.company_id
        other = Company(name="Test", contact="test")
        db.add(other)
        db.flush()
        member = User(company_id=other.id, role="admin", email="other@example.test", name="Other", password="disabled")
        db.add_all([member, CompanyService(company_id=other.id, service="gas")])
        db.commit()
        assert len(fleet(user,db)["meters"]) == 1
        def denied(fn, status_code):
            try:
                fn()
            except HTTPException as exc:
                assert exc.status_code == status_code
                db.rollback()
            else:
                raise AssertionError("expected rejection")
        denied(lambda: fleet(member,db),403)
        m = db.get(Meter,mid)
        for hours,expected in [(27,"disconnected"),(25,"active")]:
            stamp = now()-timedelta(hours=hours)
            m.last_seen = stamp
            db.commit()
            monitor()
            db.expire_all()
            assert m.status == expected and m.last_seen.replace(tzinfo=stamp.tzinfo)==stamp
        body = Assignment(previous_company=user.company_id,previous_user=None,company_id=other.id,assignee_id=member.id)
        denied(lambda: assign(mid,body.model_copy(update={"assignee_id":user.id}),user,db),422)
        a=enqueue(mid,Query(kind="period"),user,db)
        db.get(GasQuery,a["id"]).created_at=now()-timedelta(days=3)
        db.commit()
        b=enqueue(mid,Query(kind="clock"),user,db)
        assert [v["kind"] for v in status(mid,user,db)["pending"]]==["period","clock"]
        denied(lambda:assign(mid,body,user,db),409)
        dispatch(server,peer,code,mid,pending)
        assert client.recv(64)==bytes([6,a["fid"]])
        assert receive_reply(bytes([6,160,5,a["fid"]]),peer,pending)
        db.expire_all()
        cancel_query(mid,b["id"],user,db)
        assign(mid,body,user,db)
        assert m.company_id==other.id and m.assignee_id==member.id
        assert len(fleet(user,db)["meters"])==1
        print("Fleet, daily contact and durable queue OK")

        from modules.companies import discoveries, register_discovery, Registration
        captured=bytes.fromhex("88670402752060b00232303236303631383030303030315a0000001e00000001106c01c20000")
        for _ in range(2):
            assert z.process(captured,"127.0.0.1",routes)=="discovered"
        denied(lambda:discoveries(member,db),403)
        item,=discoveries(user,db)
        assert item["code"]=="20260618000001" and item["total"]==90
        registration=Registration(name="Test", location="Lab",company_id=user.company_id,source=item["source"])
        new=register_discovery(item["code"],registration,user,db)
        assert discoveries(user,db)==[]
        denied(lambda:register_discovery(item["code"],registration,user,db),409)
        assert z.process(captured,"127.0.0.1",{})=="unchanged"
        assert z.process(captured,"127.0.0.2",{})=="denied"
        assert status(new["id"],user,db)["linked"]
        print("Discovery, registration and routing OK")

        from modules.gas_credit import Valve, create_valve, Approval, approve
        second = item["code"]
        device = new["id"]
        isolated = second+"=127.0.0.1"
        os.environ["GAS_BENCH_ORIGINS"] = isolated
        def valve_cmd(action):
            return Valve(request_id=uuid4(),code=second,action=action,confirmed=True)
        def check_report(purchase, sta, alarm=0):
            frame=captured[:27]+struct.pack("<IBB",purchase,sta,alarm)+captured[33:]
            assert z.process(frame,peer[0],{}) in ("recorded","unchanged")
            db.expire_all()
            return on_report(server,peer,second,device,z.decode(frame)[1],pending)
        denied(lambda:create_valve(device,valve_cmd("open"),user,db),409)
        order=Credit(request_id=uuid4(),code=second,amount=100,purchase=30,confirmed=True)
        create_credit(device,order,user,db)
        assert check_report(30,1,16)
        assert client.recv(64)[:5]==bytes.fromhex("0c64000000")
        assert not check_report(130,1)
        assert credits(device,user,db)["rows"][0]["state"]=="confirmed"
        cmd=valve_cmd("open")
        first=create_valve(device,cmd,user,db)
        assert create_valve(device,cmd,user,db)==first
        assert not status(device,user,db)["query"]
        denied(lambda:create_valve(device,valve_cmd("open"),user,db),409)
        assert not check_report(130,1,4)
        assert credits(device,user,db)["rows"][0]["state"]=="changed"
        assert not check_report(130,1)
        cmd=create_valve(device,valve_cmd("open"),user,db)
        assert check_report(130,1)
        assert client.recv(64)[:2]==bytes.fromhex("0455")
        assert not check_report(130,1)
        assert not check_report(130,0)
        assert credits(device,user,db)["rows"][0]["state"]=="confirmed"
        os.environ["GAS_BENCH_ORIGINS"]=""
        os.environ["GAS_SERVICE_ORIGINS"]=isolated
        cmd=create_valve(device,valve_cmd("close"),user,db)
        proof=Approval(code=second,onsite=True)
        denied(lambda:approve(device,cmd["id"],proof,user,db),403)
        denied(lambda:approve(device,cmd["id"],proof,member,db),404)
        assert not check_report(130,0)
        supervisor=User(company_id=user.company_id,role="admin",email="supervisor@example.test",password="disabled",name="Supervisor")
        db.add(supervisor)
        db.commit()
        approve(device,cmd["id"],proof,supervisor,db)
        q=db.get(GasQuery,cmd["id"])
        q.result=dict(q.result,until=1)
        db.commit()
        assert not check_report(130,0)
        approve(device,cmd["id"],proof,supervisor,db)
        assert check_report(130,0)
        close_packet=client.recv(64)
        assert close_packet[:2]==bytes.fromhex("0499")
        short_peers={second:((peer,captured[:8]),z.monotonic())}
        def short_status(fid, status=1):
            return z.process(captured[:8]+bytes([9,status,fid]),peer[0],{},peer=peer,peers=short_peers)
        assert short_status(close_packet[-1]%255+1)=="unmatched status"
        db.expire_all()
        assert credits(device,user,db)["rows"][0]["state"]=="attempted"
        assert short_status(0)=="status"
        db.expire_all()
        closed=credits(device,user,db)["rows"][0]
        assert closed["state"]=="confirmed" and closed["observed"]==1 and closed["received"]
        assert short_status(close_packet[-1],0)=="unmatched status"
        db.expire_all()
        assert credits(device,user,db)["valve"]==1
        assert not check_report(130,1)
        assert credits(device,user,db)["rows"][0]["state"]=="confirmed"
        print("Physical queue, valve interlocks, two admins and one-shot UDP OK")
