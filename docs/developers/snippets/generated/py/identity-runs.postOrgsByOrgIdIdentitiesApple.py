import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.identity_runs.start_managed(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "handle": "northwind",
        "brandId": "0193a1b2-7c00-7000-8000-000000000044",
    },
)
print(result)
