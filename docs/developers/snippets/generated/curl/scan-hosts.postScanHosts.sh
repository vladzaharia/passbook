curl -X POST "https://passbook.mobile/api/v1/scan-hosts" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "displayName": "Sam Rivera",
  "email": "ada@example.com",
  "notify": false
}'
