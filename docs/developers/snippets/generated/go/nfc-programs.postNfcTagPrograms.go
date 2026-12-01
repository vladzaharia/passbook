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
  "uid": "0193a1b2-7c00-7000-8000-0000000000e1",
  "version": "Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "sig": "Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "auth1": "Examplexxxxxxxxxxxxxxxxxxxxxxxxx",
  "purpose": "blank",
  "idem": "Examplex"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.NFC.TagPrograms.Start(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
