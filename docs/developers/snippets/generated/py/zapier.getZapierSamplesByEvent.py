import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.zapier.samples.retrieve("pass.issued")
print(result)
