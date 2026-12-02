/** Every provider idempotency key is built here. The same key always means the same request. */
export const IDEM_MAX = 200;

function key(value: string): string {
  if (value.length > IDEM_MAX) throw new Error('idempotency key too long');
  return value;
}

export const idem = {
  customerSync: (orgId: string, accountRevision: number) =>
    key(`cust:${orgId}:r${accountRevision}`),
  customerClose: (orgId: string, accountRevision: number) =>
    key(`cust:${orgId}:r${accountRevision}:close`),
  statementSubmit: (statementId: string, revision: number) =>
    key(`stmt:${statementId}:r${revision}:submit`),
  statementLine: (statementId: string, revision: number, seq: number) =>
    key(`stmt:${statementId}:r${revision}:line:${seq}`),
  invoiceFinalize: (statementId: string, revision: number) =>
    key(`stmt:${statementId}:r${revision}:finalize`),
  invoiceVoid: (statementId: string) => key(`stmt:${statementId}:void`),
};
