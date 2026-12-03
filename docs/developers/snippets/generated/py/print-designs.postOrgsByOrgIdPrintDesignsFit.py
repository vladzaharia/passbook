import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.print_designs.check_fit(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "design": "daypass-bold",
        "size": "letter",
        "faces": "both",
        "face": "all",
        "options": {
            "tier": "thin",
        },
    },
)
print(result)
