import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { allPathLessons, viewerOf } from '../../../rehearsal/fixtures.ts';
import { WelcomeView } from './welcome-view.tsx';

const CAPS = ['templates:author', 'passes:operate', 'scanning:manage', 'integrations:manage'];

function open(viewer = viewerOf({ caps: CAPS })) {
  const onPick = vi.fn();
  const onLater = vi.fn();
  const onLook = vi.fn();
  render(
    <WelcomeView
      lessons={allPathLessons()}
      progress={{}}
      viewer={viewer}
      onPick={onPick}
      onLater={onLater}
      onLook={onLook}
    />,
  );
  return { onPick, onLater, onLook };
}

describe('Rehearsal welcome', () => {
  it('asks what you are here to do and starts the first lesson of the chosen path', () => {
    const { onPick } = open();
    expect(screen.getByRole('dialog', { name: 'What are you here to do?' })).toBeInTheDocument();
    const start = screen.getByRole('button', { name: 'Start' });
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Run a door/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Run a door' }));
    expect(onPick).toHaveBeenCalledWith('open-a-door');
  });

  it('filters tiles by capability, and by sandbox', () => {
    open(viewerOf({ caps: CAPS.filter((c) => c !== 'scanning:manage') }));
    expect(screen.queryByRole('radio', { name: /Run a door/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /Launch a pass/ })).toBeInTheDocument();
  });

  it('shows a sandbox three tiles', () => {
    open(viewerOf({ caps: CAPS, sandbox: true }));
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  it('lets the person just look around', () => {
    const { onLook, onLater, onPick } = open();
    fireEvent.click(screen.getByRole('button', { name: /Just look around/ }));
    expect(onLook).toHaveBeenCalled();
    expect(onLater).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('says so when no path fits', () => {
    open(viewerOf({ caps: [] }));
    expect(screen.getByText('No paths for your access')).toBeInTheDocument();
  });
});
