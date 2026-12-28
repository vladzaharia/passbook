import { credentialAad } from '../../platform/crypto.ts';

export const fieldAad = (id: string, personId: string, fieldId: string, revision: number) =>
  credentialAad(id, null, `person-field:${personId}:${fieldId}:${revision}`);
