import hashlib
import os
import secrets
import struct
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import fw_sign_math as fsm  # noqa: E402

MAGIC = b"\xaf\xef\xcd\xaf"


def _is_probable_prime(n, rounds=20):
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31):
        if n % p == 0:
            return n == p
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _gen_prime(bits):
    while True:
        x = secrets.randbits(bits) | (1 << (bits - 1)) | 1
        if _is_probable_prime(x):
            return x


def _rsa_keypair(bits=256):
    p, q = _gen_prime(bits), _gen_prime(bits)
    n = p * q
    e = 65537
    d = pow(e, -1, (p - 1) * (q - 1))
    return n, e, d


def _package(image, sig):
    payload = image + sig
    chk = zlib.crc32(payload) ^ 0xFFFFFFFF
    hdr = MAGIC + struct.pack("<HHIIII", 0x2C, 1, 3, len(payload), 0, chk) \
        + b"\x00" * (0xA8 - 0x18)
    assert len(hdr) == 0xA8
    with tempfile.TemporaryDirectory() as t:
        path = os.path.join(t, "pkg.bin")
        with open(path, "wb") as fh:
            fh.write(hdr + payload)
        yield path


class FwSignMathTest(unittest.TestCase):
    def test_detects_synthetic_pkcs1v15_signature(self):
        n, e, d = _rsa_keypair()
        sig_len = (n.bit_length() + 7) // 8
        image = os.urandom(3000) + n.to_bytes(sig_len, "big")
        di = (bytes.fromhex("3031300d060960864801650304020105000420")
              + hashlib.sha256(image).digest())
        ps_len = sig_len - 3 - len(di)
        self.assertGreaterEqual(ps_len, 8)
        em = b"\x00\x01" + b"\xff" * ps_len + b"\x00" + di
        m = int.from_bytes(em, "big")
        self.assertLess(m, n)
        sig = pow(m, d, n).to_bytes(sig_len, "big")
        for path in _package(image, sig):
            rep = fsm.analyze(path, sig_len=sig_len, max_pow=5000)
        self.assertTrue(rep.get("hits"), rep)
        hit = rep["hits"][0]
        self.assertEqual(hit["e"], 65537)
        self.assertIn("sha256(image)", hit["digest"])
        self.assertTrue(rep["header"]["checksum_is_inv_crc32_payload"])

    def test_detects_synthetic_pss_signature(self):
        # SHA-256 PSS with a 32-byte salt needs emLen >= 66, so a 512-bit key
        # is too small: use a 768-bit one. The modulus must also be inside the
        # image so the scan can find it, and EM must be < n for a real RSA sig.
        n, e, d = _rsa_keypair(384)
        sig_len = (n.bit_length() + 7) // 8
        while True:
            image = os.urandom(2048) + n.to_bytes(sig_len, "big")
            mhash = hashlib.sha256(image).digest()
            hlen = len(mhash)
            dblen = sig_len - hlen - 1
            salt = os.urandom(hlen)
            h = hashlib.sha256(b"\x00" * 8 + mhash + salt).digest()
            db = b"\x00" * (dblen - hlen - 1) + b"\x01" + salt
            em = bytes(a ^ b for a, b in zip(db, fsm.mgf1(h, dblen, "sha256"))) + h + b"\xbc"
            self.assertEqual(len(em), sig_len)
            m = int.from_bytes(em, "big")
            if m < n:
                break
        sig = pow(m, d, n).to_bytes(sig_len, "big")
        for path in _package(image, sig):
            rep = fsm.analyze(path, sig_len=sig_len, max_pow=5000)
        self.assertTrue(rep.get("hits"), rep)
        self.assertEqual(rep["hits"][0]["scheme"], "RSA-PSS")
        self.assertIn("sha256(image)", rep["hits"][0]["digest"])

    def test_pkcs_check_known_vector(self):
        h = hashlib.sha256(b"x").digest()
        di = bytes.fromhex("3031300d060960864801650304020105000420") + h
        em = b"\x00\x01" + b"\xff" * 10 + b"\x00" + di
        flat = {("sha256", "image"): h}
        got = fsm.pkcs_check(em + b"\x00" * (256 - len(em)), flat)
        self.assertEqual(got["digest"], "sha256(image)")
        self.assertIsNone(fsm.pkcs_check(b"\x02" * 256, flat))
        # trailing 0xbc alone must NOT be accepted as a hit
        self.assertIsNone(fsm.pss_verify(b"\x02" * 255 + b"\xbc", flat))


if __name__ == "__main__":
    unittest.main()
