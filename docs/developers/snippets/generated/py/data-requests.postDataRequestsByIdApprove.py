import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.data_requests.approve(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "rowVersion": 3,
    },
)
print(result)
