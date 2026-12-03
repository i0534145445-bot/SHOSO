"""Command line / interactive front-end for the AGM watch PC connector."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import random
import sys
import time

from . import apricot, berry, proto, scan

CONFIG = os.path.join(os.path.expanduser("~"), ".agm_connector.json")


def log(s: str):
    print(s, flush=True)


def load_cfg() -> dict:
    try:
        with open(CONFIG, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:  # noqa: BLE001
        return {}


def save_cfg(cfg: dict):
    with open(CONFIG, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2)


def user_id(cfg: dict) -> str:
    if not cfg.get("user_id"):
        cfg["user_id"] = str(random.randint(10_000_000, 99_999_999))
        save_cfg(cfg)
    return cfg["user_id"]


def tz_quarters() -> int:
    off = time.localtime().tm_gmtoff if hasattr(time.localtime(), "tm_gmtoff") else -time.timezone
    return int(off // 900)


# ===================================================================== Apricot
async def apricot_session(address: str, actions: list[str], a):
    cfg = load_cfg()
    uid = user_id(cfg)
    link = apricot.ApricotLink(address, log)
    await link.connect()
    try:
        for act in actions:
            await apricot_action(link, act, a, uid)
        if a.listen:
            log("Listening for messages from the watch (Ctrl+C to stop)...")
            while True:
                try:
                    m = await link.recv(3600)
                    log("<< " + proto.to_text(m).replace("\n", " "))
                except asyncio.TimeoutError:
                    pass
    finally:
        await link.close()


async def apricot_action(link: apricot.ApricotLink, act: str, a, uid: str):
    A = apricot
    if act == "bind":
        r = await link.request(A.build_bind_status(), A.INQUIRY_BINDING_STATUS)
        bound = r.bind_account.request_binding_status if r.HasField("bind_account") else False
        log(f"watch bound already: {bound}")
        if bound:
            r = await link.request(A.build_verify_user(uid), A.VERIFY_USER_NUMBER)
            ok = r.bind_account.verify_result.verify_result_type
            log("user id verified - already paired with this PC" if ok else "watch is bound to another user (phone)")
            if ok:
                await apricot_action(link, "time", a, uid)
                return
            log("Trying a fresh bind (reset the watch from its settings if this fails)...")
        log(">>> Confirm the pairing ON THE WATCH screen now (60 s) <<<")
        r = await link.request(A.build_bind_check(), A.BINDING_CHECK, timeout=60)
        log("bind check reply: " + proto.to_text(r).replace("\n", " "))
        res = r.bind_account.bind_check.bind_check_result if r.HasField("bind_account") else 0
        if res != 0:
            log(f"bind refused / failed (result={res})")
            return
        await link.send(A.build_bind_result(uid))
        log("BIND OK")
        await asyncio.sleep(0.5)
        await apricot_action(link, "time", a, uid)
    elif act == "time":
        await link.send(A.build_set_time(int(time.time() * 1000), tz_quarters(), a.h24))
        log(f"time synced ({time.strftime('%Y-%m-%d %H:%M:%S')}, tz={tz_quarters() / 4:+} h)")
    elif act == "info":
        r = await link.request(A.wear(A.GET_DEVICE_INFO), A.GET_DEVICE_INFO)
        log("DEVICE INFO: " + proto.to_text(r.device))
    elif act == "battery":
        r = await link.request(A.wear(A.GET_DEVICE_BATTERY_STATUS), A.GET_DEVICE_BATTERY_STATUS)
        log("BATTERY: " + proto.to_text(r.device).replace("\n", " "))
    elif act == "find":
        await link.send(A.wear(A.FIND_WEAR))
        log("find-watch sent (watch should vibrate/ring)")
    elif act == "notify":
        await link.send(A.build_notification(a.app, a.title, a.text))
        log("notification sent")
    else:
        log(f"unknown action {act}")


# ======================================================================= Berry
def berry_session(a, actions: list[str]):
    cfg = load_cfg()
    uid = user_id(cfg)
    mac = a.mac or a.address
    io = berry.open_spp(mac=mac, channel=a.channel or cfg.get("spp_channel"), com=a.com, log=log)
    link = berry.BerryLink(io, log, verbose=a.verbose)
    try:
        # same first step as the app: ask the protocol version (private cmd 1)
        link.send(berry.private_frame(berry.PRIV_GET_PROTOCOL))
        f = link.wait(berry.is_private(berry.PRIV_GET_PROTOCOL), 5)
        if f:
            log("protocol info: " + berry.describe(f))
        for act in actions:
            berry_action(link, act, a, uid)
        if a.listen:
            log("Listening for messages from the watch (Ctrl+C to stop)...")
            while True:
                f = link.wait(lambda _f: True, 3600)
                if f:
                    log("<< " + berry.describe(f))
    finally:
        link.close()


def berry_action(link: berry.BerryLink, act: str, a, uid: str):
    B = berry
    if act == "bind":
        phone = f"PC-{platform.node()}"[:40]
        link.send(B.private_frame(B.PRIV_USER_ID, B.user_id_bean(uid, phone, platform.release() or "10")))
        f = link.wait(B.is_private(B.PRIV_USER_ID), 10)
        info = B.parse_device_info_bean(B.parse_private(f.data)[1]) if f else {}
        log(f"watch info: {info}")
        if info.get("isBind") and info.get("isSameUser"):
            log("already paired with this PC")
        else:
            log(">>> Confirm the pairing ON THE WATCH screen now (60 s) <<<")
            f = link.wait(B.is_private(B.PRIV_BIND_STATUS), 60)
            if not f:
                log("no answer from watch (timeout)")
                return
            st = B.parse_private(f.data)[1][0]
            log(f"bind status: {B.BIND_STATUS.get(st, st)}")
            if st != 0:
                if st == 1 or st == 3:
                    log("The watch is bound to a different phone/user. Reset it (Settings > System > Reset) and retry.")
                return
            link.send(B.private_frame(B.PRIV_BIND_SUCCESS, b"\x01"))
            f = link.wait(B.is_private(B.PRIV_BIND_SUCCESS), 10)
            ok = f and B.parse_private(f.data)[1][:1] == b"\x00"
            log("BIND OK" if ok else "bind-success not confirmed by watch")
        berry_action(link, "time", a, uid)
    elif act == "time":
        link.send(B.build_set_time(int(time.time() * 1000), tz_quarters(), a.h24))
        log(f"time synced ({time.strftime('%Y-%m-%d %H:%M:%S')}, tz={tz_quarters() / 4:+} h)")
    elif act == "info":
        link.send(B.proto_frame(B.sewear(B.T_DEVICE, 0)))
        f = link.wait(B.is_proto(B.T_DEVICE, 0), 8)
        log("DEVICE INFO: " + (B.describe(f) if f else "no reply"))
    elif act == "battery":
        link.send(B.proto_frame(B.sewear(B.T_DEVICE, 1)))
        f = link.wait(B.is_proto(B.T_DEVICE, 1), 8)
        log("BATTERY: " + (B.describe(f) if f else "no reply"))
    elif act == "find":
        link.send(B.proto_frame(B.sewear(B.T_MICRO_FUNCTION, 1)))
        log("find-watch sent (watch should vibrate/ring)")
    elif act == "notify":
        link.send(B.build_notification(a.app, a.title, a.text))
        log("notification sent")
    else:
        log(f"unknown action {act}")


# ======================================================================== main
async def detect(address: str | None) -> scan.AgmAdvert | None:
    log("Scanning for AGM watches (8 s)...")
    devs = await scan.scan(8.0)
    if address:
        devs = [d for d in devs if d.address.lower() == address.lower()]
    return devs[0] if devs else None


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="agm-connector",
                                description="PC connector for AGM (Zhapp SDK) smart-watches - no phone needed")
    sub = p.add_subparsers(dest="cmd")
    sub.add_parser("scan", help="list nearby AGM watches and their protocol")
    for name, hlp in [("bind", "pair the watch with this PC (confirm on watch) + sync time"),
                      ("time", "sync date/time/timezone"), ("info", "read device info"),
                      ("battery", "read battery"), ("find", "make the watch ring/vibrate"),
                      ("notify", "push a notification"), ("listen", "print everything the watch sends"),
                      ("menu", "interactive menu")]:
        s = sub.add_parser(name, help=hlp)
        s.add_argument("--address", help="BLE address (from `scan`)")
        s.add_argument("--protocol", choices=["auto", "apricot", "berry"], default="auto")
        s.add_argument("--mac", help="Bluetooth Classic MAC for Berry/SPP (default = --address)")
        s.add_argument("--channel", type=int, help="RFCOMM channel (Berry). Default: auto-probe")
        s.add_argument("--com", help="Windows COM port of the paired watch (Berry), e.g. COM5")
        s.add_argument("--h24", action="store_true", default=None, help="tell the watch to use 24h format")
        s.add_argument("--title", default="PC")
        s.add_argument("--text", default="Hello from PC")
        s.add_argument("--app", default="AGM PC")
        s.add_argument("--listen", action="store_true", help="keep listening after the action")
        s.add_argument("-v", "--verbose", action="store_true")
    return p


def run(argv=None):
    try:
        _run(argv)
    except KeyboardInterrupt:
        log("bye")
    except Exception as e:  # noqa: BLE001
        msg = str(e) or e.__class__.__name__
        log(f"ERROR: {msg}")
        if "bluetooth" in msg.lower() or isinstance(e, (FileNotFoundError, OSError)):
            log("Check that this PC has Bluetooth, that it is turned ON, and that the watch is near and"
                " NOT connected to any phone.")
        if os.environ.get("AGM_DEBUG"):
            raise
        if getattr(sys, "frozen", False):
            input("Press Enter to exit...")


def _run(argv=None):
    a = build_parser().parse_args(argv)
    if not a.cmd:
        a = build_parser().parse_args(["menu"])
    if a.cmd == "scan":
        devs = asyncio.run(scan.scan(10.0))
        if not devs:
            log("No AGM watch found. Make sure Bluetooth is ON and the watch is not connected to a phone.")
        for d in devs:
            log(d.describe())
        return
    actions = [] if a.cmd in ("listen",) else [a.cmd]
    if a.cmd == "listen":
        a.listen = True
    if a.cmd == "menu":
        return menu(a)
    dispatch(a, actions)


def dispatch(a, actions):
    cfg = load_cfg()
    proto_name = a.protocol
    if a.com or a.mac:
        proto_name = "berry" if proto_name == "auto" else proto_name
    if not a.address and not a.com and not a.mac:
        a.address = cfg.get("address")
    if proto_name == "auto":
        if cfg.get("protocol") and cfg.get("address") == a.address:
            proto_name = cfg["protocol"]
        else:
            adv = asyncio.run(detect(a.address))
            if not adv:
                log("Watch not found in scan. Use --address / --com, or run `scan`.")
                return
            log("Found: " + adv.describe())
            a.address = adv.address
            if adv.classic_mac and not a.mac:
                a.mac = None  # BLE and classic MAC are normally the same on these watches
            proto_name = "berry" if adv.protocol.startswith("Berry") else "apricot"
            cfg.update(address=adv.address, protocol=proto_name)
            save_cfg(cfg)
    log(f"Using protocol: {proto_name}")
    if proto_name == "apricot":
        if not a.address:
            log("--address is required for Apricot (BLE)")
            return
        asyncio.run(apricot_session(a.address, actions, a))
    else:
        berry_session(a, actions)


MENU = [("bind", "צימוד השעון למחשב (אישור על השעון) / Pair"),
        ("time", "סנכרון שעה / Sync time"),
        ("info", "פרטי מכשיר / Device info"),
        ("battery", "סוללה / Battery"),
        ("find", "מצא את השעון / Find watch"),
        ("notify", "שליחת הודעה לשעון / Send notification"),
        ("listen", "האזנה להודעות מהשעון / Listen")]


def menu(a):
    try:
        os.system("chcp 65001 >nul" if os.name == "nt" else "true")
    except Exception:  # noqa: BLE001
        pass
    log("==== AGM Watch PC Connector ====")
    devs = asyncio.run(scan.scan(8.0))
    if not devs:
        log("לא נמצא שעון. ודא שהבלוטות' דלוק והשעון לא מחובר לטלפון. / No watch found.")
        input("Enter...")
        return
    for i, d in enumerate(devs, 1):
        log(f"{i}. {d.describe()}")
    sel = input("בחר שעון / choose watch [1]: ").strip() or "1"
    d = devs[int(sel) - 1]
    a.address = d.address
    a.protocol = "berry" if d.protocol.startswith("Berry") else "apricot"
    cfg = load_cfg()
    cfg.update(address=d.address, protocol=a.protocol)
    save_cfg(cfg)
    if a.protocol == "berry" and not a.com:
        c = input("Berry/SPP: COM port (Enter = direct Bluetooth socket): ").strip()
        a.com = c or None
    while True:
        log("")
        for i, (_k, t) in enumerate(MENU, 1):
            log(f"{i}. {t}")
        log("0. יציאה / Exit")
        c = input("> ").strip()
        if c in ("0", "q", ""):
            return
        try:
            key = MENU[int(c) - 1][0]
        except (ValueError, IndexError):
            continue
        if key == "notify":
            a.title = input("כותרת / title: ") or "PC"
            a.text = input("טקסט / text: ") or "Hello"
        a.listen = key == "listen"
        try:
            dispatch(a, [] if key == "listen" else [key])
        except KeyboardInterrupt:
            pass
        except Exception as e:  # noqa: BLE001
            log(f"ERROR: {e}")


if __name__ == "__main__":
    run(sys.argv[1:])
