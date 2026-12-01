import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.nfc.tag_programs.probe(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "responses": [
            "c1c1c1c1c1c1c1c1",
        ],
    },
)
print(result)
