curl -X POST "https://passbook.mobile/api/v1/assistant/runs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Idempotency-Key: qs-$(date +%s)-$RANDOM" \
  -H "Content-Type: application/json" \
  -d '{
  "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
  "target": {
    "kind": "new"
  },
  "threadId": "0193a1b2-7c00-7000-8000-f33abac5eeb6",
  "message": "icon@2x.png derived from the @3x image.",
  "imageAssetIds": [
    "0193a1b2-7c00-7000-8000-12073ac03eac"
  ]
}'
