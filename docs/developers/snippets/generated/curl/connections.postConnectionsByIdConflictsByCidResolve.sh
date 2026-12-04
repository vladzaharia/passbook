curl -X POST "https://passbook.mobile/api/v1/connections/0193a1b2-7c00-7000-8000-0000000000e1/conflicts/0193a1b2-7c00-7000-8000-0000000000e1/resolve" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "keep": "platform"
}'
