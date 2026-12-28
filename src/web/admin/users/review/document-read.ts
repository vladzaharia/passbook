import { z } from 'zod';
import { PlainLineSchema } from '@/shared/contracts/common.ts';
import {
  BirthDateSchema,
  FullNameSchema,
  PostalAddressSchema,
} from '@/shared/contracts/person-details.ts';

// One attended review. Never spread document fields into a request, a query key or an audit event.
const FieldSchema = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
  label: PlainLineSchema(120),
  value: PlainLineSchema(2048),
});
export const DocumentReadSchema = z.strictObject({
  kind: z.enum(['passport', 'licence', 'id']),
  birthDate: BirthDateSchema.optional(),
  fullName: FullNameSchema.optional(),
  familyName: FullNameSchema.optional(),
  givenNames: FullNameSchema.optional(),
  middleName: FullNameSchema.optional(),
  suffix: PlainLineSchema(24).optional(),
  address: PostalAddressSchema.optional(),
  residenceOnly: z.literal(true).optional(),
  mailingAddress: PostalAddressSchema.optional(),
  issuingCountry: z.string().regex(/^[A-Z<]{1,3}$/),
  expiryDate: BirthDateSchema.optional(),
  expiryYYMM: z
    .string()
    .regex(/^\d{2}(0[1-9]|1[0-2])$/)
    .optional(),
  expiryYYMMDD: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  fields: z
    .array(FieldSchema)
    .min(1)
    .max(192)
    .refine((rows) => new Set(rows.map((row) => row.code)).size === rows.length),
  truncated: z.boolean().optional(),
});
export type DocumentRead = z.infer<typeof DocumentReadSchema>;
export function capturedDocument(
  raw: unknown,
  printed: string | undefined,
  needsDate: boolean,
): DocumentRead | null {
  const parsed = DocumentReadSchema.safeParse(raw);
  if (!parsed.success) return null;
  const doc = parsed.data;
  if ((doc.kind === 'passport') !== (printed !== undefined)) return null;
  if (needsDate && !doc.birthDate) return null;
  if (printed && doc.birthDate !== printed) return null;
  return doc;
}
