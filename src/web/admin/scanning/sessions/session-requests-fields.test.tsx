import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { type SessionDraft, sessionDraft } from './draft.ts';
import { SessionRequestsFields } from './session-requests-fields.tsx';
import { managedSession } from './test-fixtures.ts';

let latest: SessionDraft;
function Harness() {
  const [draft, setDraft] = useState(() => sessionDraft(managedSession));
  latest = draft;
  return <SessionRequestsFields draft={draft} set={(p) => setDraft((d) => ({ ...d, ...p }))} />;
}

describe('SessionRequestsFields', () => {
  it('shows the fixed lifetimes', () => {
    render(<Harness />);
    expect(screen.getByText('2 min')).toBeInTheDocument();
    expect(screen.getByText('5 min')).toBeInTheDocument();
    expect(screen.getByText('10 min')).toBeInTheDocument();
    expect(screen.getByText('60 s')).toBeInTheDocument();
  });
  it('turns on desk approval, photos and remote approval', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('switch', { name: 'Desk may approve' }));
    await user.click(screen.getByRole('switch', { name: 'Approve from the session' }));
    expect(latest.approvals).toBe('desk');
    expect(latest.remoteApprovals).toBe(true);
    const photos = screen.getByRole('switch', { name: 'Photos in requests' });
    const before = latest.showPhoto;
    await user.click(photos);
    expect(latest.showPhoto).toBe(!before);
  });
});
