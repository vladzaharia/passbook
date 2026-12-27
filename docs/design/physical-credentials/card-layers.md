# What lives on each card

Read each diagram from top to bottom. The reader chooses a purpose, the card exposes a specific function, and the designated authority decides what action is allowed. **Each bar uses its own scale.** Segments show bytes within that card or partition. Small slices are identified by the legend. Card-side limits never cap the number of online passes in an account.

## Tags store references and optional terms

![Basic NTAG213. The 144-byte area fits lock metadata, a link, one 88-byte signed entry and framing.](layers-basic.svg)

A Basic tag needs **zero** writable bytes for identifier lookup. The map shows the most that fits in this particular factory layout with the link preserved. Any extra metadata means using the shorter signed handle, a local list or a larger tag. A signature lets a reader check who approved the terms. It cannot identify a unique physical copy.

![TrueTag. A 32-byte capability container accompanies a 256-byte dynamic message file and an optional 128-byte data file.](layers-truetag.svg)

Ordinary shared TrueTags leave file 03 protected and unused. The map shows an optional, single-issuer configuration with six compact entries in that file. A normal gate reads the 87-byte dynamic message. The 169 unused bytes in file 02 cannot extend file 03. See [signed offline data](offline-tags.md) for permissions, exact sizes and a reproducible example.

## Smart cards isolate applications

![Java Card. Code, eight audiences, sixteen shared rights and two journals occupy 94 KiB, with 64 KiB reserved for upgrades.](layers-java.svg)

One [presentation applet](java-card.md) selects a credential for the requested audience. For example, the rink and gym have different keys and records. Only selected rights take space offline. The 158 KiB budget includes the upgrade reserve. Actual free space, working RAM and key storage still need measurement. No purse, personal signing or FIDO application is included in this sample.

![DESFire. Three native applications and system reserve use an estimated 4,848 bytes of an 8K card.](layers-desfire.svg)

Each [native application](desfire.md) has files, keys and permissions. The sample uses two read-only applications and one with a value file and transaction records. The letters illustrate allocations. They do not prescribe an operator's actual deployment. Margins are estimates after backup and metadata allowances.

## One physical card can contain two environments

![Dual card. A conditional Java budget of 212 KiB and native application budget of 4,848 bytes remain independent.](layers-dual.svg)

The left bar uses a **256 KiB** programmable budget. The right uses an **8 KiB** native budget. This is a [conditional build](dual-card.md). Neither budget is a claim about the publicly listed EV3C sample. That sample advertises about 30,400 free Java bytes, below the proposed 65,536-byte core. Use it to test selection and coexistence.

| If the holder… | What changes on the carrier | Where current state lives |
| --- | --- | --- |
| Updates a photo or adds a gym membership to a shared TrueTag | Nothing | Central profile or issuer records |
| Adds an offline benefit to a Basic card | Reissue the signed image, if there is room | Issuer terms and reader policy. Enforced limits need a writer. |
| Adds a new Java Card audience | Allocate one slot and independent key material | Issuer assignment and that slot |
| Returns a locker | Retire the lock grant or update the native application if required | Locker controller and selected credential |
| Loses the combined card | No remote erase assumed | Suspend both components, distribute revocations and account for outstanding offline rights before reissue |

For every profile, keep photos, birth date, other issuers' histories and payment references off the routine card. Storage diagrams omit silicon, operating-system internals and RAM outside the stated allocation. [Public purchasing evidence](public-supply.md) separates seller claims from qualification requirements.
