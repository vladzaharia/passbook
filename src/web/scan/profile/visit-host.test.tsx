import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ScanApi } from '../api/scan-api.ts';
import { VisitHost } from './visit-host.tsx';
import { setup } from './visit-test-fixtures.ts';

it('allows native focus navigation and isolates scanner shortcuts until the visit ends', async () => {
  const { api, visit, store, read } = setup();
  api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
  await read();
  // jsdom does not implement the modal top layer.
  const prototype = HTMLDialogElement.prototype;
  const methods = { showModal: prototype.showModal, close: prototype.close };
  Object.assign(prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const shortcut = vi.fn();
  window.addEventListener('keydown', shortcut);
  const view = render(<VisitHost api={api as unknown as ScanApi} visit={visit} />);
  try {
    const panel = screen.getByRole('dialog', { name: 'Check-in' });
    expect(fireEvent.keyDown(panel, { key: 'Tab' })).toBe(true);
    for (const shiftKey of [false, true]) {
      expect(fireEvent.keyDown(panel, { key: 'Tab', altKey: true, shiftKey })).toBe(true);
    }
    expect(fireEvent.keyDown(panel, { key: '1', altKey: true })).toBe(false);
    expect(fireEvent.keyDown(panel, { key: 'k', metaKey: true })).toBe(false);
    expect(shortcut).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(panel, { key: 'Escape' })).toBe(false);
    expect(visit.snapshot()).toBeNull();
    fireEvent.keyDown(document.body, { key: '1', altKey: true });
    expect(shortcut).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('keydown', shortcut);
    view.unmount();
    store.dispose();
    Object.assign(prototype, methods);
  }
});
