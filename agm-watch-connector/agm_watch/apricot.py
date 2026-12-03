"""Apricot protocol: protobuf (wear/SEWear) over BLE GATT service 16186f00.

Reverse-engineered from com.zhapp.ble.BluetoothService (+ com.zhapp.ble.a builders).

App -> watch   (write characteristic 16186f02, write-with-response)
    1. header  00 00 00 00 <count> 00
    2. watch notifies on 02:  00 00 01 01  -> "go"
    3. app writes <count> chunks:  <idx u16 LE, 1-based> <data, up to MTU-5 bytes>
    4. watch notifies on 02:  00 00 01 03 = done,  00 00 01 02 = busy,
                               00 00 01 05 lo hi = please resend chunk n
Watch -> app   (notify on 16186f01)
    1. header  00 00 00 00 <cnt u16 LE>       -> app writes 00 00 01 01 00 00 to 01
    2. packets <idx u16 LE> <data>
    3. when all arrived app writes 00 00 01 00 00 00 to 01 (or 00 00 01 05 lo hi to ask resend)
    The merged bytes are one SEWear message. A reply carries the same SEWear.id.
"""
from __future__ import annotations

import asyncio
import struct
from typing import Callable

from . import proto

SVC = "16186f00-0000-1000-8000-00807f9b34fb"
CH = {n: f"16186f0{n}-0000-1000-8000-00807f9b34fb" for n in range(1, 6)}
# other notify characteristics the original app subscribes to when present
EXTRA_NOTIFY = [
    "00000003-0000-1000-8000-00805f9b34fb",  # BASE read
    "00002003-0000-1000-8000-00805f9b34fb",  # BIG data 03
    "00001603-0000-1000-8000-00805f9b34fb",  # THEME read
    "00003e03-0000-1000-8000-00805f9b34fb",  # ECG read
    "00002c03-0000-1000-8000-00805f9b34fb",  # PPG read
    "0000aa03-0000-1000-8000-00805f9b34fb",  # AA01 read
]

ACK_GO = bytes([0, 0, 1, 1, 0, 0])
ACK_DONE = bytes([0, 0, 1, 0, 0, 0])

# Function ids (SEWear.SEFunctionId)
MTU_REQUEST_CHANGE = 0
INQUIRY_BINDING_STATUS = 16
BINDING_CHECK = 17
BINDING_RESULT = 18
VERIFY_USER_NUMBER = 19
UNBIND_REQUEST = 23
DEVICE_RESTART = 24
GET_DEVICE_INFO = 32
GET_DEVICE_BATTERY_STATUS = 33
SET_SYSTEM_TIME = 48
FIND_WEAR = 161
APP_NOTIFICATION = 179


def resend_req(n: int) -> bytes:
    return bytes([0, 0, 1, 5, n & 0xFF, (n >> 8) & 0xFF])


def split_outgoing(payload: bytes, write_len: int = 244) -> tuple[bytes, list[bytes]]:
    """Return (header, chunks) exactly like BluetoothService does (chunk data = k-2)."""
    per = write_len - 2
    chunks = [payload[i:i + per] for i in range(0, len(payload), per)] or [b""]
    if len(chunks) > 255:
        raise ValueError("payload too large for a single Apricot transfer")
    header = bytes([0, 0, 0, 0, len(chunks), 0])
    return header, [struct.pack("<H", i + 1) + c for i, c in enumerate(chunks)]


class Reassembler:
    """State machine for watch->app transfers on characteristic 01."""

    def __init__(self):
        self.count = 0
        self.parts: dict[int, bytes] = {}

    def feed(self, data: bytes) -> tuple[list[bytes], bytes | None]:
        """Returns (bytes_to_write_back_on_01, completed_message_or_None)."""
        if len(data) < 2:
            return [], None
        if data[0] == 0 and data[1] == 0:
            if len(data) >= 6 and data[2] == 0 and data[3] == 0:
                self.count = data[4] | (data[5] << 8)
                self.parts = {}
                return [ACK_GO], None
            return [], None  # control frame we don't care about
        if not self.count:
            return [], None
        idx = data[0] | (data[1] << 8)
        self.parts[idx] = bytes(data[2:])
        if idx >= self.count or len(self.parts) >= self.count:
            missing = [i for i in range(1, self.count + 1) if i not in self.parts]
            if missing:
                return [resend_req(missing[0])], None
            msg = b"".join(self.parts[i] for i in range(1, self.count + 1))
            self.count, self.parts = 0, {}
            return [ACK_DONE], msg
        return [], None


# ---------------------------------------------------------------- builders
def wear(fid: int, **payload) -> bytes:
    m = proto.ApricotWear(id=fid)
    for k, v in payload.items():
        getattr(m, k).CopyFrom(v) if hasattr(v, "DESCRIPTOR") else setattr(m, k, v)
    return proto.serialize(m)


def build_mtu_request() -> bytes:
    """id 0 + SEBLEConnectParameterConfig{phone_type=ANDROID} (ControlBleTools.nativeMethodGetMtu)."""
    cfg = proto.msg("SEBLEConnectParameterConfig")(phone_type=0)
    return wear(MTU_REQUEST_CHANGE, ble_connect_parmeter_config=cfg)


def build_bind_status() -> bytes:
    return wear(INQUIRY_BINDING_STATUS)


def build_bind_check() -> bytes:
    ba = proto.msg("SEBindAccount")()
    ba.bind_check.device_verify = True
    return wear(BINDING_CHECK, bind_account=ba)


def build_bind_result(user_id: str) -> bytes:
    ba = proto.msg("SEBindAccount")()
    ba.bind_result.bind_result_type = 0  # SUCCESS
    ba.bind_result.phone_type = 0  # ANDROID
    ba.bind_result.user_id = user_id
    return wear(BINDING_RESULT, bind_account=ba)


def build_verify_user(user_id: str) -> bytes:
    ba = proto.msg("SEBindAccount")()
    ba.verify_user_number = user_id
    return wear(VERIFY_USER_NUMBER, bind_account=ba)


def build_set_time(epoch_ms: int, tz_offset_quarters: int, h24: bool | None = None) -> bytes:
    st = proto.msg("SESystemTime")()
    st.time_set.timestamp = int(epoch_ms // 1000)
    st.time_set.offset = tz_offset_quarters
    if h24 is not None:
        st.time_set.time_format = h24
    return wear(SET_SYSTEM_TIME, system_time=st)


def build_notification(app: str, title: str, text: str, package: str = "com.agm.pc") -> bytes:
    n = proto.msg("SENotification")()
    an = n.app_notification
    an.app_name, an.page_name, an.title, an.text, an.ticker_text = app, package, title, text, text
    return wear(APP_NOTIFICATION, notification=n)


# --------------------------------------------------------------- transport
class ApricotLink:
    def __init__(self, address: str, log: Callable[[str], None] = print):
        self.address = address
        self.log = log
        self.client = None
        self.rx = Reassembler()
        self.incoming: asyncio.Queue = asyncio.Queue()
        self._ctrl02: asyncio.Queue = asyncio.Queue()
        self._lock = asyncio.Lock()
        self.write_len = 244

    async def connect(self):
        from bleak import BleakClient

        self.client = BleakClient(self.address, timeout=20.0)
        await self.client.connect()
        self._loop = asyncio.get_running_loop()
        mtu = getattr(self.client, "mtu_size", 247) or 247
        self.write_len = max(20, min(244, mtu - 3))
        self.log(f"BLE connected, MTU={mtu}, chunk={self.write_len}")
        uuids = {c.uuid.lower() for s in self.client.services for c in s.characteristics}
        if CH[1] not in uuids:
            raise RuntimeError("Watch has no 16186f01 characteristic - is it a Berry (SPP) watch?")
        for n in (1, 2, 3, 4, 5):
            if CH[n] in uuids:
                await self.client.start_notify(CH[n], self._make_cb(n))
                await asyncio.sleep(0.05)
        for u in EXTRA_NOTIFY:
            if u in uuids:
                try:
                    await self.client.start_notify(u, lambda _c, d, u=u: self.log(f"[{u[4:8]}] {bytes(d).hex()}"))
                except Exception:
                    pass
        # id 0: ask the watch which MTU it wants (the app does this right after connecting)
        try:
            r = await self.request(build_mtu_request(), MTU_REQUEST_CHANGE, timeout=4)
            if r.HasField("change_mtu") and 23 <= r.change_mtu <= 512:
                self.write_len = max(20, min(self.write_len, r.change_mtu - 3))
                self.log(f"watch change_mtu={r.change_mtu} -> chunk={self.write_len}")
        except asyncio.TimeoutError:
            self.log("no MTU reply (continuing)")

    def _make_cb(self, n: int):
        def cb(_char, data: bytearray):
            data = bytes(data)
            if n == 1:
                replies, msg = self.rx.feed(data)
                for r in replies:
                    self._loop.create_task(self._write(CH[1], r))
                if msg is not None:
                    self.incoming.put_nowait(msg)
            elif n == 2:
                self._ctrl02.put_nowait(data)
            else:
                self.log(f"[char 0{n}] {data.hex()}")

        return cb

    async def _write(self, uuid: str, data: bytes):
        await self.client.write_gatt_char(uuid, data, response=True)

    async def send(self, payload: bytes, retries: int = 3):
        async with self._lock:
            header, chunks = split_outgoing(payload, self.write_len)
            for attempt in range(retries):
                while not self._ctrl02.empty():
                    self._ctrl02.get_nowait()
                await self._write(CH[2], header)
                try:
                    go = await asyncio.wait_for(self._ctrl02.get(), 3)
                except asyncio.TimeoutError:
                    go = ACK_GO  # some firmwares don't send it - just continue
                if go[:4] == bytes([0, 0, 1, 2]):
                    await asyncio.sleep(0.5)
                    continue
                for c in chunks:
                    await self._write(CH[2], c)
                while True:
                    try:
                        st = await asyncio.wait_for(self._ctrl02.get(), 3)
                    except asyncio.TimeoutError:
                        return
                    if st[:4] == bytes([0, 0, 1, 5]) and len(st) >= 6:
                        n = st[4] | (st[5] << 8)
                        if 1 <= n <= len(chunks):
                            await self._write(CH[2], chunks[n - 1])
                        continue
                    if st[:4] == bytes([0, 0, 1, 2]):
                        await asyncio.sleep(0.5)
                        break
                    return
            raise RuntimeError("watch stayed busy")

    async def recv(self, timeout: float = 5.0):
        data = await asyncio.wait_for(self.incoming.get(), timeout)
        return proto.parse_partial(proto.ApricotWear, data)

    async def request(self, payload: bytes, expect_id: int | None, timeout: float = 8.0):
        await self.send(payload)
        if expect_id is None:
            return None
        loop = asyncio.get_event_loop()
        end = loop.time() + timeout
        while True:
            m = await self.recv(max(0.1, end - loop.time()))
            if m.id == expect_id:
                return m
            self.log(f"(other message) {proto.to_text(m)}")

    async def close(self):
        if self.client:
            await self.client.disconnect()
