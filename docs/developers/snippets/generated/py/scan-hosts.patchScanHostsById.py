import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scan_hosts.update(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "displayName": "Sam Rivera",
        "email": "ada@example.com",
        "notify": False,
    },
)
print(result)
