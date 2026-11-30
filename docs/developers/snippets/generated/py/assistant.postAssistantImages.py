import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.assistant_runs.upload_image(
    {
        "data": "Example",
    },
)
print(result)
