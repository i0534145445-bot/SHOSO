import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from package_player_bins import package_bins


class PackagePlayerBinsTests(unittest.TestCase):
    def test_only_bins_and_bytes_unchanged(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            src, dst = root / "input", root / "download"
            (src / "bootloader").mkdir(parents=True)
            (src / "bf0_ap.bin").write_bytes(bytes(range(256)))
            (src / "bootloader/bootloader.bin").write_bytes(b"\x01\x02\x00\xff")
            for name in ["warning.txt", "scons.log", "result.json", "bf0_ap.elf", "bf0_ap.map"]:
                (src / name).write_text("not part of the download")
            result = package_bins(src, dst)
            self.assertEqual(len(result), 2)
            self.assertEqual({str(p.relative_to(dst)) for p in dst.rglob("*") if p.is_file()},
                             {"bf0_ap.bin", "bootloader/bootloader.bin"})
            for output in result:
                self.assertEqual(hashlib.sha256(output.read_bytes()).digest(),
                                 hashlib.sha256((src / output.relative_to(dst)).read_bytes()).digest())

    def test_no_bins_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            src = Path(temp) / "input"
            src.mkdir()
            with self.assertRaises(ValueError):
                package_bins(src, Path(temp) / "output")

    def test_nonempty_destination_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            src, dst = Path(temp) / "input", Path(temp) / "output"
            src.mkdir(); dst.mkdir()
            (src / "app.bin").write_bytes(b"a")
            (dst / "old.txt").write_text("existing")
            with self.assertRaises(ValueError):
                package_bins(src, dst)
            self.assertEqual((dst / "old.txt").read_text(), "existing")

    def test_nested_destination_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(ValueError):
                package_bins(Path(temp), Path(temp) / "nested")

    def test_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            src = Path(temp) / "input"
            src.mkdir()
            outside = Path(temp) / "outside.bin"
            outside.write_bytes(b"outside")
            (src / "link.bin").symlink_to(outside)
            with self.assertRaises(ValueError):
                package_bins(src, Path(temp) / "output")


if __name__ == "__main__":
    unittest.main()
