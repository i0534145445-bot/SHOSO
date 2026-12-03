"""Berry protocol: frames over Bluetooth Classic SPP (RFCOMM, UUID 0x1101).

Reverse-engineered from com.zhapp.ble.BerryBluetoothService, com.zhapp.ble.a$a,
bean/berry/CmdDataBean, CmdAskBean, PrivateDataBean, UserIdBean, BerryDeviceInfoBean.

Command frame (all little-endian):
    head u32 | serial u8 | event u8 | type u8 | length u16 | data[length]
      head 0x5A486666  (66 66 48 5A)  app -> watch request  (and watch's direct reply)
      head 0x5A488888  (88 88 48 5A)  watch -> app request
      head 0x5A481111  (11 11 48 5A)  watch large-file data
      event 1 / type 3   data = SA.SEWear protobuf
      event 3 / type 2   data = private: cmdId u16 | len u16 | bytes
      event 2            big data
ACK frame (8 bytes):
    head 0x5A489999 (99 99 48 5A) | serial u8 | error u8 | 0 | 0
Every received command frame must be acknowledged with an ACK carrying its serial.
Streams with a 3-byte head  XX 48 5A | len u16 | ?  (XX = 22..77) are bulk data
(daily/sport/log/recording) with total size 6+len.
"""
from __future__ import annotations

import queue
import socket
import struct
import threading
import time
from dataclasses import dataclass
from typing import Callable

from . import proto

HEAD_APP = 0x5A486666
HEAD_DEV = 0x5A488888
HEAD_LARGE = 0x5A481111
HEAD_ASK = 0x5A489999
SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb"

# private command ids
PRIV_GET_PROTOCOL = 1
PRIV_USER_ID = 2
PRIV_BIND_STATUS = 3
PRIV_BIND_SUCCESS = 4

BIND_STATUS = {0: "SUCCESS", 1: "DIFFERENT_USER_ID", 2: "REFUSE", 3: "ALREADY_BOUND",
               4: "ALREADY_RESET", 5: "OVER_TIME", 6: "PARSING_FAILED"}

# SA.SEWear.Type
T_ACCOUNT, T_DEVICE, T_SYSTEM_TIME, T_USER_SETTINGS = 1, 2, 3, 4
T_MICRO_FUNCTION, T_NOTIFICATION, T_SETTING_MENU = 8, 9, 11


@dataclass
class Frame:
    head: int
    serial: int
    event: int
    type: int
    data: bytes

    def encode(self) -> bytes:
        return struct.pack("<IBBBH", self.head, self.serial & 0xFF, self.event, self.type,
                           len(self.data)) + self.data

    def ack(self, error: int = 0) -> bytes:
        return struct.pack("<IBBBB", HEAD_ASK, self.serial & 0xFF, error, 0, 0)


@dataclass
class Ack:
    serial: int
    error: int


@dataclass
class Bulk:
    kind: int
    data: bytes


def private_payload(cmd_id: int, data: bytes = b"") -> bytes:
    return struct.pack("<HH", cmd_id, len(data)) + data


def parse_private(data: bytes) -> tuple[int, bytes]:
    cmd, ln = struct.unpack_from("<HH", data, 0)
    return cmd, data[4:4 + ln]


def proto_frame(sewear_bytes: bytes) -> Frame:
    return Frame(HEAD_APP, 0, 1, 3, sewear_bytes)


def private_frame(cmd_id: int, data: bytes = b"") -> Frame:
    return Frame(HEAD_APP, 0, 3, 2, private_payload(cmd_id, data))


class StreamParser:
    """Splits the SPP byte stream into Frame / Ack / Bulk objects."""

    def __init__(self):
        self.buf = bytearray()

    def feed(self, data: bytes) -> list:
        self.buf += data
        out = []
        while True:
            b = self.buf
            if len(b) < 4:
                break
            head = struct.unpack_from("<I", b, 0)[0]
            if head == HEAD_ASK:
                if len(b) < 8:
                    break
                out.append(Ack(b[4], b[5]))
                del b[:8]
                continue
            if head in (HEAD_APP, HEAD_DEV, HEAD_LARGE):
                if len(b) < 9:
                    break
                ln = struct.unpack_from("<H", b, 7)[0]
                if len(b) < 9 + ln:
                    break
                out.append(Frame(head, b[4], b[5], b[6], bytes(b[9:9 + ln])))
                del b[:9 + ln]
                continue
            if b[1] == 0x48 and b[2] == 0x5A and b[0] in (0x22, 0x33, 0x44, 0x55, 0x66, 0x77):
                if len(b) < 6:
                    break
                ln = struct.unpack_from("<H", b, 3)[0]
                if len(b) < 6 + ln:
                    break
                out.append(Bulk(b[0], bytes(b[:6 + ln])))
                del b[:6 + ln]
                continue
            # resync: drop until the next possible header
            nxt = b.find(b"\x48\x5a", 1)
            cut = max(1, nxt - 2) if nxt > 0 else len(b) - 3
            del b[:max(1, cut)]
        return out


# ------------------------------------------------------------------ beans
def user_id_bean(user_id: str, phone_name: str, system_version: str) -> bytes:
    u, p, s = user_id[:100].encode(), phone_name[:255].encode(), system_version[:50].encode()
    return bytes([len(u)]) + u + b"\xbb" + bytes([len(p)]) + p + bytes([len(s)]) + s


def parse_device_info_bean(d: bytes) -> dict:
    r: dict = {}
    try:
        r["deviceType"] = str(d[0] | (d[1] << 8))
        r["firmware"] = f"v{d[4]}.{d[3]}.{d[2]}"
        r["deviceMac"] = ":".join(f"{x:02X}" for x in reversed(d[5:11]))
        r["btMac"] = ":".join(f"{x:02X}" for x in reversed(d[11:17]))
        n = d[17]
        r["serial"] = "".join(f"{x:02X}" for x in reversed(d[18:18 + n]))
        flags = d[18 + n]
        r["isSameUser"] = bool(flags & 0x80)
        r["isBind"] = bool(flags & 0x40)
    except IndexError:
        pass
    return r


def sewear(type_: int, id_: int, **payload) -> bytes:
    m = proto.BerryWear(type=type_, id=id_)
    for k, v in payload.items():
        getattr(m, k).CopyFrom(v)
    return proto.serialize(m)


def build_set_time(epoch_ms: int, tz_quarters: int, h24: bool | None = None) -> Frame:
    st = proto.msg("SA.SESystemTime")()
    st.time_set.timestamp = int(epoch_ms // 1000)
    st.time_set.offset = tz_quarters
    if h24 is not None:
        st.time_set.time_format = h24
    return proto_frame(sewear(T_SYSTEM_TIME, 0, system_time=st))


def build_notification(app: str, title: str, text: str, package: str = "com.agm.pc") -> Frame:
    n = proto.msg("SA.SENotification")()
    a = n.app_notification
    a.app_name, a.page_name, a.title, a.text, a.ticker_text = app, package, title, text, text
    a.key, a.support_open = package, True
    return proto_frame(sewear(T_NOTIFICATION, 3, notification=n))


# --------------------------------------------------------------- transports
class _SocketIO:
    def __init__(self, mac: str, channel: int, timeout: float = 10):
        s = socket.socket(socket.AF_BLUETOOTH, socket.SOCK_STREAM, socket.BTPROTO_RFCOMM)
        s.settimeout(timeout)
        s.connect((mac, channel))
        s.settimeout(0.2)
        self.s = s

    def read(self) -> bytes:
        try:
            d = self.s.recv(4096)
            if d == b"":
                raise ConnectionError("SPP socket closed by watch")
            return d
        except socket.timeout:
            return b""

    def write(self, b: bytes):
        self.s.sendall(b)

    def close(self):
        self.s.close()


class _SerialIO:
    def __init__(self, port: str):
        import serial  # pyserial

        self.p = serial.Serial(port, 115200, timeout=0.2)

    def read(self) -> bytes:
        return self.p.read(4096)

    def write(self, b: bytes):
        self.p.write(b)
        self.p.flush()

    def close(self):
        self.p.close()


def open_spp(mac: str | None = None, channel: int | None = None, com: str | None = None,
             log: Callable[[str], None] = print):
    if com:
        log(f"Opening serial port {com} ...")
        return _SerialIO(com)
    if not mac:
        raise ValueError("need --mac or --com")
    if not hasattr(socket, "AF_BLUETOOTH"):
        raise RuntimeError("This Python has no Bluetooth socket support - use --com COMx instead")
    channels = [channel] if channel else list(range(1, 31))
    last = None
    for ch in channels:
        try:
            log(f"RFCOMM connect {mac} channel {ch} ...")
            io = _SocketIO(mac, ch, timeout=8)
            log(f"SPP connected on channel {ch}")
            return io
        except OSError as e:
            last = e
    raise ConnectionError(f"Could not open SPP on {mac}: {last}")


class BerryLink:
    def __init__(self, io, log: Callable[[str], None] = print, verbose: bool = False):
        self.io = io
        self.log = log
        self.verbose = verbose
        self.parser = StreamParser()
        self.serial = 0
        self.frames: "queue.Queue[Frame]" = queue.Queue()
        self.acks: "queue.Queue[Ack]" = queue.Queue()
        self._stop = False
        self._wlock = threading.Lock()
        self.t = threading.Thread(target=self._reader, daemon=True)
        self.t.start()

    def _reader(self):
        while not self._stop:
            try:
                d = self.io.read()
            except Exception as e:  # noqa: BLE001
                self.log(f"read error: {e}")
                break
            if not d:
                continue
            if self.verbose:
                self.log(f"<< {d.hex()}")
            for item in self.parser.feed(d):
                if isinstance(item, Ack):
                    self.acks.put(item)
                elif isinstance(item, Frame):
                    if item.head != HEAD_LARGE:
                        self._raw_write(item.ack(0))
                    self.frames.put(item)
                else:
                    self.log(f"[bulk 0x{item.kind:02x}] {len(item.data)} bytes")

    def _raw_write(self, b: bytes):
        with self._wlock:
            if self.verbose:
                self.log(f">> {b.hex()}")
            self.io.write(b)

    def send(self, f: Frame, retries: int = 3, ack_timeout: float = 3.0) -> bool:
        for _ in range(retries):
            self.serial = (self.serial + 1) & 0xFF
            f.serial = self.serial
            self._raw_write(f.encode())
            end = time.time() + ack_timeout
            while time.time() < end:
                try:
                    a = self.acks.get(timeout=max(0.05, end - time.time()))
                except queue.Empty:
                    break
                if a.serial == f.serial:
                    if a.error:
                        self.log(f"watch ACK error={a.error}")
                    return True
        self.log("no ACK from watch (continuing)")
        return False

    def wait(self, pred, timeout: float = 10.0) -> Frame | None:
        end = time.time() + timeout
        while time.time() < end:
            try:
                f = self.frames.get(timeout=max(0.05, end - time.time()))
            except queue.Empty:
                return None
            if pred(f):
                return f
            self.log("(other) " + describe(f))
        return None

    def close(self):
        self._stop = True
        try:
            self.io.close()
        except Exception:  # noqa: BLE001
            pass


def is_private(cmd: int):
    return lambda f: f.event == 3 and len(f.data) >= 4 and parse_private(f.data)[0] == cmd


def is_proto(type_: int, id_: int | None = None):
    def p(f: Frame):
        if f.event != 1:
            return False
        m = proto.parse_partial(proto.BerryWear, f.data)
        return m.type == type_ and (id_ is None or m.id == id_)
    return p


def describe(f: Frame) -> str:
    if f.event == 1:
        try:
            m = proto.parse_partial(proto.BerryWear, f.data)
            return "SEWear " + proto.to_text(m).replace("\n", " ")
        except Exception:  # noqa: BLE001
            pass
    if f.event == 3 and len(f.data) >= 4:
        cmd, d = parse_private(f.data)
        if cmd == PRIV_USER_ID:
            return f"private#2 deviceInfo {parse_device_info_bean(d)}"
        if cmd == PRIV_BIND_STATUS and d:
            return f"private#3 bindStatus={BIND_STATUS.get(d[0], d[0])}"
        txt = "".join(chr(c) if 32 <= c < 127 else "." for c in d)
        return f"private#{cmd} {d.hex()}  '{txt}'"
    return f"frame event={f.event} type={f.type} data={f.data.hex()}"
