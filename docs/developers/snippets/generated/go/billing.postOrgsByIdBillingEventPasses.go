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

	var body passbook.BillingCreateEventPassBody
	if err := json.Unmarshal([]byte(`{
  "size": "M",
  "templateIds": [
    "0193a1b2-7c00-7000-8000-0000000000b1"
  ],
  "onSaleFrom": "2026-12-01",
  "doorDays": [
    "2026-12-12",
    "2026-12-13"
  ],
  "acceptedTotalMinor": 4900
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Billing.CreateEventPass(ctx, "0193a1b2-7c00-7000-8000-0000000000a1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
