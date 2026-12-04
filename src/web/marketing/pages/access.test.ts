import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_COPY } from '@/shared/copy/access.ts';

const html = readFileSync(join(process.cwd(), 'marketing/access.html'), 'utf8');
const NOT_SENT = ACCESS_COPY.unavailable;

let callback: (t: string) => void = () => undefined;
// A real reset issues a fresh token, so the mock does too.
const reset = vi.fn(() => callback('tok'));
const remove = vi.fn();
const render = vi.fn((_el: HTMLElement, o: Record<string, unknown>) => {
  callback = o.callback as (t: string) => void;
  callback('tok');
  return 'w1';
});

function load(withWidget = true) {
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
  if (withWidget) vi.stubGlobal('turnstile', { render, reset, remove });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true })),
  );
  return import('./access.ts');
}
const set = (id: string, v: string) => {
  (document.getElementById(id) as HTMLInputElement).value = v;
};
function fillValid() {
  set('a-name', 'Alex Morgan');
  set('a-email', 'alex@example.com');
  set('a-org', 'Northside Climbing');
  set('a-for', 'Memberships');
}
const submit = () =>
  document.getElementById('acc-form')?.dispatchEvent(new Event('submit', { cancelable: true }));
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('access page script', () => {
  beforeEach(() => {
    vi.resetModules();
    reset.mockClear();
    render.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('turns off native validation and blocks an invalid form', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await load();
    expect((document.getElementById('acc-form') as HTMLFormElement).noValidate).toBe(true);
    submit();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.getElementById('a-name-e')?.textContent).toBe('Enter your name.');
    set('a-name', 'A');
    set('a-email', 'not an email');
    submit();
    expect(document.getElementById('a-email-e')?.textContent).toBe('Enter a work email.');
  });

  it('shows the sent state only on 204', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await load();
    fillValid();
    submit();
    await flush();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/access');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    expect(JSON.parse(init.body as string)).toMatchObject({
      name: 'Alex Morgan',
      email: 'alex@example.com',
      org: 'Northside Climbing',
      purpose: 'Memberships',
      turnstileToken: 'tok',
    });
    expect(document.getElementById('acc-ticket')?.classList.contains('sent')).toBe(true);
    expect((document.getElementById('acc-done') as HTMLElement).hidden).toBe(false);
  });

  it.each([
    ['a 503', () => new Response('{}', { status: 503 })],
    ['a 200', () => new Response('{}', { status: 200 })],
    ['a network failure', () => Promise.reject(new TypeError('offline'))],
  ])('says the request was not sent after %s', async (_label, answer) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer()),
    );
    await load();
    fillValid();
    submit();
    await flush();
    const ticket = document.getElementById('acc-ticket');
    const line = document.getElementById('acc-send-e') as HTMLElement;
    expect(ticket?.classList.contains('sent')).toBe(false);
    expect(ticket?.classList.contains('sending')).toBe(false);
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe(NOT_SENT);
    expect(document.getElementById('acc-buddy')?.querySelector('.b-pose-sorry')).not.toBeNull();
    expect(reset).toHaveBeenCalledWith('w1');
  });

  it('says verification failed on a 403 and resets the widget', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 403 })),
    );
    await load();
    fillValid();
    submit();
    await flush();
    expect(document.getElementById('acc-send-e')?.textContent).toBe(ACCESS_COPY.verify);
    expect(reset).toHaveBeenCalledWith('w1');
  });

  it('sends nothing and says verification failed when no token arrives', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render.mockImplementationOnce(() => 'w1');
    await load();
    fillValid();
    submit();
    await vi.advanceTimersByTimeAsync(6000);
    vi.useRealTimers();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.getElementById('acc-send-e')?.textContent).toBe(ACCESS_COPY.verify);
  });

  it('waits for a token that arrives after the submit', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    let deliver: (t: string) => void = () => undefined;
    render.mockImplementationOnce((_el, o) => {
      deliver = o.callback as (t: string) => void;
      return 'w1';
    });
    await load();
    fillValid();
    submit();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    deliver('late');
    await flush();
    expect(
      JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
        .turnstileToken,
    ).toBe('late');
  });

  it('names a rate limit and a refused field instead of a mail failure', async () => {
    const answers = [
      new Response('{}', { status: 429 }),
      new Response(JSON.stringify({ detail: 'Enter a valid email address.' }), { status: 422 }),
      new Response('not json', { status: 422 }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers.shift()),
    );
    await load();
    fillValid();
    const line = document.getElementById('acc-send-e') as HTMLElement;
    for (const expected of [
      ACCESS_COPY.tooMany,
      'Enter a valid email address.',
      ACCESS_COPY.invalid,
    ]) {
      submit();
      await flush();
      expect(line.textContent).toBe(expected);
    }
  });

  it('never shows the sent state for a #sent link', async () => {
    vi.stubGlobal('fetch', vi.fn());
    window.location.hash = '#sent';
    await load();
    expect(document.getElementById('acc-ticket')?.classList.contains('sent')).toBe(false);
    expect((document.getElementById('acc-form') as HTMLElement).hidden).toBe(false);
    window.location.hash = '';
  });
});
