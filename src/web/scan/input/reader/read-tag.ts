import {
  canonicalTagUid,
  type TagRead,
  TagUidSchema,
} from '../../../../shared/contracts/nfc-tag-read.ts';
import { atrInfo, CARD_NAME, CLASSIC_NAMES } from './atr.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';
import { readType2 } from './read-type2.ts';
import { readType4 } from './read-type4.ts';
import { ReaderError } from './reader-error.ts';

/**
 * One card to one `TagRead`, over any reader that exchanges APDUs (design 3.2). Every command it sends is on
 * the `read` allow-list. A card that leaves before its ID is read throws `CARD_LOST`; one that leaves later
 * gives the read so far, as `NfcController.readTag` does. Always ends the session.
 *
 * NDEF is read for Type 2 (Ultralight and NTAG, from the CC and the TLV at page 4) and Type 4 (ISO-DEP, through
 * the NDEF application). ISO 15693 (Type 5), FeliCa and MIFARE Classic give the ID only: no reader command
 * for their NDEF is on the allow-list.
 */
export async function readTag(card: CardSession): Promise<TagRead> {
  try {
    const { tech, cardName } = atrInfo(card.atr);
    const tag: TagRead = { tech, source: 'reader' };
    const idReply = await send(card, 'FFCA000000');
    const id = ok(idReply) ? toHex(idReply.data) : '';
    if (TagUidSchema.safeParse(id).success) {
      tag.uid = canonicalTagUid(id, tech, card.uidOrder ?? 'lsb');
      if (id.length === 8 && id.startsWith('08')) tag.uidRandom = true;
    }
    try {
      await readFacts(card, tag, cardName);
    } catch (e) {
      if (!(e instanceof ReaderError) || e.code !== 'CARD_LOST' || tag.uid === undefined) throw e;
    }
    return tag;
  } finally {
    card.done();
  }
}

async function readFacts(
  card: CardSession,
  tag: TagRead,
  cardName: number | undefined,
): Promise<void> {
  if (tag.tech === 'isodep') {
    tag.type = 'type4';
    Object.assign(tag, await readType4(card));
  } else if (tag.tech === 'v') tag.type = 'type5';
  else if (tag.tech === 'f') tag.type = 'type3';
  else if (tag.tech === 'a') {
    const classic = CLASSIC_NAMES[cardName ?? -1];
    if (classic) Object.assign(tag, { type: 'classic', chip: classic });
    else if (cardName === CARD_NAME.ultralight || cardName === CARD_NAME.ultralightC) {
      tag.type = 'type2';
      Object.assign(tag, await readType2(card, cardName));
    }
  }
}
