import { useState } from 'react';
import type { ProfileSharingPolicy } from '@/shared/contracts/profile-sharing.ts';
import { Button } from '../../../../ui/index.ts';
import { canRevise, PolicyForm } from './profile-policy-form.tsx';

export function ProfilePolicyEditor({
  orgId,
  policies,
  reload,
}: {
  orgId: string;
  policies: ProfileSharingPolicy[];
  reload: () => Promise<unknown>;
}) {
  const [selection, select] = useState('');
  const [open, show] = useState(false);
  const existing = policies.find((p) => p.policyId === selection);
  const options = policies.filter(canRevise).map((p) => ({
    value: p.policyId,
    label: `${p.recipient} · ${p.purpose.replaceAll('_', ' ')} · v${p.version}`,
  }));
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => {
            select('');
            show(true);
          }}
        >
          New policy
        </Button>
        {options.length ? (
          <Button
            variant="outline"
            onClick={() => {
              select(options[0]?.value ?? '');
              show(true);
            }}
          >
            Revise policy
          </Button>
        ) : null}
      </div>
      {open ? (
        <PolicyForm
          key={existing?.policyId ?? 'new'}
          policy={existing}
          orgId={orgId}
          options={options}
          select={select}
          close={() => show(false)}
          reload={reload}
        />
      ) : null}
    </>
  );
}
