from __future__ import annotations

import time
from typing import Callable, Protocol


class CardLost(Exception):
    """The tag left the field. Its message never holds what the reader said."""

    def __init__(self) -> None:
        super().__init__("The tag left the reader.")


class NoReader(Exception):
    pass


class Card(Protocol):
    """One tag in the field. `transmit` takes a command APDU and returns the answer with its status word."""

    def transmit(self, apdu: bytes) -> bytes: ...


class ReadCard(Card, Protocol):
    def begin_capture(self) -> bytes:
        """One acquisition per connection. Return the ATR before any tag command."""


class Reader(Protocol):
    name: str

    def connect(self) -> Card | None:
        """The tag in the field, or None."""

    def present(self) -> bool: ...


def wait_for(reader: Reader, *, tick: float = 0.25, sleep: Callable[[float], None] = time.sleep) -> Card:
    while True:
        card = reader.connect()
        if card is not None:
            return card
        sleep(tick)


def wait_gone(reader: Reader, *, tick: float = 0.25, sleep: Callable[[float], None] = time.sleep) -> None:
    while reader.present():
        sleep(tick)


class _PcscCard:
    def __init__(self, connection: object, lost: tuple[type[BaseException], ...]) -> None:
        self._connection = connection
        self._lost = lost
        self._captured = False
        self._closed = False

    def begin_capture(self) -> bytes:
        if self._closed or self._captured:
            raise CardLost()
        self._captured = True
        try:
            return bytes(self._connection.getATR())  # type: ignore[attr-defined]
        except self._lost:
            self._closed = True
            raise CardLost() from None

    def close(self) -> None:
        self._closed = True
        try:
            self._connection.disconnect()  # type: ignore[attr-defined]
        except self._lost:
            raise CardLost() from None

    def transmit(self, apdu: bytes) -> bytes:
        # A lost hold cannot deliver a command to a replacement card on the same connection.
        if self._closed:
            raise CardLost()
        try:
            data, sw1, sw2 = self._connection.transmit(list(apdu))  # type: ignore[attr-defined]
        except self._lost:
            self._closed = True
            # `from None`: pyscard's own message is dropped with its traceback.
            raise CardLost() from None
        return bytes(data) + bytes((sw1, sw2))


class PcscReader:
    def __init__(self, reader: object) -> None:
        self._reader = reader
        self.name = str(reader)
        from smartcard.Exceptions import CardConnectionException, NoCardException

        self._lost: tuple[type[BaseException], ...] = (CardConnectionException, NoCardException)

    def connect(self) -> ReadCard | None:
        connection = self._reader.createConnection()  # type: ignore[attr-defined]
        try:
            connection.connect()
        except self._lost:
            return None
        return _PcscCard(connection, self._lost)

    def connect_lane(self, pinned_slot: str) -> _PcscCard:
        """The resident watcher supplies an approved, exact slot after stable detection."""
        if pinned_slot != self.name:
            raise NoReader("The commissioned reader changed.")
        from smartcard.scard import SCARD_SHARE_EXCLUSIVE

        connection = self._reader.createConnection()  # type: ignore[attr-defined]
        try:
            connection.connect(mode=SCARD_SHARE_EXCLUSIVE)
        except self._lost:
            raise CardLost() from None
        return _PcscCard(connection, self._lost)

    def present(self) -> bool:
        connection = self._reader.createConnection()  # type: ignore[attr-defined]
        try:
            connection.connect()
        except self._lost:
            return False
        connection.disconnect()
        return True


def pcsc_readers() -> list[PcscReader]:
    try:
        from smartcard.System import readers
    except ImportError:
        raise NoReader('PC/SC support is not installed: pip install "passbook-sdk[station]".') from None
    try:
        found = readers()
    except Exception:  # pyscard raises a bare ListReadersException when the PC/SC service is down
        raise NoReader("The PC/SC service is not running.") from None
    return [PcscReader(r) for r in found]


def pick_reader(selector: str | None) -> PcscReader:
    found = pcsc_readers()
    if not found:
        raise NoReader("No PC/SC reader found. Plug in the reader.")
    if selector is None:
        if len(found) > 1:
            raise NoReader("More than one reader found. Pick one with --reader.")
        return found[0]
    if selector.isdigit() and int(selector) < len(found):
        return found[int(selector)]
    named = [r for r in found if selector.lower() in r.name.lower()]
    if len(named) != 1:
        raise NoReader("--reader matches no reader, or more than one.")
    return named[0]
