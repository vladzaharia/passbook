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

	var body passbook.AssistantRunsStartBody
	if err := json.Unmarshal([]byte(`{
  "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
  "target": {
    "kind": "new"
  },
  "threadId": "0193a1b2-7c00-7000-8000-f33abac5eeb6",
  "message": "icon@2x.png derived from the @3x image.",
  "imageAssetIds": [
    "0193a1b2-7c00-7000-8000-12073ac03eac"
  ]
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.AssistantRuns.Start(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
