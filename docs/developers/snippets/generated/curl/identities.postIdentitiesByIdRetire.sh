curl -X POST "https://passbook.mobile/api/v1/identities/0193a1b2-7c00-7000-8000-0000000000d1/retire" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Idempotency-Key: qs-$(date +%s)-$RANDOM" \
  -H "Content-Type: application/json" \
  -d '{
  "confirm": "northwind-climbing"
}'
