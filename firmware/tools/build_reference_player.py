#!/usr/bin/env python3
"""Build ONLY SiFli's eh-lb525 music_source reference, never an AGM firmware.

Requires a pinned SDK tree with its pinned Bluetooth submodule, native Python
build requirements, and the vendor ARM GCC toolchain. Does not flash hardware.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

SDK_COMMIT = "14b602cb87306c4ae91b191f4dcf5128d139ee7c"
BT_COMMIT = "837afbbd47b0b693e84c8fd8166888204eb3a018"
WARNING = """REFERENCE BOARD BUILD ONLY — NOT AGM FIRMWARE
Target: SiFli eh-lb525, music_source example.
Do NOT flash these files to an AGM watch. Board pinmux, memory layout, display,
bootloader and update packaging have NOT been ported or validated for AGM.
The example can format its configured filesystem after mount failure and
switch audio to its speaker on headphone disconnect. It is not hardened.
Compilation is not a hardware test or an AirPods compatibility certificate.
These separate build images are not an AGM OTA update package.
"""


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk-root", type=Path, required=True)
    parser.add_argument("--gcc-bin", type=Path)
    parser.add_argument("--output", type=Path, default=Path("firmware-work/reference-player-artifacts"))
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--recovery", action="store_true", help="Experimental factory-fallback BLE supervisor")
    args = parser.parse_args()
    sdk, output = args.sdk_root.resolve(), args.output.resolve()
    project = sdk / "example/bt/music_source/project"
    output.mkdir(parents=True, exist_ok=True)
    (output / "DO_NOT_FLASH_TO_AGM.txt").write_text(WARNING)
    manifest_path = Path(__file__).resolve().parents[1] / "reports/reference-player-source-manifest.json"
    manifest = json.loads(manifest_path.read_text())
    report = {"target": "eh-lb525", "sdk_commit": SDK_COMMIT, "bluetooth_commit": BT_COMMIT,
              "agm_compatible": False, "hardware_tested": False, "flashing_attempted": False,
              "compilation_started": False, "build_succeeded": False, "files": []}
    status = 1
    try:
        for entry in manifest["files"]:
            p = sdk / entry["path"]
            if not p.is_file() or digest(p) != entry["sha256"]:
                raise RuntimeError(f"Pinned input mismatch: {entry['path']}")
        report["verified_source_files"] = len(manifest["files"])
        if args.recovery:
            from apply_recovery_overlay import apply
            report["recovery_overlay"] = apply(sdk)
            report["recovery_hardware_verified"] = False
        env = dict(os.environ)
        if args.gcc_bin:
            env["PATH"] = str(args.gcc_bin.resolve()) + os.pathsep + env.get("PATH", "")
        gcc = shutil.which("arm-none-eabi-gcc", path=env.get("PATH"))
        if not gcc:
            raise RuntimeError("ARM_COMPILER_MISSING: arm-none-eabi-gcc not found; no BIN generated")
        report["compiler"] = subprocess.run([gcc, "--version"], capture_output=True, text=True, check=True).stdout.splitlines()[0]
        env.update(SIFLI_SDK=str(sdk), SIFLI_SDK_PATH=str(sdk), RTT_CC="gcc",
                   RTT_EXEC_PATH=str(Path(gcc).parent), LEGACY_ENV="1",
                   PYTHONPATH=str(sdk / "tools/build"))
        cmd = [sys.executable, "-m", "SCons", "--board=eh-lb525", f"-j{args.jobs}"]
        report["command"] = ["python", "-m", "SCons", "--board=eh-lb525", f"-j{args.jobs}"]
        report["compilation_started"] = True
        with (output / "scons.log").open("w") as log:
            result = subprocess.run(cmd, cwd=project, env=env, stdout=log, stderr=subprocess.STDOUT)
        report["scons_exit_code"] = result.returncode
        if result.returncode:
            raise RuntimeError(f"SCons failed with exit {result.returncode}; see scons.log")
        build = project / "build_eh-lb525_hcpu"
        for source in sorted(build.rglob("*")):
            if source.is_file() and source.suffix in (".bin", ".elf", ".map"):
                relative = source.relative_to(build)
                target = output / "REFERENCE_ONLY_eh-lb525_NOT_AGM" / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
                report["files"].append({"path": str(target.relative_to(output)), "bytes": target.stat().st_size,
                                        "sha256": digest(target)})
        if not any(p["path"].endswith(".bin") for p in report["files"]):
            raise RuntimeError("Build returned success but produced no .bin files")
        if not any(p["path"].endswith(".elf") for p in report["files"]):
            raise RuntimeError("No linked .elf file: refusing to label this a successful firmware build")
        if args.recovery:
            # A linked main alone is not evidence of an independent loader.
            for role, limit in (("dfu", 0x200000), ("bootloader", 0x10000), ("ftab", 0x8000)):
                binaries = [p for p in (build / role).rglob("*.bin") if p.is_file()]
                if not binaries or any(p.stat().st_size > limit for p in binaries):
                    raise RuntimeError(f"Missing or oversized recovery component: {role}")
            for relative, required in ((".config", "CONFIG_USING_DFU_V2=y"),
                                       ("dfu/.config", "CONFIG_PLAYER_RECOVERY_LOADER=y")):
                source = build / relative
                if required not in source.read_text().splitlines():
                    raise RuntimeError(f"Recovery Kconfig missing {required} in {relative}")
                destination = output / "configs" / relative.replace(".config", "config.txt")
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
            report["independent_loader_linked"] = True
            report["automatic_rollback_hardware_tested"] = False
        report["build_succeeded"] = True
        status = 0
    except Exception as exc:
        report["error"] = str(exc)
        if os.environ.get("GITHUB_ACTIONS") == "true":
            log_path = output / "scons.log"
            tail = "\n".join(log_path.read_text(errors="replace").splitlines()[-45:]) if log_path.exists() else ""
            # Check-run annotations remain queryable via GitHub API even when
            # artifact/log blob downloads are blocked in the caller's sandbox.
            message = (str(exc) + "\n" + tail)[-18000:]
            message = message.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
            print("::error title=Firmware build diagnostics::" + message)
    finally:
        (output / "build-result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    return status


if __name__ == "__main__":
    raise SystemExit(main())
