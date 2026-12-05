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

	var body passbook.NfcTagJobsCreateBody
	if err := json.Unmarshal([]byte(`{
  "deviceId": "0193a1b2-7c00-7000-8000-000000000012",
  "kind": "write",
  "passId": "0193a1b2-7c00-7000-8000-0000000000c1",
  "binding": "pass",
  "count": 12
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.NFC.TagJobs.Create(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
