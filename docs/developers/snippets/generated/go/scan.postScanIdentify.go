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

	var body passbook.TerminalIdentifyBody
	if err := json.Unmarshal([]byte(`{
  "idempotencyKey": "0193a1b2-7c00-7000-8000-0000000000aa",
  "input": {
    "code": "K7QZ4M2VXN5HJ3RPWB6TDFCLYA",
    "method": "camera"
  },
  "clientTs": 1795570500000,
  "dayStart": 1795507200000,
  "scope": {
    "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
    "eventId": "0193a1b2-7c00-7000-8000-0000000000e1",
    "timeZone": "America/Los_Angeles"
  },
  "via": "scan"
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.Terminal.Identify(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
