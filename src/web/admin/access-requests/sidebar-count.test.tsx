import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { AccessRequestCount } from './sidebar-count.tsx';

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccessRequestCount />
    </QueryClientProvider>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('AccessRequestCount', () => {
  it('shows the pending total', async () => {
    stubFetch({ '/api/v1/platform/access-requests': () => json({ pending: 4 }) });
    mount();
    expect(await screen.findByRole('status', { name: '4 pending' })).toBeInTheDocument();
  });

  it('shows nothing at zero', async () => {
    const f = stubFetch({ '/api/v1/platform/access-requests': () => json({ pending: 0 }) });
    const { container } = mount();
    await vi.waitFor(() => expect(f).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
