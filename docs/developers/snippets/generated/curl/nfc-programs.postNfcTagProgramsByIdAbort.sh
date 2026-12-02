curl -X POST "https://passbook.mobile/api/v1/nfc/tag-programs/0193a1b2-7c00-7000-8000-0000000000e1/abort" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "responses": [
    "f1f1f1f1f1f1f1f1"
  ],
  "why": "lost"
}'
