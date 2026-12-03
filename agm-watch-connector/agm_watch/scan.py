"""BLE scanning + decoding of the AGM / Zhapp advertisement (service data 0xFE78).

Layout reverse-engineered from com.zhapp.ble.bean.ScanDeviceBean.parsingRecord:
  b[6..7]  device type (LE)          "50000" + len==8  -> watch is in DFU mode
  b[8..10] firmware version  Apricot: v{b8}.{b9}.{b10}   Berry: v{b10}.{b9}.{b8}
  b[11]    flags  (bit7 = isBind, bit6 = 0 -> userMode, bit5 = hasBindingFunction,
                   bit1 = isDfu?, bit0 = protocol: 0 = Apricot (BLE), 1 = Berry (SPP))
  b[12]    flags2 (bit7 = dualConnection, bit6 = newPhoneMode, bit5 = Berry-Ring)
  b[14..19] headset / classic-BT MAC (reversed) when len >= 20
"""
from __future__ import annotations

from dataclasses import dataclass, field

SCAN_SERVICE_UUID = "0000fe78-0000-1000-8000-00805f9b34fb"


def _bits(b: int) -> list[int]:
    # Same order as BleUtils.BinstrToIntArray: index 0 = MSB, index 7 = LSB
    return [(b >> (7 - i)) & 1 for i in range(8)]


@dataclass
class AgmAdvert:
    name: str
    address: str
    rssi: int | None = None
    raw: bytes = b""
    device_type: str = ""
    firmware: str = ""
    is_bind: bool | None = None
    user_mode: bool | None = None
    has_binding_function: bool | None = None
    protocol: str = "unknown"
    dfu_mode: bool = False
    classic_mac: str | None = None
    extra: dict = field(default_factory=dict)

    def describe(self) -> str:
        parts = [f"{self.name or '?'}  [{self.address}]"]
        if self.rssi is not None:
            parts.append(f"RSSI {self.rssi}")
        parts.append(f"protocol={self.protocol}")
        if self.firmware:
            parts.append(f"fw={self.firmware}")
        if self.device_type:
            parts.append(f"type={self.device_type}")
        if self.is_bind is not None:
            parts.append("bound" if self.is_bind else "not-bound")
        if self.dfu_mode:
            parts.append("DFU-MODE")
        if self.classic_mac:
            parts.append(f"classicMAC={self.classic_mac}")
        return "  ".join(parts)


def parse_service_data(name: str, address: str, data: bytes | None, rssi=None) -> AgmAdvert:
    adv = AgmAdvert(name=name, address=address, rssi=rssi, raw=bytes(data or b""))
    b = adv.raw
    if len(b) < 8:
        return adv
    adv.device_type = str(b[6] | (b[7] << 8))
    if adv.device_type == "50000" and len(b) == 8:
        adv.dfu_mode = True
        adv.protocol = "Apricot"
        return adv
    if len(b) > 11:
        f = _bits(b[11])
        adv.is_bind = f[0] == 1
        adv.user_mode = f[1] == 0
        adv.has_binding_function = f[2] == 1
        adv.extra["headset_support"] = f[3] == 1
        adv.extra["headset_bond"] = f[4] == 1
        adv.extra["headset_broadcast"] = f[5] == 1
        adv.extra["flag6"] = f[6] == 1
        adv.protocol = "Apricot" if f[7] == 0 else "Berry"
    if len(b) >= 11:
        if adv.protocol == "Apricot":
            adv.firmware = f"v{b[8]}.{b[9]}.{b[10]}"
        else:
            adv.firmware = f"v{b[10]}.{b[9]}.{b[8]}"
    if len(b) > 12:
        f2 = _bits(b[12])
        adv.extra["dual_connection"] = f2[0] == 1
        adv.extra["new_phone_mode"] = f2[1] == 1
        if f2[2] == 1:
            adv.protocol = "Berry-Ring"
    if len(b) >= 20:
        adv.classic_mac = ":".join(f"{x:02X}" for x in reversed(b[14:20]))
    return adv


async def scan(timeout: float = 8.0, name_filter: str | None = "AGM") -> list[AgmAdvert]:
    from bleak import BleakScanner  # lazy import: tests don't need bleak

    found: dict[str, AgmAdvert] = {}

    def cb(device, adv_data):
        name = adv_data.local_name or device.name or ""
        sd = adv_data.service_data or {}
        data = None
        for k, v in sd.items():
            if k.lower() == SCAN_SERVICE_UUID or k.lower().startswith("0000fe78"):
                data = v
        if data is None and name_filter and name_filter.lower() not in name.lower():
            return
        found[device.address] = parse_service_data(name, device.address, data, adv_data.rssi)

    async with BleakScanner(cb):
        import asyncio

        await asyncio.sleep(timeout)
    return sorted(found.values(), key=lambda a: -(a.rssi or -999))
