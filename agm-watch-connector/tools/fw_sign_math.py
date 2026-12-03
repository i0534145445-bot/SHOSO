"""Work out the mathematics of the AGM / SiFli OTA signature block.

The official Legion Pro 1.0.44 package ends its payload with a 256-byte
high-entropy block. This tool only *checks* hypotheses about it:

* does the block directly contain a digest of a plausible signed region?
* is the block a perfect power (textbook RSA with a tiny exponent)?
* can a public modulus found inside the file (near the signature, DER/PEM
  encoded, or a raw aligned window) verify it as PKCS#1 v1.5 (with or
  without DigestInfo), textbook RSA, or RSA-PSS (full check, not a hint)?
* both byte orders are tried, because embedded key arrays are sometimes
  stored little-endian.

Only structurally strong decodings count as a hit: a random block passing
"last byte 0xbc" is NOT a PSS verification. It never modifies the package
and cannot create a signature: forging needs the private key. Exit code is
always 0; the report is JSON on stdout, progress on stderr.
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
LOG2 = {v: math.log2(v) for v in range(1, 257)}


def entropy(b: bytes) -> float:
    if not b:
        return 0.0
    from collections import Counter
    counts = Counter(b)
    n = len(b)
    return -sum((v / n) * (LOG2[v] - math.log2(n)) for v in counts.values())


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


def mgf1(seed: bytes, length: int, alg: str) -> bytes:
    out = bytearray()
    c = 0
    while len(out) < length:
        out += hashlib.new(alg, seed + c.to_bytes(4, "big")).digest()
        c += 1
    return bytes(out[:length])


def pkcs_check(rb: bytes, flat):
    """Describe rb if it decodes as PKCS#1 v1.5 (or textbook RSA) over a known digest."""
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
    return None


def pss_verify(rb: bytes, flat):
    """Full RSA-PSS check (RFC 8017): trailing 0xbc alone proves nothing."""
    if not rb or rb[-1] != 0xBC:
        return None
    emlen = len(rb)
    for (alg, rn), mhash in flat.items():
        hlen = len(mhash)
        dblen = emlen - hlen - 1
        if dblen < 1:
            continue
        h = rb[dblen:dblen + hlen]
        masked = rb[:dblen]
        for slen in (hlen, 0):
            if dblen < slen + 1:
                continue
            db = bytes(a ^ b for a, b in zip(masked, mgf1(h, dblen, alg)))
            ps_len = dblen - slen - 1
            if any(db[:ps_len]) or db[ps_len] != 0x01:
                continue
            salt = db[ps_len + 1:]
            h2 = hashlib.new(alg, b"\x00" * 8 + mhash + salt).digest()
            if h2 == h:
                return {"scheme": "RSA-PSS", "digest": f"{alg}({rn})", "saltLen": slen}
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


def analyze(path: str, sig_len: int = 256, max_pow: int = 6000000,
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

    pem_kinds = [m.group(1).decode(errors="replace") for m in PEM_RE.finditer(d)]
    rep["pem_matches"] = pem_kinds
    exponents = collect_exponents(d)
    rep["exponents_tried_explicit"] = exponents
    min_bits = 8 * sig_len - 16
    pow_count = 0
    hits = []
    capped = False

    def attempt(s_int, n, tag, order, exps):
        nonlocal pow_count, capped
        if n <= s_int or n.bit_length() < min_bits:
            return None
        k = (n.bit_length() + 7) // 8
        for e in exps:
            if pow_count >= max_pow:
                capped = True
                return None
            pow_count += 1
            rb = pow(s_int, e, n).to_bytes(k, "big")
            c = pkcs_check(rb, flat) or pss_verify(rb, flat)
            if c:
                return {"tag": tag, "order": order, "e": e, "n_hex": format(n, "x"), **c}
        return None

    def try_window(tag, win, exps, mixed=True):
        combos = [("BE/BE", int.from_bytes(win, "big"), s_be),
                  ("LE/LE", int.from_bytes(win, "little"), s_le)]
        if mixed:
            combos += [("BE/LE", int.from_bytes(win, "big"), s_le),
                       ("LE/BE", int.from_bytes(win, "little"), s_be)]
        for order, n, s in combos:
            res = attempt(s, n, tag, order, exps)
            if res or capped:
                return res
        return None

    # Phase A: explicit windows (right before the signature), DER, PEM keys.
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
        rep["explicit_candidates"].append(f"{tag}@{off:#x}")
        if not hits and not capped:
            res = try_window(tag, d[off:off + sig_len], exponents)
            if res:
                hits.append(res)
    # Text-encoded keys: bare hex (512 chars), colon/space hex, base64 (incl. PEM bodies).
    str_cands = []

    def add_text_key(tag, n_bytes):
        if len(n_bytes) == sig_len:
            str_cands.append((tag, int.from_bytes(n_bytes, "big")))
        elif len(n_bytes) == sig_len - 1:
            str_cands.append((tag, int.from_bytes(b"\x00" + n_bytes, "big")))

    for m in re.finditer(rb"\b(?:[0-9a-fA-F]{2}){%d,%d}\b" % (sig_len // 2 - 2, sig_len // 2), d):
        raw = bytes.fromhex(m.group().decode())
        add_text_key(f"hexstr@{m.start():#x}", b"\x00" * (sig_len - len(raw)) + raw)
    for m in re.finditer(rb"(?:[0-9a-fA-F]{2}[: ]){%d}[0-9a-fA-F]{2}" % (sig_len - 1), d):
        add_text_key(f"colhex@{m.start():#x}",
                     bytes.fromhex(m.group().decode().replace(":", "").replace(" ", "")))
    for m in re.finditer(rb"[A-Za-z0-9+/]{%d}={0,2}" % (4 * ((sig_len + 2) // 3) - 4), d):
        try:
            blob = base64.b64decode(m.group())
        except Exception:
            continue
        der = list(re.finditer(re.escape(DER257), blob))
        if der:
            n_bytes = blob[der[0].end():der[0].end() + sig_len]
            add_text_key(f"b64der@{m.start():#x}", n_bytes)
        elif len(blob) == sig_len:
            add_text_key(f"b64raw@{m.start():#x}", blob)
    rep["text_key_candidates"] = [t for t, _ in str_cands]
    for tag, n in str_cands:
        if not hits and not capped:
            for order, s in (("S_BE/n_BE", s_be), ("S_LE/n_LE", s_le),
                             ("S_BE/n_LE", s_le), ("S_LE/n_BE", s_be)):
                res = attempt(s, n, tag, order, exponents)
                if res:
                    hits.append(res)
                    break
    for m in PEM_RE.finditer(d):
        try:
            blob = base64.b64decode(re.sub(rb"\s", b"", m.group(2)))
        except Exception:
            continue
        for mm in re.finditer(re.escape(DER257), blob):
            n = int.from_bytes(blob[mm.end():mm.end() + sig_len], "big")
            if not hits and not capped:
                res = attempt(s_be, n, "pem-der", "S_BE/n_BE", exponents)
                if res:
                    hits.append(res)
    # Strings that hint where verification code / keys live.
    strong, weak = [], []
    for m in re.finditer(rb"[\x20-\x7e]{6,}", d):
        s = m.group().decode(errors="replace")
        if re.search(r"(?i)rsa|pubkey|public.?key|modulus|signatur", s):
            strong.append(f"{m.start():#x} {s[:90]}")
        elif re.search(r"(?i)(verify|signature|sign)\w*.{0,24}(ota|firm|image|package|dfu|updat)"
                       r"|(ota|firm|image|package|dfu|updat)\w*.{0,24}(verify|signature|sign)", s):
            weak.append(f"{m.start():#x} {s[:90]}")
        if len(strong) >= 40 and len(weak) >= 20:
            break
    rep["keyish_strings"] = {"strong": strong[:40], "ota_sign": weak[:20]}
    # Phase B: raw aligned windows (a plain C array key), entropy-filtered.
    kept = []
    raw_seen = 0
    for off in range(0, len(d) - sig_len + 1, 4):
        win = d[off:off + sig_len]
        if not ((win[0] >= 0x80 and win[-1] & 1) or (win[-1] >= 0x80 and win[0] & 1)):
            continue
        raw_seen += 1
        if entropy(win) >= min_entropy:
            kept.append(off)
    rep["raw_scan"] = {"byte_filtered": raw_seen, "entropy_kept": len(kept)}
    for order in ("BE", "LE"):
        if hits or capped:
            break
        for i, off in enumerate(kept):
            win = d[off:off + sig_len]
            if order == "BE":
                res = attempt(s_be, int.from_bytes(win, "big"), "raw4", "S_BE/n_BE", STD_EXPONENTS)
            else:
                res = attempt(s_le, int.from_bytes(win, "little"), "raw4", "S_LE/n_LE", STD_EXPONENTS)
            if res:
                hits.append(res)
                break
            if capped:
                break
            if i and i % 50000 == 0:
                print(f"... raw {order}: {i}/{len(kept)} pow={pow_count}", file=sys.stderr)
    rep["pow_count"] = pow_count
    rep["max_pow_hit"] = capped
    rep["hits"] = hits
    if hits:
        h = hits[0]
        bits = (len(h["n_hex"].lstrip("0")) * 4 + 3) // 4 * 4
        rep["conclusion"] = (f"verified: RSA-{bits} e={h['e']} {h['scheme']} over "
                             f"{h['digest']}, modulus found as {h['tag']} ({h['order']}). "
                             "The signature math is RSA over a hash of the image; it can be "
                             "checked but not created without the private key.")
    else:
        rep["conclusion"] = ("no public key in this package verifies the block "
                             "(raw, DER and PEM windows, both byte orders, standard "
                             "exponents; full PKCS#1 v1.5 / textbook / PSS checks). "
                             "If the block is a signature at all, its key is stored "
                             "outside this package (bootloader / OTP) or the scheme "
                             "is unidentified.")
    return rep


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("path")
    ap.add_argument("--sig-len", type=int, default=256)
    ap.add_argument("--max-pow", type=int, default=6000000)
    ap.add_argument("--min-entropy", type=float, default=7.4)
    a = ap.parse_args(argv)
    rep = analyze(a.path, a.sig_len, a.max_pow, a.min_entropy)
    print(json.dumps(rep, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
