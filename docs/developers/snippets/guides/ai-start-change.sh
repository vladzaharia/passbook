curl -X POST "https://passbook.mobile/api/v1/assistant/runs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{"target":{"kind":"template","id":"0193a1b2-7c00-7000-8000-0000000000b1"},"message":"Make the header darker and move the date under the venue"}'
