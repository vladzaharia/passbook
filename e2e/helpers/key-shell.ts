import { execFileSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { ReaderEventSchema, ReaderOpSchema } from '../../src/shared/contracts/reader-bridge.ts';
import {
  TagProgramEventSchema,
  TagProgramOpSchema,
} from '../../src/shared/contracts/tag-program-bridge.ts';
import { Ntag424Sim } from '../../src/worker/modules/nfc/ntag424/sim/tag.ts';
import type { Api } from './api.ts';
import { uid } from './api.ts';
import { cloneMemberBarcode } from './member-barcode.ts';
import { pairScanner } from './pair.ts';
import { publishTemplateVersion } from './releases.ts';
import { readSeed } from './seed.ts';

export type KeyTransport = 'ios-builtin' | 'android-builtin' | 'usb' | 'ble';

const READER_ID = 'r-0a1b2c3d';
/** The ops and events of the two frozen bridges; the shell's other traffic (hello, start, stop) is not theirs. */
const BRIDGE_OPS = new Set([
  'tagSession',
  'tagSessionHold',
  'tagSessionEnd',
  'apdu',
  'readerArm',
  'readerApdu',
  'readerCardDone',
]);
const BRIDGE_EVENTS = new Set([
  'tagSession',
  'tagSessionHold',
  'apdu',
  'readerCard',
  'readerHold',
  'readerApdu',
]);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex').toUpperCase();

/**
 * A fake native shell that advertises the blank-keying lift on one transport and answers the page's ops
 * from a software NTAG 424 DNA running in Node. The tag is not NXP-signed, so the real server refuses it
 * with TAG_NOT_GENUINE: the wiring is proved without weakening the check.
 */
export async function installKeyShell(page: Page, transport: KeyTransport) {
  const sim = new Ntag424Sim();
  const violations: string[] = [];
  /** Every bridge op the page sends and every reply the shell makes must parse against the frozen schemas. */
  await page.exposeFunction('__simCheck', (kind: 'op' | 'event', json: string) => {
    const m = JSON.parse(json) as { op?: string; event?: string };
    const { version: _v, ...body } = m as Record<string, unknown>;
    const name = kind === 'op' ? m.op : m.event;
    if (!name || !(kind === 'op' ? BRIDGE_OPS : BRIDGE_EVENTS).has(name)) return;
    const schemas =
      kind === 'op'
        ? [TagProgramOpSchema, ReaderOpSchema]
        : [TagProgramEventSchema, ReaderEventSchema];
    if (schemas.some((schema) => schema.safeParse(body).success)) return;
    const failure = `${kind} ${name} breaks the contract: ${json}`;
    violations.push(failure);
    throw new Error(failure);
  });
  await page.exposeFunction('__simApdu', async (frame: string) =>
    hex(await sim.transceive(Uint8Array.from(Buffer.from(frame, 'hex')))),
  );
  await page.addInitScript(
    ({ transport, uid, reader }) => {
      const builtin = transport === 'ios-builtin' || transport === 'android-builtin';
      const features = [
        'tagProgram',
        'tagHold',
        'tagWrite',
        'tagBlankLift',
        ...(builtin ? [] : ['nfcReaders', 'readerHold']),
      ];
      const readers = builtin
        ? []
        : [
            {
              id: reader,
              model: 'acr1555u',
              transport: transport === 'usb' ? 'usb' : 'bluetooth',
              state: 'ready',
              active: true,
              mode: 'app',
              pinned: false,
              pinnedBy: 'device',
              passThrough: true,
            },
          ];
      const capabilities = {
        platform: transport === 'ios-builtin' ? 'ios' : 'android',
        appVersion: '1.0.0',
        camera: { available: false, permission: 'unavailable' },
        keyboard: { supported: false, connected: null, connectionObservable: false },
        nfc: {
          available: builtin,
          reading: builtin,
          formats: builtin ? ['ndef', 'tag-uid', 'tag-write'] : [],
        },
        vas: { deviceSupported: false, available: false, reader: 'none', reason: '' },
        externalReader: { mode: 'unknown', connected: null },
        customerDisplay: { supported: false, available: false, active: false },
      };
      let held = false;
      const sent: Record<string, unknown>[] = [];
      const w = window as unknown as Record<string, unknown>;
      const native = {
        sent,
        onmessage: null as ((e: { data: string }) => void) | null,
        postMessage(message: string) {
          const m = JSON.parse(message);
          sent.push(m);
          const check = w.__simCheck as (kind: string, json: string) => Promise<void>;
          void check('op', message).catch(() => {});
          // The real shell refuses a frame outside the read allow-list until a hold reply has been sent.
          const readFrame = /^(FFCA|9060|90AF|903C|00A4|00B0)/i;
          const reply = (r: Record<string, unknown>) => {
            const data = JSON.stringify({ version: 2, ...r });
            void check('event', data).catch(() => {});
            if (r.event === 'tagSessionHold' || r.event === 'readerHold') held = true;
            setTimeout(() => native.onmessage?.({ data }), 0);
          };
          const simApdu = w.__simApdu as (f: string) => Promise<string>;
          if (m.op === 'hello') {
            reply({ event: 'ready', features, capabilities });
            if (!builtin) reply({ event: 'readers', readers });
          } else if (m.op === 'tagSession') {
            reply({
              event: 'tagSession',
              id: m.id,
              session: 'tag-session-1',
              tag: {
                uid,
                tech: 'isodep',
                source: 'native',
                ndef: { type: 'U', value: 'https://example.com/' },
              },
            });
          } else if (m.op === 'tagSessionHold') {
            reply({
              event: 'tagSessionHold',
              id: m.id,
              session: m.session,
              intent: m.intent,
              lock: 'none',
              expiresAt: m.expiresAt,
            });
          } else if (m.op === 'readerArm') {
            if (m.intent === 'program')
              reply({
                event: 'readerHold',
                reader: m.reader,
                intent: 'program',
                session: m.session,
                lock: 'none',
                expiresAt: m.expiresAt,
              });
          } else if (m.op === 'apdu' || m.op === 'readerApdu') {
            // The reader answers its own GET UID pseudo-APDU; the tag never sees it.
            const apdus = m.apdus as string[];
            if (!held && apdus.some((f) => !readFrame.test(f))) {
              reply({
                event: m.op,
                id: m.id,
                session: m.session,
                responses: [],
                refused: 'APDU_REFUSED',
              });
              return;
            }
            const frame = (f: string) =>
              f.toUpperCase() === 'FFCA000000'
                ? Promise.resolve(`${uid.toUpperCase()}9000`)
                : simApdu(f);
            void Promise.all((m.apdus as string[]).map(frame)).then((responses) =>
              reply({
                event: m.op,
                id: m.id,
                session: m.session,
                responses,
              }),
            );
          }
        },
      };
      w.PassBookNative = native;
      /** A card on the USB reader. Presented again until the key bridge, which waits for one, takes it. */
      let cards = 0;
      w.__presentCard = () =>
        native.onmessage?.({
          data: JSON.stringify({
            version: 2,
            event: 'readerCard',
            reader,
            session: `card-${++cards}`,
            atr: '3B8180018080',
          }),
        });
    },
    { transport, uid: hex(sim.tag.uid).toLowerCase(), reader: READER_ID },
  );
  return {
    /** Contract breaks the shell saw; empty when every bridge op and reply parsed. */
    violations: () => violations,
    /** The ops the page sent the shell, in order. */
    ops: (page2: Page = page) =>
      page2.evaluate(
        () =>
          (
            window as unknown as {
              PassBookNative: { sent: { op: string; id?: string; intent?: string }[] };
            }
          ).PassBookNative.sent,
      ),
    present: () =>
      page.evaluate(() => (window as unknown as { __presentCard(): void }).__presentCard()),
  };
}

/** A live page-keying keyset (once per org) and a paired device, as the Console would have them. */
export async function keyDevice(api: Api, page: Page) {
  const orgId = readSeed().org.id;
  const keysets = await api.get(`/api/v1/nfc/keysets?orgId=${orgId}`);
  let keyset = keysets.items.find((k: { pageKeying?: boolean }) => k.pageKeying);
  if (!keyset)
    keyset = await api.send('POST', `/api/v1/nfc/keysets?orgId=${orgId}`, {
      name: uid('Key').slice(0, 30),
      perTag: true,
      metaKey: '00112233445566778899aabbccddeeff',
      pageKeying: true,
    });
  const template = await cloneMemberBarcode(api, orgId, uid('Key door'));
  await publishTemplateVersion(api, orgId, template.id, template.versions[0].version);
  // Making a keyset programmable is an operator step with no API; the local database is the e2e's own.
  execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      'wallet-platform',
      '--local',
      '--persist-to',
      '.wrangler/e2e-state',
      '--command',
      `UPDATE nfc_tag_keysets SET programmable = 1 WHERE id = '${keyset.id}'`,
    ],
    { stdio: 'pipe' },
  );
  const scanner = await api.send('POST', '/api/v1/scanners', {
    orgId,
    name: uid('Key door'),
    kind: 'device',
    accepts: { templateIds: [template.id] },
    timeZone: 'UTC',
  });
  await pairScanner(page, scanner.pairing.code);
  return { orgId, scanner, keysetId: keyset.id as string };
}
