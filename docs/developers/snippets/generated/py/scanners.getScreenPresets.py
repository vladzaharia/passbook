import os

from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

result = pb.scanning_sessions.screen_presets(kind="scanner", gallery="look")
print(result)
