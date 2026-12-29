import {
  canonicalTagUid,
  type TagRead,
  TagUidSchema,
} from '../../../../shared/contracts/nfc-tag-read.ts';
import { atrInfo, CARD_NAME, CLASSIC_NAMES } from './atr.ts';
import { type CardSession, ok, send, toHex } from './card-link.ts';
import { type CaptureOptions, failedCapture } from './read-e105.ts';
import { readType2 } from './read-type2.ts';
import { readType4 } from './read-type4.ts';
import { ReaderError } from './reader-error.ts';

/**
 * One card to one `TagRead`, over any reader that exchanges APDUs (design 3.2). Every command it sends is on
 * the `read` allow-list. A card that leaves before its ID is read throws `CARD_LOST`; one that leaves later
 * gives the read so far marked `incomplete`. Always ends the session.
 *
 * NDEF is read for Type 2 (Ultralight and NTAG, from the CC and the TLV at page 4) and Type 4 (ISO-DEP, through
 * the NDEF application). ISO 15693 (Type 5), FeliCa and MIFARE Classic give the ID only: no reader command
 * for their NDEF is on the allow-list.
 *
 * An ISO 15693 card needs the reader's `uidOrder`; a random ID (ISO 14443-3A starting `08`, any Type B PUPI)
 * is left off and flagged `uidRandom`, and a card with a random ID and no NDEF throws `CARD_NO_STABLE_ID`.
 */
export async function readTag(card: CardSession, capture: CaptureOptions = {}): Promise<TagRead> {
  try {
    const { tech, cardName } = atrInfo(card.atr);
    const idReply = await send(card, 'FFCA000000');
    if (!ok(idReply))
      throw new ReaderError(
        [0x6a81, 0x6d00, 0x6e00].includes(idReply.sw) ? 'READER_UNSUPPORTED' : 'CARD_LOST',
      );
    const id = toHex(idReply.data);
    if (!TagUidSchema.safeParse(id).success) throw new ReaderError('CARD_LOST');
    const tag: TagRead = { tech, source: 'reader' };
    const random =
      tech === 'b' ||
      ((tech === 'a' || tech === 'isodep' || tech === 'unknown') && /^08.{6}$/.test(id));
    if (random) tag.uidRandom = true;
    else tag.uid = stableUid(card, id, tech);
    let lost = false;
    try {
      await readFacts(card, tag, cardName, capture);
    } catch (e) {
      if (!(e instanceof ReaderError) || e.code !== 'CARD_LOST') throw e;
      if (capture.e105 && tag.type === 'type4') failedCapture(tag, 'e105');
      if (capture.type2 && tag.type === 'type2') failedCapture(tag, 'type2');
      lost = true;
      tag.incomplete = true;
    }
    if (tag.uid === undefined && tag.ndef === undefined)
      throw new ReaderError(lost ? 'CARD_LOST' : 'CARD_NO_STABLE_ID');
    return tag;
  } finally {
    card.done();
  }
}

/** False for a read that stopped early: callers that link a tag or write to it must refuse such a read. */
export const isCompleteRead = (tag: TagRead): boolean => tag.incomplete !== true;

function stableUid(card: CardSession, id: string, tech: TagRead['tech']): string {
  if (tech === 'v' && card.uidOrder === undefined) throw new ReaderError('READER_UNSUPPORTED');
  const uid = canonicalTagUid(id, tech, card.uidOrder ?? 'msb');
  if (tech === 'v' && !uid.startsWith('E0')) throw new ReaderError('READER_UNSUPPORTED');
  return uid;
}

async function readFacts(
  card: CardSession,
  tag: TagRead,
  cardName: number | undefined,
  capture: CaptureOptions,
): Promise<void> {
  if (
    capture.e105 &&
    (tag.tech !== 'isodep' || tag.uid?.toUpperCase() !== capture.e105.uid.toUpperCase())
  ) {
    return failedCapture(tag, 'e105', 'unsupported');
  }
  if (tag.tech === 'isodep') {
    tag.type = 'type4';
    await readType4(card, tag, capture.e105);
  } else if (tag.tech === 'v') tag.type = 'type5';
  else if (tag.tech === 'f') tag.type = 'type3';
  else if (tag.tech === 'a') {
    const classic = CLASSIC_NAMES[cardName ?? -1];
    if (classic) Object.assign(tag, { type: 'classic', chip: classic });
    else if (cardName === CARD_NAME.ultralight || cardName === CARD_NAME.ultralightC) {
      tag.type = 'type2';
      await readType2(card, cardName, tag, capture.type2);
    }
  }
}
