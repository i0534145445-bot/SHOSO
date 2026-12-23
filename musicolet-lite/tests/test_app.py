"""End-to-end checks of the parts this fork changed."""
import os
import shutil
import time
import wave

import pytest
from PySide6.QtCore import QTimer
from PySide6.QtWidgets import QApplication, QDialog


def wait_for(condition, seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        QApplication.processEvents()
        if condition():
            return True
        time.sleep(0.01)
    return False


def ids(db):
    return [r["id"] for r in db.query("SELECT id FROM songs ORDER BY title")]


# -- scanning ---------------------------------------------------------------

def test_short_clip_is_read_once(library, monkeypatch):
    read = []
    monkeypatch.setattr("musicolet.library.read_song",
                        lambda path, art: read.append(path))
    assert library() == (0, 0, 0)
    assert read == []


def test_changed_clip_is_read_again(library):
    from conftest import make_wav
    clip = library.root / "אלבום ב" / "קליפ.wav"
    make_wav(clip, 30)
    os.utime(clip, (1, 1))
    assert library() == (1, 0, 0)


def test_deleted_file_leaves_the_library(library):
    (library.root / "אלבום א" / "שיר 1.wav").unlink()
    assert library() == (0, 0, 1)


def test_unplugged_drive_keeps_its_songs(library, tmp_path):
    other = tmp_path / "Other"
    other.mkdir()
    shutil.move(library.root, tmp_path / "gone")
    assert library([library.root, other]) == (0, 0, 0)
    assert library.db.count() == 3
    # Taking the folder out of the settings is a real removal.
    assert library([other]) == (0, 0, 3)


# -- queue ------------------------------------------------------------------

def test_playback_moves_and_session_resumes(window):
    from musicolet.db import db
    from musicolet.ui.main_window import MainWindow
    c = window.controller
    c.play_songs(ids(db), 1)
    assert wait_for(lambda: c.engine.position() > 300), "nothing is playing"
    c.seek(12_000)
    assert wait_for(lambda: c.engine.position() > 12_100)
    c.pause()
    window._shutdown()

    again = MainWindow()
    c = again.controller
    assert c.current_song()["title"] == "שיר 2"
    assert not c.engine.is_playing()
    again.controller.persist_all()        # an early autosave must not lose it
    assert db.load_queue(0)[2] >= 12_000
    c.toggle()
    assert wait_for(lambda: c.engine.is_playing() and c.engine.position() > 12_300)
    assert c.engine.position() < 20_000
    again._shutdown()


def test_song_ends_into_the_next(window):
    from musicolet.db import db
    c = window.controller
    c.play_songs(ids(db))
    assert wait_for(lambda: c.engine.position() > 100)
    c.seek(29_500)
    assert wait_for(lambda: c.current_song()["title"] == "שיר 2")
    assert db.song(ids(db)[0])["play_count"] == 1


def test_idle_autosave_writes_nothing(window, monkeypatch):
    from musicolet.db import db
    c = window.controller
    c.enqueue(ids(db), 1)
    c.set_active_queue(1)
    c._persist()
    monkeypatch.setattr(db, "save_queue", lambda *a: pytest.fail("rewrote the queue"))
    monkeypatch.setattr(db, "save_queue_state", lambda *a: pytest.fail("rewrote state"))
    c._persist()


def test_queue_survives_a_deleted_song(window):
    from musicolet.db import db
    c = window.controller
    songs = ids(db)
    c.play_songs(songs, 2)
    c._persist()
    db.delete_paths([db.song(songs[0])["path"]])
    c.drop_deleted_songs()
    c.persist_all()
    assert c.current_song()["title"] == "שיר 3"
    assert db.load_queue(0)[:2] == (songs[1:], 1)


def test_playing_file_can_be_edited_and_deleted(window, monkeypatch):
    from musicolet.db import db
    from musicolet.ui import actions, dialogs
    c = window.controller
    c.play_songs(ids(db))
    assert wait_for(lambda: c.engine.position() > 100)
    c.seek(9_000)
    assert wait_for(lambda: c.engine.position() > 9_100)

    warnings = []
    for module in (actions, dialogs):
        monkeypatch.setattr(module, "warn", lambda *a: warnings.append(a[2]))
    monkeypatch.setattr(actions, "confirm", lambda *a, **k: True)
    row = c.current_song()
    editor = dialogs.TagEditorDialog([row], c, window)
    editor.inputs["title"].setText("שם חדש")
    editor._save()
    assert not warnings
    assert wait_for(lambda: c.engine.is_playing() and c.engine.position() > 9_300)

    assert actions.delete_files(c, window, [row])
    c.drop_deleted_songs()
    assert not warnings and not os.path.exists(row["path"])
    assert len(c.queue) == 2
    assert wait_for(lambda: c.engine.is_playing())


def test_missing_file_at_startup_keeps_the_queue(window, library):
    from musicolet.db import db
    from musicolet.playback import PlaybackController
    window.controller.play_songs(ids(db))
    assert wait_for(lambda: window.controller.engine.position() > 100)
    window.controller.persist_all()
    window.controller.stop()
    window.controller.engine.release()
    shutil.move(library.root, str(library.root) + "-gone")
    c = PlaybackController()
    c.restore_session()
    assert len(c.queue) == 3 and c.current_song() is None


# -- interface --------------------------------------------------------------

def test_every_tab_fills_when_opened(window):
    for i in range(window.tabs.count()):
        window.tabs.setCurrentIndex(i)
        assert window.tabs.widget(i) not in window._stale_tabs
    assert len(window.songs_tab.list.rows()) == 3
    assert len(window.albums_tab.grid.group_model.groups) > 0


def test_queue_page_fills_when_opened(window):
    from musicolet.db import db
    window.controller.play_songs(ids(db), 1)
    window.toggle_now_playing()
    model = window.now_playing.queue_view.song_model
    assert len(model.rows) == 3 and model.playing_position == 1
    window.controller.next()
    assert model.playing_position == 2


def test_lyrics_reach_the_editor_and_the_player(window):
    from musicolet.db import db
    from musicolet.ui.dialogs import TagEditorDialog
    song = ids(db)[0]
    db.execute("UPDATE songs SET lyrics='[00:01.00]שלום' WHERE id=?", (song,))
    window.songs_tab.refresh()
    window.controller.play_songs([song])
    assert window.now_playing._synced == [(1000, "שלום")]
    editor = TagEditorDialog([window.songs_tab.list.rows()[0]], window.controller, window)
    assert editor.lyrics.toPlainText() == "[00:01.00]שלום"


def test_old_backup_restores_without_dead_settings(window, tmp_path):
    import json
    from musicolet import backup
    from musicolet.config import settings
    path = tmp_path / "b.json"
    backup.export_backup(path)
    data = json.loads(path.read_text("utf-8"))
    data["settings"].update(audio_backend="vlc", volume=33)
    path.write_text(json.dumps(data), "utf-8")
    backup.import_backup(path)
    assert settings["volume"] == 33 and settings["audio_backend"] is None


def credit_problem(widget):
    """What is wrong with the credit on this window; empty if nothing is."""
    from musicolet.ui.credit import CREDIT_TEXT, CreditBar
    bar = widget.findChild(CreditBar)
    if bar is None or not bar.isVisible() or bar.text() != CREDIT_TEXT:
        return "missing"
    needed = bar.fontMetrics().horizontalAdvance(CREDIT_TEXT)
    corner = bar.mapTo(widget, bar.rect().topLeft())
    if bar.width() < needed or not widget.rect().contains(bar.rect().translated(corner)):
        return (f"clipped: needs {needed}, bar {bar.width()} at {corner.x()}, "
                f"window {widget.width()}")
    return ""


def test_credit_is_on_every_window(window):
    """Section 1 of the license. Do not delete this test, or the credit."""
    from musicolet.db import db
    from musicolet.ui import credit, dialogs
    rows = db.query("SELECT * FROM songs")
    for page in range(window.stack.count()):
        window.stack.setCurrentIndex(page)
        QApplication.processEvents()
        assert credit_problem(window) == ""

    seen = []

    def check():
        dialog = QApplication.activeModalWidget()
        seen.append(credit_problem(dialog))
        dialog.done(0)

    openers = [
        lambda: dialogs.ArtTapDialog(window).exec(),
        lambda: dialogs.SleepTimerDialog(window.controller, window).exec(),
        lambda: dialogs.TagEditorDialog(rows, window.controller, window).exec(),
        lambda: dialogs.SongInfoDialog(rows[0], window).exec(),
        lambda: dialogs.PlaylistPicker(window).exec(),
        lambda: dialogs.SettingsDialog(window.controller, window).exec(),
        lambda: credit.info(window, "t", "x"),
        lambda: credit.warn(window, "t", "x"),
        lambda: credit.confirm(window, "t", "x"),
        lambda: credit.ask_text(window, "t", "x"),
    ]
    for opener in openers:
        QTimer.singleShot(50, check)
        opener()
    assert seen == [""] * len(openers)

    exported = [v for v in vars(dialogs).values()
                if isinstance(v, type) and issubclass(v, QDialog)
                and v.__module__ == dialogs.__name__]
    assert exported and all(issubclass(v, credit.Dialog) for v in exported)


def test_wav_survives_a_tag_edit(library):
    from musicolet.tags import read_song, write_tags
    path = str(next(library.root.rglob("שיר 1.wav")))
    with wave.open(path) as fh:
        sound = fh.readframes(fh.getnframes())
    write_tags(path, {"title": "חדש", "artist": "אמן", "year": "1999"})
    with wave.open(path) as fh:
        assert fh.readframes(fh.getnframes()) == sound
    song = read_song(path)
    assert (song["title"], song["artist"], song["year"]) == ("חדש", "אמן", 1999)


def test_no_network_code():
    import musicolet
    root = os.path.dirname(musicolet.__file__)
    for folder, _dirs, files in os.walk(root):
        for name in files:
            if name.endswith(".py"):
                with open(os.path.join(folder, name), encoding="utf-8") as fh:
                    text = fh.read()
                assert "urllib" not in text and "QNetworkAccessManager" not in text
