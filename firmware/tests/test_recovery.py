"""Native tests of the SAME recovery core copied into ARM app and supervisor."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
class RecoveryTests(unittest.TestCase):
    def test_native_and_sanitizers(self):
        cc = shutil.which('cc')
        self.assertIsNotNone(cc)
        with tempfile.TemporaryDirectory() as td:
            binary = str(Path(td) / 'recovery')
            subprocess.run([cc, '-std=c99', '-Wall', '-Wextra', '-Werror',
                            '-fsanitize=address,undefined', '-fno-omit-frame-pointer', '-g',
                            '-I', str(ROOT/'firmware/recovery'),
                            str(ROOT/'firmware/recovery/recovery.c'),
                            str(ROOT/'firmware/tests/recovery_harness.c'), '-o', binary], check=True)
            subprocess.run([binary], check=True)
    def test_layout_nonoverlapping_and_factory_preserved(self):
        overlay = json.loads((ROOT/'firmware/recovery/sdk-overlay.json').read_text())
        table = json.loads(next(x['content'] for x in overlay['files'] if x['path'].endswith('ptab.json')))
        ranges = sorted((int(r['offset'],16), int(r['offset'],16)+int(r['max_size'],16),r)
                        for r in table[0]['regions'])
        for a,b in zip(ranges,ranges[1:]): self.assertLessEqual(a[1],b[0])
        self.assertLessEqual(ranges[-1][1],128*1024*1024)
        main = next(r for _,_,r in ranges if r.get('img')=='main')
        self.assertEqual(int(main['offset'],16),0x60000)
        self.assertEqual(int(main['max_size'],16),0x380000)
    def test_overlay_verifies_every_input_before_writing(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location('overlay', ROOT/'firmware/tools/apply_recovery_overlay.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as td:
            manifest=json.loads((ROOT/'firmware/recovery/sdk-overlay.json').read_text())
            first=Path(td)/manifest['files'][0]['path'];first.parent.mkdir(parents=True)
            first.write_text('not the pinned source')
            with self.assertRaisesRegex(RuntimeError,'pristine input mismatch'): module.apply(td)
            self.assertEqual(first.read_text(),'not the pinned source')
if __name__=='__main__': unittest.main()
