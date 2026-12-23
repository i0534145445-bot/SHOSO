"""Run an installed MusicoletLite.exe and see that it indexes and plays.

    python tests/check_installed.py path\\to\\MusicoletLite.exe [screenshot.png]
"""
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from conftest import make_wav


def query(database: Path, sql: str) -> int:
    try:
        with sqlite3.connect(database) as conn:
            return conn.execute(sql).fetchone()[0]
    except sqlite3.OperationalError:
        return -1


def main() -> int:
    exe = sys.argv[1]
    home = Path(tempfile.mkdtemp())
    song = make_wav(home / "Music" / "אלבום" / "שיר.wav", 24)
    env = {**os.environ, "APPDATA": str(home), "USERPROFILE": str(home)}
    env.pop("QT_QPA_PLATFORM", None)
    database = home / "MusicoletLite" / "library.db"

    def run(args: list[str], sql: str, limit: int, shot: str = "") -> float:
        started = time.monotonic()
        process = subprocess.Popen([exe, *args], env=env)
        try:
            while query(database, sql) < 1:
                if process.poll() is not None:
                    raise SystemExit(f"the program quit with {process.returncode}")
                if time.monotonic() - started > limit:
                    raise SystemExit(f"timed out waiting for: {sql}")
                time.sleep(0.1)
            took = time.monotonic() - started
            if shot:
                time.sleep(2)
                from PIL import ImageGrab
                ImageGrab.grab().save(shot)
            return took
        finally:
            process.kill()
            process.wait()

    print(f"started and indexed in {run([], 'SELECT COUNT(*) FROM songs', 60):.1f}s")
    # A play is counted halfway through the song, so this proves real playback.
    took = run([song], "SELECT play_count FROM songs", 60,
               sys.argv[2] if len(sys.argv) > 2 else "")
    print(f"played a file, counted after {took:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
