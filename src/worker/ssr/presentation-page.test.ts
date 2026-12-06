import { describe, expect, it } from 'vitest';
import { renderPresentationPage } from './presentation-page.tsx';

const props = {
  barcode: {
    bcid: 'code39',
    format: 'PKBarcodeFormatCode39',
    message: 'HG-014',
    encoding: 'iso-8859-1',
    square: false,
  },
  orgName: 'Gym',
  passTitle: 'Membership',
  mode: 'live',
  backHref: '/p/t',
  nonce: 'n',
} as const;

describe('presentation page', () => {
  it('is a white field with the pass name, the code and the way back, and no jargon', () => {
    const html = renderPresentationPage(props);
    expect(html).toContain('class="door"');
    expect(html).toContain('<h1>Membership</h1>');
    expect(html).toContain('html,body{background:#fff');
    expect(html.slice(html.indexOf('<body')).replace(/aria-label="[^"]*"/g, '')).not.toMatch(
      /Code 39|NFC|presentation barcode/i,
    );
    expect(html).toContain('href="/p/t"');
  });

  it('a rolling door view has the LiveCode plate: one mark per state and the word', () => {
    const html = renderPresentationPage({ ...props, barcode: null, rolling: true });
    for (const plate of ['live', 'reconnecting', 'offline', 'expired']) {
      expect(html).toContain(`data-plate="${plate}"`);
    }
    expect(html).toContain('data-text-live="LiveCode"');
    expect(html).toContain('data-text-reconnecting="Reconnecting"');
    expect(html).toContain('data-text-offline="Offline"');
    expect(html).toContain('data-text-stale="Code expired"');
    expect(html).toContain('var(--lc-offline)');
    expect(html).toContain('/p/live.js');
    // One status region carries the word; the visible word and the note stay silent.
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(/data-live-status="" class="sr-only" role="status"/);
    expect(html).toMatch(/data-live-label="" aria-hidden="true"/);
  });

  it('a rolling door view carries the LiveCode lockup under the code, hidden while waiting', () => {
    const html = renderPresentationPage({ ...props, barcode: null, rolling: true });
    expect(html).toMatch(/<p class="live-brand" data-live-brand=""><svg[^>]*height="24"/);
    expect(html).toContain(
      '[data-live][data-state=waiting] :is(.live-cue,.live-brand){display:none}',
    );
    expect(renderPresentationPage(props)).not.toContain('data-live-brand');
  });

  it('forces the light theme, whatever the visitor chose', () => {
    expect(renderPresentationPage({ ...props, theme: 'dark' })).toContain('data-theme="light"');
  });

  it('offers the saved note and wake lock only on a saveable door view, with no token and no manifest', () => {
    const saveable = renderPresentationPage({ ...props, offline: true });
    expect(saveable).toContain('data-door-saved');
    expect(saveable).toContain('Works offline');
    expect(saveable).toContain('wakeLock');
    expect(saveable).not.toContain('manifest');
    expect(saveable).not.toContain('/p/t');
    expect(saveable).toContain('href="./"');
    const member = renderPresentationPage(props);
    expect(member).not.toContain('data-door-saved');
    expect(member).toContain('href="/p/t"');
    expect(member).not.toMatch(/<script\b/);
  });

  it('keeps the code on a white tile and the credential out of the text', () => {
    const html = renderPresentationPage(props);
    expect(html).toContain('background:#fff');
    expect(html).not.toContain('HG-014');
  });

  it('says what to do when the code cannot be drawn', () => {
    const html = renderPresentationPage({ ...props, barcode: null });
    expect(html).toContain('Barcode unavailable.');
    expect(html).toContain('Ask Gym for help.');
  });
});
