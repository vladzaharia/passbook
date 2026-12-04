curl -X POST "https://passbook.mobile/api/v1/orgs/0193a1b2-7c00-7000-8000-0000000000a1/billing/plan-change" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "plan": "Day pass",
  "interval": "month",
  "keepAddonIds": [
    "0193a1b2-7c00-7000-8000-4b9c8343121f"
  ],
  "keepAddons": [
    {
      "addonId": "0193a1b2-7c00-7000-8000-147d5a170a2b",
      "quantity": 13
    }
  ]
}'
