import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scan_agreements.create(
    {
        "kind": "agreement",
        "title": "Day pass",
        "minors": "guardian",
    },
)
print(result)
