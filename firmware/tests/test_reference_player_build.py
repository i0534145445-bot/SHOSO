import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / "tools/build_reference_player.py"
spec = importlib.util.spec_from_file_location("build_reference_player", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ReferencePlayerBuildTests(unittest.TestCase):
    def run_preflight(self, root, manifest, compiler):
        output = root / "output"
        with patch.object(sys, "argv", [str(path), "--sdk-root", str(root / "sdk"), "--output", str(output)]), \
             patch.object(Path, "read_text", return_value=json.dumps(manifest)), \
             patch.object(module.shutil, "which", return_value=compiler), \
             contextlib.redirect_stdout(io.StringIO()):
            status = module.main()
        return status, json.loads((output / "build-result.json").read_text()), output

    def test_missing_compiler_never_claims_bin(self):
        with tempfile.TemporaryDirectory() as temp:
            status, report, output = self.run_preflight(Path(temp), {"files": []}, None)
            self.assertEqual(status, 1)
            self.assertIn("ARM_COMPILER_MISSING", report["error"])
            self.assertFalse(report["compilation_started"])
            self.assertFalse(report["build_succeeded"])
            self.assertFalse(report["agm_compatible"])
            self.assertEqual(list(output.rglob("*.bin")), [])

    def test_source_mismatch_stops_before_build(self):
        with tempfile.TemporaryDirectory() as temp:
            manifest = {"files": [{"path": "missing.c", "sha256": "0" * 64}]}
            status, report, _ = self.run_preflight(Path(temp), manifest, "/not/executed/gcc")
            self.assertEqual(status, 1)
            self.assertIn("Pinned input mismatch", report["error"])
            self.assertFalse(report["compilation_started"])

    def test_reference_warning_is_unambiguous(self):
        self.assertIn("Do NOT flash", module.WARNING)
        self.assertIn("not an AGM OTA", module.WARNING)
        self.assertIn("format", module.WARNING)


if __name__ == "__main__":
    unittest.main()
