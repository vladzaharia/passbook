import { payloadBytes } from '@/shared/tag-record-fit.ts';
import { formatDateTime, pluralize } from '@/web/lib/format.ts';
import { WizardReview } from '@/web/ui/index.ts';
import { type Manifest, type PolicyFile, taskOf } from './manifest.ts';

function policyItems(data: PolicyFile) {
  const { proposal, digest } = data;
  const entries =
    'catalogs' in proposal
      ? [
          { label: 'Expires', value: formatDateTime(proposal.expiresAt) },
          { label: 'Denials', value: proposal.denials.length },
          ...proposal.catalogs.flatMap(({ catalog }, index) =>
            catalog.products.map((p, i) => ({
              id: `${index}-${i}`,
              label: `Catalog ${catalog.version} · ${p.product}`,
              value: `${p.resource} · ${p.action} · ${p.risk} · ${p.minimumProof === 'record' ? 'Signed record' : 'TrueTag and record'} · ${p.rosterRequired ? 'Roster required' : `No roster · limit ${p.exposureCap ?? 0}`}`,
            })),
          ),
        ]
      : proposal.keys.map((k, i) => ({
          id: `key-${i}`,
          label: `${k.purpose} · ${k.kid}`,
          value: (
            <>
              {k.signerRef} · {formatDateTime(k.validFrom)} – {formatDateTime(k.validUntil)}
              {data.revision ? (
                <span className="block break-all font-mono text-xs">{k.publicKey}</span>
              ) : null}
            </>
          ),
        }));
  return [{ label: 'SHA-256', value: digest, mono: true }, ...entries];
}

function details(data: Manifest) {
  if (!('issue' in data)) return policyItems(data);
  const { jobId, layout, kid, bindingId, subjects } = data.issue;
  const units = subjects.find((s) => s.bindingId === bindingId)?.units ?? [];
  return [
    { label: 'Write job', value: jobId, mono: true },
    { label: 'Card', value: layout.chip.toUpperCase() },
    { label: 'Signing key', value: kid },
    {
      label: 'Record',
      value: `${pluralize(units.length, 'item')} · ${payloadBytes(units.length)} B`,
    },
    ...units.map((u, i) => ({
      id: `entry-${i}`,
      label: `Catalog ${u.catalog} · ${u.product}`,
      value: `Unit ${u.unit} · +${u.startHours} h · ${u.durationHours} h`,
    })),
  ];
}

export function RecordReview({ data, onEdit }: { data: Manifest; onEdit: () => void }) {
  const { scope } = 'issue' in data ? data.issue : data.proposal;
  return (
    <WizardReview<'file'>
      onEdit={onEdit}
      sections={[
        {
          id: 'file',
          title: taskOf(data),
          items: [
            {
              label: 'Scope',
              value: `${scope.profile === 'basic' ? 'Basic' : 'TrueTag'} · Test · Revision ${scope.epoch}`,
            },
            { label: 'Audience', value: scope.audience },
            ...details(data),
          ],
        },
      ]}
    />
  );
}
