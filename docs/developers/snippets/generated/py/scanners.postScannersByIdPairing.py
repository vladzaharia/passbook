import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scanners.pairing.create(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "replaces": "0193a1b2-7c00-7000-8000-4e508a9639d6",
    },
)
print(result)
