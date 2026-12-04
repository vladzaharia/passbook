import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scanning_sessions.devices.bulk_set_type(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "deviceIds": [
            "0193a1b2-7c00-7000-8000-000000000012",
        ],
        "type": "operator",
    },
)
print(result)
