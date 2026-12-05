import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { InfoTip } from './info-tip.tsx';

const MEANING = 'Nobody gets in past the limit.';

function setup() {
  render(
    <>
      <InfoTip label="About hard limit">{MEANING}</InfoTip>
      <p>Elsewhere</p>
    </>,
  );
  return {
    user: userEvent.setup(),
    button: screen.getByRole('button', { name: 'About hard limit' }),
    status: screen.getByRole('status'),
  };
}

describe('InfoTip', () => {
  it('opens on a tap, keeps focus on the button, announces the meaning, and closes on a second tap', async () => {
    const { user, button, status } = setup();
    expect(status).toBeEmptyDOMElement();
    await user.pointer({ keys: '[TouchA]', target: button });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveFocus();
    expect(status).toHaveTextContent(MEANING);
    expect(document.querySelector('[data-radix-popper-content-wrapper]')).toHaveTextContent(
      MEANING,
    );
    await user.pointer({ keys: '[TouchA]', target: button });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(status).toBeEmptyDOMElement();
  });

  it('opens from the keyboard and closes on Escape', async () => {
    const { user, button, status } = setup();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(status).toHaveTextContent(MEANING);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
    await user.keyboard(' ');
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes on an outside click', async () => {
    const { user, button } = setup();
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByText('Elsewhere'));
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });

  it('shows on a mouse hover, hides when the pointer leaves, and a click pins it', async () => {
    const { user, button } = setup();
    await user.hover(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.unhover(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
    await user.hover(button);
    await user.click(button);
    await user.unhover(button);
    await new Promise((r) => setTimeout(r, 250));
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('stays open while the pointer is on the tip itself', async () => {
    const { user, button } = setup();
    await user.hover(button);
    const tip = screen
      .getAllByText(MEANING)
      .find((el) => el.closest('[role="presentation"]')) as HTMLElement;
    await user.unhover(button);
    await user.hover(tip);
    await new Promise((r) => setTimeout(r, 250));
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.unhover(tip);
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });

  it('grows to a 44 px target on touch without moving the label', () => {
    const { button } = setup();
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toContain('pointer-coarse:size-11');
    expect(button.className).toContain('pointer-coarse:-m-3');
  });
});
