import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.nfc.tag_programs.finish(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "responses": [
            "Example",
        ],
        "readback": {
            "tech": "a",
            "source": "native",
        },
    },
)
print(result)
