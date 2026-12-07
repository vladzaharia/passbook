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

	var body passbook.NfcTagProgramsCompleteBody
	if err := json.Unmarshal([]byte(`{
  "responses": [
    "e1e1e1e1e1e1e1e1"
  ],
  "readback": {
    "uid": "04A3B2C1D5E680",
    "uidRandom": false,
    "tech": "a",
    "source": "native"
  },
  "bind": {
    "passId": "0193a1b2-7c00-7000-8000-0000000000c1",
    "scope": "pass"
  },
  "enrollmentId": "0193a1b2-7c00-7000-8000-3e21df22d87d",
  "jobId": "0193a1b2-7c00-7000-8000-000000000063"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.NFC.TagPrograms.Complete(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
