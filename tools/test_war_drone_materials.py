"""Offline tests for tools/war_drone_materials.py (stdlib unittest, no APK needed)."""
import hashlib
import json
import os
import struct
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import war_drone_materials as wm  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "war-drone-windows")


def axml(strings, element_name, attrs):
    """Build a minimal binary AndroidManifest.xml for the parser."""
    pool = bytearray()
    offsets = []
    for s in strings:
        offsets.append(len(pool))
        enc = s.encode("utf-16le")
        pool += struct.pack("<H", len(s)) + enc + b"\0\0"
    while len(pool) % 4:
        pool += b"\0"
    hdr_size = 28
    str_start = hdr_size + 4 * len(strings)
    pool_chunk = struct.pack("<HHI", 0x0001, hdr_size, str_start + len(pool))
    pool_chunk += struct.pack("<IIIII", len(strings), 0, 0, str_start, 0)
    for off in offsets:
        pool_chunk += struct.pack("<I", off)
    pool_chunk += bytes(pool)

    def sid(value):
        return strings.index(value)

    abody = bytearray()
    for ns, name, raw, vtype, data in attrs:
        abody += struct.pack("<III", 0xFFFFFFFF if ns is None else sid(ns), sid(name), 0xFFFFFFFF if raw is None else sid(raw))
        abody += struct.pack("<HBBI", 8, 0, vtype, data if isinstance(data, int) else sid(data))
    ext = struct.pack("<II", 0xFFFFFFFF, sid(element_name))
    ext += struct.pack("<HHHHHH", 20, 20, len(attrs), 0, 0, 0)
    start = struct.pack("<HHI", 0x0102, 16, 16 + len(ext) + len(abody))
    start += struct.pack("<II", 1, 0xFFFFFFFF) + ext + bytes(abody)
    body = pool_chunk + start
    return struct.pack("<HHI", 0x0003, 8, 8 + len(body)) + body


def elf64_aarch64():
    d = bytearray(64)
    d[:4] = b"\x7fELF"
    d[4] = 2  # ELF64
    struct.pack_into("<H", d, 16, 3)   # ET_DYN
    struct.pack_into("<H", d, 18, 0xB7)  # EM_AARCH64
    return bytes(d) + b"\0" * 128


class TestHelpers(unittest.TestCase):
    def test_safe_member(self):
        self.assertEqual(wm.safe_member("lib/arm64-v8a/libunity.so"), "lib/arm64-v8a/libunity.so")
        self.assertEqual(wm.safe_member("./assets//x"), "assets/x")
        for bad in ("../evil", "a/../../evil", "/abs/evil", "C:/evil", "..", ""):
            with self.assertRaises(ValueError):
                wm.safe_member(bad)

    def test_classify(self):
        self.assertEqual(wm.classify("lib/arm64-v8a/libil2cpp.so"), "Unity / IL2CPP")
        self.assertEqual(wm.classify("lib/arm64-v8a/libFirebaseCppApp.so"), "Firebase / Crashlytics")
        self.assertEqual(wm.classify("lib/arm64-v8a/libapplovin-native-crash-reporter.so"), "Ads / attribution")
        self.assertEqual(wm.classify("lib/arm64-v8a/libvkquality.so"), "Platform / misc")

    def test_parse_elf(self):
        info = wm.parse_elf(elf64_aarch64())
        self.assertEqual(info["machineName"], "AArch64 (arm64-v8a)")
        self.assertEqual(info["type"], "ET_DYN")
        self.assertIsNone(wm.parse_elf(b"not an elf"))

    def test_hash_manifest_and_manifest_txt(self):
        with open(os.path.join(OUT, "materials.json"), encoding="utf-8") as fh:
            d = json.load(fh)
        text = wm.hash_manifest(d)
        rows = [l for l in text.splitlines() if not l.startswith("#")]
        self.assertEqual(len(rows), 31)
        for row in rows:
            sha, size, name = row.split("  ")
            self.assertEqual(len(sha), 64)
            self.assertTrue(name.endswith(".so"))
            int(size)
        parsed = wm.parse_manifest_txt("  28628968  libil2cpp.so\nheader text\n  4928  libcrashlytics-trampoline.so\n")
        self.assertEqual(parsed, {"libil2cpp.so": 28628968, "libcrashlytics-trampoline.so": 4928})

    def test_verify_archive_detects_tampering(self):
        with tempfile.TemporaryDirectory() as td:
            apk = os.path.join(td, "a.zip")
            with zipfile.ZipFile(apk, "w") as z:
                z.writestr("lib/arm64-v8a/libmain.so", elf64_aarch64())
                z.writestr("MANIFEST.txt", "  192  libmain.so\n")
            h = hashlib.sha256(elf64_aarch64()).hexdigest()
            ok = wm.verify_archive(apk, {"libmain.so": h})
            self.assertEqual(ok["matched"], 1)
            self.assertTrue(ok["manifestTxt"]["matchesContents"])
            self.assertEqual(ok["totalBytes"], 192)
            bad = wm.verify_archive(apk, {"libmain.so": "0" * 64})
            self.assertEqual(bad["mismatched"], ["libmain.so"])
            self.assertEqual(bad["matched"], 0)

    def test_parse_axml(self):
        strings = ["package", "versionCode", "split", "com.miniclip.drone1", "config.arm64_v8a", "manifest"]
        data = axml(strings, "manifest", [
            (None, "package", None, 0x03, "com.miniclip.drone1"),
            (None, "versionCode", None, 0x10, 500261),
            (None, "split", None, 0x03, "config.arm64_v8a"),
        ])
        m = wm.parse_axml(data)
        self.assertEqual(m["package"], "com.miniclip.drone1")
        self.assertEqual(m["versionCode"], 500261)
        self.assertEqual(m["split"], "config.arm64_v8a")


class TestInspect(unittest.TestCase):
    def test_synthetic_apk(self):
        strings = ["package", "versionCode", "split", "com.miniclip.drone1", "config.arm64_v8a", "manifest"]
        manifest = axml(strings, "manifest", [
            (None, "package", None, 0x03, "com.miniclip.drone1"),
            (None, "versionCode", None, 0x10, 500261),
            (None, "split", None, 0x03, "config.arm64_v8a"),
        ])
        with tempfile.TemporaryDirectory() as td:
            apk = os.path.join(td, "split.apk")
            with zipfile.ZipFile(apk, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("AndroidManifest.xml", manifest)
                z.writestr("lib/arm64-v8a/libil2cpp.so", elf64_aarch64() + b"global-metadata.dat")
                z.writestr("lib/arm64-v8a/libunity.so", elf64_aarch64())
                z.writestr("stamp-cert-sha256", b"0" * 32)
            dest = os.path.join(td, "extracted")
            out = os.path.join(td, "out")
            data = wm.inspect_apk(apk, dest)
            self.assertEqual(data["manifest"]["package"], "com.miniclip.drone1")
            self.assertEqual(data["summary"]["nativeLibraries"], 2)
            self.assertEqual(data["summary"]["entries"], 4)
            self.assertFalse(data["summary"]["hasDex"])
            self.assertFalse(data["summary"]["hasAssets"])
            self.assertTrue(data["windowsPortability"]["directlyRunnable"] is False)
            self.assertTrue(os.path.isfile(os.path.join(dest, "lib/arm64-v8a/libil2cpp.so")))
            self.assertEqual(wm.main(["--apk", apk, "--out", out]), 0)
            with open(os.path.join(out, "materials.json"), encoding="utf-8") as fh:
                written = json.load(fh)
            self.assertEqual(written["manifest"]["versionCode"], 500261)
            self.assertTrue(os.path.isfile(os.path.join(out, "materials.html")))


class TestCommittedMaterials(unittest.TestCase):
    """The committed report must really describe the supplied APK."""
    def test_consistency(self):
        with open(os.path.join(OUT, "materials.json"), encoding="utf-8") as fh:
            d = json.load(fh)
        m, s = d["manifest"], d["summary"]
        self.assertEqual(m["package"], "com.miniclip.drone1")
        self.assertEqual(m["versionCode"], 500261)
        self.assertEqual(m["split"], "config.arm64_v8a")
        self.assertEqual(s["entries"], 33)
        self.assertEqual(s["nativeLibraries"], 31)
        self.assertEqual(s["abi"], ["AArch64 (arm64-v8a)"])
        self.assertEqual(len(s["categories"]), 4)
        self.assertFalse(s["hasDex"] or s["hasAssets"] or s["hasIl2CppMetadata"])
        self.assertEqual(d["source"]["sha256"], "ee4f25d0e3f9712d4c2c85644bdf6121ee4dc2dfb4e4863c31dcfeb90c3b4a44")
        for e in d["entries"]:
            self.assertEqual(len(e["sha256"]), 64)
            self.assertEqual(len(e["md5"]), 32)
        with open(os.path.join(OUT, "materials.html"), encoding="utf-8") as fh:
            page = fh.read()
        for token in ("com.miniclip.drone1", "500261", "config.arm64_v8a", "31", "AArch64"):
            self.assertIn(token, page)
        self.assertNotIn("fetch(", page)
        self.assertNotIn("http://", page.replace("http://schemas", ""))
        with open(os.path.join(OUT, "MATERIALS.md"), encoding="utf-8") as fh:
            md = fh.read()
        self.assertIn("com.miniclip.drone1", md)
        self.assertIn("libil2cpp.so", md)
        self.assertIn("אימות מול הקובץ השני", md)
        with open(os.path.join(OUT, "hashes.sha256"), encoding="utf-8") as fh:
            self.assertEqual(len([l for l in fh if ".so" in l]), 31)

    def test_verification_consistency(self):
        with open(os.path.join(OUT, "materials.json"), encoding="utf-8") as fh:
            v = json.load(fh)["verification"]
        self.assertEqual(v["crossCheck"], "byte-identical")
        self.assertEqual(v["zip"]["sha256"], "0a9e7cdaa8fcb283da2dbd3a6fda0909855eb526ae6cf35c0157a4486ee3ea5e")
        self.assertEqual(v["apk"]["sha256"], "ee4f25d0e3f9712d4c2c85644bdf6121ee4dc2dfb4e4863c31dcfeb90c3b4a44")
        for key in ("apk", "zip"):
            self.assertEqual(v[key]["libraries"], 31)
            self.assertEqual(v[key]["matched"], 31)
            self.assertEqual(v[key]["mismatched"], [])
            self.assertEqual(v[key]["missing"], [])
            self.assertEqual(v[key]["totalBytes"], 64730368)
        self.assertTrue(v["zip"]["manifestTxt"]["present"])
        self.assertEqual(v["zip"]["manifestTxt"]["entries"], 31)
        self.assertTrue(v["zip"]["manifestTxt"]["matchesContents"])
        with open(os.path.join(OUT, "materials.html"), encoding="utf-8") as fh:
            self.assertIn("אימות מול הקובץ השני", fh.read())


if __name__ == "__main__":
    unittest.main(verbosity=2)
