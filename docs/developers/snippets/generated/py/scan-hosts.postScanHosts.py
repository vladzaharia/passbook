import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scan_hosts.create(
    {
        "displayName": "Sam Rivera",
        "email": "ada@example.com",
        "notify": False,
    },
)
print(result)
