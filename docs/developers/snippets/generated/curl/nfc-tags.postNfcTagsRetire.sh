curl -X POST "https://passbook.mobile/api/v1/nfc/tags/retire" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "keyedBy": "0193a1b2-7c00-7000-8000-000000000031"
}'
