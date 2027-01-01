#!/usr/bin/env python3
"""Generate the WAR DRONE launcher icon (ICO, 48/32/16 px) with zero deps.

Classic BMP-in-ICO entries (32-bit BGRA + AND mask) so the .NET Framework
csc.exe /win32icon switch accepts it on every Windows version.
"""
import os
import struct
import sys

BG = (8, 17, 15)
TEAL = (99, 224, 168)
DIM = (37, 69, 61)
GOLD = (255, 196, 107)


def pixel(x, y, n):
    # normalize to [-1, 1]
    fx = (x + 0.5) / n * 2 - 1
    fy = (y + 0.5) / n * 2 - 1
    r2 = fx * fx + fy * fy
    # backdrop
    c = BG
    # outer targeting ring
    if 0.72 ** 2 < r2 < 0.80 ** 2:
        c = TEAL
    # crosshair
    if (abs(fx) < 0.026 and 0.18 < abs(fy) < 0.68) or (abs(fy) < 0.026 and 0.18 < abs(fx) < 0.68):
        c = DIM
    # four rotor pods (drone silhouette)
    for px, py in ((0.52, 0.52), (-0.52, 0.52), (0.52, -0.52), (-0.52, -0.52)):
        if ((fx - px) ** 2 + (fy - py) ** 2) < 0.13 ** 2:
            c = TEAL
        if ((fx - px) ** 2 + (fy - py) ** 2) < 0.055 ** 2:
            c = BG
    # arms
    if abs(abs(fx) - abs(fy)) < 0.045 and max(abs(fx), abs(fy)) < 0.62:
        c = DIM
    # central body + hot centre
    if r2 < 0.20 ** 2:
        c = TEAL
    if r2 < 0.085 ** 2:
        c = GOLD
    return c


def bmp_entry(n):
    rows = []
    for y in range(n - 1, -1, -1):  # BMP rows are bottom-up
        row = bytearray()
        for x in range(n):
            r, g, b = pixel(x, y, n)
            row += bytes((b, g, r, 255))
        rows.append(bytes(row))
    xor = b"".join(rows)
    and_row = ((n + 31) // 32) * 4
    and_mask = bytes(and_row * n)  # all zero = fully opaque
    header = struct.pack("<IiiHHIIiiII", 40, n, n * 2, 1, 32, 0, len(xor) + len(and_mask), 0, 0, 0, 0)
    return header + xor + and_mask


def make_ico(path):
    sizes = (48, 32, 16)
    images = [bmp_entry(n) for n in sizes]
    out = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    offset = 6 + 16 * len(sizes)
    for n, img in zip(sizes, images):
        out += struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(img), offset)
        offset += len(img)
    for img in images:
        out += img
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(out)
    return len(out)


if __name__ == "__main__":
    dest = sys.argv[1] if len(sys.argv) > 1 else "war-drone-windows/windows/war-drone.ico"
    print("wrote %s (%d bytes)" % (dest, make_ico(dest)))
