package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"

	passbook "github.com/vladzaharia/passbook/sdk/go"
)

func main() {
	ctx := context.Background()
	pb, err := passbook.NewClient(os.Getenv("PASSBOOK_KEY"))
	if err != nil {
		panic(err)
	}

	var body passbook.NfcTagProgramsStartBody
	if err := json.Unmarshal([]byte(`{
  "uid": "04A3B2C1D5E680",
  "version": "04040404040404040404040404040404040404040404040404040404",
  "sig": "abababababababababababababababababababababababababababababababababababababababababababababababababababababababab",
  "auth1": "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
  "purpose": "blank",
  "transport": "builtin",
  "keysetId": "0193a1b2-7c00-7000-8000-000000000041",
  "idem": "program-0001"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.NFC.TagPrograms.Start(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
