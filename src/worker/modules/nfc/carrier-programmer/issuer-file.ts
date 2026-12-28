import { e105File, readE105 } from '../../../../shared/tag-record-fit.ts';
import { TAG_TECH, type VerifyInput, verifyTagRecord } from '../../../../shared/tag-record-sign.ts';
import { randomBytes, sha256Hex } from '../../../platform/ids.ts';
import {
  expectSw,
  ISO_FILE_NDEF,
  SW,
  selectFile,
  selectNdefApp,
  splitResponse,
} from '../ntag424/apdu.ts';
import {
  issuerLocalContainer,
  issuerSettings,
  verifyIssuerImage,
  verifyIssuerSettings,
} from '../ntag424/commission.ts';
import { authFinish, authFirstApdu, authPart2, type Ev2Session } from '../ntag424/ev2.ts';
import {
  changeFileSettings,
  issuerLocalFileSettings,
  writeData,
} from '../ntag424/file-settings.ts';
import { sunTemplate } from '../ntag424/sdm-layout.ts';
import { checkResponse, getKeyVersion } from '../ntag424/secure-messaging.ts';
import { constantTimeEqual } from '../sun.ts';
import { tagRef } from '../tag-ref.ts';
import { activeJob } from './repo.ts';
import { beginTrial, finishTrial } from './repo-issuer-file.ts';
import type { Custody } from './service.ts';

interface PrivateHold {
  /** A fresh field for each authentication. The station cannot carry an old session across a reset. */
  reset(): void;
  send(apdu: Uint8Array): Promise<Uint8Array>;
}

export interface IssuerFilePlan {
  profile: 'issuer-local';
  source: 'simulation';
  host: string;
  slug: string;
  keyVersion: number;
  keys: readonly Uint8Array[];
  /** From the scoped issue journal. A reader cannot choose the signed context, catalog or expected record. */
  record: VerifyInput;
  recordId: string;
  lastCounter: number;
  /** An authorized slot is occupied only once. A torn write requires a new authorization and inspection. */
  slot: 'empty';
}

const refused = () => new Error('Issuer file qualification refused.');

async function prove(hold: PrivateHold, plan: IssuerFilePlan, keyNo: 0 | 3) {
  hold.reset();
  expectSw(splitResponse(await hold.send(selectNdefApp())), 0x9000);
  const key = plan.keys[keyNo];
  if (key?.length !== 16 || key.every((value) => value === 0)) throw refused();
  const first = expectSw(splitResponse(await hold.send(authFirstApdu(keyNo))), SW.more);
  const nonce = randomBytes(16);
  const second = await authPart2(key, first.data, nonce);
  const response = expectSw(splitResponse(await hold.send(second.apdu)), SW.ok);
  const session = await authFinish(key, keyNo, nonce, second.rndB, response.data);
  const version = await getKeyVersion(session, keyNo);
  const answer = await checkResponse(session, version.sent, await hold.send(version.apdu));
  if (answer.length !== 1 || answer[0] !== plan.keyVersion) throw refused();
  return session;
}

async function settings(
  hold: PrivateHold,
  plan: IssuerFilePlan,
  session: Ev2Session,
  local: boolean,
) {
  const commands = await issuerSettings(session);
  const replies = [];
  for (const command of commands) replies.push(await hold.send(command.apdu));
  await verifyIssuerSettings(
    session,
    commands.map(({ sent }) => sent),
    replies,
    plan.host,
    plan.slug,
    local,
  );
}

async function write(hold: PrivateHold, session: Ev2Session, file: 1 | 3, bytes: Uint8Array) {
  if (session.keyNo !== (file === 1 ? 0 : 3)) throw refused();
  const command = await writeData(session, file, 0, bytes, file === 1 ? 'plain' : 'full');
  const response = await hold.send(command.apdu);
  if (file === 1) {
    if (expectSw(splitResponse(response), SW.ok).data.length) throw refused();
  } else if ((await checkResponse(session, command.sent, response)).length) throw refused();
}

async function read(hold: PrivateHold, file: number, bytes: number) {
  expectSw(splitResponse(await hold.send(selectFile(file))), 0x9000);
  const response = await hold.send(Uint8Array.of(0, 0xb0, 0, 0, bytes));
  if (expectSw(splitResponse(response), 0x9000).data.length !== bytes) throw refused();
  return response;
}

async function physicalProof(hold: PrivateHold, plan: IssuerFilePlan, local: boolean) {
  hold.reset();
  expectSw(splitResponse(await hold.send(selectNdefApp())), 0x9000);
  const cc = await read(hold, 0xe103, 23);
  const ndef = await read(hold, ISO_FILE_NDEF, sunTemplate(plan.host, plan.slug).file.length);
  const meta = plan.keys[1],
    file = plan.keys[2];
  if (!meta || !file) throw refused();
  const counter = await verifyIssuerImage(
    plan.host,
    plan.slug,
    plan.record.uid,
    meta,
    file,
    cc,
    ndef,
    local,
  );
  if (counter <= plan.lastCounter) throw refused();
  return counter;
}

/** Isolated Test exercise only. A simulated receipt cannot authorize a physical binding or activation. */
export async function qualifyIssuerFile(hold: PrivateHold, plan: IssuerFilePlan) {
  if (
    plan.source !== 'simulation' ||
    plan.profile !== 'issuer-local' ||
    plan.slot !== 'empty' ||
    plan.record.mode !== 'test' ||
    plan.record.tech !== TAG_TECH.ntag424 ||
    plan.slug.startsWith('pb-') ||
    !Number.isInteger(plan.keyVersion) ||
    plan.keyVersion < 1 ||
    plan.keyVersion > 255 ||
    !Number.isInteger(plan.lastCounter) ||
    plan.lastCounter < 0
  )
    throw refused();
  const file = e105File(plan.record.bytes);
  const verified = await verifyTagRecord(plan.record);
  if (!verified.ok || verified.id !== plan.recordId) throw refused();
  const first = await physicalProof(hold, plan, false);
  await settings(hold, plan, await prove(hold, plan, 0), false);
  // Replace every byte under K3 while the factory read protection still holds.
  const writer = await prove(hold, plan, 3);
  await write(hold, writer, 3, file);
  const admin = await prove(hold, plan, 0);
  await settings(hold, plan, admin, false);
  const update = await changeFileSettings(admin, 3, issuerLocalFileSettings());
  if ((await checkResponse(admin, update.sent, await hold.send(update.apdu))).length)
    throw refused();
  await settings(hold, plan, admin, true);
  await write(hold, admin, 1, issuerLocalContainer());
  await settings(hold, plan, await prove(hold, plan, 0), true);
  const counter = await physicalProof(hold, plan, true);
  if (counter <= first) throw refused();
  const copy = expectSw(splitResponse(await read(hold, 0xe105, 128)), 0x9000).data;
  if (!constantTimeEqual(copy, file)) throw refused();
  const check = await verifyTagRecord({ ...plan.record, bytes: readE105(copy) });
  if (!check.ok || check.id !== plan.recordId) throw refused();
  return { source: 'simulation' as const, recordId: check.id, counter };
}

/** The private issuer supplies a previously signed image. No incomplete attempt can be reused. */
export async function runIssuerTrial(
  ctx: Custody,
  identity: { job: string; station: string; operator: string; lease: string },
  hold: PrivateHold,
  plan: IssuerFilePlan,
) {
  const now = ctx.clock.now();
  const job = await activeJob(
    ctx.inventory,
    identity.job,
    identity.station,
    identity.operator,
    await sha256Hex(identity.lease),
    now,
  );
  if (
    !job ||
    job.issuer_ref !== ctx.issuer ||
    job.state !== 'commissioned' ||
    job.key_version !== plan.keyVersion ||
    job.slug !== plan.slug ||
    ctx.host !== plan.host ||
    plan.record.orgId !== ctx.issuer ||
    (await tagRef(ctx.referenceRoot, ctx.issuer, 'live', plan.record.uid)).ref !== job.target_ref
  )
    throw refused();
  const digest = await sha256Hex(e105File(plan.record.bytes));
  if (!(await beginTrial(ctx.inventory, job.id, ctx.issuer, plan.recordId, digest, now)))
    throw refused();
  try {
    const receipt = await qualifyIssuerFile(hold, plan);
    if (!(await finishTrial(ctx.inventory, job.id, ctx.issuer, ctx.clock.now(), receipt.counter)))
      throw refused();
    return receipt;
  } catch (cause) {
    await finishTrial(ctx.inventory, job.id, ctx.issuer, ctx.clock.now(), null);
    throw cause;
  }
}
