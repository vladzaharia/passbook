import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import {
  type StaffOutput,
  StaffOutputSchema,
} from '../../../shared/contracts/scan-profile-view.ts';
import { projectDetail } from './claims.ts';
import { SOURCES } from './profile-outputs.ts';

// Test has an independent, explicitly enrolled subject per tenant. Never read a personal
// account, verified endpoint or a real photo to populate a synthetic presentation.
function example(revision: number) {
  const first = revision % 2 === 0;
  return {
    full_name: first ? 'Alex Example' : 'Alex Sample',
    birth_date: '1996-02-29',
    address: {
      line1: '1 Example Street',
      city: first ? 'Seattle' : 'Tacoma',
      region: 'WA',
      country: 'US',
    },
  };
}

export function staffOutputs(
  policy: ProfileSharingPolicy,
  revision: number,
  now: number,
): StaffOutput[] | null {
  if (
    policy.purpose !== 'day_pass_eligibility' ||
    policy.channel !== 'staff_view' ||
    policy.assurance !== 'self'
  )
    return null;
  const source = example(revision);
  const outputs: StaffOutput[] = [];
  for (const output of policy.outputs) {
    if (output === 'email') return null;
    if (output === 'portrait') {
      if (revision === 0) return null;
      outputs.push({ output, version: `sample-${revision}` });
      continue;
    }
    const field = SOURCES[output];
    const value = projectDetail({
      output,
      value: source[field],
      mode: 'test',
      now,
      assurance: 'self',
      required: policy.assurance,
      ageThreshold: policy.ageThreshold,
      datePolicy: policy.datePolicy,
      necessity: policy.necessity,
    });
    if (value === null) return null;
    outputs.push(
      StaffOutputSchema.parse({
        output,
        value,
        ...(output === 'age_threshold' ? { threshold: policy.ageThreshold } : {}),
      }),
    );
  }
  return outputs;
}
