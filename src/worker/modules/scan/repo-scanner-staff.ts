export interface StaffPatch {
  ownership?: 'shared' | 'personal';
  personalStaffId?: string | null;
  signInCeiling?: string;
  alerts?: string;
  /** A JSON array of zone ids; `null` is every zone. */
  coverage?: string | null;
}

/** The staff columns a patch sets; an undefined field leaves its column alone. */
export function staffColumns(p: StaffPatch): Record<string, string | null> {
  const all = {
    ownership: p.ownership,
    personal_staff_id: p.personalStaffId,
    sign_in_ceiling: p.signInCeiling,
    alerts: p.alerts,
    coverage: p.coverage,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as Record<
    string,
    string | null
  >;
}
