import { render } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RedirectFace } from './login-redirect-face.tsx';

const goTo = vi.hoisted(() => vi.fn());
vi.mock('./goto.ts', () => ({ goTo }));

describe('RedirectFace', () => {
  it('navigates once under StrictMode', () => {
    render(
      <StrictMode>
        <RedirectFace
          provider="Polaris ID"
          path="/auth/oidc/start?next=%2F"
          onEmail={() => {}}
          busy={false}
        />
      </StrictMode>,
    );
    expect(goTo).toHaveBeenCalledTimes(1);
  });
});
