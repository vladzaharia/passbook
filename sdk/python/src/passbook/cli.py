"""PC/SC station commands and local Test lane reports."""

from __future__ import annotations

import argparse
import getpass
import logging
import os
import sys
from typing import Sequence
from urllib.parse import urlsplit

from ._errors import PassBookError
from .client import PassBook
from .station._card import NoReader, pick_reader, pcsc_readers
from .station._lane_report import print_lane_report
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


def base_url(raw: str) -> str:
    """https only; plain http just for a loopback host (local dev). A plain origin: no credentials, query or fragment."""
    u = urlsplit(raw)
    local = u.hostname in ("localhost", "127.0.0.1", "::1")
    if u.scheme != "https" and not (u.scheme == "http" and local):
        raise PassBookError("The base URL must be https.")
    if not u.hostname or u.username or u.password or u.query or u.fragment:
        raise PassBookError("The base URL must be a plain origin.")
    return raw.rstrip("/")


def station_key() -> tuple[str, str]:
    """The API key and where it came from: `PASSBOOK_KEY`, else the OS keychain. Never an argument."""
    key = os.environ.get(KEY_ENV, "").strip()
    if key:
        return key, KEY_ENV
    try:
        stored = _keyring().get_password(KEYRING_SERVICE, KEYRING_USER)
    except PassBookError:
        stored = None
    if not stored:
        raise PassBookError(f"No API key. Set {KEY_ENV}, or store one with: passbook station key")
    return stored, "the keychain"


def _parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="passbook")
    station = root.add_subparsers(dest="group", required=True).add_parser("station", help="Manage readers and review Test lane timing")
    sub = station.add_subparsers(dest="command", required=True)
    program = sub.add_parser("program", help="Key factory NTAG 424 tags, one after another")
    program.add_argument("--count", "-n", type=int, help="Stop after this many tags")
    program.add_argument("--reader", "-r", help="Reader number or part of its name")
    program.add_argument("--keyset", help="Keyset id. Use one keyset per station; default: the org's active one")
    program.add_argument("--base-url", default=os.environ.get("PASSBOOK_BASE_URL", "https://passbook.mobile"))
    sub.add_parser("readers", help="List PC/SC readers")
    sub.add_parser("report", help="Summarize one local Test lane trial from JSON lines on stdin")
    sub.add_parser("key", help="Store the station's API key in the keychain")
    return root


def main(argv: Sequence[str] | None = None) -> int:
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    args = _parser().parse_args(argv)
    try:
        if args.command == "report":
            return print_lane_report(sys.stdin, sys.stdout, sys.stderr)
        if args.command == "readers":
            for i, r in enumerate(pcsc_readers()):
                print(f"{i}  {r.name}")
            return 0
        if args.command == "key":
            entered = getpass.getpass("API key: ").strip()
            if not entered.startswith("pbp_live_"):
                raise PassBookError("That is not a Live API key.")
            _keyring().set_password(KEYRING_SERVICE, KEYRING_USER, entered)
            print("Stored.")
            return 0
        url = base_url(args.base_url)
        reader = pick_reader(args.reader)
        key, source = station_key()
        with PassBook(api_key=key, base_url=url, timeout=30.0) as pb:
            print(f"Reader: {reader.name}")
            print(f"Server: {urlsplit(url).hostname}  key from {source}")
            return run(reader, Relay(pb), count=args.count, keyset_id=args.keyset)
    except KeyboardInterrupt:
        print("Stopped.", file=sys.stderr)
        return 130
    except NoReader as error:
        print(f"error: {error}", file=sys.stderr)
    except Exception as error:  # noqa: BLE001 - no traceback: it could carry bytes
        print(f"error: {describe(error)}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
