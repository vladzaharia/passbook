import {
  BirthDateSchema,
  ContactReferenceSchema,
  type EditProfile,
  FullNameSchema,
  PostalAddressSchema,
  PreferredNameSchema,
  type ProfileFields,
} from '../../../shared/contracts/person-details.ts';
import { decryptSecretText, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { BadRequestError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailsOf } from '../auth/repo.ts';
import { fieldAad } from './field-seal.ts';
import type { ProfileAccess } from './repo-access.ts';
import type { FieldHead, FieldWrite } from './repo-fields.ts';

const registry = {
  preferredName: ['preferred_name', 'primary'],
  fullName: ['full_name', 'primary'],
  birthDate: ['birth_date', 'primary'],
  email: ['email', 'primary'],
  address: ['address', 'primary'],
  mailingAddress: ['address', 'mailing'],
} as const;
const fields = Object.keys(registry) as (keyof ProfileFields)[];
const headFor = (heads: FieldHead[], key: keyof ProfileFields) => {
  const [field, slot] = registry[key];
  return heads.find((h) => h.field === field && h.slot === slot);
};
export function assertBirthDate(value: string, now: number) {
  if (
    !BirthDateSchema.safeParse(value).success ||
    value > new Date(now).toISOString().slice(0, 10)
  ) {
    throw new BadRequestError('Enter a valid date of birth.', 'PROFILE_DATE_INVALID');
  }
}
export async function openField(
  ctx: ServiceContext,
  personId: string,
  head: FieldHead,
): Promise<unknown> {
  if (head.operation !== 'set') return null;
  const text = await decryptSecretText(
    await loadKekRing(ctx.env),
    {
      kekVersion: head.kekVersion,
      iv: new Uint8Array(head.iv),
      wrappedDek: new Uint8Array(head.wrappedDek),
      ciphertext: new Uint8Array(head.ciphertext),
    },
    fieldAad(head.versionId, personId, head.fieldId, head.revision),
  );
  return JSON.parse(text);
}
export async function selectedContact(
  ctx: ServiceContext,
  userId: string,
  recoveryEpoch: number,
  value: unknown,
) {
  const ref = ContactReferenceSchema.parse(value);
  if (ref.recoveryEpoch !== recoveryEpoch) return null;
  const found = (await emailsOf(ctx.env.DB, userId)).some(
    (e) =>
      e.email === ref.email &&
      e.verified_via === ref.verifiedVia &&
      e.verified_at === ref.verifiedAt,
  );
  return found ? ref : null;
}
export async function myDetails(
  ctx: ServiceContext,
  profile: ProfileAccess,
  heads: FieldHead[],
  locked: boolean,
) {
  async function open(key: keyof ProfileFields) {
    const head = headFor(heads, key);
    return head ? openField(ctx, profile.id, head) : null;
  }
  const [name, full, dob, contact, primary, mailing, emails] = await Promise.all([
    open('preferredName'),
    open('fullName'),
    open('birthDate'),
    open('email'),
    open('address'),
    open('mailingAddress'),
    emailsOf(ctx.env.DB, profile.userId),
  ]);
  const birth = headFor(heads, 'birthDate');
  const picked = contact
    ? await selectedContact(ctx, profile.userId, profile.recoveryEpoch, contact)
    : null;
  return {
    preferredNameChangedAt: headFor(heads, 'preferredName')?.createdAt ?? null,
    fields: {
      preferredName: PreferredNameSchema.nullable().parse(name),
      fullName: FullNameSchema.nullable().parse(full),
      birthDate: BirthDateSchema.nullable().parse(dob),
      address: PostalAddressSchema.nullable().parse(primary),
      mailingAddress: PostalAddressSchema.nullable().parse(mailing),
      email: picked?.email ?? null,
    },
    verification: {
      birthDateLocked: locked,
      birthDateSource:
        birth?.operation === 'set'
          ? birth.assurance === 'verified'
            ? ('verified' as const)
            : ('self' as const)
          : null,
      verifiedUntil: birth?.proofUntil ?? null,
      emailChoices: emails
        .filter((e) => e.verified_via === 'oidc' || e.verified_via === 'magic_link')
        .map((e) => e.email),
    },
  };
}

export async function sealedField(
  ctx: ServiceContext,
  profile: ProfileAccess,
  fields: { field: string; slot: string; fieldId: string; assurance: FieldWrite['assurance'] },
  value: unknown,
): Promise<FieldWrite> {
  const id = ctx.ids.id();
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    JSON.stringify(value),
    fieldAad(id, profile.id, fields.fieldId, profile.revision + 1),
  );
  return { ...fields, id, operation: value === null ? 'remove' : 'set', envelope };
}

export async function editsFor(
  ctx: ServiceContext,
  profile: ProfileAccess,
  heads: FieldHead[],
  body: EditProfile,
  locked: boolean,
) {
  const changes: FieldWrite[] = [];
  let contact: ReturnType<typeof ContactReferenceSchema.parse> | undefined;
  for (const key of fields) {
    const value = body[key];
    if (value === undefined) continue;
    const [field, slot] = registry[key];
    const head = headFor(heads, key);
    if (key === 'birthDate' && value !== null) {
      if (locked)
        throw new ConflictError('Request a verified date correction.', 'PROFILE_DATE_LOCKED');
      assertBirthDate(BirthDateSchema.parse(value), ctx.clock.now());
    }
    if (key === 'email' && value !== null) {
      const match = (await emailsOf(ctx.env.DB, profile.userId)).find((e) => e.email === value);
      if (!match || match.verified_via === 'admin' || match.verified_at > ctx.clock.now()) {
        throw new BadRequestError('Choose a verified account email.', 'PROFILE_CONTACT_REQUIRED');
      }
      contact = ContactReferenceSchema.parse({
        email: match.email,
        verifiedAt: match.verified_at,
        verifiedVia: match.verified_via,
        recoveryEpoch: profile.recoveryEpoch,
      });
    }
    changes.push(
      await sealedField(
        ctx,
        profile,
        {
          field,
          slot,
          fieldId: head?.fieldId ?? ctx.ids.id(),
          assurance: key === 'email' && value !== null ? 'endpoint' : 'self',
        },
        key === 'email' && contact ? contact : value,
      ),
    );
  }
  if (!changes.length)
    throw new BadRequestError('Choose at least one detail.', 'PROFILE_EMPTY_EDIT');
  return { changes, ...(contact ? { contact } : {}) };
}
