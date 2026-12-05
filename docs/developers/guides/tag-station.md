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

## Create a keyset for this station

Create a keyset for this station alone in the Console and note its `id`. One keyset per station limits what a compromised station can reach.

## Create a key

Create an API key with the single scope `nfc:program` and `keysetId` set to the keyset's `id`. Make it Live, set an IP allow-list for the station's address and an expiry of at most 90 days. The key is bound to that keyset for life.

The Console's API key form has no keyset picker yet: mint a station key through the API (`POST /api/v1/api-keys`) or the SDK.

Store it in the OS keychain; the command asks for the key without echoing it:

```
passbook station key
```

To use an environment variable instead, read it without leaving it in shell history:

```
read -rs PASSBOOK_KEY && export PASSBOOK_KEY
```

## Check the key's scopes

{{run current-key}}

The scopes should be `nfc:program` and nothing else.

## Run

```
passbook station program --keyset KEYSET_ID --count 50
```

Hold a factory tag on the reader. Each tag prints one line, then asks for the next:

```
ok    3F2A  1/50
```

`--reader` picks a reader by number or name. `--keyset` is the station's own keyset. A key minted without a keyset is refused with `API_KEY_KEYSET_REQUIRED`. The station stops after five failures in a row.

## Recover

- A tag pulled from the reader prints `lost` and its last four characters. Hold the same tag again: the program resumes where it stopped. A tag left unfinished is listed at the end and the exit code is non-zero.
- Ctrl-C is safe and names the tag to hold again.
- A line starting `fail` carries the error `code`. `TAG_NOT_BLANK` and `TAG_KNOWN` mean the tag is already keyed. `TAG_NOT_GENUINE` means the tag failed the signature check: set it aside.
- If only the API key leaks, revoke it in the Console and create a new one. Tags already keyed stay valid.
- If the station machine is lost or compromised, revoke the key and treat every tag it keyed as exposed: create a new keyset version and rekey those tags, then retire any you cannot reach.

## Result

`passbook station readers` lists your reader. `passbook station program --count 1` prints `ok` with the tag's last four UID characters, and the tag appears in your NFC tags.
