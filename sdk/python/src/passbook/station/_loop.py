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
    pending: set[str] = set()
    try:
        while count is None or done < count:
            out("Hold a tag on the reader." if not lost else "Hold the same tag again to resume.")
            card = wait_for(reader, sleep=sleep)
            try:
                result = program_tag(card, relay, keyset_id=keyset_id)
            except CardLost as gone:
                lost = True
                streak += 1
                hint = getattr(gone, "hint", None)
                if hint:
                    pending.add(hint)
                log.info("tag.lost")
                out(f"lost  {hint}  hold it again to resume" if hint else "lost  hold the tag again to resume")
            except KeyboardInterrupt as stop:
                hint = getattr(stop, "hint", None)
                if hint:
                    pending.add(hint)
                out("Stopped." + (f" Hold {hint} again to resume it." if hint else ""))
                return 1 if pending else 130
            except Exception as error:  # noqa: BLE001 - shown by class and code only
                failed += 1
                streak += 1
                lost = False
                log.info("tag.failed")
                out(f"fail  {describe(error)}")
                wait_gone(reader, sleep=sleep)
            else:
                done += 1
                pending.discard(result.hint)
                streak = 0
                lost = False
                log.info("tag.programmed")
                out(f"ok    {result.hint}{'  resumed' if result.resumed else ''}  {done}{f'/{count}' if count else ''}")
                wait_gone(reader, sleep=sleep)
            if streak >= STOP_AFTER:
                out("Stopped after repeated failures.")
                if pending:
                    out("Interrupted, not finished: " + " ".join(sorted(pending)) + ". Hold each again to resume.")
                return 1
    except KeyboardInterrupt:
        out("Stopped.")
        return 1 if pending else 130
    if pending:
        out("Interrupted, not finished: " + " ".join(sorted(pending)) + ". Hold each again to resume.")
        return 1
    return 1 if failed else 0
