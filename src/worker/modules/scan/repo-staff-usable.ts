/** The user who created the scanning session this scanner sits in; NULL when there is none. */
export const sessionCreatorOf = (scannerIdExpr: string) =>
  `(SELECT ss.created_by FROM scanning_devices sd JOIN scanning_sessions ss ON ss.id = sd.session_id AND ss.org_id = sd.org_id WHERE sd.scanner_id = ${scannerIdExpr})`;
