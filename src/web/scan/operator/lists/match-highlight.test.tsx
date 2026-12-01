import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Matched, matchRange } from './match-highlight.tsx';

describe('matchRange', () => {
  it('finds the first match, ignoring case and accents', () => {
    expect(matchRange('Tomás Herrera', 'tomas')).toEqual([0, 5]);
    expect(matchRange('Maya Okafor', 'OKA')).toEqual([5, 8]);
  });
  it('is null for an empty query or no match', () => {
    expect(matchRange('Maya', '')).toBeNull();
    expect(matchRange('Maya', '  ')).toBeNull();
    expect(matchRange('Maya', 'zz')).toBeNull();
  });
  it('never matches across or onto a masked character', () => {
    expect(matchRange('m•••@g•••.com', '•')).toBeNull();
    expect(matchRange('m•••@g•••.com', 'm•')).toBeNull();
    expect(matchRange('m•••@g•••.com', 'g')).toEqual([5, 6]);
  });
});

describe('Matched', () => {
  it('marks only the matched run', () => {
    const { container } = render(<Matched text="Maya Okafor" query="oka" />);
    expect(container.querySelector('mark')?.textContent).toBe('Oka');
    expect(container.textContent).toBe('Maya Okafor');
  });
  it('renders plain text without a query', () => {
    const { container } = render(<Matched text="Maya" query="" />);
    expect(container.querySelector('mark')).toBeNull();
  });
  it('leaves masked characters unmarked', () => {
    const { container } = render(<Matched text="m•••@g•••.com" query="m" />);
    expect(container.querySelector('mark')?.textContent).toBe('m');
  });
});
