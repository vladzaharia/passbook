import { useState } from 'react';
import { Select } from '../select.tsx';

/** A select with its own state, for the story rows. */
export function DemoSelect({
  label,
  options,
  initial,
}: {
  label: string;
  options: readonly string[];
  initial: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label={label}
      value={value}
      onValueChange={setValue}
      options={options.map((o) => ({ value: o, label: o }))}
    />
  );
}

export const KIOSK_LOOKS: readonly [string, string, string][] = [
  ['gym_front_door', 'Gym front door', 'Members, walk-ins'],
  ['office_lobby', 'Office lobby', 'Visitors, host call'],
  ['event_entry', 'Event entry', 'Tickets, walk-ins'],
  ['museum', 'Museum', 'Tickets, groups'],
  ['coworking', 'Coworking', 'Members, day passes'],
  ['clinic', 'Clinic', 'Check-in, forms'],
  ['club', 'Club', 'ID check, guest list'],
  ['campus', 'Campus', 'Students, visitors'],
  ['box_office', 'Box office', 'Tickets, pickup'],
];
