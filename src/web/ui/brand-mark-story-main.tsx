// The brand marks' story page: `npx vite --config tools/dev/brand-marks-story/vite.config.ts`, then
// /tools/dev/brand-marks-story/ (add ?theme=dark via the app's theme key to check dark). Dev only: nothing here ships.
import type { CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { BRAND_IDS, BRAND_MARKS } from '@/generated/brand-marks.ts';
import { MODE as badge } from '@/generated/brand-marks/greenlight-badge.ts';
import { MODE as pin } from '@/generated/brand-marks/greenlight-pin.ts';
import { MODE as remote } from '@/generated/brand-marks/greenlight-remote.ts';
import { ThemeProvider } from '../lib/theme.tsx';
import '../styles/app.css';
import { BrandLockup, BrandMark, BrandPill, BrandTicket } from './brand-mark.tsx';

function Story() {
  return (
    <main className="mx-auto grid max-w-5xl gap-3 p-4">
      <div className="flex gap-2 text-sm">
        {(['light', 'dark'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className="cursor-pointer rounded border px-3 py-1"
            onClick={() => {
              document.documentElement.dataset.theme = t;
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <section
        className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded border p-3"
        data-story-art-container=""
        style={{ '--o': '50% 100%', '--l': 'red', '--a': 'red' } as CSSProperties}
      >
        <BrandMark brand={BRAND_MARKS.askbuddy} size={48} />
        <BrandLockup brand={BRAND_MARKS.askbuddy} />
        <BrandPill brand={BRAND_MARKS.askbuddy} />
        <BrandTicket brand={BRAND_MARKS.askbuddy} />
      </section>
      {BRAND_IDS.map((id) => (
        <section
          key={id}
          className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded border p-3"
          data-story-brand={id}
        >
          <BrandMark brand={BRAND_MARKS[id]} size={48} label={id} />
          <BrandMark brand={BRAND_MARKS[id]} />
          <BrandMark brand={BRAND_MARKS[id]} size={14} />
          <BrandMark brand={BRAND_MARKS[id]} mono />
          <BrandLockup brand={BRAND_MARKS[id]} />
          <BrandLockup brand={BRAND_MARKS[id]} mono />
          <BrandPill brand={BRAND_MARKS[id]} />
          <BrandTicket brand={BRAND_MARKS[id]} />
          <BrandTicket brand={BRAND_MARKS[id]} mono />
        </section>
      ))}
      <section
        className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded border p-3"
        data-story-brand="greenlight-modes"
      >
        {[badge, remote, pin].flatMap((m) => {
          const data = { ...BRAND_MARKS.greenlight, ...m, id: 'greenlight', small: null };
          return [
            <BrandMark key={m.id} brand={data} label={m.id} />,
            <BrandMark key={`${m.id}-mono`} brand={data} mono />,
          ];
        })}
      </section>
    </main>
  );
}

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <ThemeProvider>
      <Story />
    </ThemeProvider>,
  );
