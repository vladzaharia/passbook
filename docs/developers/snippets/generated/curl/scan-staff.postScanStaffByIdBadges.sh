curl -X POST "https://passbook.mobile/api/v1/scan-staff/0193a1b2-7c00-7000-8000-0000000000e1/badges" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "passId": "0193a1b2-7c00-7000-8000-0000000000c1"
}'
