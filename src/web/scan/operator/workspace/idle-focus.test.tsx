import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setup } from './workspace.test-support.tsx';

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    configurable: true,
  });
});

describe('a freshly loaded idle console in keys mode', () => {
  it('does not rest focus on the body', async () => {
    document.body.focus();
    setup();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(
      document.querySelector('[data-operator-workspace], [data-testid="operator-workspace"]'),
    ).toContainElement(document.activeElement as HTMLElement);
  });
});
