import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scans.notes.create(
    "0193a1b2-7c00-7000-8000-0000000000c1",
    {
        "body": "Waiver signed on paper; scan it to the file.",
        "idempotencyKey": "0193a1b2-7c00-7000-8000-0000000000aa",
    },
)
print(result)
