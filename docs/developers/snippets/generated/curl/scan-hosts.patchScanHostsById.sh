curl -X PATCH "https://passbook.mobile/api/v1/scan-hosts/0193a1b2-7c00-7000-8000-0000000000e1" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "displayName": "Sam Rivera",
  "email": "ada@example.com",
  "notify": false
}'
