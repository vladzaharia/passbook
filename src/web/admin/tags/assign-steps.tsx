import { Keyboard, Tablet, Tags } from 'lucide-react';
import type { Mode } from '@/shared/contracts/common.ts';
import { ChoiceGroup, FormField, Select, SkeletonRows } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { type AssignMethod, SparePanel, TypePanel } from './assign-manual.tsx';
import { ASSIGN_LABEL, ASSIGN_METHODS } from './assign-words.ts';
import { ScannerPicker } from './scanner-picker.tsx';
import { type WorksWith, WorksWithChoice } from './works-with.tsx';

/** The user page: the person has passes in several organizations, so one is picked first. */
export interface OrgChoice {
  options: readonly string[];
  value: string | undefined;
  onChange: (value: string) => void;
  /** The chosen organization's pass has loaded. */
  ready: boolean;
  error?: unknown;
  onRetry?: () => Promise<unknown>;
}

export function OrgStep({ org, error }: { org: OrgChoice; error: string | undefined }) {
  return (
    <div className="flex flex-col gap-4">
      <FormField label="Organization" error={error}>
        {(p) => (
          <Select
            {...p}
            value={org.value}
            onValueChange={org.onChange}
            placeholder="Choose"
            options={org.options.map((o) => ({ value: o, label: o }))}
          />
        )}
      </FormField>
      {org.error ? (
        <QueryFailed error={org.error} subject="Organizations" onRetry={org.onRetry} compact />
      ) : null}
      {org.value && !org.ready && !org.error ? <SkeletonRows rows={1} label="Loading" /> : null}
    </div>
  );
}

export interface TagDraft {
  scope: WorksWith;
  method: AssignMethod;
  scannerId: string | undefined;
  typed: string;
  spareId: string | undefined;
}

export function TagStep({
  draft,
  set,
  orgId,
  passId,
  mode,
  holderName,
  hasAccount,
  fixed,
  idError,
  onScanner,
}: {
  draft: TagDraft;
  set: (patch: Partial<TagDraft>) => void;
  orgId: string;
  passId: string;
  mode: Mode;
  holderName: string;
  hasAccount: boolean;
  fixed: boolean;
  idError: string | undefined;
  onScanner: (id: string | undefined, label: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      {fixed ? null : (
        <WorksWithChoice
          name={holderName}
          hasAccount={hasAccount}
          value={draft.scope}
          onChange={(scope) => set({ scope })}
        />
      )}
      <ChoiceGroup
        label={ASSIGN_LABEL}
        idPrefix="assign-method"
        value={draft.method}
        onChange={(method) => set({ method })}
        sections={[
          {
            options: [
              { value: 'scanner', icon: Tablet, ...ASSIGN_METHODS.scanner },
              { value: 'type', icon: Keyboard, ...ASSIGN_METHODS.type },
              { value: 'spare', icon: Tags, ...ASSIGN_METHODS.spare },
            ],
          },
        ]}
      />
      {draft.method === 'scanner' ? (
        <ScannerPicker orgId={orgId} mode={mode} value={draft.scannerId} onChange={onScanner} />
      ) : draft.method === 'type' ? (
        <TypePanel value={draft.typed} error={idError} onChange={(typed) => set({ typed })} />
      ) : (
        <SparePanel
          orgId={orgId}
          passId={passId}
          binding={draft.scope === 'person' ? 'user' : 'pass'}
          value={draft.spareId}
          onChange={(spareId) => set({ spareId })}
        />
      )}
    </div>
  );
}
