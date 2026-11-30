import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.templates.brand.set(
    "0193a1b2-7c00-7000-8000-0000000000b1",
    {
        "brandId": "0193a1b2-7c00-7000-8000-000000000044",
    },
)
print(result)
