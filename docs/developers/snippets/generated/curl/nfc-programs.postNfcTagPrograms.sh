curl -X POST "https://passbook.mobile/api/v1/nfc/tag-programs" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "uid": "04A3B2C1D5E680",
  "version": "04040404040404040404040404040404040404040404040404040404",
  "sig": "abababababababababababababababababababababababababababababababababababababababababababababababababababababababab",
  "auth1": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
  "purpose": "blank",
  "transport": "builtin",
  "keysetId": "0193a1b2-7c00-7000-8000-000000000041",
  "idem": "program-0001"
}'
