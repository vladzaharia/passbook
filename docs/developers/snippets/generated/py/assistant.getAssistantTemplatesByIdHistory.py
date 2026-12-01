import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.assistant.retrieve_template_history("0193a1b2-7c00-7000-8000-0000000000b1")
print(result)
