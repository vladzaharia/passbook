curl -X POST "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/billing/event-passes" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Idempotency-Key: qs-$(date +%s)-$RANDOM" \
  -H "Content-Type: application/json" \
  -d '{
  "size": "S",
  "templateIds": [
    "0193a1b2-7c00-7000-8000-0000000000b1"
  ],
  "onSaleFrom": "Example",
  "doorDays": [
    "Example"
  ]
}'
