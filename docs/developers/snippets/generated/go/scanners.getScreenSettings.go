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

	var query passbook.ScanningSessionsScreenSettingsQuery
	if err := json.Unmarshal([]byte(`{
  "kind": "scanner",
  "level": "org"
}`), &query); err != nil {
		panic(err)
	}

	result, err := pb.ScanningSessions.ScreenSettings(ctx, &query)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
