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

	var body passbook.ScanAgreementsUpdateVersionBody
	if err := json.Unmarshal([]byte(`{
  "title": "Day pass",
  "body": "I understand the risks of climbing and agree to follow the gym rules.",
  "requiresReaccept": false
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.ScanAgreements.UpdateVersion(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", 1, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
