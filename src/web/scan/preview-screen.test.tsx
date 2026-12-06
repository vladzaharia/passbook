import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { fixtureOutcome } from './machine/fixtures.test-support.ts';
import { ScanPreviewScreen } from './preview-screen.tsx';

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;

const count = (name: RegExp) => screen.queryAllByRole('button', { name }).length;

describe('the Console shows each verdict action once', () => {
  it.each([
    [
      'held, overridable',
      fixtureOutcome('heads_up', 'cooldown', { overridable: true, action: CHECK_IN }),
      /^Let in$/,
    ],
    ['refused, overridable', fixtureOutcome('refused', 'expired', { overridable: true }), /^Done$/],
    ['held', fixtureOutcome('heads_up', 'cooldown'), /^Done$/],
    ['refused', fixtureOutcome('refused', 'voided'), /^Done$/],
    ['system', fixtureOutcome('system', 'server'), /^Done$/],
  ] as const)('%s', (_name, outcome, verb) => {
    render(<ScanPreviewScreen outcome={outcome} surface="operator" />);
    expect(count(verb)).toBe(1);
    expect(count(/^(Turn away|Dismiss|Try again|Ask a manager)$/)).toBe(0);
    if (!outcome.card && outcome.kind !== 'heads_up') expect(count(/^Let in$/)).toBe(0);
  });
  it('checking shows the indicator and no actions', () => {
    render(<ScanPreviewScreen outcome={null} checking surface="operator" />);
    expect(screen.getByTestId('scan-checking')).toBeInTheDocument();
    expect(screen.queryByTestId('scan-verdict')).toBeNull();
  });
});
