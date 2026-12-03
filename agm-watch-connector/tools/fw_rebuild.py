"""Unpack and rebuild an official AGM / SiFli OTA package, then verify the rebuild is byte-identical.

Layout found in Legion Pro 1.0.44 (6,291,624 bytes):
  0x000  u32 magic AF EF CD AF
  0x004  u16 0x002c, u16 0x0001, u32 3   (header format / version / image type)
  0x00c  u32 payload length (0x600000)
  0x010  u32 0
  0x014  u32 checksum
  0x018  zero padding up to 0xa8
  0x0a8  payload: Cortex-M33 image (vector table first) ... last 256 bytes = signature block
The rebuild only reuses the original parts, so it can be checked. It does not create modified firmware:
the image carries a 256-byte signature that only AGM/SiFli can produce.
"""
import hashlib
import json
import os
import struct
import sys
import zlib

HDR_LEN = 0xA8
SIG_LEN = 0x100
MAGIC = b"\xaf\xef\xcd\xaf"


def crc32_mpeg(data: bytes) -> int:
    crc = 0xFFFFFFFF
    tbl = [0] * 256
    for i in range(256):
        c = i << 24
        for _ in range(8):
            c = ((c << 1) ^ 0x04C11DB7) if c & 0x80000000 else (c << 1)
        tbl[i] = c & 0xFFFFFFFF
    for b in data:
        crc = ((crc << 8) & 0xFFFFFFFF) ^ tbl[((crc >> 24) ^ b) & 0xFF]
    return crc


def unpack(d: bytes) -> dict:
    if d[:4] != MAGIC:
        raise ValueError("not an AGM/SiFli OTA package (bad magic)")
    f1, f2, img_type, plen, z, chk = struct.unpack_from("<HHIIII", d, 4)
    payload = d[HDR_LEN:HDR_LEN + plen]
    if len(payload) != plen or HDR_LEN + plen != len(d):
        raise ValueError(f"size mismatch: header says {plen}, file has {len(d) - HDR_LEN}")
    sp, reset = struct.unpack_from("<II", payload, 0)
    return {"hdr_f1": f1, "hdr_f2": f2, "img_type": img_type, "payload_len": plen, "reserved": z,
            "checksum": chk, "header_tail": d[0x18:HDR_LEN], "image": payload[:-SIG_LEN],
            "signature": payload[-SIG_LEN:], "initial_sp": sp, "reset_vector": reset}


def find_checksum(p: dict):
    img, sig = p["image"], p["signature"]
    cands = {"crc32(image+sig)": lambda: zlib.crc32(img + sig),
             "crc32(image)": lambda: zlib.crc32(img),
             "crc32_mpeg2(image+sig)": lambda: crc32_mpeg(img + sig),
             "crc32_mpeg2(image)": lambda: crc32_mpeg(img),
             "~crc32(image+sig)": lambda: zlib.crc32(img + sig) ^ 0xFFFFFFFF,
             "sum32(image+sig)": lambda: sum(img + sig) & 0xFFFFFFFF,
             "sum32(image)": lambda: sum(img) & 0xFFFFFFFF}
    for name, fn in cands.items():
        if fn() == p["checksum"]:
            return name
    return None


def pack(p: dict, checksum: int) -> bytes:
    payload = p["image"] + p["signature"]
    hdr = MAGIC + struct.pack("<HHIIII", p["hdr_f1"], p["hdr_f2"], p["img_type"], len(payload),
                              p["reserved"], checksum) + p["header_tail"]
    assert len(hdr) == HDR_LEN
    return hdr + payload


def main(src, dst):
    d = open(src, "rb").read()
    p = unpack(d)
    algo = find_checksum(p)
    out_dir = os.path.splitext(dst)[0] + "_parts"
    os.makedirs(out_dir, exist_ok=True)
    open(os.path.join(out_dir, "image.bin"), "wb").write(p["image"])
    open(os.path.join(out_dir, "signature.bin"), "wb").write(p["signature"])
    # recompute the checksum from the parts when the algorithm is known
    chk = p["checksum"]
    if algo:
        img, sig = p["image"], p["signature"]
        chk = {"crc32(image+sig)": zlib.crc32(img + sig), "crc32(image)": zlib.crc32(img),
               "crc32_mpeg2(image+sig)": crc32_mpeg(img + sig), "crc32_mpeg2(image)": crc32_mpeg(img),
               "~crc32(image+sig)": zlib.crc32(img + sig) ^ 0xFFFFFFFF,
               "sum32(image+sig)": sum(img + sig) & 0xFFFFFFFF, "sum32(image)": sum(img) & 0xFFFFFFFF}[algo]
    rebuilt = pack(p, chk)
    open(dst, "wb").write(rebuilt)
    rep = {"source_sha256": hashlib.sha256(d).hexdigest(), "rebuilt_sha256": hashlib.sha256(rebuilt).hexdigest(),
           "identical": rebuilt == d, "size": len(rebuilt), "checksum": f"{p['checksum']:#010x}",
           "checksum_algorithm": algo, "header": [p["hdr_f1"], p["hdr_f2"], p["img_type"]],
           "payload_len": p["payload_len"], "image_len": len(p["image"]),
           "initial_sp": f"{p['initial_sp']:#010x}", "reset_vector": f"{p['reset_vector']:#010x}",
           "signature_sha256": hashlib.sha256(p["signature"]).hexdigest()[:16],
           "image_sha256": hashlib.sha256(p["image"]).hexdigest()}
    print("== REBUILD\n" + json.dumps(rep, indent=2))
    return 0 if rep["identical"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "rebuilt.bin"))
