import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scanning_sessions.devices.set_network(
    "0193a1b2-7c00-7000-8000-0000000000e1",
    "0193a1b2-7c00-7000-8000-0000000000e1",
    {
        "cidrs": [
            "203.0.113.0/24",
        ],
        "previous": None,
    },
)
print(result)
