import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApplyRunResponseSchema, StartRunResponseSchema } from '@/shared/contracts/assistant.ts';
import { SaveVersionResponseSchema } from '@/shared/contracts/template-versions.ts';
import { TemplateVersionDetailSchema } from '@/shared/contracts/templates.ts';
import { docOfVersion, versionBody } from '@/shared/designer-ops/version-doc.ts';
import { api } from '../../lib/api.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { templateKeys } from '../templates/keys.ts';
import { useAssistantStatus } from './api.ts';

/**
 * Whether "Change it" is offered on a template: the member may author templates and the
 * assistant is not off. A paused budget or an empty allowance still shows it; the sheet says why.
 */
export function useChangeEntry(): { visible: boolean; orgId: string | undefined } {
  const { orgId, membership } = useOrgScope();
  const canAuthor = membership?.capabilities.includes('templates:author') ?? false;
  const status = useAssistantStatus(canAuthor ? orgId : undefined);
  const off =
    !status.data ||
    status.data.reason === 'no_key' ||
    status.data.reason === 'platform_off' ||
    status.data.reason === 'org_off';
  return { visible: canAuthor && !off, orgId };
}

export function useStartChange(orgId: string | undefined, templateId: string) {
  return useMutation({
    mutationFn: ({ message, threadId }: { message: string; threadId?: string }) =>
      api.post(
        '/api/v1/assistant/runs',
        StartRunResponseSchema,
        {
          orgId,
          target: { kind: 'template', id: templateId },
          message,
          ...(threadId ? { threadId } : {}),
        },
        { headers: { 'Idempotency-Key': crypto.randomUUID() } },
      ),
  });
}

/** Saves the run's proposal as a new template version, as the member. */
export function useApplyChange(orgId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      api.post(
        `/api/v1/assistant/runs/${encodeURIComponent(runId)}/apply`,
        ApplyRunResponseSchema,
        {},
        { query: { orgId } },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: templateKeys.all });
      void qc.invalidateQueries({ queryKey: ['assistant', 'status'] });
    },
  });
}

/** Restore saves an older version's files as the newest one, through the designer's save route. */
export function useRestoreVersion(templateId: string, orgId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ version, parent }: { version: string; parent: string | null }) => {
      const detail = await api.get(
        `/api/v1/templates/${encodeURIComponent(templateId)}/versions/${encodeURIComponent(version)}`,
        TemplateVersionDetailSchema,
        { query: { orgId } },
      );
      const body = versionBody(docOfVersion(detail), {
        dryRun: false,
        ...(parent ? { parentVersion: parent } : {}),
      });
      return api.post(
        `/api/v1/templates/${encodeURIComponent(templateId)}/versions`,
        SaveVersionResponseSchema,
        body,
        { query: { orgId } },
      );
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: templateKeys.all }),
  });
}
