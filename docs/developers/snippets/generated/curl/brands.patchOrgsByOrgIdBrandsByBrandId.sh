curl -X PATCH "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/brands/0193a1b2-7c00-7000-8000-0000000000e1" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "name": "Northwind Kids",
  "branding": {
    "accent": "#ffc400",
    "supportEmail": "help@example.com"
  },
  "expectedRevision": 3
}'
