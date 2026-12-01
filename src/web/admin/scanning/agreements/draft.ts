import type { z } from 'zod';
import {
  AGREEMENT_BODY_MAX,
  type AgreementVersion,
  type AgreementVersionCreateSchema,
} from '@/shared/contracts/scan-agreements.ts';
import { AGREEMENT_COPY } from './copy.ts';

export interface AgreementDraft {
  title: string;
  minors: 'none' | 'guardian';
  body: string;
  requiresReaccept: boolean;
}

export const emptyDraft = (): AgreementDraft => ({
  title: '',
  minors: 'none',
  body: '',
  requiresReaccept: false,
});

/** A version's words as the start of the next one. */
export const draftOf = (
  title: string,
  minors: 'none' | 'guardian',
  v: Pick<AgreementVersion, 'title' | 'body' | 'requiresReaccept'> | undefined,
): AgreementDraft => ({
  title: v?.title ?? title,
  minors,
  body: v?.body ?? '',
  requiresReaccept: v?.requiresReaccept ?? false,
});

export function draftErrors(d: AgreementDraft): { title?: string; body?: string } {
  const title = d.title.trim();
  const body = d.body.trim();
  return {
    ...(title === '' || title.length > 80 ? { title: AGREEMENT_COPY.titleError } : {}),
    ...(body === ''
      ? { body: AGREEMENT_COPY.bodyEmpty }
      : body.length > AGREEMENT_BODY_MAX
        ? { body: AGREEMENT_COPY.bodyOver }
        : {}),
  };
}

export const versionBody = (d: AgreementDraft): z.input<typeof AgreementVersionCreateSchema> => ({
  title: d.title.trim(),
  body: d.body.trim(),
  requiresReaccept: d.requiresReaccept,
});
