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

	var body passbook.PrintDesignsDownloadPreviewPdfBody
	if err := json.Unmarshal([]byte(`{
  "design": "daypass-bold",
  "size": "letter",
  "faces": "both",
  "face": "all",
  "options": {
    "tier": "thin"
  }
}`), &body); err != nil {
		panic(err)
	}

	if err := pb.PrintDesigns.DownloadPreviewPDF(ctx, "0193a1b2-7c00-7000-8000-0000000000a1", &body); err != nil {
		panic(err)
	}
	fmt.Println("ok")
}
