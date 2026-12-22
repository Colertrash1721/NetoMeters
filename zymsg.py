"""ZYMSG V4.0.2 periodic gas reports. Read-only queries on fresh reports."""
import logging
import os
import socket
from time import monotonic
import struct
from ipaddress import ip_address, ip_network
from sqlalchemy import select, text
from zoneinfo import ZoneInfo
import json
from infra.db import GasDiscovery, Session, engine, now, Meter, Reading, Company, CompanyService, MeterConfiguration
from modules.meters import Measurement, ingest, mark_contact

log = logging.getLogger("zymsg")


def decode(packet):
    # Observed transport header before the standard PAFDS frame.
    if len(packet) in (38, 46) and has_header(packet):
        packet = packet[8:]
    if len(packet) not in (30, 38) or packet[0] != 2 or packet[-1] != 0:
        raise ValueError("unsupported frame")
    raw = packet[1:15]
    if raw.isdigit():
        code = raw.decode("ascii")
    elif max(raw) <= 9:
        code = "".join(map(str, raw))
    else:
        code = str(int.from_bytes(raw, "little"))
    if len(code) != 14:
        raise ValueError("invalid address")
    total, purchase, status, alarm, battery, rssi, snr = struct.unpack_from("<IIBBHbb", packet, 15)
    return code, dict(protocol="ZYMSG", total_l=total, purchase_l=purchase,
                      status=status, alarm=alarm, battery_v=battery/100, rssi=rssi, snr=snr)


HEADER = bytes.fromhex("88670402624060b0")


def has_header(packet):
    # Bytes 4 and 5 differ between Wi-Fi modules.
    return packet.startswith(HEADER[:4]) and packet[6:8] == HEADER[6:8]


def process(packet, host, routes, *, peer=None, peers=None, event=None):
    # Status/alarm frames have no meter code. Bind only to a recent full report
    # from the same endpoint and transport header, never to an IP alone.
    key = (peer, packet[:8])
    short = len(packet) == 11 and has_header(packet)
    if short:
        if packet[8] not in (9, 10) or (packet[8] == 10 and packet[-1] != 0):
            return "unsupported"
        matches = [name for name, (endpoint, stamp) in (peers or {}).items()
                   if endpoint == key and monotonic() - stamp <= 900]
        if len(matches) != 1:
            return "unidentified"
        code = matches[0]
    else:
        code, data = decode(packet)
    if event is not None:
        event["meter"] = code
        if short:
            event["status" if packet[8] == 9 else "alarm"] = packet[9]
        else:
            event.update(data)
    networks = os.getenv("GAS_SOURCE_NETWORKS", "").split()
    if networks and not any(ip_address(host) in ip_network(n, strict=False) for n in networks):
        return "denied"
    with Session(engine) as db:
        if code not in routes:
            item = db.get(GasDiscovery, code, with_for_update=True)
            if item and item.meter_id:
                routes[code] = item.meter_id
            elif short or not has_header(packet) or not packet[9:23].isdigit():
                return "unregistered"
            else:
                if not item:
                    item = GasDiscovery(code=code)
                    db.add(item)
                item.source, item.details, item.last_seen = host, data, now()
                db.commit()
                return "discovered"
        m = db.get(Meter, routes[code], with_for_update=True)
        if not m or m.deleted or m.code != code or m.service != "gas" or m.status == "inactive":
            return "disabled"
        if not db.get(Company, m.company_id).active or not db.get(CompanyService, (m.company_id, "gas")):
            return "disabled"
        source = db.get(MeterConfiguration, m.id).source
        if source and ("://" in source or ip_address(host) not in ip_network(source, strict=False)):
            return "denied"
        if short:
            if packet[8] == 9:
                m.gas_status = packet[9]
            else:
                m.gas_alarm = packet[9]
            if packet[8] == 9:
                from modules.gas_credit import observe_valve
                matched = observe_valve(db, m, host, now(), packet[-1])
                if packet[-1] and not matched:
                    return "unmatched status"
            mark_contact(db, m, report=False)
            db.commit()
            return "status" if packet[8] == 9 else "alarm"
        prev = db.scalar(select(Reading).where(Reading.meter_id == m.id,
            Reading.measurement_type == "consumption",
            Reading.details["protocol"].as_string() == "ZYMSG").order_by(Reading.id.desc()).limit(1))
        delta = data["total_l"] - prev.details["total_l"] if prev else 0
        if delta < 0:
            return "counter decreased, check reset or late packet"
        if peers is not None and peer and has_header(packet):
            peers[code] = (key, monotonic())
        m.gas_status = data["status"]
        m.gas_alarm = data["alarm"]
        if prev and data == prev.details:
            mark_contact(db, m)
            db.commit()
            return "unchanged"
        ingest(db, m, Measurement(meter_id=m.id, timestamp=now(), measurement_type="consumption",
                                  value=delta/1000, unit="m³", metadata=data))
        return "recorded" if prev else "baseline"


def publish(event):
    payload = json.dumps(event, ensure_ascii=True)
    log.info("GAS UDP %s", payload)
    if engine.dialect.name == "postgresql":
        try:
            with engine.begin() as conn:
                conn.execute(text("SELECT pg_notify('nm_gas_log', :payload)"), {"payload": payload})
        except Exception:
            log.exception("No se pudo duplicar el registro UDP en backend")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    routes = dict(item.split("=") for item in os.environ["ZYMSG_ROUTES"].split())
    from modules.gas_queries import dispatch, receive_reply
    from modules.gas_credit import on_report
    pending = {}
    peers = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind(("0.0.0.0", 20131))
        log.info("UDP 20131 listening, routes=%s", len(routes))
        while True:
            packet, (host, port) = sock.recvfrom(2048)
            event = dict(time=now().astimezone(ZoneInfo("America/Santo_Domingo")).isoformat(),
                         source=host, port=port, bytes=len(packet), meter=None)
            result = "processing failed"
            try:
                peer = (host, port)
                frame = packet[len(HEADER):] if has_header(packet) else packet
                if frame:
                    event["opcode"] = frame[0]
                if frame and frame[-1] != 0 and receive_reply(frame, peer, pending, event=event):
                    result = "query answered"
                else:
                    result = process(packet, host, routes, peer=peer, peers=peers, event=event)
                    if result in ("baseline", "recorded", "unchanged"):
                        code, data = decode(packet)
                        if (has_header(packet) and packet[8:23] == bytes([2]) + code.encode() and
                                on_report(sock,peer,code,routes[code],data,pending)):
                            event["operation"] = "attempted"
                            continue
                        dispatch(sock, peer, code, routes[code], pending)
            except ValueError:
                result = "invalid"
            except Exception:
                log.exception("processing failed")
                continue
            finally:
                publish(dict(event, result=result))

