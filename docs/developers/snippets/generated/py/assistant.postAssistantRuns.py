import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.assistant_runs.start(
    {
        "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
        "target": {
            "kind": "new",
        },
        "threadId": "0193a1b2-7c00-7000-8000-f33abac5eeb6",
        "message": "icon@2x.png derived from the @3x image.",
        "imageAssetIds": [
            "0193a1b2-7c00-7000-8000-12073ac03eac",
        ],
    },
)
print(result)
