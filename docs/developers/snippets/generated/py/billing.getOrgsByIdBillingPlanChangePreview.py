import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.billing.preview_plan_change(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    plan="Example",
    interval="month",
)
print(result)
