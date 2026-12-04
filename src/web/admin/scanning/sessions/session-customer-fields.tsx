import { MonitorSmartphone } from 'lucide-react';
import type { SessionCustomerSettings } from '@/shared/contracts/scanning-sessions.ts';
import { CUSTOMER_COPY } from '@/shared/copy/scan-customer.ts';
import { FormField, Input, SectionHead, SwitchRow } from '@/web/ui/index.ts';
import { customerOn, type SessionDraft } from './draft.ts';

/** What the session's customer screens say. Empty lines keep the defaults. */
export function SessionCustomerFields({
  draft,
  set: setDraft,
}: {
  draft: SessionDraft;
  set: (patch: Partial<SessionDraft>) => void;
}) {
  const c = draft.customer ?? {};
  const set = (patch: SessionCustomerSettings) =>
    setDraft({ customer: { ...c, ...patch }, customerOpen: true });
  return (
    <SectionHead
      icon={MonitorSmartphone}
      title="Customer screen"
      id="session-customer"
      toggle={{
        checked: customerOn(draft),
        label: 'Customise the customer screen',
        onChange: (next) =>
          setDraft(next ? { customerOpen: true } : { customer: {}, customerOpen: false }),
      }}
    >
      <FormField label="Welcome">
        {(p) => (
          <Input
            {...p}
            maxLength={40}
            placeholder={CUSTOMER_COPY.welcome}
            value={c.welcome ?? ''}
            onChange={(e) => set({ welcome: e.target.value })}
          />
        )}
      </FormField>
      <FormField label="Refusal line">
        {(p) => (
          <Input
            {...p}
            maxLength={40}
            placeholder={CUSTOMER_COPY.refusedLine}
            value={c.refusedLine ?? ''}
            onChange={(e) => set({ refusedLine: e.target.value })}
          />
        )}
      </FormField>
      <SwitchRow
        label="Greet by first name"
        checked={c.greet ?? true}
        onCheckedChange={(greet) => set({ greet })}
      />
      <SwitchRow
        label="Show the desk card"
        checked={c.showReady ?? true}
        onCheckedChange={(showReady) => set({ showReady })}
      />
      <SwitchRow
        label="Show amounts"
        checked={c.showDraft ?? true}
        onCheckedChange={(showDraft) => set({ showDraft })}
      />
    </SectionHead>
  );
}
