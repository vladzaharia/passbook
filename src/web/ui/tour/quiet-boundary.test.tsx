import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuietBoundary } from './tour-host.tsx';

function Boom(): never {
  throw new Error('chunk 404');
}

describe('QuietBoundary', () => {
  it('drops a failing child, tells the host and renders nothing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onError = vi.fn();
    const { container } = render(
      <QuietBoundary onError={onError}>
        <Boom />
      </QuietBoundary>,
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(container.textContent).toBe('');
    err.mockRestore();
  });
});
