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

	var body passbook.ScannersPairingCreateBody
	if err := json.Unmarshal([]byte(`{
  "replaces": "0193a1b2-7c00-7000-8000-4e508a9639d6"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Scanners.Pairing.Create(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", &body, nil)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
