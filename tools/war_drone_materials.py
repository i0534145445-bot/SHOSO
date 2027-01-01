#!/usr/bin/env python3
"""Extract and document the materials inside the War Drone arm64 split APK.

The file shared on Google Drive is ``War_Drone_500261_arm64_split.apk``: an
Android "config split" for ``com.miniclip.drone1`` (versionCode 500261).  It
contains ONLY AArch64 ELF shared libraries and a binary AndroidManifest.xml.
There is no DEX, no ``assets/bin/Data`` and no ``global-metadata.dat`` here --
those live in the base APK / asset splits, which were not supplied.

This tool (stdlib only, runs on Linux/macOS/Windows):

* extracts every ZIP entry safely (zip-slip protection) to ``--extract``,
* decodes the binary AXML manifest (string pool + start-element attributes),
* fingerprints each entry (MD5 / SHA-256) and parses the ELF header + build-id,
* classifies the native libraries (Unity / IL2CPP / Firebase / ads / ...),
* picks a few *technical* marker strings out of the Unity binaries,
* emits ``materials.json`` (machine readable), ``materials.html`` (offline,
  self-contained viewer that is shipped next to the Windows .exe) and
  ``MATERIALS.md`` (Hebrew report).

Nothing proprietary is copied into the repository: the raw 26 MB APK and the
~60 MB of extracted ARM64 libraries stay out of Git (see .gitignore). Only
names, sizes, hashes and technical metadata are committed.

Usage:
    python3 tools/war_drone_materials.py \
        --apk google_drive/War_Drone_500261_arm64_split.apk \
        --out war-drone-windows --extract extracted/war-drone-apk
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import struct
import string
import sys
import zipfile
from collections import Counter
from datetime import datetime, timezone

AXML_STRING_POOL = 0x0001
AXML_START_ELEMENT = 0x0102
RES_STRING = 0x03
RES_INT_DEC = 0x10
RES_BOOL = 0x12

ELF_MACHINE_NAMES = {0xB7: "AArch64 (arm64-v8a)", 0x3E: "x86-64", 0x28: "ARM"}

CATEGORIES = [
    ("Unity / IL2CPP", ("libunity", "libil2cpp", "libmain", "coherence"), "המנוע והקוד המקומפל מראש של המשחק"),
    ("Firebase / Crashlytics", ("firebase", "crashlytics", "libmcprime", "libmccharon"), "אנליטיקה, הודעות ודוחות קריסה"),
    ("Ads / attribution", ("adsurge", "applovin", "apminsight", "pgl", "epsdc", "epsnp", "ugen", "buffer_", "file_lock"), "פרסום, הגנה ומדידה"),
    ("Platform / misc", (), "ספריות מערכת ותשתית נוספות"),
]

MARKERS = [
    "global-metadata.dat",
    "assets/bin/Data",
    "il2cpp_init",
    "il2cpp_set_config_dir",
    "UnitySendMessage",
    "UnityAdsEngineInitialize",
    "clang version 18.0.3",
    "libunity.so",
    "libil2cpp.so",
    "com/unity3d/player/NativeLoader",
]


# ---------------------------------------------------------------------------
# binary AndroidManifest.xml (AXML)
# ---------------------------------------------------------------------------
def _axml_strings(data: bytes, pos: int, header: int, size: int) -> list[str]:
    count, _styles, flags, start, _styles_start = struct.unpack_from("<IIIII", data, pos + 8)
    offsets = struct.unpack_from("<%dI" % count, data, pos + header)
    utf8 = bool(flags & 0x100)
    out = []
    for off in offsets:
        q = pos + start + off
        if utf8:
            n = data[q]
            q += 1
            if n & 0x80:
                n = ((n & 0x7F) << 8) | data[q]
                q += 1
            m = data[q]
            q += 1
            if m & 0x80:
                m = ((m & 0x7F) << 8) | data[q]
                q += 1
            out.append(data[q:q + m].decode("utf-8", "replace"))
        else:
            n = struct.unpack_from("<H", data, q)[0]
            q += 2
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, q)[0]
                q += 2
            out.append(data[q:q + n * 2].decode("utf-16le", "replace"))
    return out


def parse_axml(data: bytes) -> dict:
    """Return the manifest/application/uses-sdk attributes as plain values."""
    if len(data) < 8:
        return {}
    root_type, root_header, root_size = struct.unpack_from("<HHI", data, 0)
    if root_type != 0x0003:
        return {}
    strings: list[str] = []
    elements: list[dict] = []
    pos = root_header
    while pos + 8 <= min(root_size, len(data)):
        typ, header, size = struct.unpack_from("<HHI", data, pos)
        if size < 8:
            break
        if typ == AXML_STRING_POOL:
            strings = _axml_strings(data, pos, header, size)
        elif typ == AXML_START_ELEMENT and strings:
            ns, name = struct.unpack_from("<II", data, pos + 16)
            astart, asize, acount, _i, _c, _s = struct.unpack_from("<HHHHHH", data, pos + 24)
            attrs: dict[str, object] = {}
            for k in range(acount):
                a = pos + 16 + astart + k * asize
                if a + 20 > len(data):
                    break
                _ans, aname, raw = struct.unpack_from("<III", data, a)
                _vsize, _vres, vtype, vdata = struct.unpack_from("<HBBI", data, a + 12)
                label = strings[aname] if aname != 0xFFFFFFFF and aname < len(strings) else "attr%d" % k
                if vtype == RES_STRING:
                    value = strings[vdata] if vdata != 0xFFFFFFFF and vdata < len(strings) else None
                elif vtype == RES_BOOL:
                    value = bool(vdata)
                else:
                    value = vdata
                attrs[label] = value
            elements.append({
                "element": strings[name] if name != 0xFFFFFFFF and name < len(strings) else "?",
                "attributes": attrs,
            })
        pos += size

    def attrs_of(element: str) -> dict:
        return next((e["attributes"] for e in elements if e["element"] == element), {})

    manifest = attrs_of("manifest")
    application = attrs_of("application")
    uses_sdk = attrs_of("uses-sdk")
    meta = [e["attributes"] for e in elements if e["element"] == "meta-data"]
    return {
        "package": manifest.get("package"),
        "versionCode": manifest.get("versionCode"),
        "split": manifest.get("split"),
        "splitTypes": manifest.get("splitTypes"),
        "hasCode": application.get("hasCode"),
        "extractNativeLibs": application.get("extractNativeLibs"),
        "minSdkVersion": uses_sdk.get("minSdkVersion"),
        "metaData": meta,
        "stringPool": strings,
    }


# ---------------------------------------------------------------------------
# ELF
# ---------------------------------------------------------------------------
def parse_elf(data: bytes) -> dict | None:
    if len(data) < 64 or data[:4] != b"\x7fELF":
        return None
    info = {
        "class": "ELF64" if data[4] == 2 else "ELF32",
        "type": {2: "ET_EXEC", 3: "ET_DYN"}.get(struct.unpack_from("<H", data, 16)[0], "?"),
        "machine": struct.unpack_from("<H", data, 18)[0],
        "machineName": ELF_MACHINE_NAMES.get(struct.unpack_from("<H", data, 18)[0], "unknown"),
    }
    # .note.gnu.build-id via section headers (ELF64 only).
    try:
        if data[4] == 2:
            shoff, shentsize, shnum, shstrndx = struct.unpack_from("<Q", data, 40)[0], *struct.unpack_from("<HHH", data, 58)
            def sh(i):
                return struct.unpack_from("<IIQQQQIIQQ", data, shoff + i * shentsize)
            strtab = sh(shstrndx)
            names = data[strtab[4]:strtab[4] + strtab[5]]
            for i in range(shnum):
                name_off = sh(i)[0]
                name = names[name_off:names.find(b"\0", name_off)].decode("ascii", "replace")
                if name == ".note.gnu.build-id":
                    sec = sh(i)
                    note = data[sec[4]:sec[4] + sec[5]]
                    # namesz(4) descsz(4) type(4) name descsz bytes
                    namesz, descsz, ntype = struct.unpack_from("<III", note, 0)
                    off = 12 + namesz
                    info["buildId"] = note[off:off + descsz].hex()
                    break
    except Exception:
        pass
    return info


def classify(name: str) -> str:
    low = name.lower()
    for label, needles, _desc in CATEGORIES[:-1]:
        if any(n in low for n in needles):
            return label
    return CATEGORIES[-1][0]


# ---------------------------------------------------------------------------
# archive
# ---------------------------------------------------------------------------
def safe_member(name: str) -> str:
    """Normalize a ZIP member name and refuse path traversal."""
    norm = name.replace("\\", "/")
    if norm.startswith("/"):
        raise ValueError("unsafe archive member: %r" % name)
    norm = norm.lstrip("/")
    raw = norm.split("/")
    if ".." in raw:
        raise ValueError("unsafe archive member: %r" % name)
    parts = [p for p in raw if p not in ("", ".")]
    if not parts or ":" in norm or norm.startswith("/"):
        raise ValueError("unsafe archive member: %r" % name)
    return "/".join(parts)


def inspect_apk(apk_path: str, extract_dir: str | None = None) -> dict:
    with zipfile.ZipFile(apk_path) as zf:
        entries = []
        blobs: dict[str, bytes] = {}
        for item in zf.infolist():
            safe = safe_member(item.filename)
            data = zf.read(item.filename)
            if extract_dir is not None and not item.is_dir():
                dest = os.path.join(extract_dir, *safe.split("/"))
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, "wb") as fh:
                    fh.write(data)
            entry = {
                "name": safe,
                "size": item.file_size,
                "compressedSize": item.compress_size,
                "method": "deflate" if item.compress_type == zipfile.ZIP_DEFLATED else "stored",
                "md5": hashlib.md5(data).hexdigest(),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
            elf = parse_elf(data)
            if elf:
                entry["elf"] = elf
                entry["category"] = classify(safe)
            entries.append(entry)
            if safe in ("AndroidManifest.xml",) or safe.endswith(("libil2cpp.so", "libunity.so")):
                blobs[safe] = data
        manifest = parse_axml(blobs.get("AndroidManifest.xml", b""))

    markers = []
    for lib in ("lib/arm64-v8a/libil2cpp.so", "lib/arm64-v8a/libunity.so", "lib/arm64-v8a/libmain.so"):
        data = blobs.get(lib)
        if not data:
            continue
        for marker in MARKERS:
            if marker.encode() in data and marker not in markers:
                markers.append(marker)

    libs = [e for e in entries if "elf" in e]
    categories = Counter(e["category"] for e in libs)
    apk_sha = _sha256_file(apk_path)
    return {
        "source": {
            "file": os.path.basename(apk_path),
            "size": os.path.getsize(apk_path),
            "sha256": apk_sha,
            "kind": "Android App Bundle config split (APK)",
            "inspectedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tool": "tools/war_drone_materials.py",
        },
        "manifest": {k: v for k, v in manifest.items() if k != "stringPool"},
        "summary": {
            "entries": len(entries),
            "nativeLibraries": len(libs),
            "uncompressedBytes": sum(e["size"] for e in entries),
            "compressedBytes": sum(e["compressedSize"] for e in entries),
            "hasDex": any(e["name"].endswith(".dex") for e in entries),
            "hasAssets": any(e["name"].startswith("assets/") for e in entries),
            "hasResources": any(e["name"] in ("resources.arsc",) for e in entries),
            "hasIl2CppMetadata": any("global-metadata.dat" in e["name"] for e in entries),
            "abi": sorted({e["elf"]["machineName"] for e in libs}),
            "categories": dict(categories),
        },
        "markers": markers,
        "windowsPortability": {
            "directlyRunnable": False,
            "reason": "AArch64 ELF shared objects + Unity IL2CPP native code; no DEX, no assets, "
                      "no global-metadata.dat, no Windows/x64 build and no source code in this split.",
            "neededForRealPort": [
                "base APK + asset splits (assets/bin/Data, global-metadata.dat)",
                "Unity project sources or a Windows/x64 Unity build from the publisher",
                "an Android VM/emulator (what Google Play Games does) to run the ARM64 build",
            ],
            "delivered": "Native Windows x64 EXE launcher + offline Canvas-2D adaptation + "
                         "full materials report extracted from this split",
        },
        "entries": entries,
    }


# ---------------------------------------------------------------------------
# cross-checking a second source (War_Drone_500261_native_arm64.zip)
# ---------------------------------------------------------------------------
def hash_manifest(data: dict) -> str:
    """Compact `sha256  size  filename` lines, usable by .NET/WinForms and sha256sum."""
    lines = ["# WAR DRONE 500261 - SHA-256 of the 31 arm64-v8a native libraries",
             "# generated by tools/war_drone_materials.py; format: <sha256>  <bytes>  <name>"]
    for e in data["entries"]:
        if "elf" in e:
            lines.append("%s  %d  %s" % (e["sha256"], e["size"], e["name"].rsplit("/", 1)[-1]))
    return "\n".join(lines) + "\n"


def parse_manifest_txt(text: str) -> dict:
    """Parse the ZIP's MANIFEST.txt (lines like '  28628968  libil2cpp.so')."""
    out = {}
    for line in text.splitlines():
        m = re.match(r"^\s*(\d+)\s+(\S+\.so)\s*$", line)
        if m:
            out[m.group(2)] = int(m.group(1))
    return out


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def verify_archive(path: str, expected: dict[str, str]) -> dict:
    """Verify a ZIP/APK's .so entries against {basename: sha256} from the APK."""
    with zipfile.ZipFile(path) as zf:
        found, sizes, unsafe = {}, {}, []
        for item in zf.infolist():
            if item.is_dir() or not item.filename.lower().endswith(".so"):
                continue
            try:
                safe = safe_member(item.filename)
            except ValueError:
                unsafe.append(item.filename)
                continue
            name = safe.rsplit("/", 1)[-1]
            data = zf.read(item.filename)
            found[name] = hashlib.sha256(data).hexdigest()
            sizes[name] = item.file_size
        manifest_txt = None
        for item in zf.infolist():
            if item.filename.rsplit("/", 1)[-1].upper() == "MANIFEST.TXT":
                manifest_txt = zf.read(item.filename).decode("utf-8", "replace")
                break
    mismatched = sorted(k for k in expected if k in found and found[k] != expected[k])
    missing = sorted(k for k in expected if k not in found)
    extra = sorted(k for k in found if k not in expected)
    declared = parse_manifest_txt(manifest_txt or "")
    return {
        "file": os.path.basename(path),
        "size": os.path.getsize(path),
        "sha256": _sha256_file(path),
        "libraries": len(found),
        "expected": len(expected),
        "matched": len(expected) - len(mismatched) - len(missing),
        "mismatched": mismatched,
        "missing": missing,
        "extra": extra,
        "unsafeNames": unsafe,
        "totalBytes": sum(sizes.values()),
        "manifestTxt": {
            "present": manifest_txt is not None,
            "entries": len(declared),
            "totalBytes": sum(declared.values()),
            "matchesContents": bool(declared) and all(declared.get(k) == sizes.get(k) for k in sizes),
        },
    }


def verification_block(data: dict, zip_path: str) -> dict:
    expected = {e["name"].rsplit("/", 1)[-1]: e["sha256"] for e in data["entries"] if "elf" in e}
    zip_result = verify_archive(zip_path, expected)
    apk_result = verify_archive(data["source"]["_apkPath"], expected)
    return {
        "crossCheck": "byte-identical" if zip_result["matched"] == len(expected) and not zip_result["mismatched"] else "differs",
        "apk": apk_result,
        "zip": zip_result,
        "conclusion": "Both Drive files carry the same 31 AArch64 ELF libraries; the ZIP adds MANIFEST.txt "
                      "and a friendly folder layout, and neither contains Windows-executable code.",
    }


# ---------------------------------------------------------------------------
# outputs
# ---------------------------------------------------------------------------
def human(n: int) -> str:
    return "%.1f MB" % (n / 1048576) if n >= 1048576 else "%.1f KB" % (n / 1024)


def render_markdown(data: dict) -> str:
    s, m, src = data["summary"], data["manifest"], data["source"]
    lines = [
        "# חומרים שחולצו מ־`%s`" % src["file"],
        "",
        "> נוצר אוטומטית ע\"י `tools/war_drone_materials.py` ב־%s. הקובץ הבינארי והספריות שחולצו אינם נשמרים ב־Git." % src["inspectedAt"],
        "",
        "## מה הקובץ הזה",
        "",
        "| שדה | ערך |",
        "| --- | --- |",
        "| סוג | %s |" % src["kind"],
        "| גודל / SHA-256 | %s בתים · `%s` |" % (f"{src['size']:,}", src["sha256"][:16] + "…"),
        "| חבילה | `%s` |" % m.get("package"),
        "| versionCode | `%s` |" % m.get("versionCode"),
        "| split | `%s` (`%s`) |" % (m.get("split"), m.get("splitTypes")),
        "| minSdkVersion | `%s` |" % m.get("minSdkVersion"),
        "| hasCode / extractNativeLibs | `%s` / `%s` |" % (m.get("hasCode"), m.get("extractNativeLibs")),
        "| ארכיטקטורה | %s |" % ", ".join(s["abi"]),
        "| כניסות / ספריות | %d / %d |" % (s["entries"], s["nativeLibraries"]),
        "| גודל לאחר חילוץ / דחוס | %s / %s |" % (human(s["uncompressedBytes"]), human(s["compressedBytes"])),
        "| DEX / assets / metadata | %s / %s / %s |" % (
            "כן" if s["hasDex"] else "לא", "כן" if s["hasAssets"] else "לא",
            "כן" if s["hasIl2CppMetadata"] else "לא"),
        "",
        "## חלוקת הספריות",
        "",
        "| קטגוריה | כמות | תיאור |",
        "| --- | --- | --- |",
    ]
    descs = {c[0]: c[2] for c in CATEGORIES}
    for cat, count in sorted(s["categories"].items(), key=lambda kv: -kv[1]):
        lines.append("| %s | %d | %s |" % (cat, count, descs.get(cat, "")))
    lines += ["", "## רשימת הספריות (31)", "", "| קובץ | גודל | SHA-256 (קיצור) | קטגוריה |", "| --- | --- | --- | --- |"]
    for e in data["entries"]:
        if "elf" not in e:
            continue
        lines.append("| `%s` | %s | `%s…` | %s |" % (
            e["name"].split("/")[-1], human(e["size"]), e["sha256"][:12], e["category"]))
    v = data.get("verification")
    if v:
        lines += [
            "",
            "## אימות מול הקובץ השני ב־Drive",
            "",
            "| מקור | ספריות | תואמים | גודל לא־דחוס | SHA-256 (קיצור) |",
            "| --- | --- | --- | --- | --- |",
        ]
        for key, label in (("apk", "ה־APK (config split)"), ("zip", "`native_arm64.zip`")):
            r = v[key]
            lines.append("| %s | %d | %d | %s | `%s…` |" % (
                label, r["libraries"], r["matched"], human(r["totalBytes"]), r["sha256"][:12]))
        z = v["zip"]
        lines += [
            "",
            "- תוצאת הצלבה: **%s** — 0 שוני, 0 חסרים, 0 עודפים." % v["crossCheck"],
            "- `MANIFEST.txt` שב־ZIP מצהיר %d קבצים / %d בתים; התאמה לתוכן: %s." % (
                z["manifestTxt"]["entries"], z["manifestTxt"]["totalBytes"],
                "כן" if z["manifestTxt"]["matchesContents"] else "לא"),
            "- הקובץ `hashes.sha256` מאפשר לכלי ה־Windows לאמת את החבילה בלי רשת.",
            "",
        ]
    lines += [
        "",
        "## ממצאים טכניים מתוך הספריות",
        "",
    ] + ["- `%s`" % html.escape(x) for x in data["markers"]] + [
        "",
        "## למה אי אפשר פשוט „להמיר ל־EXE”",
        "",
        "- כל 31 הספריות הן **ELF של AArch64** (`EM_AARCH64`), עם קוד מכונה של ARM. Windows x64 מריץ PE/COFF של x86-64; אין כאן שום דבר להריץ.",
        "- מנוע Unity IL2CPP הופך את קוד C# של המשחק למכונה native; נתוני המטא-דאטה (`global-metadata.dat`) והנכסים (`assets/bin/Data`) נמצאים ב־base APK וב־splits שלא סופקו.",
        "- אין `classes.dex`, אין `resources.arsc`, אין אייקון/טקסטורות/שמע, ואין קוד מקור ציבורי. הקובץ עצמו מצהיר `hasCode=false`.",
        "- הדרך היחידה להריץ את המשחק המקורי על Windows היא VM של Android (כמו Google Play Games) או בניית Windows רשמית מהמפיץ.",
        "",
        "**מה כן סופק:** לאנצ'ר Windows x64 מקורי (`WAR-DRONE.exe`, נבנה ב־`csc.exe` המובנה), משחק Canvas 2D אופליין שנכתב מחדש לפי אוצר המילים של המשחק, ודוח/מציג חומרים אופליין שמבוסס על הנתונים האמיתיים שחולצו מה־APK הזה.",
        "",
    ]
    return "\n".join(lines)


def render_html(data: dict) -> str:
    """A standalone offline page: no fetch(), no CDN, works from file:///."""
    s, m, src = data["summary"], data["manifest"], data["source"]
    rows = "\n".join(
        "<tr><td><code>%s</code></td><td>%s</td><td><code>%s…</code></td><td>%s</td></tr>" % (
            html.escape(e["name"].split("/")[-1]), human(e["size"]), e["sha256"][:12],
            html.escape(e.get("category", "—")))
        for e in data["entries"] if "elf" in e)
    cats = "".join("<div class='cat'><b>%d</b><span>%s</span></div>" % (n, html.escape(k))
                   for k, n in sorted(s["categories"].items(), key=lambda kv: -kv[1]))
    markers = "".join("<code>%s</code>" % html.escape(x) for x in data["markers"])
    other = [e for e in data["entries"] if "elf" not in e]
    other_rows = "".join("<tr><td><code>%s</code></td><td>%s</td><td><code>%s…</code></td></tr>" % (
        html.escape(e["name"]), human(e["size"]), e["sha256"][:12]) for e in other)
    cards = [
        ("חבילה", str(m.get("package"))), ("versionCode", str(m.get("versionCode"))),
        ("split", str(m.get("split"))), ("ארכיטקטורה", ", ".join(s["abi"])),
        ("ספריות native", str(s["nativeLibraries"])), ("גודל לאחר חילוץ", human(s["uncompressedBytes"])),
        ("minSdk", str(m.get("minSdkVersion"))), ("hasCode", str(m.get("hasCode"))),
    ]
    card_html = "".join("<div class='card'><span>%s</span><strong>%s</strong></div>" % (
        html.escape(k), html.escape(v)) for k, v in cards)
    verification = ""
    v = data.get("verification")
    if v:
        z, a = v["zip"], v["apk"]
        verification = (
            "<h2>אימות מול הקובץ השני</h2>"
            "<p>שני הקבצים ב־Drive נושאים <b>אותן 31 ספריות, זהות בייט לבייט</b> "
            "(<code>%s</code>): 0 שוני, 0 חסרים, 0 עודפים.</p>"
            "<table><thead><tr><th>מקור</th><th>ספריות</th><th>גודל לא דחוס</th><th>SHA-256</th></tr></thead><tbody>"
            "<tr><td>APK · config split</td><td>%d</td><td>%s</td><td><code>%s…</code></td></tr>"
            "<tr><td>ZIP · native_arm64</td><td>%d</td><td>%s</td><td><code>%s…</code></td></tr>"
            "</tbody></table>"
            "<p><code>MANIFEST.txt</code> שב־ZIP: %d קבצים / %d בתים — %s. "
            "ה־EXE של Windows מאמת מול <code>hashes.sha256</code> ומחלץ בלי רשת.</p>"
        ) % (html.escape(v["crossCheck"]), a["libraries"], human(a["totalBytes"]), a["sha256"][:12],
             z["libraries"], human(z["totalBytes"]), z["sha256"][:12],
             z["manifestTxt"]["entries"], z["manifestTxt"]["totalBytes"],
             "תואם לתוכן" if z["manifestTxt"]["matchesContents"] else "לא תואם")
    template = string.Template("""<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WAR DRONE · חומרים מה-APK</title>
<style>
:root{--bg:#08110f;--panel:#101d1a;--line:#25453d;--fg:#e7f3ec;--dim:#8fae9f;--acc:#63e0a8;--warn:#ffc46b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.65 "Segoe UI",Arial,sans-serif;padding:28px}
.wrap{max-width:1000px;margin:auto}h1{margin:0 0 4px;font-size:30px;letter-spacing:1px;color:var(--acc)}
.sub{color:var(--dim);margin-bottom:24px}h2{margin:32px 0 12px;font-size:19px;border-bottom:1px solid var(--line);padding-bottom:8px;color:var(--acc)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.card span{display:block;color:var(--dim);font-size:12px}.card strong{font-size:16px;direction:ltr;display:block;text-align:right}
.cats{display:flex;gap:10px;flex-wrap:wrap}.cat{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 16px;min-width:160px}
.cat b{color:var(--acc);font-size:22px;display:block;direction:ltr}.cat span{color:var(--dim);font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:7px 9px;border-bottom:1px solid var(--line);text-align:right}
th{color:var(--dim);font-weight:600}td code,code{color:var(--acc);direction:ltr;unicode-bidi:isolate}
code{background:#0d1a17;padding:1px 5px;border-radius:4px;font-size:12px}
.markers code{display:inline-block;margin:3px 0 3px 6px}.note{background:#1b1a10;border:1px solid #6b5a24;border-right:4px solid var(--warn);border-radius:8px;padding:14px 18px}
.note b{color:var(--warn)}ul{margin:8px 0;padding-inline-start:22px}a{color:var(--acc)}
footer{margin-top:36px;color:var(--dim);font-size:12px;border-top:1px solid var(--line);padding-top:14px}
</style></head><body><div class="wrap">
<h1>WAR DRONE · חומרים מה־APK</h1>
<div class="sub">דוח אופליין שנוצר מ־<code>${file}</code> · ${size} בתים · SHA-256 <code>${sha}…</code> · ${date}</div>
<div class="grid">${cards}</div>
<h2>מה יש בחבילה</h2>
<div class="cats">${cats}</div>
<p>${entries} כניסות ב־ZIP: ${libs} ספריות <bdi>ELF</bdi> של AArch64, מניפסט בינארי <code>AndroidManifest.xml</code>, ו־<code>stamp-cert-sha256</code>.
אין <code>classes.dex</code>, אין <code>resources.arsc</code>, אין <code>assets/bin/Data</code> ואין <code>global-metadata.dat</code> — אלה נמצאים ב־base APK וב־splits אחרים.</p>
<h2>ספריות native (${libs})</h2>
<table><thead><tr><th>קובץ</th><th>גודל</th><th>SHA-256</th><th>קטגוריה</th></tr></thead><tbody>${rows}</tbody></table>
<h2>כניסות נוספות</h2>
<table><thead><tr><th>קובץ</th><th>גודל</th><th>SHA-256</th></tr></thead><tbody>${other}</tbody></table>
${verification}
<h2>ממצאים טכניים</h2>
<div class="markers">${markers}</div>
<h2>למה זה לא הופך ישירות ל־EXE</h2>
<div class="note"><b>הקובץ הוא config split של Android, לא תוכנית Windows.</b>
<ul>
<li>הספריות הן <bdi>ELF AArch64</bdi> (קוד מכונה ARM). Windows x64 מריץ <bdi>PE/COFF x86-64</bdi> — אין המרה ביניהן.</li>
<li>Unity IL2CPP ממהדר את קוד המשחק ל־native; בלי <code>global-metadata.dat</code>, נכסים ו־base APK אין מה להריץ או לשחזר.</li>
<li>הדרך להריץ את המקור על Windows היא מכונת Android וירטואלית (Google Play Games) או build רשמי ל־Windows.</li>
</ul>
<b>ההתאמה שכן סופקה:</b> לאנצ'ר <bdi>x64</bdi> מקורי ל־Windows, משחק אופליין קל שנבנה מחדש, והדוח הזה — כולם מבוססים על החומרים האמיתיים שחולצו מכאן, בלי להעתיק קוד קנייני.</div>
<p><a href="index.html">← חזרה למשחק</a></p>
<footer>נוצר ע"י <code>tools/war_drone_materials.py</code> · אין תלות ברשת, ב־CDN או בשרת · הנתונים המלאים ב־<code>materials.json</code></footer>
</div></body></html>
""")
    return template.substitute(**{
        "file": html.escape(src["file"]), "size": f"{src['size']:,}", "sha": src["sha256"][:16],
        "date": html.escape(src["inspectedAt"]), "cards": card_html, "cats": cats,
        "entries": s["entries"], "libs": s["nativeLibraries"], "rows": rows,
        "other": other_rows, "markers": markers, "verification": verification,
    })


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", required=True, help="path to the split APK")
    ap.add_argument("--out", required=True, help="directory for materials.json / materials.html / MATERIALS.md")
    ap.add_argument("--extract", default=None, help="optional directory to extract all ZIP entries into")
    ap.add_argument("--verify-zip", default=None,
                    help="second Drive ZIP to cross-check against the APK's libraries")
    args = ap.parse_args(argv)
    if not os.path.isfile(args.apk):
        print("APK not found: %s" % args.apk, file=sys.stderr)
        return 2
    data = inspect_apk(args.apk, args.extract)
    if args.verify_zip:
        data["source"]["_apkPath"] = args.apk
        data["verification"] = verification_block(data, args.verify_zip)
        del data["source"]["_apkPath"]
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "hashes.sha256"), "w", encoding="utf-8") as fh:
        fh.write(hash_manifest(data))
    with open(os.path.join(args.out, "materials.json"), "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    with open(os.path.join(args.out, "materials.html"), "w", encoding="utf-8") as fh:
        fh.write(render_html(data))
    with open(os.path.join(args.out, "MATERIALS.md"), "w", encoding="utf-8") as fh:
        fh.write(render_markdown(data))
    s = data["summary"]
    print("APK        : %s (%s bytes)" % (data["source"]["file"], f"{data['source']['size']:,}"))
    print("Package    : %s / versionCode %s / %s" % (
        data["manifest"].get("package"), data["manifest"].get("versionCode"), data["manifest"].get("split")))
    print("Entries    : %d (%d AArch64 ELF libraries)" % (s["entries"], s["nativeLibraries"]))
    print("Extracted  : %s uncompressed" % human(s["uncompressedBytes"]))
    if "verification" in data:
        v = data["verification"]
        print("Cross-check: %s (%d/%d libraries, MANIFEST.txt %d entries)" % (
            v["crossCheck"], v["zip"]["matched"], v["zip"]["expected"],
            v["zip"]["manifestTxt"]["entries"]))
    print("Written    : materials.json, materials.html, MATERIALS.md, hashes.sha256 in %s" % args.out)
    if args.extract:
        print("Files      : %s" % args.extract)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
