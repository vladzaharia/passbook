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

	var body passbook.BillingSetPlanBody
	if err := json.Unmarshal([]byte(`{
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
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Billing.SetPlan(ctx, "0193a1b2-7c00-7000-8000-0000000000a1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
