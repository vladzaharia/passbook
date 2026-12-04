import type { z } from 'zod';
import type {
  KioskDeviceSettings,
  KioskWalkInSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { strictEmail } from '../../../shared/email.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { agreementTexts } from './config.ts';
import { requireHost } from './hosts.ts';
import { nameKey } from './lookup-keys.ts';
import type { HostRow } from './repo-hosts.ts';
import { MAX_SIGNATURE_BYTES } from './signature-store.ts';

type Body = z.infer<typeof KioskWalkInSchema>;
export type WalkInSettings = NonNullable<KioskDeviceSettings['walkIn']>;

export interface CheckedWalkIn {
  email: string;
  host: HostRow | null;
  /** The decoded PNG per acceptance, in the order sent; null when none was drawn. */
  pngs: (Uint8Array | null)[];
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const invalid = (message: string) => new AppError('KIOSK_WALK_IN_INVALID', 422, message);
const stale = (message: string) => new AppError('KIOSK_AGREEMENT_STALE', 422, message);
const mismatch = (message: string) => new AppError('KIOSK_AGREEMENT_MISMATCH', 422, message);

function decodePng(b64: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  } catch {
    // Not base64: the guest signs again.
    throw invalid('Sign again.');
  }
  if (bytes.length > MAX_SIGNATURE_BYTES || !PNG_MAGIC.every((v, i) => bytes[i] === v))
    throw invalid('Sign again.');
  return bytes;
}

/** Optional details are accepted only when the kiosk offers them; required ones must be there. */
function checkDetails(settings: WalkInSettings, body: Body): void {
  const offered = new Map<string, boolean>(settings.fields.map((f) => [f.key, f.required]));
  const { details } = body;
  const given: Record<string, unknown> = {
    phone: details.phone,
    company: details.company,
    news: details.news,
    visiting: body.hostId,
  };
  for (const [key, value] of Object.entries(given)) {
    if (value !== undefined && !offered.has(key)) throw invalid('Check the details.');
    if (offered.get(key) && value === undefined) throw invalid('Check the details.');
  }
}

/** One acceptance per current version of each of the kiosk's agreements, signed by the person in Details. */
async function checkAcceptances(
  ctx: ServiceContext,
  actor: ScanActor,
  settings: WalkInSettings,
  body: Body,
): Promise<(Uint8Array | null)[]> {
  const texts = await agreementTexts(ctx, actor, settings.agreementIds);
  const current = new Map(texts.map((t) => [t.versionId, t]));
  const seen = new Set<string>();
  const person = nameKey(`${body.details.firstName} ${body.details.lastName}`);
  let minor: string | null = null;
  for (const a of body.acceptances) {
    const text = current.get(a.versionId);
    if (!text || seen.has(a.versionId)) throw stale('The agreement changed. Start again.');
    seen.add(a.versionId);
    if (a.signerRole === 'guardian' && text.minors !== 'guardian')
      throw mismatch('Check the agreements.');
    if (nameKey(a.typedName) !== person) throw invalid('Type your name as above.');
    if (a.minorName !== undefined) {
      const m = nameKey(a.minorName);
      if (minor !== null && m !== minor) throw mismatch('Check the agreements.');
      minor = m;
    }
  }
  if (seen.size !== texts.length || texts.length !== settings.agreementIds.length)
    throw stale('The agreements changed. Start again.');
  return body.acceptances.map((a) => (a.signature ? decodePng(a.signature) : null));
}

export async function checkWalkIn(
  ctx: ServiceContext,
  actor: ScanActor,
  settings: WalkInSettings,
  body: Body,
): Promise<CheckedWalkIn> {
  const email = strictEmail(body.details.email);
  if (!email) throw invalid('Check the email address.');
  checkDetails(settings, body);
  let host: HostRow | null = null;
  if (body.hostId) {
    try {
      host = await requireHost(ctx, body.hostId, actor.orgId, actor.mode);
    } catch (error) {
      if (error instanceof NotFoundError) throw invalid('Pick who you are visiting.');
      throw error;
    }
    if (!host.active) throw invalid('Pick who you are visiting.');
  }
  const pngs = await checkAcceptances(ctx, actor, settings, body);
  return { email, host, pngs };
}
