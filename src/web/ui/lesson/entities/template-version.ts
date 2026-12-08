import type { QueryClient } from '@tanstack/react-query';
import { PracticeListSchema } from '../../../../shared/contracts/rehearsal.ts';
import type { SessionResponse } from '../../../../shared/contracts/session.ts';
import {
  TemplateDetailSchema,
  TemplateVersionDetailSchema,
} from '../../../../shared/contracts/templates.ts';
import { readStamps } from '../../../../shared/designer-ops/apply-stamps.ts';
import { fieldSource } from '../../../../shared/designer-ops/bindings.ts';
import { type Dict, isRecord } from '../../../../shared/designer-ops/doc.ts';
import { readInputs } from '../../../../shared/designer-ops/inputs.ts';
import { templateKeys } from '../../../admin/templates/keys.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter, EntityScope } from '../adapter.ts';
import type { Row } from '../evaluate.ts';

const LESSON = 'design-a-pass';
const lessonKey = (scope: EntityScope) => ['lesson', 'entity', 'template-version', scope.orgId];

/** Every `{ key, label }` object in a pass.json: its fields, wherever the style keeps them. */
function fieldsIn(node: unknown, out: Dict[] = []): Dict[] {
  if (Array.isArray(node)) for (const n of node) fieldsIn(n, out);
  else if (isRecord(node)) {
    if (typeof node.key === 'string' && typeof node.label === 'string') out.push(node);
    for (const v of Object.values(node)) fieldsIn(v, out);
  }
  return out;
}

/** What the lesson checks in one saved version: the Tier field, its input, and the stamp goal. */
export function summarizeVersion(manifest: Dict, passJson: Dict) {
  const input = readInputs(manifest).find((i) => i.label === 'Member tier');
  const field = fieldsIn(passJson).find((f) => f.label === 'Tier');
  const source = field ? fieldSource(manifest, String(field.key)) : null;
  return {
    tier: Boolean(field),
    memberTier: Boolean(input?.required && input.sample === 'Gold'),
    tierBound: Boolean(input && source?.kind === 'input' && source.name === input.name),
    goal: readStamps({ manifest })?.goal ?? null,
  };
}

/**
 * The versions the signed-in person saved of the kit template since the lesson started, read from
 * the server's start stamp. A kept kit that already has versions never ticks: those are older.
 */
async function saved(qc: QueryClient, scope: EntityScope): Promise<Row[]> {
  const session = qc.getQueryData<SessionResponse>(['session']);
  if (!session?.authenticated) return [];
  const me = session.user.id;
  const query = { orgId: scope.orgId };
  const practice = await api.get('/api/v1/practice', PracticeListSchema, {
    query: { ...query, lessonId: LESSON },
  });
  const kit = practice.items.find((i) => i.kind === 'template' && i.piece === 'template');
  if (!kit || practice.startedAt === null) return [];
  const startedAt = practice.startedAt;
  const detail = await api.get(`/api/v1/templates/${kit.id}`, TemplateDetailSchema, { query });
  const mine = detail.versions.filter(
    (v) => v.createdBy === me && Number(v.createdAt) >= startedAt,
  );
  return Promise.all(
    mine.map(async (v) => {
      const full = await api.get(
        `/api/v1/templates/${kit.id}/versions/${v.version}`,
        TemplateVersionDetailSchema,
        { query },
      );
      return {
        id: `${kit.id}:${v.version}`,
        orgId: scope.orgId,
        templateId: kit.id,
        version: v.version,
        ...summarizeVersion(full.manifest as Dict, full.passJson),
      };
    }),
  );
}

export const adapter: EntityAdapter = {
  roots: [templateKeys.all],
  read: (qc, scope) => (qc.getQueryData<Row[]>(lessonKey(scope)) ?? []) as readonly Row[],
  async refresh(qc, scope) {
    const rows = await saved(qc, scope);
    qc.setQueryData(lessonKey(scope), rows);
    return rows;
  },
};
