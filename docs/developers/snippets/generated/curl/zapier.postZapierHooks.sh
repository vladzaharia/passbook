curl -X POST "https://passbook.mobile/api/v1/zapier/hooks" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "hookUrl": "https://passbook.mobile/p/xK3v9QmT2Lw8Rp4sYb7NcQ",
  "event": "pass.issued",
  "templateIds": [
    "0193a1b2-7c00-7000-8000-0000000000b1"
  ]
}'
