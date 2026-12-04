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

	var body passbook.DataRequestsCreateBody
	if err := json.Unmarshal([]byte(`{
  "kind": "export",
  "contactEmail": "ada@example.com",
  "passIds": [
    "0193a1b2-7c00-7000-8000-0000000000c1"
  ],
  "externalIds": [
    "booking_8841"
  ],
  "verifiedBy": "in_person"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.DataRequests.Create(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
