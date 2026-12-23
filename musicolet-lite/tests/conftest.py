import math
import os
import struct
import sys
import tempfile
import wave
from pathlib import Path

import pytest

# The program picks its data folder at import time, so point it away first.
_home = tempfile.mkdtemp(prefix="musicolet-test-")
os.environ["APPDATA"] = _home
if sys.platform != "win32":
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).parent.parent))


def make_wav(path: Path, seconds: float) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    rate = 8000
    with wave.open(str(path), "wb") as fh:
        fh.setnchannels(1)
        fh.setsampwidth(2)
        fh.setframerate(rate)
        fh.writeframes(b"".join(
            struct.pack("<h", int(6000 * math.sin(i * 0.3)))
            for i in range(int(rate * seconds))))
    return str(path)


@pytest.fixture(scope="session")
def app():
    from PySide6.QtWidgets import QApplication
    return QApplication.instance() or QApplication([])


@pytest.fixture
def music(tmp_path):
    """Three 30s songs in two albums and one short clip."""
    root = tmp_path / "Music"
    for album, name, seconds in (("אלבום א", "שיר 1", 30), ("אלבום א", "שיר 2", 30),
                                 ("אלבום ב", "שיר 3", 30), ("אלבום ב", "קליפ", 2)):
        make_wav(root / album / f"{name}.wav", seconds)
    return root


@pytest.fixture
def library(app, music):
    from musicolet.config import settings
    from musicolet.db import db
    from musicolet.library import ScanWorker
    for table in ("songs", "playlists", "skipped", "queue_state"):
        db.execute("DELETE FROM " + table)
    settings.update(folders=[str(music)], scan_on_start=False, active_queue=0,
                    shuffle=False, repeat="off", tray_on_close=False, last_tab=3)

    def scan(folders=None):
        result = []
        worker = ScanWorker([str(f) for f in folders or [music]], [], 20)
        worker.finished.connect(lambda *counts: result.append(counts))
        worker.run()
        return result[0]

    scan.db = db
    scan.root = music
    assert scan() == (3, 0, 0)
    return scan


@pytest.fixture
def window(library):
    from musicolet.ui.main_window import MainWindow
    win = MainWindow()
    win.show()
    yield win
    win._shutdown()
    win.deleteLater()
