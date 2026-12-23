"""Audio engine: Qt Multimedia, which plays through the FFmpeg it ships with."""
from __future__ import annotations

import os
import sys
import time
from typing import Any

from PySide6.QtCore import QCoreApplication, QEvent, QObject, QUrl, Signal
from PySide6.QtMultimedia import QAudio, QAudioOutput, QMediaPlayer

from .strings import T


class Engine(QObject):
    positionChanged = Signal(int)     # ms
    durationChanged = Signal(int)     # ms
    playingChanged = Signal(bool)
    ended = Signal()
    errorOccurred = Signal(str)

    def __init__(self) -> None:
        super().__init__()
        self._path = ""
        self._volume = 80
        self._speed = 1.0
        self._out = QAudioOutput()
        self._player = QMediaPlayer()
        self._player.setAudioOutput(self._out)
        self._pending_seek = 0

        # QMediaPlayer reports qint64; re-emit as int so our signal matches.
        self._player.positionChanged.connect(
            lambda ms: self.positionChanged.emit(int(ms))
        )
        self._player.durationChanged.connect(self._on_duration)
        self._player.playbackStateChanged.connect(self._on_state)
        self._player.mediaStatusChanged.connect(self._on_status)
        self._player.errorOccurred.connect(
            lambda err, msg="": self.errorOccurred.emit(str(msg) or T.cannot_play.format(name=""))
        )

    def _on_duration(self, ms: int) -> None:
        self.durationChanged.emit(ms)

    def _on_state(self, state: Any) -> None:
        self.playingChanged.emit(state == QMediaPlayer.PlaybackState.PlayingState)

    def _on_status(self, status: Any) -> None:
        S = QMediaPlayer.MediaStatus
        # Only now does the player honour a seek; when the duration arrives it
        # is still too early and the request is dropped.
        if self._pending_seek and status in (S.LoadedMedia, S.BufferedMedia):
            end = max(0, int(self._player.duration()) - 1000)
            self._player.setPosition(min(self._pending_seek, end))
            self._pending_seek = 0
        if status == S.EndOfMedia:
            self.ended.emit()
        elif status == S.InvalidMedia:
            self.errorOccurred.emit(
                T.cannot_play.format(name=os.path.basename(self._path)))

    def load(self, path: str, autoplay: bool = True, start_ms: int = 0) -> None:
        self._path = path
        self._pending_seek = start_ms
        self._player.setSource(QUrl.fromLocalFile(path))
        self._player.setPlaybackRate(self._speed)
        if autoplay:
            self._player.play()
        else:
            self._player.pause()      # a stopped player forgets where to start

    def play(self) -> None:
        self._player.play()

    def pause(self) -> None:
        self._player.pause()

    def stop(self) -> None:
        self._player.stop()

    def seek(self, ms: int) -> None:
        self._player.setPosition(max(0, ms))

    def position(self) -> int:
        # Until the file has opened, the position is where it is about to go.
        return self._pending_seek or int(self._player.position())

    def duration(self) -> int:
        return int(self._player.duration())

    def is_playing(self) -> bool:
        return self._player.playbackState() == QMediaPlayer.PlaybackState.PlayingState

    def set_volume(self, value: int) -> None:
        self._volume = max(0, min(100, value))
        # Qt takes a linear 0..1; convert so the slider feels natural.
        self._out.setVolume(QAudio.convertVolume(
            self._volume / 100.0,
            QAudio.VolumeScale.LogarithmicVolumeScale,
            QAudio.VolumeScale.LinearVolumeScale,
        ))

    def set_speed(self, value: float) -> None:
        self._speed = value
        self._player.setPlaybackRate(value)

    def release(self) -> None:
        self._player.stop()
        self._player.setSource(QUrl())
        # The player closes the file from a deferred delete. Windows refuses
        # to change or delete the file until that has happened.
        QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
        self._wait_until_free(self._path)

    @staticmethod
    def _wait_until_free(path: str) -> None:
        if sys.platform != "win32" or not os.path.exists(path):
            return
        import ctypes
        kernel = ctypes.WinDLL("kernel32")
        kernel.CreateFileW.restype = ctypes.c_void_p
        for _ in range(40):
            # Opening with no sharing succeeds only when nobody else has it.
            handle = kernel.CreateFileW(path, 0x80000000, 0, None, 3, 0, None)
            if handle != ctypes.c_void_p(-1).value:
                kernel.CloseHandle(ctypes.c_void_p(handle))
                return
            time.sleep(0.025)
            QCoreApplication.sendPostedEvents(None, QEvent.Type.DeferredDelete)
