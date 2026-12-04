import { MonitorSmartphone } from 'lucide-react';
import { useState } from 'react';
import type { SessionCustomerSettings } from '@/shared/contracts/scanning-sessions.ts';
import { CUSTOMER_COPY } from '@/shared/copy/scan-customer.ts';
import { FormField, Input, SectionHead, SwitchRow } from '@/web/ui/index.ts';

/** Any line or switch set: the screen is customised. */
export const customerOn = (c: SessionCustomerSettings | undefined) =>
  Object.values(c ?? {}).some((v) => v !== undefined && v !== '');

/** What the session's customer screens say. Empty lines keep the defaults. */
export function SessionCustomerFields({
  value,
  onChange,
}: {
  value: SessionCustomerSettings | undefined;
  onChange: (next: SessionCustomerSettings) => void;
}) {
  const c = value ?? {};
  const [on, setOn] = useState(() => customerOn(value));
  const set = (patch: SessionCustomerSettings) => onChange({ ...c, ...patch });
  return (
    <SectionHead
      icon={MonitorSmartphone}
      title="Customer screen"
      id="session-customer"
      toggle={{
        checked: on,
        label: 'Customise the customer screen',
        onChange: (next) => {
          setOn(next);
          if (!next) onChange({});
        },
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
