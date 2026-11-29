import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import source from '../main.tsx?raw';
import {
  applyAppearance,
  bootAppearance,
  followAppearance,
  resolveAppearance,
} from './appearance.ts';

const root = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  delete root.dataset.theme;
  delete root.dataset.themePref;
});
afterEach(() => {
  localStorage.clear();
  // biome-ignore lint/suspicious/noDocumentCookie: clears the test cookie
  document.cookie = 'wallet-theme=; Path=/; Max-Age=0';
});

describe('resolveAppearance', () => {
  it('uses the role default', () => {
    expect(resolveAppearance('customer')).toBe('light');
    expect(resolveAppearance('monitor')).toBe('light');
    expect(resolveAppearance('kiosk')).toBe('light');
    expect(resolveAppearance('scan')).toBe('system');
  });
  it('lets an explicit setting win', () => {
    for (const setting of ['light', 'dark', 'system'] as const)
      expect(resolveAppearance('customer', setting)).toBe(setting);
  });
});

describe('applyAppearance', () => {
  it('sets data-theme for light and dark', () => {
    applyAppearance('dark');
    expect(root.dataset.theme).toBe('dark');
    applyAppearance('light');
    expect(root.dataset.theme).toBe('light');
  });
  it('system clears data-theme so prefers-color-scheme decides', () => {
    root.dataset.theme = 'dark';
    applyAppearance('system');
    expect(root.dataset.theme).toBeUndefined();
    expect(root.dataset.themePref).toBe('system');
  });
});

describe('bootAppearance', () => {
  it('is system for Staff, light for the customer URL', () => {
    expect(bootAppearance(false)).toBe('system');
    expect(bootAppearance(true)).toBe('light');
  });
  it('uses the choice the last config saved', () => {
    applyAppearance('dark');
    expect(bootAppearance(false)).toBe('dark');
  });
  it('uses the stored device choice on the customer URL too', () => {
    applyAppearance('dark');
    expect(bootAppearance(true)).toBe('dark');
  });
  it('never touches the site-wide theme cookie or key', () => {
    applyAppearance('dark');
    expect(document.cookie).not.toContain('wallet-theme');
    expect(localStorage.getItem('wallet-theme')).toBeNull();
  });
  it('main.tsx applies the appearance before it renders', () => {
    const apply = source.indexOf('applyAppearance(bootAppearance(');
    expect(apply).toBeGreaterThan(-1);
    expect(apply).toBeLessThan(source.indexOf('createRoot(root).render'));
  });
});

describe('followAppearance', () => {
  it('re-applies and keeps the config when the session arrives', () => {
    const client = new QueryClient();
    const stop = followAppearance(client);
    applyAppearance('system');
    client.setQueryData(['scan', 'session'], {
      scanner: { deviceRole: 'customer', settings: {} },
    });
    expect(root.dataset.theme).toBe('light');
    client.setQueryData(['scan', 'session'], {
      scanner: { deviceRole: 'customer', settings: { appearance: 'dark' } },
    });
    expect(root.dataset.theme).toBe('dark');
    expect(bootAppearance(false)).toBe('dark');
    client.setQueryData(['scan', 'session'], {
      scanner: { deviceRole: 'monitor', settings: { appearance: 'system' } },
    });
    expect(root.dataset.theme).toBeUndefined();
    stop();
  });
  it('leaves the theme alone without a device scanner', () => {
    const client = new QueryClient();
    const stop = followAppearance(client);
    applyAppearance('dark');
    client.setQueryData(['scan', 'session'], { scanner: null });
    expect(root.dataset.theme).toBe('dark');
    stop();
  });
});
