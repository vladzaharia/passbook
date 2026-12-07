curl -X POST "https://passbook.mobile/api/v1/scans/passes/$PASS_ID/notes" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "body": "Prefers the side entrance.",
  "idempotencyKey": "0193a1b2-7c00-7000-8000-0000000000a1"
}'
