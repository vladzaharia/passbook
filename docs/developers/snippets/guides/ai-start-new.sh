curl -X POST "https://passbook.mobile/api/v1/assistant/runs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Idempotency-Key: ai-gym-1" \
  -H "Content-Type: application/json" \
  -d '{"target":{"kind":"new"},"message":"A gym membership pass in teal with the member name and a QR code"}'
