#!/usr/bin/env python3
"""Apply hash-pinned experimental eh-lb525 recovery overlay. Never flash."""
import hashlib
import json
import shutil
from pathlib import Path

def apply(sdk):
    sdk = Path(sdk).resolve()
    root = Path(__file__).resolve().parents[1] / 'recovery'
    manifest = json.loads((root / 'sdk-overlay.json').read_text())
    # Verify ALL inputs before touching ANY source. Not idempotent by design:
    # a dirty/stale SDK must not silently produce an untraceable firmware.
    for item in manifest['files']:
        path = sdk / item['path']
        if hashlib.sha256(path.read_bytes()).hexdigest() != item['sha256']:
            raise RuntimeError(f"Recovery pristine input mismatch: {item['path']}")
    targets = [sdk / 'middleware/dfu_v2' / name for name in
               ('recovery.c', 'recovery.h', 'recovery_port.c', 'recovery_port.h')]
    targets.append(sdk / 'example/boot_loader/project/butterflmicro/board/recovery.h')
    if any(p.exists() for p in targets):
        raise RuntimeError('Recovery overlay destination already exists')
    for item in manifest['files']:
        (sdk / item['path']).write_text(item['content'])
    for target in targets:
        shutil.copy2(root / target.name, target)
    return {'verified_pristine_files': len(manifest['files']),
            'overlay_sha256': hashlib.sha256((root / 'sdk-overlay.json').read_bytes()).hexdigest(),
            'sources': {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                        for p in root.glob('*') if p.is_file()}}

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk-root', type=Path, required=True)
    print(json.dumps(apply(parser.parse_args().sdk_root), indent=2))
