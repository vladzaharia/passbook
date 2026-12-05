import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.print_jobs.create(
    {
        "ids": [
            "0193a1b2-7c00-7000-8000-7df1a6663d89",
        ],
        "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
        "face": "front",
        "oldKey": False,
    },
)
print(result)
