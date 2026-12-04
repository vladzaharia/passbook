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

	var body passbook.DataRequestsDeclineBody
	if err := json.Unmarshal([]byte(`{
  "reason": "legal_obligation",
  "message": "Apple passes sign with PassBook's shared ID."
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.DataRequests.Decline(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
