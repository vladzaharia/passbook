// The brand marks' story page: `npx vite --config tools/dev/brand-marks-story/vite.config.ts`, then
// /tools/dev/brand-marks-story/ (add ?theme=dark via the app's theme key to check dark). Dev only: nothing here ships.
import { createRoot } from 'react-dom/client';
import { BRAND_IDS } from '@/generated/brand-marks.ts';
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
      {BRAND_IDS.map((id) => (
        <section
          key={id}
          className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded border p-3"
          data-story-brand={id}
        >
          <BrandMark id={id} size={48} label={id} />
          <BrandMark id={id} />
          <BrandMark id={id} size={14} />
          <BrandMark id={id} mono />
          <BrandLockup id={id} />
          <BrandLockup id={id} mono />
          <BrandPill id={id} />
          <BrandTicket id={id} />
          <BrandTicket id={id} mono />
        </section>
      ))}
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
