/** The Sound sheet of the visual gallery (`?visual=1&surface=sound&case=sheet|muted`): over the door's camera. */
import { useState } from 'react';
import { SoundSheet } from './ui/sound-sheet.tsx';
import { DoorVisual } from './visual-door.tsx';

export function SoundVisual({ muted }: { muted: boolean }) {
  const [on, setOn] = useState(!muted);
  return (
    <>
      <DoorVisual scenario="ready" />
      <SoundSheet on={on} onToggle={setOn} onClose={() => undefined} />
    </>
  );
}
