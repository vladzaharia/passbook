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

	var body passbook.ScanningSessionsScreenPreviewBody
	if err := json.Unmarshal([]byte(`{
  "scope": {
    "setupId": "0193a1b2-7c00-7000-8000-3c4caefc22cb",
    "orgId": "0193a1b2-7c00-7000-8000-0000000000a1",
    "eventId": "0193a1b2-7c00-7000-8000-0000000000e1",
    "timeZone": "America/Los_Angeles"
  },
  "kind": "scanner",
  "at": {
    "level": "org",
    "sessionId": "0193a1b2-7c00-7000-8000-000000000091",
    "deviceId": "0193a1b2-7c00-7000-8000-000000000012"
  },
  "draft": {
    "groups": {
      "tier": null
    }
  },
  "sample": {
    "state": "ok"
  }
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.ScanningSessions.ScreenPreview(ctx, &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
