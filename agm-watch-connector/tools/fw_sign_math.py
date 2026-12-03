"""Work out the mathematics of the AGM / SiFli OTA signature block.

The official Legion Pro 1.0.44 package ends its payload with a 256-byte
high-entropy block. This tool only *checks* hypotheses about it:

* does the block directly contain a digest of a plausible signed region?
* is the block a perfect power (textbook RSA with a tiny exponent)?
* can a public modulus found inside the file (near the signature, DER/PEM
  encoded, or a raw aligned window) verify it as PKCS#1 v1.5 (with or
  without DigestInfo), textbook RSA, or a PSS-shaped block?
* both byte orders are tried, because embedded key arrays are sometimes
  stored little-endian.

It never modifies the package and cannot create a signature: forging needs
the private key, which is not part of the package. Exit code is always 0;
the report is JSON on stdout, progress on stderr.
"""
import argparse
import base64
import hashlib
import json
import math
import re
import struct
import sys
import zlib

MAGIC = b"\xaf\xef\xcd\xaf"
HDR_LEN = 0xA8
CHK_OFF = 0x14
STD_EXPONENTS = (65537, 3, 17)
DER257 = b"\x02\x82\x01\x01\x00"          # INTEGER, 0x101 bytes (00 + 256-byte modulus)
DER256 = b"\x02\x82\x01\x00"              # INTEGER, 0x100 bytes
DER_E = b"\x02\x03\x01\x00\x01"           # INTEGER, e = 65537
PEM_RE = re.compile(rb"-----BEGIN ([A-Z0-9 ]*?)-----([A-Za-z0-9+/=\s]+?)-----END \1-----")
ALGS = ("md5", "sha1", "sha256", "sha384", "sha512")


def entropy(b: bytes) -> float:
    if not b:
        return 0.0
    counts = [0] * 256
    for x in b:
        counts[x] += 1
    n = len(b)
    return -sum((v / n) * math.log2(v / n) for v in counts if v)


def iroot(n: int, e: int) -> int:
    if n <= 0:
        return 0
    x = 1 << ((n.bit_length() + e - 1) // e)
    while True:
        y = ((e - 1) * x + n // x ** (e - 1)) // e
        if y >= x:
            return x
        x = y


def region_digests(image: bytes, hdr: bytes):
    """Digests of the regions a vendor signature could plausibly cover."""
    hdr_nochk = hdr[:CHK_OFF] + hdr[CHK_OFF + 4:HDR_LEN]
    regions = {"image": image, "image_rstrip0": image.rstrip(b"\x00"),
               "hdr_nochk+image": hdr_nochk + image}
    out = {}
    for rn, blob in regions.items():
        if not blob:
            continue
        for alg in ALGS:
            out[(alg, rn)] = hashlib.new(alg, blob).digest()
    return out


def pkcs_check(rb: bytes, flat):
    """Describe rb if it decodes as a signature encoding over a known digest."""
    if len(rb) >= 18 and rb[0] == 0x00 and rb[1] == 0x01:
        try:
            sep = rb.index(0x00, 2)
        except ValueError:
            sep = -1
        if sep >= 10:
            ps = rb[2:sep]
            if all(x == 0xFF for x in ps):
                rest = rb[sep + 1:]
                for (alg, rn), h in flat.items():
                    if h in rest:
                        return {"scheme": "PKCS#1 v1.5", "digest": f"{alg}({rn})",
                                "digestinfo_head": rest[:64].hex()}
                if rest.startswith(b"\x30"):
                    return {"scheme": "PKCS#1 v1.5", "digest": "unknown DigestInfo",
                            "digestinfo_head": rest[:64].hex()}
                return {"scheme": "PKCS#1 v1.5", "digest": "unknown",
                        "rest_len": len(rest), "rest_head": rest[:64].hex()}
    for (alg, rn), h in flat.items():
        if rb.endswith(h) and not any(rb[: len(rb) - len(h)]):
            return {"scheme": "textbook RSA", "digest": f"{alg}({rn})", "align": "right"}
        if rb.startswith(h) and not any(rb[len(h):]):
            return {"scheme": "textbook RSA", "digest": f"{alg}({rn})", "align": "left"}
    if rb and rb[-1] == 0xBC:
        return {"scheme": "PSS-shaped (trailing 0xbc)", "digest": "unconfirmed"}
    return None


def collect_exponents(d: bytes):
    found = []
    for m in re.finditer(re.escape(b"\x02\x03"), d):
        b = d[m.end():m.end() + 3]
        if len(b) == 3 and b[0] and b[0] != 0x80:
            e = int.from_bytes(b, "big")
            if e & 1 and 1 < e < 1 << 24:
                found.append(e)
    ordered = list(STD_EXPONENTS)
    for e in found:
        if e not in ordered:
            ordered.append(e)
    return ordered[:10]


def analyze(path: str, sig_len: int = 256, max_tries: int = 200000,
            min_entropy: float = 7.4) -> dict:
    d = open(path, "rb").read()
    rep = {"file": path, "size": len(d), "sig_len": sig_len}
    if d[:4] != MAGIC:
        rep["error"] = "not an AGM/SiFli OTA package (bad magic)"
        return rep
    f1, f2, img_t, plen, z, chk = struct.unpack_from("<HHIIII", d, 4)
    payload = d[HDR_LEN:HDR_LEN + plen]
    if len(payload) != plen or HDR_LEN + plen != len(d) or plen <= sig_len:
        rep["error"] = f"size mismatch: header plen={plen} file={len(d)}"
        return rep
    image, sig = payload[:-sig_len], payload[-sig_len:]
    rep["header"] = {"f1": f1, "f2": f2, "img_type": img_t, "payload_len": plen,
                     "checksum": f"{chk:#010x}",
                     "checksum_is_inv_crc32_payload": (zlib.crc32(payload) ^ 0xFFFFFFFF) == chk}
    rep["sig_hex"] = sig.hex()
    s_be, s_le = int.from_bytes(sig, "big"), int.from_bytes(sig, "little")
    rep["S_bitlength"] = {"big": s_be.bit_length(), "little": s_le.bit_length()}
    flat = region_digests(image, d[:HDR_LEN])
    rep["digests"] = {f"{a}({r})": h.hex() for (a, r), h in flat.items()}
    rep["digest_inside_signature"] = [
        f"{a}({r})@{sig.find(h)}" for (a, r), h in flat.items() if h in sig]
    rep["perfect_power_exponents"] = [
        e for e in (3, 5, 17)
        if iroot(s_be, e) ** e == s_be or iroot(s_le, e) ** e == s_le]

    exponents = collect_exponents(d)
    rep["exponents_tried"] = exponents
    min_bits = 8 * sig_len - 16
    tries = 0
    hits = []
    capped = False

    def attempt(s_int, n, tag, order):
        nonlocal tries, capped
        if n <= s_int or n.bit_length() < min_bits:
            return None
        if tries >= max_tries:
            capped = True
            return None
        tries += 1
        k = (n.bit_length() + 7) // 8
        for e in exponents:
            rb = pow(s_int, e, n).to_bytes(k, "big")
            c = pkcs_check(rb, flat)
            if c:
                return {"tag": tag, "order": order, "e": e, "n_hex": format(n, "x"), **c}
        return None

    def try_window(tag, win):
        combos = (("BE", "BE", int.from_bytes(win, "big"), s_be),
                  ("LE", "LE", int.from_bytes(win, "little"), s_le),
                  ("BE", "LE", int.from_bytes(win, "big"), s_le),
                  ("LE", "BE", int.from_bytes(win, "little"), s_be))
        for n_order, s_order, n, s in combos:
            res = attempt(s, n, tag, f"S_{s_order}/n_{n_order}")
            if res:
                return res
            if capped:
                return None
        return None

    # Phase 1: explicit windows (right before the signature) and DER/PEM keys.
    explicit = [("near-sig", HDR_LEN + len(image) - sig_len),
                ("near-sig2", HDR_LEN + len(image) - 2 * sig_len)]
    for m in re.finditer(re.escape(DER257), d):
        explicit.append(("der257", m.end()))
    for m in re.finditer(re.escape(DER256), d):
        off = m.end()
        if off < len(d) and d[off] >= 0x80:
            explicit.append(("der256", off))
    for m in re.finditer(re.escape(DER_E), d):
        explicit.append(("der-e", m.end() - 5 - sig_len))
    seen = set()
    rep["explicit_candidates"] = []
    for tag, off in explicit:
        if off in seen or off < 0 or off + sig_len > len(d):
            continue
        seen.add(off)
        win = d[off:off + sig_len]
        rep["explicit_candidates"].append(f"{tag}@{off:#x}")
        if not hits and not capped:
            res = try_window(tag, win)
            if res:
                hits.append(res)
    for m in PEM_RE.finditer(d):
        try:
            blob = base64.b64decode(re.sub(rb"\s", b"", m.group(2)))
        except Exception:
            continue
        for mm in re.finditer(re.escape(DER257), blob):
            n = int.from_bytes(blob[mm.end():mm.end() + sig_len], "big")
            if not hits and not capped:
                res = attempt(s_be, n, "pem", "S_BE/n_BE")
                if res:
                    hits.append(res)
        if not hits and not capped:
            for order, s in (("BE", s_be), ("LE", s_le)):
                res = attempt(s, int.from_bytes(blob[:sig_len], "big"), "pem-raw", f"S_{order}/n_BE")
                if res:
                    hits.append(res)
    # Phase 2: raw aligned windows with an entropy filter (the key, if it is
    # a plain C array, looks random; code and padding do not).
    raw_seen = 0
    raw_kept = 0
    for off in range(0, len(d) - sig_len + 1, 4):
        if hits or capped:
            break
        win = d[off:off + sig_len]
        if not ((win[0] >= 0x80 and win[-1] & 1) or (win[-1] >= 0x80 and win[0] & 1)):
            continue
        raw_seen += 1
        if entropy(win) < min_entropy:
            continue
        raw_kept += 1
        res = try_window("raw4", win)
        if res:
            hits.append(res)
        if tries and tries % 10000 == 0:
            print(f"... tries={tries} raw_seen={raw_seen} raw_kept={raw_kept}", file=sys.stderr)
    rep["raw_scan"] = {"byte_filtered": raw_seen, "entropy_kept": raw_kept}
    rep["tries"] = tries
    rep["max_tries_hit"] = capped
    rep["hits"] = hits
    if hits:
        h = hits[0]
        bits = len(h["n_hex"].lstrip("0")) * 4
        rep["conclusion"] = (f"verified: RSA-{bits} e={h['e']} {h['scheme']} over "
                             f"{h['digest']}, modulus found as {h['tag']} ({h['order']}). "
                             "The signature math is RSA over a hash of the image; it can be "
                             "checked but not created without the private key.")
    else:
        rep["conclusion"] = ("no public key in this package verifies the block "
                             "(tried raw, DER, PEM windows, byte orders and exponents). "
                             "If the block is a signature at all, its key is stored outside "
                             "this package (bootloader / OTP) or the scheme is unidentified.")
    return rep


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("path")
    ap.add_argument("--sig-len", type=int, default=256)
    ap.add_argument("--max-tries", type=int, default=200000)
    ap.add_argument("--min-entropy", type=float, default=7.4)
    a = ap.parse_args(argv)
    rep = analyze(a.path, a.sig_len, a.max_tries, a.min_entropy)
    print(json.dumps(rep, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
