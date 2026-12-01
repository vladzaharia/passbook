import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.billing.create_purchase(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "addonId": "extra-scanners",
        "quantity": 1,
        "acceptedTotalMinor": 5800,
    },
)
print(result)
