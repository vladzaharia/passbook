import { describe, expect, it } from 'vitest';
import { RevealPanel } from '../reveal-panel.tsx';
import { doneProps } from './wizard-result.tsx';

const base = { title: 'Copy your key', onDone: () => {} };

describe('doneProps', () => {
  it('keeps the buddy and "Done" for a done result', () => {
    expect(doneProps(base)).toMatchObject({ buddy: true, doneLabel: 'Done' });
  });

  it('drops the buddy on a reveal, and says "I saved it" when it holds a secret', () => {
    const secret = (
      <RevealPanel values={[{ kind: 'secret', label: 'API key', value: 'pbk_live_x' }]} />
    );
    const code = <RevealPanel values={[{ kind: 'code', label: 'Code', value: 'K7M4Q2WX9D' }]} />;
    expect(doneProps({ ...base, kind: 'reveal', body: secret })).toMatchObject({
      buddy: false,
      doneLabel: 'I saved it',
    });
    expect(doneProps({ ...base, kind: 'reveal', body: code })).toMatchObject({
      buddy: false,
      doneLabel: 'Done',
    });
    expect(doneProps({ ...base, kind: 'reveal', body: secret, doneLabel: 'Close' }).doneLabel).toBe(
      'Close',
    );
  });
});
