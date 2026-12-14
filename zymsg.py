"""ZYMSG V4.0.2 periodic gas reports. No downlink commands."""
import logging
import os
import socket
import struct
from ipaddress import ip_address, ip_network
from sqlalchemy import select
from infra.db import Alert, Session, engine, now, Meter, Reading, Company, CompanyService, MeterConfiguration
from modules.meters import Measurement, ingest

log = logging.getLogger("zymsg")


def decode(packet):
    # Observed transport header before the standard PAFDS frame.
    if len(packet) in (38, 46) and packet.startswith(bytes.fromhex("88670402624060b0")):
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


def process(packet, host, routes):
    code, data = decode(packet)
    if code not in routes:
        return "unregistered"
    with Session(engine) as db:
        m = db.get(Meter, routes[code], with_for_update=True)
        if not m or m.deleted or m.code != code or m.service != "gas" or m.status == "inactive":
            return "disabled"
        if not db.get(Company, m.company_id).active or not db.get(CompanyService, (m.company_id, "gas")):
            return "disabled"
        source = db.get(MeterConfiguration, m.id).source
        networks = os.getenv("GAS_SOURCE_NETWORKS", "").split()
        if networks and not any(ip_address(host) in ip_network(n, strict=False) for n in networks):
            return "denied"
        if source and ("://" in source or ip_address(host) not in ip_network(source, strict=False)):
            return "denied"
        prev = db.scalar(select(Reading).where(Reading.meter_id == m.id,
            Reading.measurement_type == "consumption",
            Reading.details["protocol"].as_string() == "ZYMSG").order_by(Reading.id.desc()).limit(1))
        delta = data["total_l"] - prev.details["total_l"] if prev else 0
        if delta < 0:
            return "counter decreased, check reset or late packet"
        if prev and data == prev.details:
            m.last_seen = now()
            if m.status == "disconnected":
                m.status = "active"
            for alert in db.scalars(select(Alert).where(Alert.meter_id == m.id,
                    Alert.kind == "offline", Alert.resolved_at.is_(None))):
                alert.resolved_at = m.last_seen
            db.commit()
            return "unchanged"
        ingest(db, m, Measurement(meter_id=m.id, timestamp=now(), measurement_type="consumption",
                                  value=delta/1000, unit="m³", metadata=data))
        return "recorded" if prev else "baseline"


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    routes = dict(item.split("=") for item in os.environ["ZYMSG_ROUTES"].split())
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind(("0.0.0.0", 20131))
        log.info("UDP 20131 listening, routes=%s", len(routes))
        while True:
            packet, (host, _) = sock.recvfrom(2048)
            try:
                result = process(packet, host, routes)
            except ValueError:
                result = "invalid"
            except Exception:
                log.exception("processing failed")
                continue
            log.info("UDP source=%s bytes=%d result=%s", host, len(packet), result)

