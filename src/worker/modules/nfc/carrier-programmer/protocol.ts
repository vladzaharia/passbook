import { randomBytes } from '../../../platform/ids.ts';
import {
  expectSw,
  INS,
  ISO_FILE_NDEF,
  native,
  SW,
  selectFile,
  selectNdefApp,
  splitResponse,
} from '../ntag424/apdu.ts';
import { concat, ZERO16 } from '../ntag424/bytes.ts';
import { issuerSettings, verifyIssuerImage, verifyIssuerSettings } from '../ntag424/commission.ts';
import { authFinish, authFirstApdu, authPart2 } from '../ntag424/ev2.ts';
import { sunTemplate } from '../ntag424/sdm-layout.ts';
import { genuineUid } from '../program.ts';
import { checkBatch, probeBatch, scriptBatch, sesOf, sessionOf } from '../program-script.ts';
import { type Expect, hex, type SessionState, unhex } from '../program-seal.ts';

export interface Profile {
  host: string;
  slug: string;
  version: number;
  uid: string;
  keys: Uint8Array[];
  resumed: boolean;
  previous?: { keys: Uint8Array[]; version: number };
}

type Challenge = {
  step: 'factory' | 'intended' | 'proof';
  a: string;
  b: string;
};
type Batch = {
  step: 'probe' | 'script' | 'settings';
  ses: NonNullable<SessionState['ses']>;
  expected: Expect[];
  keyed: boolean;
};
export type Session = Challenge | Batch | { step: 'retry' | 'prove' | 'image' };
export type Next = { session: Session; apdus: string[] } | { counter: number };

const refused = () => new Error('Commissioning evidence refused.');
const auth = () => [hex(authFirstApdu(0))];
const select = (file: number, length: number) => [
  hex(selectFile(file)),
  hex(Uint8Array.of(0, 0xb0, 0, 0, length)),
];

export function initialCommands(): string[] {
  return [
    hex(selectNdefApp()),
    hex(native(INS.getVersion)),
    hex(native(INS.additional)),
    hex(native(INS.additional)),
    hex(native(INS.readSig, Uint8Array.of(0))),
    ...auth(),
  ];
}

function answer(raw: string | undefined, status: number) {
  if (!raw) throw refused();
  return expectSw(splitResponse(unhex(raw)), status).data;
}

export function identify(responses: string[]) {
  if (responses.length !== 6 || answer(responses[0], 0x9000).length !== 0) throw refused();
  const version = concat(
    answer(responses[1], SW.more),
    answer(responses[2], SW.more),
    answer(responses[3], SW.ok),
  );
  if (version.length !== 28) throw refused();
  return genuineUid({
    uid: hex(version.slice(14, 21)),
    version: hex(version),
    sig: hex(answer(responses[4], SW.ok)),
  });
}

async function challenge(
  profile: Profile,
  data: Uint8Array,
  step: Challenge['step'],
): Promise<Next> {
  const a = randomBytes(16);
  const key = step === 'factory' ? (profile.previous?.keys[0] ?? ZERO16) : profile.keys[0];
  if (!key) throw refused();
  const part = await authPart2(key, data, a);
  return { session: { step, a: hex(a), b: hex(part.rndB) }, apdus: [hex(part.apdu)] };
}

/** Initial or recovery hold. A new hold always starts with fresh discovery and a new challenge. */
export const begin = (profile: Profile, replies: string[]) =>
  challenge(profile, answer(replies[5], SW.more), 'factory');

async function authenticated(
  profile: Profile,
  session: Challenge,
  replies: string[],
): Promise<Next> {
  if (replies.length !== 1) throw refused();
  if (session.step === 'factory' && profile.resumed && replies[0] === '91ae')
    return { session: { step: 'retry' }, apdus: auth() };
  const key = session.step === 'factory' ? (profile.previous?.keys[0] ?? ZERO16) : profile.keys[0];
  if (!key) throw refused();
  const current = await authFinish(
    key,
    0,
    unhex(session.a),
    unhex(session.b),
    answer(replies[0], SW.ok),
  );
  const keyed = session.step !== 'factory';
  if (session.step === 'proof') {
    const settings = await issuerSettings(current);
    return {
      session: {
        step: 'settings',
        ses: sesOf(current),
        keyed,
        expected: settings.map(({ sent }) => ({ ctr: sent.ctr, kind: 'mac' })),
      },
      apdus: settings.map(({ apdu }) => hex(apdu)),
    };
  }
  const probe = await probeBatch(current);
  return {
    session: {
      step: 'probe',
      ses: sesOf(current),
      keyed,
      expected: probe.probes.map((ctr) => ({ ctr, kind: 'mac' })),
    },
    apdus: probe.apdus,
  };
}

async function batch(profile: Profile, session: Batch, replies: string[]): Promise<Next> {
  const current = sessionOf(session);
  if (session.step === 'settings') {
    await verifyIssuerSettings(
      current,
      session.expected,
      replies.map(unhex),
      profile.host,
      profile.slug,
    );
    // The reader must end its authenticated field before the unauthenticated ISO read-back.
    const size = sunTemplate(profile.host, profile.slug).file.length;
    return {
      session: { step: 'image' },
      apdus: [
        hex(selectNdefApp()),
        ...select(0xe103, 23),
        ...select(ISO_FILE_NDEF, size),
        ...select(0xe105, 1),
      ],
    };
  }
  const checked = await checkBatch(current, session.expected, replies);
  if (!checked.ok) throw refused();
  if (session.step === 'script') return { session: { step: 'prove' }, apdus: auth() };
  const old: Uint8Array[] = [];
  let seenPrevious = false;
  for (const [index, body] of checked.bodies.entries()) {
    if (body.length !== 1) throw refused();
    if (body[0] === profile.version) {
      if (!profile.resumed || seenPrevious) throw refused();
      const intended = profile.keys[index + 1];
      if (!intended) throw refused();
      old.push(intended);
    } else {
      if (session.keyed || body[0] !== (profile.previous?.version ?? 0)) throw refused();
      seenPrevious = true;
      old.push(profile.previous?.keys[index + 1] ?? ZERO16);
    }
  }
  const script = await scriptBatch(current, {
    ...profile,
    old,
    keyed: session.keyed,
    issuer: true,
  });
  return {
    session: { step: 'script', ses: sesOf(current), expected: script.expect, keyed: session.keyed },
    apdus: script.apdus,
  };
}

/** Only a fresh K0 challenge followed by authenticated settings and the complete public image can finish. */
export async function advance(
  profile: Profile,
  session: Session,
  replies: string[],
): Promise<Next> {
  switch (session.step) {
    case 'retry':
    case 'prove':
      if (replies.length !== 1) throw refused();
      return challenge(
        profile,
        answer(replies[0], SW.more),
        session.step === 'prove' ? 'proof' : 'intended',
      );
    case 'factory':
    case 'intended':
    case 'proof':
      return authenticated(profile, session, replies);
    case 'probe':
    case 'script':
    case 'settings':
      return batch(profile, session, replies);
    case 'image': {
      if (replies.length !== 7 || replies[6] !== '6982') throw refused();
      for (const i of [0, 1, 3, 5]) if (replies[i] !== '9000') throw refused();
      const meta = profile.keys[1];
      const file = profile.keys[2];
      if (!meta || !file || !replies[2] || !replies[4]) throw refused();
      const counter = await verifyIssuerImage(
        profile.host,
        profile.slug,
        profile.uid,
        meta,
        file,
        unhex(replies[2]),
        unhex(replies[4]),
      );
      return { counter };
    }
  }
}
