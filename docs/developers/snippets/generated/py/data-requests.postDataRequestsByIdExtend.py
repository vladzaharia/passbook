import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.data_requests.extend(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "message": "Apple passes sign with PassBook's shared ID.",
        "days": 18,
    },
)
print(result)
