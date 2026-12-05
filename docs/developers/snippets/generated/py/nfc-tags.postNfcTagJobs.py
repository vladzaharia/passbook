import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.nfc.tag_jobs.create(
    {
        "deviceId": "0193a1b2-7c00-7000-8000-000000000012",
        "kind": "write",
        "passId": "0193a1b2-7c00-7000-8000-0000000000c1",
        "binding": "pass",
        "count": 12,
    },
)
print(result)
