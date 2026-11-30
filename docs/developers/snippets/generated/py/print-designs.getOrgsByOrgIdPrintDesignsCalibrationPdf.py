import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

res = pb.print_designs.download_calibration_pdf("0193a1b2-7c00-7000-8000-0000000000a1", size="cr80")
print(res.status_code)
