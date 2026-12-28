"""One commissioned ISO-DEP exchange. This path has no discovery, writes, or UID fallback."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

from ._card import ReadCard
from ._ndef import StationError, _read_exact


class HeldCard(ReadCard, Protocol):
    def close(self) -> None: ...


@dataclass(frozen=True)
class Layout:
    """The fixed route from a signed, approved stock profile."""

    slug: str
    host: str = "passbook.mobile"

    def prefix(self) -> bytes:
        if self.host != "passbook.mobile" or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", self.slug):
            raise StationError("Unsupported lane profile.")
        text = f"{self.host}/t/{self.slug}?p=".encode("ascii")
        payload = len(text) + 52
        return bytes([0, payload + 4, 0xD1, 1, payload, 0x55, 4]) + text


def read_once(card: HeldCard, layout: Layout) -> tuple[str, str]:
    """Return evidence only to the resident sealer. Close the handle before the removal cue."""
    try:
        prefix = layout.prefix()
        atr = card.begin_capture()
        if len(atr) < 4 or atr[0] != 0x3B or atr[1] & 0xF0 != 0x80 or atr[2:4] != b"\x80\x01":
            raise StationError("Wrong card technology.")
        if bytes.fromhex("A000000306") in atr:
            raise StationError("Wrong card technology.")
        uid = _read_exact(card, bytes.fromhex("FFCA000000"), 7)
        if uid[0] == 8:
            raise StationError("Unstable card identity.")
        _read_exact(card, bytes.fromhex("00A4040007D276000085010100"), 0)
        _read_exact(card, bytes.fromhex("00A4000C02E104"), 0)
        image = _read_exact(card, bytes([0, 0xB0, 0, 0, len(prefix) + 51]), len(prefix) + 51)
        if not image.startswith(prefix) or not re.fullmatch(
            rb"[A-Fa-f0-9]{32}&m=[A-Fa-f0-9]{16}", image[len(prefix):]
        ):
            raise StationError("Unexpected lane image.")
        return uid.hex(), "https://" + image[7:].decode("ascii")
    finally:
        card.close()
