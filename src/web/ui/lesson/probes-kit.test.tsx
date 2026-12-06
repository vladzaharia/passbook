import { cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Checkbox } from '../checkbox.tsx';
import { Select } from '../select.tsx';
import { Switch } from '../switch.tsx';
import { Tabs, TabsList, TabsTrigger } from '../tabs.tsx';
import { readFields } from './probes.ts';

afterEach(cleanup);

const OPTIONS = [
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
];

function Controls() {
  const [on, setOn] = useState(false);
  const [tier, setTier] = useState<string | undefined>();
  return (
    <>
      <Switch data-tour="sw" checked={on} onCheckedChange={setOn} aria-label="Active" />
      <Checkbox data-tour="cb" aria-label="Agree" />
      <Select data-tour="tier" options={OPTIONS} value={tier} onValueChange={setTier} />
      <Tabs defaultValue="a">
        <TabsList aria-label="Views">
          <TabsTrigger data-tour="tab-a" value="a">
            One
          </TabsTrigger>
          <TabsTrigger data-tour="tab-b" value="b">
            Two
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </>
  );
}

describe('readFields against the kit controls', () => {
  it('reads a Switch and a Checkbox from aria-checked as they toggle', () => {
    const { getByLabelText } = render(<Controls />);
    expect(readFields().sw).toEqual({ value: '', checked: false });
    expect(readFields().cb).toEqual({ value: '', checked: false });
    fireEvent.click(getByLabelText('Active'));
    fireEvent.click(getByLabelText('Agree'));
    expect(readFields().sw?.checked).toBe(true);
    expect(readFields().cb?.checked).toBe(true);
    fireEvent.click(getByLabelText('Agree'));
    expect(readFields().cb?.checked).toBe(false);
  });

  it('reads a Select as empty with its placeholder', () => {
    render(<Controls />);
    expect(readFields().tier).toEqual({ value: '', checked: false });
  });

  it('reads a Select as the label of the chosen option', () => {
    render(<Select data-tour="chosen" options={OPTIONS} value="silver" />);
    expect(readFields().chosen).toEqual({ value: 'Silver', checked: false });
  });

  it('reads the active Tab as selected and the other as not', () => {
    render(<Controls />);
    expect(readFields()['tab-a']).toEqual({ value: 'One', checked: true });
    expect(readFields()['tab-b']).toEqual({ value: '', checked: false });
  });
});
