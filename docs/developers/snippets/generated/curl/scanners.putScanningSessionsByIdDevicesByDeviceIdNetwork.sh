curl -X PUT "https://passbook.mobile/api/v1/scanning-sessions/0193a1b2-7c00-7000-8000-0000000000e1/devices/0193a1b2-7c00-7000-8000-0000000000e1/network" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "cidrs": [
    "203.0.113.0/24"
  ],
  "previous": null
}'
