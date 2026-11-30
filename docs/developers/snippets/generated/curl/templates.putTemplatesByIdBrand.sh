curl -X PUT "https://passbook.mobile/api/v1/templates/0193a1b2-7c00-7000-8000-0000000000b1/brand" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "brandId": "0193a1b2-7c00-7000-8000-000000000044"
}'
