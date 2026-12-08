import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.orgs.sso.update(
    "0193a1b2-7c00-7000-8000-0000000000a1",
    {
        "issuer": "https://id.example.com",
        "clientId": "0193a1b2-7c00-7000-8000-d9c36d15293c",
        "clientSecret": "idp-client-secret-value",
        "domains": [
            "example.com",
        ],
    },
)
print(result)
