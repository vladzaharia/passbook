"""`passbook station program`: keys factory NTAG 424 tags on a PC/SC reader through the program relay."""

from __future__ import annotations

import argparse
import getpass
import logging
import os
import sys
from typing import Sequence

from ._errors import PassBookError
from .client import PassBook
from .station._card import NoReader, pick_reader, pcsc_readers
from .station._loop import describe, run
from .station._relay import Relay

KEYRING_SERVICE = "passbook"
KEYRING_USER = "station"
KEY_ENV = "PASSBOOK_KEY"


def _keyring():
    try:
        import keyring
    except ImportError:
        raise PassBookError('Keychain support is not installed: pip install "passbook-sdk[station]".') from None
    return keyring


def station_key() -> str:
    """The API key: `PASSBOOK_KEY`, else the OS keychain. Never an argument."""
    key = os.environ.get(KEY_ENV, "").strip()
    if key:
        return key
    try:
        stored = _keyring().get_password(KEYRING_SERVICE, KEYRING_USER)
    except PassBookError:
        stored = None
    if not stored:
        raise PassBookError(f"No API key. Set {KEY_ENV}, or store one with: passbook station key")
    return stored


def _parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="passbook")
    station = root.add_subparsers(dest="group", required=True).add_parser("station", help="Key tags on a reader")
    sub = station.add_subparsers(dest="command", required=True)
    program = sub.add_parser("program", help="Key factory NTAG 424 tags, one after another")
    program.add_argument("--count", "-n", type=int, help="Stop after this many tags")
    program.add_argument("--reader", "-r", help="Reader number or part of its name")
    program.add_argument("--keyset", help="Keyset id; default: the org's active one")
    program.add_argument("--base-url", default=os.environ.get("PASSBOOK_BASE_URL", "https://passbook.mobile"))
    sub.add_parser("readers", help="List PC/SC readers")
    sub.add_parser("key", help="Store the station's API key in the keychain")
    return root


def main(argv: Sequence[str] | None = None) -> int:
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    args = _parser().parse_args(argv)
    try:
        if args.command == "readers":
            for i, r in enumerate(pcsc_readers()):
                print(f"{i}  {r.name}")
            return 0
        if args.command == "key":
            _keyring().set_password(KEYRING_SERVICE, KEYRING_USER, getpass.getpass("API key: ").strip())
            print("Stored.")
            return 0
        reader = pick_reader(args.reader)
        with PassBook(api_key=station_key(), base_url=args.base_url, timeout=30.0) as pb:
            print(f"Reader: {reader.name}")
            return run(reader, Relay(pb), count=args.count, keyset_id=args.keyset)
    except NoReader as error:
        print(f"error: {error}", file=sys.stderr)
    except Exception as error:  # noqa: BLE001 - no traceback: it could carry bytes
        print(f"error: {describe(error)}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
