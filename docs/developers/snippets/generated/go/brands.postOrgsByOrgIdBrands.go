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

	var body passbook.BrandsCreateBody
	if err := json.Unmarshal([]byte(`{
  "name": "Northwind Kids",
  "branding": {
    "accent": "#ffc400",
    "supportEmail": "help@example.com"
  }
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Brands.Create(ctx, "0193a1b2-7c00-7000-8000-0000000000a1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
