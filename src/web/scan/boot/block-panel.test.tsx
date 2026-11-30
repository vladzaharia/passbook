import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BlockPanel } from './block-panel.tsx';

describe('BlockPanel focus', () => {
  it('focuses the action once, and a re-render does not take focus back', async () => {
    const { rerender } = render(
      <>
        <input aria-label="elsewhere" />
        <BlockPanel kind="suspended" onAction={() => undefined} />
      </>,
    );
    const action = await screen.findByRole('button');
    expect(action).toHaveFocus();
    screen.getByLabelText('elsewhere').focus();
    rerender(
      <>
        <input aria-label="elsewhere" />
        <BlockPanel kind="suspended" onAction={() => undefined} />
      </>,
    );
    expect(screen.getByLabelText('elsewhere')).toHaveFocus();
  });
});
