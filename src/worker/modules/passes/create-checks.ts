import { strictEmail } from '../../../shared/email.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { CreateParams } from './create-types.ts';
import { connectionForPass, connectionInOrg } from './repo-read-connection.ts';
import { getOrg } from './repo-read-issuance.ts';

/** Validates the org, holder email and connection binding of a create; returns what the row needs. */
export async function checkCreateTargets(db: D1Database, p: CreateParams) {
  if (p.source === 'connection' && (!p.connectionId || p.connectionGeneration === undefined))
    throw new ConflictError('The connection run is missing its original context.', 'PASS_CONFLICT');
  const org = await getOrg(db, p.orgId);
  if (org?.status !== 'active') throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const holderEmail = p.holderEmail ? strictEmail(p.holderEmail) : null;
  if (p.holderEmail && !holderEmail)
    throw new ValidationError('Enter a valid email address.', [], 'EMAIL_INVALID');
  if (p.connectionId && p.mode !== 'live')
    throw new ConflictError('Test passes cannot use a Live connection.', 'MODE_MISMATCH');
  if (p.connectionId && !(await connectionInOrg(db, p.connectionId, p.orgId)))
    throw new ValidationError(
      'The connection does not belong to this organization.',
      [],
      'CONNECTION_ORG',
    );
  if (p.source === 'connection' && p.mode !== 'live')
    throw new ConflictError('Connection syncs require Live mode.', 'MODE_MISMATCH');
  let connectionGeneration: number | null = null;
  if (p.connectionId) {
    const connection = await connectionForPass(
      db,
      p.connectionId,
      p.orgId,
      p.mode,
      p.expectedConnectionMode,
    );
    if (
      !connection ||
      (p.source === 'connection' && connection.generation !== p.connectionGeneration)
    )
      throw new ConflictError('The connection changed. Reload and retry.', 'PASS_CONFLICT');
    connectionGeneration = connection.generation;
    // Manual issuance may bind a connection without an upstream run; pin its first
    // authoritative strategy together with the generation before building the artifact.
    p.expectedConnectionMode ??= connection.mode;
  }
  return { org, holderEmail, connectionGeneration };
}
