#!/usr/bin/env python3
"""Build Musicolet Lite into dist/MusicoletLite, on Windows.

A folder rather than a single .exe: a one-file build unpacks all of Qt into a
temporary folder every time it starts.
"""
from __future__ import annotations

import fnmatch
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parent
ICON = ROOT / "build" / "app.ico"
OUT = ROOT / "dist" / "MusicoletLite"

EXCLUDES = ["tkinter", "unittest", "pydoc", "doctest", "test", "lib2to3",
            "numpy", "PIL", "setuptools", "pip", "ssl", "_ssl"]

# Pulled in by PyInstaller's Qt hooks, never used by this program.
DROP = [
    "opengl32sw.dll",                    # software OpenGL, 20 MB
    "Qt6Pdf*.dll", "qpdf.dll",
    "Qt6Qml*.dll", "Qt6Quick*.dll", "Qt6VirtualKeyboard*.dll",
    "qtvirtualkeyboardplugin.dll",
    "Qt6OpenGL.dll", "Qt6SvgWidgets.dll", "qsvg*.dll",
    "qt*.qm",                            # the interface has its own strings
]


def make_icon() -> None:
    from PySide6.QtWidgets import QApplication

    app = QApplication.instance() or QApplication([])
    sys.path.insert(0, str(ROOT))
    from musicolet import icons
    from musicolet.theme import MUSICOLET_GREEN

    ICON.parent.mkdir(exist_ok=True)
    if not icons.logo_pixmap(256, MUSICOLET_GREEN).save(str(ICON), "ICO"):
        raise SystemExit(f"could not write {ICON}")
    del app


def trim() -> None:
    """Delete the unused files, then prove nothing left behind needs them."""
    import pefile      # comes with PyInstaller on Windows

    dropped: set[str] = set()
    saved = 0
    for path in list(OUT.rglob("*")):
        if path.is_file() and any(fnmatch.fnmatch(path.name.lower(), pattern.lower())
                                  for pattern in DROP):
            saved += path.stat().st_size
            dropped.add(path.name.lower())
            path.unlink()
    for path in OUT.rglob("*"):
        if path.suffix.lower() not in (".dll", ".pyd", ".exe"):
            continue
        image = pefile.PE(str(path), fast_load=True)
        image.parse_data_directories(
            [pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_IMPORT"]])
        needs = {entry.dll.decode().lower()
                 for entry in getattr(image, "DIRECTORY_ENTRY_IMPORT", [])}
        image.close()
        if needs & dropped:
            raise SystemExit(f"{path.name} still needs {sorted(needs & dropped)}")
    print(f"trimmed {len(dropped)} files, {saved / 1048576:.1f} MB")


def main() -> int:
    make_icon()
    args = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean",
            "--windowed", "--onedir", "--name", OUT.name, "--icon", str(ICON),
            "--distpath", str(OUT.parent), "--workpath", str(ROOT / "build"),
            "--specpath", str(ROOT / "build")]
    for module in EXCLUDES:
        args += ["--exclude-module", module]
    subprocess.run([*args, str(ROOT / "run.py")], cwd=ROOT, check=True)
    trim()
    (OUT / "LICENSE.txt").write_bytes((ROOT / "LICENSE").read_bytes())
    files = [p for p in OUT.rglob("*") if p.is_file()]
    print(f"{OUT}: {sum(p.stat().st_size for p in files) / 1048576:.1f} MB")
    for path in sorted(files, key=lambda p: -p.stat().st_size)[:15]:
        print(f"  {path.stat().st_size / 1048576:6.1f} MB  {path.relative_to(OUT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
