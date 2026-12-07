curl -X POST "https://passbook.mobile/api/v1/scans/passes/0193a1b2-7c00-7000-8000-0000000000c1/notes" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "body": "Waiver signed on paper; scan it to the file.",
  "idempotencyKey": "0193a1b2-7c00-7000-8000-0000000000aa"
}'
