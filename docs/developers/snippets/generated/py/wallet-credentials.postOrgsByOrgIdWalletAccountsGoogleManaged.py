import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.wallet_accounts.google_managed.create(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "mode": "live",
        "brandId": "0193a1b2-7c00-7000-8000-000000000044",
    },
)
print(result)
