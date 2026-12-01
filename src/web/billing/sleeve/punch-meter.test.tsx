import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PunchMeter } from './punch-meter.tsx';

describe('PunchMeter', () => {
  it('is a named meter whose value text is the printed figure', () => {
    render(<PunchMeter label="Emails" value={9300} limit={15000} />);
    const meter = screen.getByRole('meter', { name: 'Emails' });
    expect(meter.getAttribute('aria-valuenow')).toBe('9300');
    expect(meter.getAttribute('aria-valuemin')).toBe('0');
    expect(meter.getAttribute('aria-valuemax')).toBe('15000');
    expect(meter.getAttribute('aria-valuetext')).toBe('9,300 of 15,000');
    expect(screen.getByText('9,300').parentElement?.textContent).toBe('9,300 of 15,000');
  });

  it('draws one aria-hidden svg row of ten punches', () => {
    const { container } = render(<PunchMeter label="Emails" value={5} limit={10} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(container.querySelectorAll('.sl-dot')).toHaveLength(10);
    expect(container.querySelectorAll('.sl-dot.on')).toHaveLength(5);
  });

  it('adds the state words and the extra to the value text', () => {
    render(<PunchMeter label="Passes issued" value={16200} limit={15000} extra="$8.40 so far" />);
    const meter = screen.getByRole('meter');
    expect(meter.getAttribute('aria-valuetext')).toBe(
      '16,200 of 15,000, 1,200 over · $8.40 so far',
    );
  });

  it('says at limit and near limit', () => {
    const { rerender } = render(<PunchMeter label="Live passes" value={50} limit={50} hard />);
    expect(screen.getByText('At limit')).toBeTruthy();
    rerender(<PunchMeter label="Live passes" value={40} limit={50} />);
    expect(screen.getByText('Near limit')).toBeTruthy();
  });

  it('has no dots and no meter without a limit', () => {
    const { container } = render(<PunchMeter label="Emails" value={12400} limit={null} />);
    expect(screen.queryByRole('meter')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toContain('12,400 · No limit');
  });

  it('marks the cap slot', () => {
    const { container } = render(
      <PunchMeter label="Overage cap" value={8} limit={349} cap={349} />,
    );
    expect(container.querySelectorAll('.sl-dot.cap')).toHaveLength(1);
  });
});
