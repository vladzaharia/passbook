import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApplyRunResponseSchema,
  AssistantTemplateHistorySchema,
  StartRunResponseSchema,
} from '@/shared/contracts/assistant.ts';
import { SaveVersionResponseSchema } from '@/shared/contracts/template-versions.ts';
import { TemplateVersionDetailSchema } from '@/shared/contracts/templates.ts';
import { docOfVersion, versionBody } from '@/shared/designer-ops/version-doc.ts';
import { api } from '../../lib/api.ts';
import { useAskBuddyHidden } from '../../lib/ask-buddy-flag.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { passKeys } from '../passes/api.ts';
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
  const hidden = useAskBuddyHidden();
  return { visible: canAuthor && !off && !hidden, orgId };
}

/** Whether "Change it" is offered on a pass: passes:operate and the assistant not off. */
export function usePassChangeEntry(): { visible: boolean; orgId: string | undefined } {
  const { orgId, membership } = useOrgScope();
  const can = membership?.capabilities.includes('passes:operate') ?? false;
  const status = useAssistantStatus(can ? orgId : undefined);
  const off =
    !status.data ||
    status.data.reason === 'no_key' ||
    status.data.reason === 'platform_off' ||
    status.data.reason === 'org_off';
  const hidden = useAskBuddyHidden();
  return { visible: can && !off && !hidden, orgId };
}

export function useStartPassChange(orgId: string | undefined, passId: string) {
  return useMutation({
    mutationFn: ({ message }: { message: string }) =>
      api.post(
        '/api/v1/assistant/runs',
        StartRunResponseSchema,
        { orgId, target: { kind: 'pass', id: passId }, message },
        { headers: { 'Idempotency-Key': crypto.randomUUID() } },
      ),
  });
}

/** What the assistant did to each template version: the prompt, credits and restores. */
export function useTemplateHistory(templateId: string, orgId: string | undefined) {
  return useQuery({
    queryKey: ['assistant', 'history', templateId, orgId],
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/assistant/templates/${encodeURIComponent(templateId)}/history`,
        AssistantTemplateHistorySchema,
        { query: { orgId }, signal },
      ),
    enabled: Boolean(orgId),
    retry: false,
  });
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
      void qc.invalidateQueries({ queryKey: passKeys.all });
      void qc.invalidateQueries({ queryKey: ['assistant', 'status'] });
      void qc.invalidateQueries({ queryKey: ['assistant', 'history'] });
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
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: templateKeys.all });
      void qc.invalidateQueries({ queryKey: ['assistant', 'history'] });
    },
  });
}
