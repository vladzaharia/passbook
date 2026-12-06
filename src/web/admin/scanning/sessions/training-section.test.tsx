import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { TrainingSection } from './training-section.tsx';

const setup = (printedEdition: string | null) => ({
  roles: ['scanner'],
  preset: 'gym',
  modulesOn: [],
  modulesOff: [],
  houseRules: [],
  contacts: [],
  replacedRows: {},
  requirePractice: 'offer',
  updatedAt: 1,
  updatedBy: 'u',
  printedEdition,
});

function mount(state: unknown, props: { canManage: boolean }) {
  const puts: unknown[] = [];
  stubFetch({
    '/api/v1/scanning-sessions/s1/training-setup': () => json(state),
    '/api/v1/scanning-sessions/s1/require-practice': (_url, init) => {
      puts.push(JSON.parse(String(init?.body)));
      return json({});
    },
  });
  const onPrint = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TrainingSection sessionId="s1" requirePractice="offer" onPrint={onPrint} {...props} />
    </QueryClientProvider>,
  );
  return { puts, onPrint };
}

afterEach(() => vi.unstubAllGlobals());

describe('TrainingSection', () => {
  it('offers Print staff kit before anything is saved', async () => {
    const { onPrint } = mount(
      { setup: null, controls: null, currentEdition: null },
      { canManage: true },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Print staff kit' }));
    expect(onPrint).toHaveBeenCalled();
  });

  it('flags a kit printed from an older edition and saves Require practice', async () => {
    const { puts } = mount(
      { setup: setup('a'), controls: null, currentEdition: 'b' },
      { canManage: true },
    );
    expect(await screen.findByText('Staff kit out of date')).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: 'Required' }));
    await vi.waitFor(() => expect(puts).toEqual([{ requirePractice: 'required' }]));
  });

  it('shows no controls to a read-only user', async () => {
    mount({ setup: setup('a'), controls: null, currentEdition: 'a' }, { canManage: false });
    expect(await screen.findByText('Training')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Staff kit out of date')).toBeNull();
  });
});
