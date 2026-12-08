import { readFileSync } from 'node:fs';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as budget from './budget.ts';
import { ScreenStageSlot, type ScreenStageSlotProps, SLOT_BUDGET, slotStroke } from './slot.tsx';

const frames: ((now: number) => void)[] = [];
const flushFrames = () => {
  for (const fn of frames.splice(0)) fn(0);
};

function fakes(fail = false) {
  const calls: string[] = [];
  const stage = {
    cue: vi.fn((c: string) => calls.push(`cue:${c}`)),
    pause: vi.fn(() => calls.push('pause')),
    resume: vi.fn(() => calls.push('resume')),
    setLevel: vi.fn(),
    setKeeps: vi.fn(),
    destroy: vi.fn(),
  };
  const mountScreenStage = vi.fn(() => stage);
  const importers = {
    stage: vi.fn(async () => ({
      mountScreenStage,
      readCap: () => null,
      stageGuardKey: (r: string | number) => `k:${r}`,
    })),
    load: vi.fn(async () => ({
      loadSurface: vi.fn(async () => {
        if (fail) throw new Error('screen scene x did not register');
        return { scenes: { rest: [] }, apis: {} };
      }),
      classifyLoadFailure: () => 'not_registered',
    })),
  } as unknown as NonNullable<ScreenStageSlotProps['importers']>;
  return { calls, stage, mountScreenStage, importers };
}

const base = {
  surface: 'lobby',
  level: 'idle',
  theme: 'dark',
  reduced: false,
} as const satisfies Partial<ScreenStageSlotProps>;

beforeEach(() => {
  frames.length = 0;
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => {
    fn();
    return 1;
  });
  vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ScreenStageSlot', () => {
  it('imports nothing of the stage at load: every value import is react', () => {
    const src = readFileSync('src/web/ui/screen-stage/slot.tsx', 'utf8');
    const values = [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map(
      (m) => m[1],
    );
    expect(values).toEqual(['react']);
  });

  it('mirrors budget.ts', () => {
    expect(SLOT_BUDGET).toEqual({
      idleTimeout: budget.PRELOAD_IDLE_TIMEOUT_MS,
      fallback: budget.PRELOAD_FALLBACK_MS,
      artUnits: budget.ART_UNITS,
      line: budget.LINE_UNITS,
      floor: budget.LINE_FLOOR_DEVICE_PX,
    });
    const cases: [number, number][] = [
      [72, 1],
      [72, 2],
      [400, 3],
      [10, 1],
    ];
    for (const [h, dpr] of cases) expect(slotStroke(h, dpr)).toBe(budget.sceneStroke(h, dpr));
  });

  it('loads nothing when off or under reduced motion, and reports why', () => {
    const f = fakes();
    const onReport = vi.fn();
    const { rerender } = render(
      <ScreenStageSlot
        {...base}
        level="off"
        cue="rest"
        importers={f.importers}
        onReport={onReport}
      />,
    );
    expect(onReport).toHaveBeenLastCalledWith('off');
    rerender(
      <ScreenStageSlot {...base} reduced cue="rest" importers={f.importers} onReport={onReport} />,
    );
    expect(onReport).toHaveBeenLastCalledWith('still');
    expect(f.importers.stage).not.toHaveBeenCalled();
    expect(f.importers.load).not.toHaveBeenCalled();
  });

  it('waits for the first rest cue, then mounts and plays the latest cue', async () => {
    const f = fakes();
    const { rerender, container } = render(
      <ScreenStageSlot {...base} cue="busy" importers={f.importers} />,
    );
    await act(async () => {});
    expect(f.importers.stage).not.toHaveBeenCalled();
    rerender(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalledTimes(1));
    expect(f.calls).toEqual(['cue:rest']);
    const layer = container.querySelector('[data-screen-stage="lobby"]');
    expect(layer?.getAttribute('aria-hidden')).toBe('true');
    expect(layer?.className).toBe('screen-stage-slot');
  });

  it('turns the frame guard on from a revision, and a new revision gives a new key', async () => {
    const f = fakes();
    const keyOf = () =>
      (f.mountScreenStage.mock.calls.at(-1) as unknown as [unknown, { guard?: { key: string } }])[1]
        .guard?.key;
    const { rerender } = render(
      <ScreenStageSlot {...base} cue="rest" revision={1} importers={f.importers} />,
    );
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalledTimes(1));
    expect(keyOf()).toBe('k:1');
    rerender(<ScreenStageSlot {...base} cue="rest" revision={2} importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalledTimes(2));
    expect(keyOf()).toBe('k:2');
  });

  it('an explicit guard wins over a revision, and neither leaves the guard off', async () => {
    const f = fakes();
    const opts = () =>
      (
        f.mountScreenStage.mock.calls.at(-1) as unknown as [unknown, { guard?: { key: string } }]
      )[1];
    const a = render(
      <ScreenStageSlot {...base} cue="rest" guard="g" revision={1} importers={f.importers} />,
    );
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalledTimes(1));
    expect(opts().guard?.key).toBe('g');
    a.unmount();
    render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalledTimes(2));
    expect(opts().guard).toBeUndefined();
  });

  it('holds the scene through the commit and cues it two frames later', async () => {
    const f = fakes();
    const { rerender } = render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalled());
    f.calls.length = 0;
    rerender(
      <ScreenStageSlot
        {...base}
        cue="welcome"
        cueOptions={{ tone: 'ok' }}
        importers={f.importers}
      />,
    );
    expect(f.calls).toEqual(['pause']);
    act(flushFrames);
    expect(f.calls).toEqual(['pause']);
    act(flushFrames);
    expect(f.calls).toEqual(['pause', 'cue:welcome', 'resume']);
    expect(f.stage.cue).toHaveBeenLastCalledWith('welcome', { tone: 'ok' });
  });

  it('plays an equal cue again when its id changes, and sends new keeps without a cue', async () => {
    const f = fakes();
    const keeps = [{ kind: 'words' as const, x: 0, y: 0, w: 10, h: 10 }];
    const slot = (id: number, k = keeps) => (
      <ScreenStageSlot
        {...base}
        cue="welcome"
        cueOptions={{ id }}
        keeps={k}
        importers={f.importers}
      />
    );
    const { rerender } = render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalled());
    rerender(slot(1));
    act(flushFrames);
    act(flushFrames);
    f.calls.length = 0;
    rerender(slot(1));
    act(flushFrames);
    act(flushFrames);
    expect(f.calls).toEqual([]);
    rerender(slot(2));
    act(flushFrames);
    act(flushFrames);
    expect(f.calls).toEqual(['pause', 'cue:welcome', 'resume']);
    f.calls.length = 0;
    const moved = [{ ...keeps[0], y: 40 }] as typeof keeps;
    rerender(slot(2, moved));
    expect(f.calls).toEqual([]);
    act(flushFrames);
    act(flushFrames);
    expect(f.stage.setKeeps).toHaveBeenLastCalledWith(moved);
  });

  it('does no rig work in the verdict commit: cue and keeps land two frames on', async () => {
    const f = fakes();
    const keeps = [{ kind: 'words' as const, x: 0, y: 0, w: 10, h: 10 }];
    const { rerender } = render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalled());
    act(flushFrames);
    act(flushFrames);
    f.calls.length = 0;
    f.stage.setKeeps.mockClear();
    // rerender commits in act, which flushes effects before returning, as a discrete keydown does.
    rerender(
      <ScreenStageSlot
        {...base}
        cue="welcome"
        cueOptions={{ id: 7 }}
        keeps={keeps}
        importers={f.importers}
      />,
    );
    expect(f.calls).toEqual(['pause']);
    expect(f.stage.setKeeps).not.toHaveBeenCalled();
    act(flushFrames);
    expect(f.stage.setKeeps).not.toHaveBeenCalled();
    act(flushFrames);
    expect(f.calls).toEqual(['pause', 'cue:welcome', 'resume']);
    expect(f.stage.setKeeps).toHaveBeenLastCalledWith(keeps);
  });

  it('fetches no chunk while the screen is busy', async () => {
    const f = fakes();
    const { rerender } = render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    rerender(<ScreenStageSlot {...base} cue="busy" importers={f.importers} />);
    await act(async () => {});
    expect(f.importers.stage).not.toHaveBeenCalled();
    rerender(<ScreenStageSlot {...base} cue="welcome" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalled());
  });

  it('destroys the stage when the level goes off', async () => {
    const f = fakes();
    const { rerender } = render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} />);
    await waitFor(() => expect(f.mountScreenStage).toHaveBeenCalled());
    rerender(<ScreenStageSlot {...base} level="lively" cue="rest" importers={f.importers} />);
    expect(f.stage.setLevel).toHaveBeenLastCalledWith('lively');
    rerender(<ScreenStageSlot {...base} level="off" cue="rest" importers={f.importers} />);
    expect(f.stage.destroy).toHaveBeenCalled();
  });

  it('keeps the still and logs a code when a scene does not register', async () => {
    const f = fakes(true);
    const onReport = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ScreenStageSlot {...base} cue="rest" importers={f.importers} onReport={onReport} />);
    await waitFor(() => expect(onReport).toHaveBeenCalledWith('still'));
    expect(error).toHaveBeenCalledWith('screen_stage.not_registered', { surface: 'lobby' });
    expect(f.mountScreenStage).not.toHaveBeenCalled();
  });
});
