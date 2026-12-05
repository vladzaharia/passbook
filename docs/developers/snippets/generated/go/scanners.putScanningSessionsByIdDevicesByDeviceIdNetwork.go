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

	var body passbook.ScanningSessionsDevicesSetNetworkBody
	if err := json.Unmarshal([]byte(`{
  "cidrs": [
    "203.0.113.0/24"
  ],
  "previous": null
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.ScanningSessions.Devices.SetNetwork(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", "0193a1b2-7c00-7000-8000-0000000000e1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
