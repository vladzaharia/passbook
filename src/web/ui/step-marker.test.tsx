import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { StepList } from './step-marker.tsx';

describe('StepList', () => {
  it('mutes a skipped step with a screen-reader word and no line-through', () => {
    const { container } = render(
      <StepList
        label="Progress"
        items={[
          { id: 'a', label: 'Create', state: 'done' },
          { id: 'b', label: 'Verify', state: 'skipped' },
        ]}
      />,
    );
    expect(screen.getByText('Verify')).toHaveClass('text-fg-muted');
    expect(screen.getByText('(skipped)')).toHaveClass('sr-only');
    expect(container.querySelector('.line-through')).toBeNull();
  });
});
