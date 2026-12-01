curl -X POST "https://passbook.mobile/api/v1/nfc/tag-programs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "uid": "0193a1b2-7c00-7000-8000-0000000000e1",
  "version": "Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "sig": "Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "auth1": "Examplexxxxxxxxxxxxxxxxxxxxxxxxx",
  "purpose": "blank",
  "idem": "Examplex"
}'
