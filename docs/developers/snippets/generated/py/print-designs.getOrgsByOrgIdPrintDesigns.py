import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.print_designs.list(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    kind="admission",
    size="a4",
)
print(result)
