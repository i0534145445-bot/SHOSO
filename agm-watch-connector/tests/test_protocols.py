"""Offline tests: framing, protobuf schemas and a simulated Berry watch (bind flow)."""
import os
import queue
import struct
import sys
import threading
import time
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from agm_watch import apricot, berry, proto, scan  # noqa: E402
from agm_watch import cli  # noqa: E402


class ScanTests(unittest.TestCase):
    def test_apricot_vs_berry_bit(self):
        base = bytes([0, 0, 0, 0, 0, 0, 0x39, 0x30, 3, 2, 1])
        a = scan.parse_service_data("AGMWatchLegionPro_X", "AA", base + bytes([0b10000000, 0]))
        self.assertEqual(a.protocol, "Apricot")
        self.assertTrue(a.is_bind)
        self.assertEqual(a.firmware, "v3.2.1")  # Apricot: b8.b9.b10
        self.assertEqual(a.device_type, "12345")
        b = scan.parse_service_data("x", "AA", base + bytes([0b00000001, 0]))
        self.assertEqual(b.protocol, "Berry")
        self.assertEqual(b.firmware, "v1.2.3")  # Berry: b10.b9.b8
        self.assertFalse(b.is_bind)
        r = scan.parse_service_data("x", "AA", base + bytes([1, 0b00100000]))
        self.assertEqual(r.protocol, "Berry-Ring")

    def test_dfu(self):
        d = scan.parse_service_data("x", "AA", bytes([0, 0, 0, 0, 0, 0, 0x50, 0xC3]))
        self.assertTrue(d.dfu_mode)


class ApricotTests(unittest.TestCase):
    def test_split_and_reassemble(self):
        payload = bytes(range(256)) * 3
        header, chunks = apricot.split_outgoing(payload, 100)
        self.assertEqual(header, bytes([0, 0, 0, 0, len(chunks), 0]))
        self.assertEqual(chunks[0][:2], b"\x01\x00")
        # watch->app direction uses the same chunk layout with a u16 count header
        r = apricot.Reassembler()
        replies, msg = r.feed(bytes([0, 0, 0, 0, len(chunks), 0]))
        self.assertEqual(replies, [apricot.ACK_GO])
        for c in chunks[:-1]:
            self.assertEqual(r.feed(c), ([], None))
        replies, msg = r.feed(chunks[-1])
        self.assertEqual(replies, [apricot.ACK_DONE])
        self.assertEqual(msg, payload)

    def test_missing_chunk_requests_resend(self):
        _, chunks = apricot.split_outgoing(b"x" * 500, 100)
        r = apricot.Reassembler()
        r.feed(bytes([0, 0, 0, 0, len(chunks), 0]))
        for c in chunks[:1] + chunks[2:]:
            replies, msg = r.feed(c)
        self.assertEqual(replies, [apricot.resend_req(2)])
        replies, msg = r.feed(chunks[1])
        self.assertEqual(msg, b"x" * 500)

    def test_builders_roundtrip(self):
        m = proto.parse_partial(proto.ApricotWear, apricot.build_set_time(1_700_000_000_000, 8))
        self.assertEqual(m.id, 48)
        self.assertEqual(m.system_time.time_set.timestamp, 1_700_000_000)
        self.assertEqual(m.system_time.time_set.offset, 8)
        m = proto.parse_partial(proto.ApricotWear, apricot.build_bind_result("123"))
        self.assertEqual((m.id, m.bind_account.bind_result.user_id), (18, "123"))
        self.assertEqual(apricot.build_bind_status(), b"\x08\x10")
        m = proto.parse_partial(proto.ApricotWear, apricot.build_mtu_request())
        self.assertEqual(m.id, 0)
        self.assertTrue(m.HasField("ble_connect_parmeter_config"))

    def test_bit_order_matches_BinstrToIntArray(self):
        # BleUtils.BinstrToIntArray(0x01) -> [0,0,0,0,0,0,0,1]  (index 0 = MSB)
        self.assertEqual(scan._bits(0x01), [0, 0, 0, 0, 0, 0, 0, 1])
        self.assertEqual(scan._bits(0x80), [1, 0, 0, 0, 0, 0, 0, 0])


class BerryFrameTests(unittest.TestCase):
    def test_frame_layout(self):
        f = berry.private_frame(1)
        f.serial = 7
        self.assertEqual(f.encode().hex(), "6666485a070302" + "0400" + "01000000")
        self.assertEqual(f.ack(), bytes.fromhex("9999485a07000000"))

    def test_stream_parser_sticky_and_split(self):
        f1 = berry.Frame(berry.HEAD_DEV, 1, 1, 3, b"abc").encode()
        f2 = berry.Frame(berry.HEAD_APP, 2, 3, 2, berry.private_payload(3, b"\x00")).encode()
        ack = struct.pack("<IBBBB", berry.HEAD_ASK, 9, 0, 0, 0)
        stream = b"\x01\x02" + f1 + ack + f2
        p = berry.StreamParser()
        out = []
        for i in range(0, len(stream), 5):
            out += p.feed(stream[i:i + 5])
        kinds = [type(x).__name__ for x in out]
        self.assertEqual(kinds, ["Frame", "Ack", "Frame"])
        self.assertEqual(out[0].data, b"abc")
        self.assertEqual(out[1].serial, 9)
        self.assertEqual(berry.parse_private(out[2].data), (3, b"\x00"))

    def test_user_id_bean(self):
        self.assertEqual(berry.user_id_bean("12", "PC", "10"), b"\x0212\xbb\x02PC\x0210")

    def test_device_info_bean(self):
        d = bytes([0x39, 0x30, 3, 2, 1]) + bytes([6, 5, 4, 3, 2, 1]) + bytes([0x16, 0x15, 0x14, 0x13, 0x12, 0x11])
        d += bytes([2, 0xCD, 0xAB, 0b11000000])
        r = berry.parse_device_info_bean(d)
        self.assertEqual(r["firmware"], "v1.2.3")
        self.assertEqual(r["deviceMac"], "01:02:03:04:05:06")
        self.assertEqual(r["btMac"], "11:12:13:14:15:16")
        self.assertEqual(r["serial"], "ABCD")
        self.assertTrue(r["isBind"] and r["isSameUser"])

    def test_sewear(self):
        m = proto.parse_partial(proto.BerryWear, berry.build_set_time(1_700_000_000_000, -20).data)
        self.assertEqual((m.type, m.id, m.system_time.time_set.offset), (3, 0, -20))


class FakeBerryWatch:
    """Simulates the watch side of the SPP link for the bind flow."""

    def __init__(self):
        self.to_pc: "queue.Queue[bytes]" = queue.Queue()
        self.parser = berry.StreamParser()
        self.serial = 100
        self.got = []

    # io interface used by BerryLink
    def read(self):
        try:
            return self.to_pc.get(timeout=0.05)
        except queue.Empty:
            return b""

    def write(self, b):
        for item in self.parser.feed(b):
            if isinstance(item, berry.Frame):
                self.to_pc.put(item.ack(0))
                self.got.append(item)
                threading.Thread(target=self.handle, args=(item,), daemon=True).start()

    def close(self):
        pass

    def reply(self, cmd, data):
        self.serial += 1
        self.to_pc.put(berry.Frame(berry.HEAD_DEV, self.serial, 3, 2, berry.private_payload(cmd, data)).encode())

    def handle(self, f):
        if f.event == 3:
            cmd, d = berry.parse_private(f.data)
            if cmd == 1:
                self.reply(1, b"1.0.0")
            elif cmd == 2:
                info = bytes([0x39, 0x30, 3, 2, 1]) + bytes(12) + bytes([0, 0])  # not bound
                self.reply(2, info)
                time.sleep(0.2)  # "user presses OK on the watch"
                self.reply(3, b"\x00")
            elif cmd == 4:
                self.reply(4, b"\x00")


class BerryBindSimulation(unittest.TestCase):
    def test_bind_flow(self):
        cli.CONFIG = os.path.join(os.path.dirname(__file__), "_tmp_cfg.json")
        watch = FakeBerryWatch()
        logs = []
        cli.log = logs.append
        link = berry.BerryLink(watch, logs.append)
        a = SimpleNamespace(h24=None, app="x", title="t", text="x")
        try:
            link.send(berry.private_frame(1))
            self.assertIsNotNone(link.wait(berry.is_private(1), 2))
            cli.berry_action(link, "bind", a, "12345678")
        finally:
            link.close()
            if os.path.exists(cli.CONFIG):
                os.remove(cli.CONFIG)
        self.assertIn("BIND OK", logs)
        kinds = [(f.event, f.type) for f in watch.got]
        self.assertEqual(kinds[-1], (1, 3))  # set-time protobuf sent last
        cmds = [berry.parse_private(f.data)[0] for f in watch.got if f.event == 3]
        self.assertEqual(cmds, [1, 2, 4])


if __name__ == "__main__":
    unittest.main()


class FakeGattWatch:
    """Fake bleak client implementing the watch side of the Apricot framing."""

    def __init__(self, link):
        self.link = link
        self.cb = {1: link._make_cb(1), 2: link._make_cb(2)}
        self.expect = 0
        self.parts = {}
        self.received = []

    async def write_gatt_char(self, uuid, data, response=True):
        import asyncio
        data = bytes(data)
        if uuid == apricot.CH[2]:
            if data[:4] == b"\x00\x00\x00\x00":
                self.expect, self.parts = data[4], {}
                self.cb[2](None, bytearray([0, 0, 1, 1, 0, 0]))
                return
            idx = data[0] | data[1] << 8
            self.parts[idx] = data[2:]
            if len(self.parts) == self.expect:
                msg = b"".join(self.parts[i] for i in range(1, self.expect + 1))
                self.received.append(msg)
                self.cb[2](None, bytearray([0, 0, 1, 3, 0, 0]))
                req = proto.parse_partial(proto.ApricotWear, msg)
                asyncio.get_running_loop().call_later(0.01, self.answer, req)
        # writes on char 01 (ACK_GO / ACK_DONE) are just accepted

    def answer(self, req):
        resp = proto.ApricotWear(id=req.id)
        if req.id == apricot.GET_DEVICE_INFO:
            di = resp.device.device_info
            di.firmware_version, di.equipment_number, di.mac, di.serial_number = "1.0.7", "x" * 300, "AA", "SN"
            di.device_battery_status.capacity = 87
        out = proto.serialize(resp)
        _, chunks = apricot.split_outgoing(out, 50)
        self.cb[1](None, bytearray([0, 0, 0, 0, len(chunks), 0]))
        for c in chunks:
            self.cb[1](None, bytearray(c))


class ApricotLinkSimulation(unittest.TestCase):
    def test_request_device_info(self):
        import asyncio

        async def go():
            link = apricot.ApricotLink("AA", lambda s: None)
            link._loop = asyncio.get_running_loop()
            link.write_len = 40
            link.client = FakeGattWatch(link)
            payload = apricot.build_notification("app", "t", "y" * 200)
            await link.send(payload)
            self.assertEqual(link.client.received[-1], payload)
            r = await link.request(apricot.wear(apricot.GET_DEVICE_INFO), apricot.GET_DEVICE_INFO, 2)
            return r

        r = asyncio.run(go())
        self.assertEqual(r.device.device_info.firmware_version, "1.0.7")
        self.assertEqual(r.device.device_info.device_battery_status.capacity, 87)
