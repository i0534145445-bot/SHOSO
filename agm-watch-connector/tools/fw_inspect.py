"""Inspect an AGM / SiFli OTA image: header, strings, entropy, magic occurrences. Prints a text report."""
import collections
import glob
import hashlib
import math
import re
import struct
import sys


def entropy(b):
    if not b:
        return 0.0
    c = collections.Counter(b)
    return -sum(v / len(b) * math.log2(v / len(b)) for v in c.values())


def hexdump(b, base=0, n=None):
    out = []
    for i in range(0, len(b) if n is None else min(n, len(b)), 16):
        ch = b[i:i + 16]
        out.append(f"{base + i:08x}  {ch.hex(' '):<48}  {''.join(chr(x) if 32 <= x < 127 else '.' for x in ch)}")
    return "\n".join(out)


def main(path):
    d = open(path, "rb").read()
    r = [f"file {path} size {len(d)} sha256 {hashlib.sha256(d).hexdigest()} md5 {hashlib.md5(d).hexdigest()}"]
    r.append("== header 0..0x400\n" + hexdump(d[:0x400]))
    r.append("== header u32 LE (first 64)\n" + " ".join(f"{x:08x}" for x in struct.unpack_from("<64I", d)))
    mag = d[:4]
    offs = [m.start() for m in re.finditer(re.escape(mag), d)][:50]
    r.append(f"== magic {mag.hex()} at: {[hex(o) for o in offs]}")
    for o in offs[1:8]:
        r.append(f"-- at {o:#x}\n" + hexdump(d[o:o + 0x80], o))
    r.append("== entropy per 128KiB: " + " ".join(f"{entropy(d[i:i + 131072]):.2f}" for i in range(0, len(d), 131072)))
    zero_runs = [(m.start(), len(m.group())) for m in re.finditer(rb"(\x00{4096,}|\xff{4096,})", d)][:40]
    r.append("== long 00/FF runs: " + ", ".join(f"{a:#x}+{l:#x}" for a, l in zero_runs))
    strs = [(m.start(), m.group().decode()) for m in re.finditer(rb"[ -~]{6,}", d)]
    keys = re.compile(r"1\.0\.\d+|SF32|sifli|SiFli|version|ver|AGM|Legion|50073|build|20\d\d|bin|lcpu|hcpu|boot|ota|dfu|font|res", re.I)
    hits = [f"{o:#x} {s[:90]}" for o, s in strs if keys.search(s)]
    r.append(f"== strings total {len(strs)}, interesting {len(hits)}:\n" + "\n".join(hits[:400]))
    r.append("== tail\n" + hexdump(d[-0x200:], len(d) - 0x200))
    print("\n".join(r))


if __name__ == "__main__":
    files = sys.argv[1:] or sorted(glob.glob("fw_out/*.bin"))
    main(files[0])
