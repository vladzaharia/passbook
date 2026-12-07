import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.terminal.identify(
    {
        "idempotencyKey": "0193a1b2-7c00-7000-8000-0000000000aa",
        "input": {
            "code": "K7QZ4M2VXN5HJ3RPWB6TDFCLYA",
            "method": "camera",
        },
        "clientTs": 1795570500000,
        "dayStart": 1795507200000,
        "scope": {
            "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
            "eventId": "0193a1b2-7c00-7000-8000-0000000000e1",
            "timeZone": "America/Los_Angeles",
        },
        "via": "scan",
    },
)
print(result)
