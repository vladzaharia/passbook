curl -X POST "https://passbook.mobile/api/v1/nfc/tag-programs/0193a1b2-7c00-7000-8000-0000000000e1/result" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "responses": [
    "Example"
  ],
  "readback": {
    "tech": "a",
    "source": "native"
  }
}'
