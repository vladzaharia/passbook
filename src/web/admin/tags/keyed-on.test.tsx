import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KEY_UI_COPY as C } from '@/shared/copy/tag-keying-ui.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { KeyedNote, keyedOnText, RetireKeyedButton } from './keyed-on.tsx';
import { calls, renderTags, tagFixture } from './test-fixtures.tsx';

afterEach(() => vi.restoreAllMocks());

const keyed = (n: number, more = false) => ({
  items: Array.from({ length: n }, (_, i) => tagFixture({ id: `t${i}` })),
  nextCursor: more ? 'next' : null,
});

describe('keyedOnText', () => {
  it('names the device, station or supplier', () => {
    const at = 1;
    expect(keyedOnText({ keyedBy: { via: 'device', scannerName: 'Front desk', at } })).toBe(
      'Front desk',
    );
    expect(keyedOnText({ keyedBy: { via: 'station', at } })).toBe('Station');
    expect(keyedOnText({ keyedBy: undefined })).toBeNull();
  });
});

describe('Retire keyed tags', () => {
  it('asks with the count, then repeats the call until nothing remains and shows progress', async () => {
    const user = userEvent.setup();
    const rounds = [
      { retired: 100, remaining: 40 },
      { retired: 40, remaining: 0 },
    ];
    const { fetchMock } = renderTags(
      <RetireKeyedButton orgId="o1" deviceId="d1" name="Front desk" />,
      {
        '/api/v1/nfc/tags/retire': () => json(rounds.shift()),
        '/api/v1/nfc/tags': () => json(keyed(100, true)),
      },
    );
    await user.click(await screen.findByRole('button', { name: C.retire }));
    expect(await screen.findByText('Retire tags keyed on Front desk?')).toBeInTheDocument();
    expect(screen.getByText('100+ tags stop working at once.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.retire }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/tags/retire')).toHaveLength(2));
    expect(JSON.parse(String(calls(fetchMock, 'POST', '/tags/retire')[0]?.[1]?.body))).toEqual({
      keyedBy: 'd1',
    });
    for (const call of calls(fetchMock, 'POST', '/tags/retire')) {
      expect(String(call[0])).toContain('orgId=o1');
    }
  });

  it('keeps the count already retired when a later round fails, and retries the rest', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { fetchMock } = renderTags(
      <RetireKeyedButton orgId="o1" deviceId="d1" name="Front desk" />,
      {
        '/api/v1/nfc/tags/retire': () => {
          n += 1;
          if (n === 1) return json({ retired: 100, remaining: 40 });
          if (n === 2) return new Response('{}', { status: 500 });
          return json({ retired: 40, remaining: 0 });
        },
        '/api/v1/nfc/tags': () => json(keyed(100, true)),
      },
    );
    await user.click(await screen.findByRole('button', { name: C.retire }));
    await user.click(await screen.findByRole('button', { name: C.retire, hidden: false }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/tags/retire')).toHaveLength(2));
    expect(await screen.findByText('100 tags retired before it stopped')).toBeInTheDocument();
    expect(screen.getByText('Retiring 100 of 140')).toBeInTheDocument();
  });
});

describe('Keyed count note', () => {
  it('shows "N tags keyed on this device" and links to the filtered list', async () => {
    renderTags(<KeyedNote orgId="o1" deviceId="d1" />, {
      '/api/v1/nfc/tags': () => json(keyed(12)),
    });
    expect(await screen.findByText(/12 tags keyed on this device/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: C.viewKeyed })).toHaveAttribute(
      'href',
      expect.stringContaining('tagKeyedBy=d1'),
    );
  });

  it('shows nothing when the device keyed none', async () => {
    const { fetchMock } = renderTags(<KeyedNote orgId="o1" deviceId="d1" />, {
      '/api/v1/nfc/tags': () => json(keyed(0)),
    });
    await waitFor(() => expect(calls(fetchMock, 'GET', '/nfc/tags').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('keyed-note')).toBeNull();
  });
});
