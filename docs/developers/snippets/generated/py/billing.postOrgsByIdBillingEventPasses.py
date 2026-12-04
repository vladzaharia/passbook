import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.billing.create_event_pass(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "size": "M",
        "templateIds": [
            "0193a1b2-7c00-7000-8000-0000000000b1",
        ],
        "onSaleFrom": "2026-12-01",
        "doorDays": [
            "2026-12-12",
            "2026-12-13",
        ],
        "acceptedTotalMinor": 4900,
    },
)
print(result)
