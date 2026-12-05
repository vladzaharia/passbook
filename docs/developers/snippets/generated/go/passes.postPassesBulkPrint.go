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

	var body passbook.PrintJobsCreateBody
	if err := json.Unmarshal([]byte(`{
  "ids": [
    "0193a1b2-7c00-7000-8000-7df1a6663d89"
  ],
  "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
  "face": "front",
  "oldKey": false
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.PrintJobs.Create(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
