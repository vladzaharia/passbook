import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.brands.create(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "name": "Northwind Kids",
        "branding": {
            "accent": "#ffc400",
            "supportEmail": "help@example.com",
        },
    },
)
print(result)
