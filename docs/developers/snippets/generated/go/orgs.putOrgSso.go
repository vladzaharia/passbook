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

	var body passbook.OrgsSsoUpdateBody
	if err := json.Unmarshal([]byte(`{
  "issuer": "https://id.example.com",
  "clientId": "0193a1b2-7c00-7000-8000-d9c36d15293c",
  "clientSecret": "idp-client-secret-value",
  "domains": [
    "example.com"
  ]
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Orgs.Sso.Update(ctx, "0193a1b2-7c00-7000-8000-0000000000a1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
