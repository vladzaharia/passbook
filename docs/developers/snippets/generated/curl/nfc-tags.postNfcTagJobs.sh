curl -X POST "https://passbook.mobile/api/v1/nfc/tag-jobs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "deviceId": "0193a1b2-7c00-7000-8000-000000000012",
  "kind": "write",
  "passId": "0193a1b2-7c00-7000-8000-0000000000c1",
  "binding": "pass",
  "count": 12
}'
