import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ROLE_IDS, type RoleId } from '@/generated/plan-icons.ts';
import { RoleIcon } from './role-icon.tsx';

const manager: RoleId = 'manager';
const nope = 'nope' as RoleId;

describe('RoleIcon', () => {
  it('draws every role id as a currentColor line icon', () => {
    expect(ROLE_IDS).toHaveLength(17);
    for (const role of ROLE_IDS) {
      const { container, unmount } = render(<RoleIcon id={role} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('stroke'), role).toBe('currentColor');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.children.length, role).toBeGreaterThan(0);
      unmount();
    }
  });

  it('is decorative unless labelled', () => {
    const plain = render(<RoleIcon id={manager} />);
    expect(plain.container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    plain.unmount();
    const named = render(<RoleIcon id={manager} label="Manager" size={32} />);
    const el = named.getByRole('img', { name: 'Manager' });
    expect(el.style.width).toBe('32px');
  });

  it('renders a neutral fallback for an unknown id', () => {
    const { container } = render(<RoleIcon id={nope} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('[data-role-icon="nope"]')).not.toBeNull();
  });
});
