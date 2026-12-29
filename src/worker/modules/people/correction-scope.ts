import type {
  CorrectionField,
  CorrectionReceipt,
} from '../../../shared/contracts/person-corrections.ts';

// The order is fixed by the stored mask. Legacy date cases omit the fields list.
const fields = ['birth_date', 'full_name', 'address', 'mailing_address'] as const;

export function fieldMask(selected: CorrectionField[]) {
  return selected.reduce((mask, field) => mask | (1 << fields.indexOf(field)), 0);
}

export function scopeMetadata(mask: number) {
  return mask === 1 ? {} : { fields: fields.filter((_, index) => mask & (1 << index)) };
}

export type CorrectionReceiptRow = CorrectionReceipt & { mask: number };

export function correctionReceipt(row: CorrectionReceiptRow): CorrectionReceipt {
  return {
    caseId: row.caseId,
    state: row.state,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    ...scopeMetadata(row.mask),
  };
}
