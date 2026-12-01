import { fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InputModeContext } from '../workspace/input-mode.ts';
import { ListEmpty } from './list-empty.tsx';
import { useRoving } from './use-roving.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function List() {
  const roving = useRoving();
  return (
    <ul onKeyDown={roving.onKeyDown}>
      {[0, 1, 2].map((i) => (
        <li key={i}>
          <button
            type="button"
            data-roving
            tabIndex={roving.tabIndexOf(i)}
            onFocus={() => roving.onFocusRow(i)}
          >
            row {i}
          </button>
        </li>
      ))}
    </ul>
  );
}

describe('useRoving', () => {
  it('Home and End go to the first and last row', () => {
    const { getByText } = render(<List />);
    getByText('row 1').focus();
    fireEvent.keyDown(getByText('row 1'), { key: 'End' });
    expect(document.activeElement).toBe(getByText('row 2'));
    fireEvent.keyDown(getByText('row 2'), { key: 'Home' });
    expect(document.activeElement).toBe(getByText('row 0'));
  });
});

describe('ListEmpty', () => {
  it('has the buddy in touch mode only', () => {
    const touch = render(
      <InputModeContext.Provider value="touch">
        <ListEmpty>No one is in.</ListEmpty>
      </InputModeContext.Provider>,
    );
    expect(touch.container.querySelector('svg, img, [class*="buddy"]')).not.toBeNull();
    touch.unmount();
    const keys = render(
      <InputModeContext.Provider value="keys">
        <ListEmpty>No one is in.</ListEmpty>
      </InputModeContext.Provider>,
    );
    expect(keys.container.querySelector('svg, img, [class*="buddy"]')).toBeNull();
    expect(keys.getByText('No one is in.')).toBeTruthy();
  });
});
