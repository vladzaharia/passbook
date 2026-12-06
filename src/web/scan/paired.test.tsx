import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { staffAutoStartSuppressed } from './boot/staff-join.ts';
import { Paired } from './paired.tsx';

const clear = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('./platform/runtime.ts', () => ({
  createRuntime: async () => ({
    clear,
    dispose: () => {},
    update: () => {},
    store: { getSnapshot: () => ({ state: {} }), subscribe: () => () => {} },
    fields: {},
  }),
}));
vi.mock('./push/web-push.ts', () => ({ dropPush: async () => {} }));
vi.mock('./scan-loop.tsx', () => ({
  ScanLoop: ({ leave }: { leave: () => void }) => (
    <button type="button" onClick={leave}>
      Leave
    </button>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('Paired leave', () => {
  it('unpair signs out, sets the auto-start flag and reloads', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const signOut = vi.fn(async () => {});
    render(
      <Paired
        session={{ principal: 'device' } as never}
        api={{ signOut } as never}
        refetch={async () => {}}
        onMachine={() => {}}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(signOut).toHaveBeenCalled();
    expect(staffAutoStartSuppressed()).toBe(true);
  });

  it('an admin stops scanning without the flag', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    render(
      <Paired
        session={{ principal: 'admin' } as never}
        api={{} as never}
        refetch={async () => {}}
        onMachine={() => {}}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(assign).toHaveBeenCalledWith('/admin/scanning');
    expect(staffAutoStartSuppressed()).toBe(false);
  });
});
