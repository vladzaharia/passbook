import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '../time-zone.ts';
import { localDate } from '../zoned.ts';
import { EmailSchema, PlainLineSchema, TimestampSchema } from './common.ts';

export const PreferredNameSchema = PlainLineSchema(80);
export const FullNameSchema = PlainLineSchema(160);
export const BirthDateSchema = z.iso
  .date()
  .refine((value) => !value.startsWith('0000-'), 'Use a calendar date.');
/** Use one civil day for Account edits and administrator corrections, independent of device time zone. */
export const validBirthDate = (value: string, now: number): boolean =>
  BirthDateSchema.safeParse(value).success && value <= localDate(now, DEFAULT_TIME_ZONE);

export const PostalAddressSchema = z.strictObject({
  line1: PlainLineSchema(120),
  line2: PlainLineSchema(120).optional(),
  city: PlainLineSchema(100),
  region: PlainLineSchema(100).optional(),
  postalCode: PlainLineSchema(24).optional(),
  country: z.string().regex(/^[A-Z]{2}$/),
});
export type PostalAddress = z.infer<typeof PostalAddressSchema>;

export const PersonFieldSchema = z.enum([
  'preferred_name',
  'full_name',
  'birth_date',
  'email',
  'address',
  'portrait',
]);
export const ContactReferenceSchema = z.strictObject({
  email: EmailSchema,
  verifiedAt: TimestampSchema,
  verifiedVia: z.enum(['oidc', 'magic_link']),
  recoveryEpoch: z.number().int().positive(),
});

export const ProfileFieldsSchema = z.strictObject({
  preferredName: PreferredNameSchema.nullable(),
  fullName: FullNameSchema.nullable(),
  birthDate: BirthDateSchema.nullable(),
  email: EmailSchema.nullable(),
  address: PostalAddressSchema.nullable(),
  mailingAddress: PostalAddressSchema.nullable(),
});

export type ProfileFields = z.infer<typeof ProfileFieldsSchema>;
export const ProfileVerificationSchema = z.strictObject({
  birthDateLocked: z.boolean(),
  birthDateSource: z.enum(['self', 'verified']).nullable(),
  verifiedUntil: TimestampSchema.nullable(),
  emailChoices: z.array(EmailSchema),
});

export const EditProfileSchema = ProfileFieldsSchema.partial().refine(
  (v) => Object.values(v).some((value) => value !== undefined),
  'Choose at least one detail.',
);
export type EditProfile = z.infer<typeof EditProfileSchema>;
