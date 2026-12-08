curl -X PUT "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/sso" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "issuer": "https://id.example.com",
  "clientId": "0193a1b2-7c00-7000-8000-d9c36d15293c",
  "clientSecret": "idp-client-secret-value",
  "domains": [
    "example.com"
  ]
}'
