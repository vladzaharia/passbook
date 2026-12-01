import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.billing.create_event_pass(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "size": "S",
        "templateIds": [
            "0193a1b2-7c00-7000-8000-0000000000b1",
        ],
        "onSaleFrom": "Example",
        "doorDays": [
            "Example",
        ],
    },
)
print(result)
