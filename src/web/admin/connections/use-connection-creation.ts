import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RefObject } from 'react';
import type { z } from 'zod';
import {
  ConnectionCreatedSchema,
  type CreateConnectionSchema,
  SyncNowResponseSchema,
} from '@/shared/contracts/connections.ts';
import { OutboundSchema } from '@/shared/contracts/connections-ops.ts';
import { api } from '../../lib/api.ts';
import { toast } from '../../ui/index.ts';
import type { Mapping } from '../mapping/mapping.ts';
import { cleanValues } from '../passes/schema-form/index.ts';
import { connectionKeys } from './api.ts';
import { nestValues } from './config-schema.ts';
import { markApplyStarted } from './files/use-apply-watch.ts';
import { type Lifecycle, lifecycleToPatch } from './lifecycle-fields.tsx';
import type { ConfigDraft } from './wizard-steps.tsx';

type CreateBody = z.input<typeof CreateConnectionSchema>;
type WizardScope = { orgId: string | undefined; userId: string | undefined };
type CreatedConnection = {
  id: string;
  url: string | null;
  secret?: string;
  scope: WizardScope;
};

export function useConnectionCreation({
  currentScope,
  life,
  type,
  draft,
  shownSecrets,
  mapping,
  fileId,
  outbound,
  objects,
  onCreated,
}: {
  currentScope: RefObject<WizardScope>;
  life: Lifecycle;
  type: string | undefined;
  draft: ConfigDraft;
  shownSecrets: Record<string, string>;
  mapping: Mapping;
  /** File upload: the draft that becomes the first revision. */
  fileId?: string | undefined;
  /** Sync rules: send pass changes to the source. Saved right after the connection exists. */
  outbound?: boolean;
  /** Objects step: the keys to sync, when the connector lists its objects. */
  objects?: string[] | undefined;
  onCreated: (created: CreatedConnection) => void;
}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ orgId, scope }: { orgId: string; scope: WizardScope }) => {
      const body: CreateBody = {
        orgId,
        connectorType: type as string,
        name: draft.name.trim(),
        config: nestValues(cleanValues(draft.config)) as CreateBody['config'],
        ...(Object.keys(shownSecrets).length ? { secrets: shownSecrets } : {}),
        ...(Object.keys(mapping).length > 0 ? { mapping } : {}),
        ...(objects ? { objects } : {}),
        ...lifecycleToPatch(life),
        ...(fileId ? { fileId } : {}),
      };
      const connection = await api.post('/api/v1/connections', ConnectionCreatedSchema, body);
      if (outbound) {
        // Not part of the create body: its own call. If it fails the connection stands, Outbound off.
        try {
          await api.put(`/api/v1/connections/${connection.id}/outbound`, OutboundSchema, {
            enabled: true,
          });
        } catch (error) {
          toast.error(error, 'Outbound is still off. Turn it on from the connection');
        }
      }
      let applyError: unknown;
      if (fileId) {
        // Review and Create confirmed the first file: apply it now. If the run cannot start, the new
        // page says Not applied yet and offers Sync now.
        try {
          await api.post(`/api/v1/connections/${connection.id}/sync`, SyncNowResponseSchema);
          markApplyStarted(connection.id);
        } catch (error) {
          applyError = error;
        }
      }
      // The server makes the secret when PassBook is its origin and returns it once; a sender's is pasted later.
      return { connection, webhookSecret: connection.webhookSecret, scope, applyError };
    },
    onSuccess: async ({ connection, webhookSecret, scope, applyError }) => {
      if (applyError) toast.error(applyError, 'The first file did not start applying');
      await qc.invalidateQueries({ queryKey: connectionKeys.all });
      void qc.invalidateQueries({ queryKey: ['palette'] });
      if (currentScope.current === scope) {
        onCreated({ id: connection.id, url: connection.webhookUrl, secret: webhookSecret, scope });
      }
    },
  });
}
