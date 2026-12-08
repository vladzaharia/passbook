curl -X POST "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/sso/exemptions" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "userId": "0193a1b2-7c00-7000-8000-000000000011"
}'
