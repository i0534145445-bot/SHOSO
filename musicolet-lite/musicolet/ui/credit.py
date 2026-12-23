"""The credit the license asks for, and the dialogs that carry it.

musicolet-win is under the Prominent Credit License: every window and page of
a modified copy has to show the line below, at least as prominent as any other
text on that screen. Every dialog in the program therefore derives from
`Dialog`, or goes through one of the helpers here instead of the stock Qt
boxes. Please keep it that way when adding a window.
"""
from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (QDialog, QDialogButtonBox, QLabel, QLineEdit,
                               QMessageBox, QVBoxLayout, QWidget)

from ..strings import T

CREDIT_TEXT = "Original software by TSOOLGEE - https://tsoolgee.uk"


class CreditBar(QLabel):
    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(CREDIT_TEXT, parent)
        self.setObjectName("Credit")
        self.setLayoutDirection(Qt.LayoutDirection.LeftToRight)
        self.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)


class Dialog(QDialog):
    """A dialog that shows the credit above whatever it holds."""

    def setVisible(self, visible: bool) -> None:  # noqa: N802
        # Before the first show, so the window is sized with the credit in it.
        if visible and self.findChild(CreditBar) is None:
            self.layout().insertWidget(0, CreditBar(self))
        super().setVisible(visible)


def _box(icon: QMessageBox.Icon, parent: QWidget | None, title: str, text: str,
         buttons: QMessageBox.StandardButton,
         default: QMessageBox.StandardButton) -> QMessageBox:
    box = QMessageBox(icon, title, text, buttons, parent)
    box.setDefaultButton(default)
    grid = box.layout()
    grid.addWidget(CreditBar(box), grid.rowCount(), 0, 1, grid.columnCount())
    return box


def info(parent: QWidget | None, title: str, text: str) -> None:
    ok = QMessageBox.StandardButton.Ok
    _box(QMessageBox.Icon.Information, parent, title, text, ok, ok).exec()


def warn(parent: QWidget | None, title: str, text: str) -> None:
    ok = QMessageBox.StandardButton.Ok
    _box(QMessageBox.Icon.Warning, parent, title, text, ok, ok).exec()


def confirm(parent: QWidget | None, title: str, text: str, *,
            dangerous: bool = False) -> bool:
    """Yes or no. A dangerous question defaults to no."""
    yes, no = QMessageBox.StandardButton.Yes, QMessageBox.StandardButton.No
    icon = QMessageBox.Icon.Warning if dangerous else QMessageBox.Icon.Question
    box = _box(icon, parent, title, text, yes | no, no if dangerous else yes)
    box.button(yes).setText(T.yes)
    box.button(no).setText(T.no)
    return box.exec() == yes.value


def ask_text(parent: QWidget | None, title: str, label: str,
             text: str = "") -> tuple[str, bool]:
    dialog = Dialog(parent)
    dialog.setWindowTitle(title)
    layout = QVBoxLayout(dialog)
    layout.addWidget(QLabel(label))
    edit = QLineEdit(text)
    edit.selectAll()
    layout.addWidget(edit)
    buttons = QDialogButtonBox()
    ok = buttons.addButton(T.ok, QDialogButtonBox.ButtonRole.AcceptRole)
    ok.setProperty("accent", "true")
    buttons.addButton(T.cancel, QDialogButtonBox.ButtonRole.RejectRole)
    buttons.accepted.connect(dialog.accept)
    buttons.rejected.connect(dialog.reject)
    layout.addWidget(buttons)
    edit.setFocus()
    accepted = dialog.exec() == QDialog.DialogCode.Accepted
    return edit.text(), accepted
