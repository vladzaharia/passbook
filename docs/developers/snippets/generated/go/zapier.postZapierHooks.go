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

	var body passbook.ZapierHooksCreateBody
	if err := json.Unmarshal([]byte(`{
  "hookUrl": "https://passbook.mobile/p/xK3v9QmT2Lw8Rp4sYb7NcQ",
  "event": "pass.issued",
  "templateIds": [
    "0193a1b2-7c00-7000-8000-0000000000b1"
  ]
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Zapier.Hooks.Create(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
