import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scanning_sessions.screen_preview(
    {
        "scope": {
            "setupId": "0193a1b2-7c00-7000-8000-3c4caefc22cb",
            "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
            "eventId": "0193a1b2-7c00-7000-8000-0000000000e1",
            "timeZone": "America/Los_Angeles",
        },
        "kind": "scanner",
        "at": {
            "level": "org",
            "sessionId": "0193a1b2-7c00-7000-8000-000000000091",
            "deviceId": "0193a1b2-7c00-7000-8000-000000000012",
        },
        "draft": {
            "groups": {
                "tier": None,
            },
        },
        "sample": {
            "state": "ok",
        },
    },
)
print(result)
