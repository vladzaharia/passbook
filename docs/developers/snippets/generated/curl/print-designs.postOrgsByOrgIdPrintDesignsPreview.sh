curl -X POST "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/print-designs/preview" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "design": "daypass-bold",
  "size": "letter",
  "faces": "both",
  "face": "all",
  "options": {
    "tier": "thin"
  }
}'
