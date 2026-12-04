curl -X POST "https://passbook.mobile/api/v1/data-requests" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "kind": "export",
  "contactEmail": "ada@example.com",
  "passIds": [
    "0193a1b2-7c00-7000-8000-0000000000c1"
  ],
  "externalIds": [
    "booking_8841"
  ],
  "verifiedBy": "in_person"
}'
