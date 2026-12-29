"""One private, synchronous journal per commissioned antenna. Entries never contain raw card data."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from typing import Protocol

from ._ndef import StationError


class Protection(Protocol):
    """Authenticated, device-bound storage supplied by the restricted host."""

    def protect(self, context: bytes, value: bytes) -> bytes: ...
    def open(self, context: bytes, ciphertext: bytes) -> bytes: ...


class Journal:
    def __init__(self, path: Path, pairing: bytes, protection: Protection) -> None:
        if not path.parent.is_dir() or path.parent.stat().st_mode & 0o077:
            raise StationError("A private journal directory is required.")
        if path.is_symlink():
            raise StationError("The lane journal is unavailable.")
        fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
        if path.stat().st_mode & 0o077:
            raise StationError("The lane journal is unavailable.")
        self._db = sqlite3.connect(path, timeout=0)
        self._db.execute("PRAGMA synchronous=FULL")
        self._db.execute("PRAGMA fullfsync=ON")
        self._db.execute("""CREATE TABLE IF NOT EXISTS visits(
            operation TEXT PRIMARY KEY, intent BLOB NOT NULL, active INTEGER UNIQUE CHECK(active=1),
            stage TEXT NOT NULL, body BLOB NOT NULL)""")
        self._pairing = pairing
        self._protection = protection

    def check_pairing(self, pairing: bytes) -> None:
        if pairing != self._pairing:
            raise StationError("The lane pairing changed.")

    def close(self) -> None:
        self._db.close()

    def _context(self, operation: str, stage: str, intent: bytes) -> bytes:
        return b"passbook.lane.v1:" + self._pairing + b":" + operation.encode() + b":" + stage.encode() + b":" + intent

    def current(self) -> tuple[str, str, bytes, bytes] | None:
        row = self._db.execute("SELECT operation,stage,body,intent FROM visits WHERE active=1").fetchone()
        if row is None:
            return None
        operation, stage, ciphertext, intent = row
        return operation, stage, self._protection.open(self._context(operation, stage, intent), ciphertext), intent

    def advance(self, operation: str, prior: str | None, stage: str, value: bytes, intent: bytes) -> None:
        if not value or len(value) > 8192:
            raise StationError("The lane journal entry is invalid.")
        ciphertext = self._protection.protect(self._context(operation, stage, intent), value)
        if not ciphertext or ciphertext == value:
            raise StationError("The lane journal is unprotected.")
        with self._db:
            if prior is None:
                try:
                    self._db.execute("INSERT INTO visits VALUES(?,?,1,?,?)", (operation, intent, stage, ciphertext))
                except sqlite3.IntegrityError:
                    raise StationError("The lane visit is already reserved.") from None
            else:
                result = self._db.execute(
                    "UPDATE visits SET stage=?,body=? WHERE operation=? AND active=1 AND stage=? AND intent=?",
                    (stage, ciphertext, operation, prior, intent),
                )
                if result.rowcount != 1:
                    raise StationError("The lane visit changed.")

    def retire(self, operation: str) -> None:
        with self._db:
            result = self._db.execute(
                "UPDATE visits SET active=NULL,body=X'' WHERE operation=? AND active=1 AND stage='closed'",
                (operation,),
            )
            if result.rowcount != 1:
                raise StationError("The previous visit is unresolved.")
