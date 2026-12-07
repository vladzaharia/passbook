import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { INFO_STACK_MAX, InfoStack } from './info-stack.tsx';

describe('InfoStack', () => {
  it('shows at most three modules', () => {
    const { container } = render(
      <InfoStack>
        <p>a</p>
        <p>b</p>
        <p>c</p>
        <p>d</p>
      </InfoStack>,
    );
    expect(INFO_STACK_MAX).toBe(3);
    expect(container.querySelectorAll('.sm-stack > p')).toHaveLength(3);
  });

  it('renders nothing when empty', () => {
    const { container } = render(<InfoStack>{null}</InfoStack>);
    expect(container.firstChild).toBeNull();
  });
});
