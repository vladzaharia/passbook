import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bell } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { SectionHead } from './section-head.tsx';

describe('SectionHead', () => {
  it('labels the section with its title', () => {
    render(
      <SectionHead icon={Bell} title="Alerts" id="alerts">
        <p>Body</p>
      </SectionHead>,
    );
    expect(screen.getByRole('region', { name: 'Alerts' })).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
  });

  it('collapses its children when the switch is off and toggles', async () => {
    const onChange = vi.fn();
    render(
      <SectionHead
        icon={Bell}
        title="Alerts"
        id="alerts"
        toggle={{ checked: false, onChange, label: 'Alerts on' }}
      >
        <p>Body</p>
      </SectionHead>,
    );
    expect(screen.queryByText('Body')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: 'Alerts on' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('shows a meta fact at the right, beside the switch, outside the heading', () => {
    render(
      <SectionHead
        icon={Bell}
        title="Occupancy"
        id="occ"
        meta="12 inside now"
        toggle={{ checked: true, onChange: () => undefined, label: 'Count occupancy' }}
      >
        <p>Body</p>
      </SectionHead>,
    );
    const meta = screen.getByText('12 inside now');
    expect(meta.closest('h4')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Occupancy' })).toBeTruthy();
    expect(meta.parentElement?.contains(screen.getByRole('switch'))).toBe(true);
  });
});
