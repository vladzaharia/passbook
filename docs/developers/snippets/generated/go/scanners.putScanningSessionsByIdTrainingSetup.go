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

	var body passbook.ScanningSessionsSaveTrainingSetupBody
	if err := json.Unmarshal([]byte(`{
  "setup": {
    "roles": [
      "scanner",
      "desk"
    ],
    "preset": "gym",
    "modulesOn": [
      "ins_outs",
      "offline"
    ],
    "modulesOff": [
      "capacity"
    ],
    "houseRules": [
      "Wristbands on every guest",
      "Kids under 12 climb with an adult"
    ],
    "contacts": [
      "Front desk: ext 21",
      "Manager on duty: ext 40"
    ],
    "replacedRows": {
      "scanner": [
        "no_phone"
      ],
      "desk": [
        "no_phone"
      ]
    },
    "requirePractice": "offer"
  },
  "controls": {
    "pieces": [
      "door_guide",
      "pocket_cards"
    ],
    "stations": {
      "door": 2,
      "desk": 1
    },
    "cards": {
      "scanner": 5,
      "desk": 2
    },
    "paper": "letter",
    "cardStock": "badge_insert",
    "cover": "panel",
    "size": "standard",
    "motif": "template_art"
  },
  "printed": true
}`), &body); err != nil {
		panic(err)
	}

	result, err := pb.ScanningSessions.SaveTrainingSetup(ctx, "0193a1b2-7c00-7000-8000-0000000000e1", &body)
	if err != nil {
		panic(err)
	}
	fmt.Printf("%+v\n", result)
}
