from __future__ import annotations

import time
from typing import Callable

from .._errors import ApiError, PassBookError
from ._card import CardLost, Reader, wait_for, wait_gone
from ._relay import Relay, program_tag
from ._safe import log, scrub

STOP_AFTER = 5


def describe(error: BaseException) -> str:
    """One line for a failure: the stable code and the relay's own sentence, scrubbed. Never a traceback."""
    if isinstance(error, ApiError):
        return scrub(f"{error.code} {error.detail}")
    if isinstance(error, PassBookError):
        return scrub(str(error))
    return type(error).__name__


def run(
    reader: Reader,
    relay: Relay,
    *,
    count: int | None = None,
    keyset_id: str | None = None,
    out: Callable[[str], None] = print,
    sleep: Callable[[float], None] = time.sleep,
) -> int:
    """Keys tags one after another until `count` are done or Ctrl-C. Returns the exit code."""
    done = failed = streak = 0
    lost = False
    try:
        while count is None or done < count:
            out("Hold a tag on the reader." if not lost else "Hold the same tag again to resume.")
            card = wait_for(reader, sleep=sleep)
            try:
                result = program_tag(card, relay, keyset_id=keyset_id)
            except CardLost:
                lost = True
                streak += 1
                log.info("tag.lost")
                out("lost  the tag left the reader")
            except Exception as error:  # noqa: BLE001 - shown by class and code only
                failed += 1
                streak += 1
                lost = False
                log.info("tag.failed")
                out(f"fail  {describe(error)}")
                wait_gone(reader, sleep=sleep)
            else:
                done += 1
                streak = 0
                lost = False
                log.info("tag.programmed")
                out(f"ok    {result.hint}{'  resumed' if result.resumed else ''}  {done}{f'/{count}' if count else ''}")
                wait_gone(reader, sleep=sleep)
            if streak >= STOP_AFTER:
                out("Stopped after repeated failures.")
                return 1
    except KeyboardInterrupt:
        out("Stopped." + (" Hold the interrupted tag again to resume it." if lost else ""))
        return 130
    return 1 if failed else 0
