---
id: tag-station
title: Tag station
line: Key tags on a USB reader
status: preview
---
> Preview. Tag programming opens with NFC. The station works only with a Live key that carries `nfc:program`.

The station keys factory NTAG 424 tags on a USB PC/SC reader (ACR1252U or ACR1552U) through PassBook's program relay. The keys stay on the server; the station only carries commands between the reader and PassBook. A tag that is pulled mid-way is resumed by holding it again.

## Install

You need Python 3.10 or later and the reader's PC/SC driver (built in on macOS and Windows; `pcscd` on Linux).

```
pip install "passbook-sdk[station]"
passbook station readers
```

The reader shows in the list with a number.

## Create a key

Create an API key with the single scope `nfc:program`. Make it Live, set an IP allow-list for the station's address and an expiry of at most 90 days.

Keep the key out of the command line and out of shell history. Either export it for the session:

```
export PASSBOOK_KEY=...
```

or store it in the OS keychain once:

```
passbook station key
```

## Check the key's scopes

{{run current-key}}

The scopes should be `nfc:program` and nothing else.

## Run

```
passbook station program --count 50
```

Hold a factory tag on the reader. Each tag prints one line, then asks for the next:

```
ok    3F2A  1/50
```

`--reader` picks a reader by number or name. `--keyset` picks a keyset; the default is the organization's active one. The station stops after five failures in a row.

## Recover

- A tag pulled from the reader prints `lost`. Hold the same tag again: the program resumes where it stopped.
- Ctrl-C is safe. The interrupted tag resumes the next time you hold it.
- A line starting `fail` carries the error `code`. `TAG_NOT_BLANK` and `TAG_KNOWN` mean the tag is already keyed. `TAG_NOT_GENUINE` means the tag failed the signature check: set it aside.
- If the key or the station is lost, revoke the key in the Console and create a new one. Tags already keyed stay valid.

## Result

`passbook station readers` lists your reader. `passbook station program --count 1` prints `ok` with the tag's last four UID characters, and the tag appears in your NFC tags.
