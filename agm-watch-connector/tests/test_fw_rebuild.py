import os
import struct
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import fw_rebuild as fw  # noqa: E402


class FwRebuildTest(unittest.TestCase):
    def _pkg(self):
        img, sig = os.urandom(8192), os.urandom(256)
        body = img + sig
        hdr = fw.MAGIC + struct.pack("<HHIIII", 0x2C, 1, 3, len(body), 0,
                                     zlib.crc32(body) ^ 0xFFFFFFFF) + b"\0" * (0xA8 - 0x18)
        return hdr + body

    def test_roundtrip_identical_and_checksum_found(self):
        d = self._pkg()
        p = fw.unpack(d)
        self.assertEqual(fw.find_checksum(p), "~crc32(image+sig)")
        self.assertEqual(fw.pack(p, p["checksum"]), d)
        with tempfile.TemporaryDirectory() as t:
            src, dst = os.path.join(t, "a.bin"), os.path.join(t, "b.bin")
            open(src, "wb").write(d)
            self.assertEqual(fw.main(src, dst), 0)

    def test_rejects_bad_magic(self):
        with self.assertRaises(ValueError):
            fw.unpack(b"\0" * 400)


if __name__ == "__main__":
    unittest.main()
