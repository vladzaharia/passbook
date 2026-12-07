import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.nfc.tags.retire_many(
    {
        "keyedBy": "0193a1b2-7c00-7000-8000-ee97486fbd47",
    },
)
print(result)
