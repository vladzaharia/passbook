curl -X PATCH "https://passbook.mobile/api/v1/scan-agreements/0193a1b2-7c00-7000-8000-0000000000e1/versions/1" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "title": "Day pass",
  "body": "I understand the risks of climbing and agree to follow the gym rules.",
  "requiresReaccept": false
}'
