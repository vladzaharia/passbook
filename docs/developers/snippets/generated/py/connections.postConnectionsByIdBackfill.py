import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.connections.backfill(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "from": 0,
        "to": 0,
    },
)
print(result)
