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

	var query passbook.ScanningSessionsScreenPresetsQuery
	if err := json.Unmarshal([]byte(`{
  "kind": "scanner",
  "gallery": "look"
}`), &query); err != nil {
		panic(err)
	}

	result, err := pb.ScanningSessions.ScreenPresets(ctx, &query)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
