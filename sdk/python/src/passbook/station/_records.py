"""Capture only. Issuer trust and time must be checked separately before admission."""
from __future__ import annotations

import base64


def _payload(data: bytes, location: str) -> dict[str, str]:
    result = {"location": location, "state": "malformed"}
    if not data:
        return {**result, "state": "truncated"}
    if data[0] != 0x11:
        return {**result, "state": "unsupported"}
    if len(data) < 88 or data[2] >= 8:
        return result
    count = data[2] + 1
    size = 81 + 7 * count
    if location == "e105":
        if any(data[size:]):
            return result
        data = data[:size]
    if len(data) != size:
        return result
    aliases: set[tuple[int, int]] = set()
    previous = (-1, -1, -1)
    for at in range(17, 17 + 7 * count, 7):
        catalog = data[at]
        product = int.from_bytes(data[at + 1:at + 3], "big")
        unit = int.from_bytes(data[at + 3:at + 5], "big")
        order = (catalog, product, unit)
        if order <= previous or (catalog, unit) in aliases:
            return result
        if not data[at + 6] or data[at + 5] + data[at + 6] > data[6]:
            return result
        previous = order
        aliases.add((catalog, unit))
    return {
        "location": location, "state": "present",
        "bytes": base64.urlsafe_b64encode(data).decode("ascii").rstrip("="),
    }


def capture_type2(message: bytes) -> dict[str, str]:
    def result(state: str) -> dict[str, str]:
        return {"location": "type2", "state": state}

    if not message:
        return result("absent")
    first = message[0]
    if not first & 0x80 or first & 0x20:
        return result("malformed")
    if first not in (0x91, 0xD1):
        return result("absent" if first & 0x40 and first & 7 != 5 else "unsupported")
    if len(message) < 4:
        return result("truncated")
    end = 3 + message[1] + message[2]
    if end > len(message):
        return result("truncated")
    if first == 0xD1:
        return result("absent" if end == len(message) else "malformed")
    if message[1] != 1 or message[3] != 0x55 or message[2] == 0:
        return result("unsupported")
    if len(message) < end + 3:
        return result("truncated")
    if message[end] == 0x15:
        return result("duplicate")
    if message[end:end + 2] != b"\x55\x00":
        return result("unsupported")
    size = end + 3 + message[end + 2]
    if len(message) < size:
        return result("truncated")
    if len(message) > size:
        return result("duplicate")
    return _payload(message[end + 3:], "type2")


def capture_e105(data: bytes) -> dict[str, str]:
    if len(data) != 128:
        return {"location": "e105", "state": "truncated" if len(data) < 128 else "malformed"}
    if not any(data):
        return {"location": "e105", "state": "absent"}
    return _payload(data, "e105")
