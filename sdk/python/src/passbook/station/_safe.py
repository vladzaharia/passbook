"""Nothing the card or the relay sent may reach a log, the terminal or an exception message.

APDUs, responses, keys and the read-back URL are bytes the station relays and never inspects for display. The
rule is kept two ways: no code path formats them, and `scrub` removes any long hex run from text that is shown.
"""

from __future__ import annotations

import logging
import re

log = logging.getLogger("passbook.station")

# Four bytes of hex or more: longer than a status word or a hint, shorter than any APDU worth hiding.
_HEX = re.compile(r"(?<![0-9A-Za-z])(?:[0-9A-Fa-f]{2}){4,}(?![0-9A-Za-z])")
_URL = re.compile(r"https?://\S+")


def scrub(text: str) -> str:
    return _URL.sub("<url>", _HEX.sub("<hex>", text))

# The HTTP libraries log request lines at INFO; the station keeps them off every handler.
for _name in ("httpx", "httpcore"):
    logging.getLogger(_name).setLevel(logging.WARNING)
