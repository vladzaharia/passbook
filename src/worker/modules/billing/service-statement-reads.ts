import { statementActions } from '../../../shared/billing/statement-machine.ts';
import type {
  PlatformStatementDetailDto,
  PlatformStatementListDto,
} from '../../../shared/contracts/billing-statement-actions.ts';
import type { StatementKind } from '../../../shared/contracts/billing-statements.ts';
import { providerDefinition } from '../../billing/registry.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { listStatementRows, statementExtras } from './repo-statement-reads.ts';
import { statementDto, statementLines, statementRow } from './repo-statements.ts';

export async function listStatements(
  ctx: ServiceContext,
  q: {
    status?: PlatformStatementListDto['items'][number]['status'] | undefined;
    kind?: StatementKind | undefined;
    orgId?: string | undefined;
    forKey?: boolean | undefined;
    cursor?: string | undefined;
    limit: number;
  },
): Promise<PlatformStatementListDto> {
  const m = q.cursor ? /^(\d+)_(.+)$/.exec(q.cursor) : null;
  const rows = await listStatementRows(ctx.env.DB, {
    status: q.status,
    kind: q.kind,
    orgId: q.orgId,
    forKey: q.forKey,
    after: m ? { createdAt: Number(m[1]), id: m[2] as string } : null,
    limit: q.limit,
  });
  const items = rows.slice(0, q.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > q.limit && last ? `${last.createdAt}_${last.id}` : null,
  };
}

/** A statement with everything the review screens need, and the actions it offers now. */
export async function statementDetail(
  ctx: ServiceContext,
  orgId: string,
  statementId: string,
): Promise<PlatformStatementDetailDto> {
  const row = await statementRow(ctx.env.DB, orgId, statementId);
  if (!row) throw new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');
  const [lines, extras] = await Promise.all([
    statementLines(ctx.env.DB, orgId, row.id, row.revision),
    statementExtras(ctx.env.DB, row),
  ]);
  const { providerId, replaced, ...rest } = extras;
  const caps = providerDefinition(providerId).capabilities;
  return {
    ...statementDto(row),
    lines,
    ...rest,
    provider: {
      id: providerId,
      capabilities: Object.fromEntries(
        Object.entries(caps).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'),
      ),
    },
    allowedActions: statementActions({
      status: row.status,
      kind: row.kind,
      totalMinor: row.total_minor,
      remoteState: caps.remoteState,
      invoiceRank: rest.invoiceRef?.rank ?? null,
      replaced,
    }),
  };
}
