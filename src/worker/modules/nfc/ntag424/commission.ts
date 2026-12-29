import { constantTimeEqual, verifySun } from '../sun.ts';
import { parseSunUrl } from '../sun-url.ts';
import { expectSw, splitResponse } from './apdu.ts';
import { concat, Ntag424Error, u24 } from './bytes.ts';
import type { Ev2Session } from './ev2.ts';
import { issuerLocalFileSettings, sdmFileSettings } from './file-settings.ts';
import { sunTemplate } from './sdm-layout.ts';
import { checkResponse, getFileSettings, type Sent } from './secure-messaging.ts';

/** File 01 advertises read-only NDEF. The proprietary file keeps its factory K2/K3 restrictions. */
export const issuerContainer = Uint8Array.of(
  0,
  23,
  0x20,
  0,
  0xff,
  0,
  0xff,
  4,
  6,
  0xe1,
  4,
  1,
  0,
  0,
  0xff,
  5,
  6,
  0xe1,
  5,
  0,
  0x80,
  0x82,
  0x83,
);

/** Only the explicitly admitted issuer-local profile changes the proprietary descriptor. */
export function issuerLocalContainer() {
  const cc = issuerContainer.slice();
  cc[21] = 0;
  return cc;
}

const invalid = () => new Ntag424Error('NTAG_BAD_RESPONSE', 'The issuer profile did not verify.');

export async function issuerSettings(session: Ev2Session) {
  const requests = [];
  for (const file of [1, 2, 3]) requests.push(await getFileSettings(session, file));
  return requests;
}

/** Compare the authenticated settings for all three files, including their lengths and SDM offsets. */
export async function verifyIssuerSettings(
  session: Ev2Session,
  sent: Sent[],
  replies: Uint8Array[],
  host: string,
  slug: string,
  localFile = false,
) {
  const settings = sdmFileSettings(sunTemplate(host, slug));
  const expected = [
    Uint8Array.of(0, 0, 0, 0xe0, ...u24(32)),
    concat(Uint8Array.of(0), settings.slice(0, 3), u24(256), settings.slice(3)),
    Uint8Array.of(0, ...(localFile ? issuerLocalFileSettings() : [3, 0x30, 0x23]), ...u24(128)),
  ];
  if (sent.length !== expected.length || replies.length !== expected.length) throw invalid();
  for (const [i, value] of expected.entries()) {
    const request = sent[i];
    const reply = replies[i];
    if (
      !request ||
      !reply ||
      !constantTimeEqual(value, await checkResponse(session, request, reply))
    )
      throw invalid();
  }
}

/** These ISO reads take place outside the authenticated session. A header alone is insufficient. */
export async function verifyIssuerImage(
  host: string,
  slug: string,
  uid: string,
  metaKey: Uint8Array,
  fileKey: Uint8Array,
  ccResponse: Uint8Array,
  ndefResponse: Uint8Array,
  localFile = false,
): Promise<number> {
  const cc = expectSw(splitResponse(ccResponse), 0x9000).data;
  if (!constantTimeEqual(cc, localFile ? issuerLocalContainer() : issuerContainer)) throw invalid();
  const image = expectSw(splitResponse(ndefResponse), 0x9000).data;
  const template = sunTemplate(host, slug);
  if (image.length !== template.file.length) throw invalid();
  const url = `https://${new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(image.slice(7))}`;
  const tap = parseSunUrl(url);
  if (!tap || tap.host !== host || tap.slug !== slug) throw invalid();
  const expected = template.file.slice();
  expected.set(new TextEncoder().encode(tap.p), template.piccOffset);
  expected.set(new TextEncoder().encode(tap.m), template.macOffset);
  if (!constantTimeEqual(expected, image)) throw invalid();
  const proof = await verifySun({ metaKey, fileKey, diversified: false }, tap.p, tap.m);
  if (!proof.ok || proof.read.uid !== uid.toLowerCase() || proof.read.counter < 1) throw invalid();
  return proof.read.counter;
}
