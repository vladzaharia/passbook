curl -X POST "https://passbook.mobile/api/v1/scanners/0193a1b2-7c00-7000-8000-0000000000e1/pairing" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "replaces": "0193a1b2-7c00-7000-8000-4e508a9639d6"
}'
