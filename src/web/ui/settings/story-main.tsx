// The settings kit's story page: `npx vite --config tools/dev/settings-kit-story/vite.config.ts`,
// then /tools/dev/settings-kit-story/?theme=light. Dev only: nothing here ships.
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '../../lib/theme.tsx';
import '../../styles/app.css';
import { Toaster } from '../toaster.tsx';
import { TooltipProvider } from '../tooltip.tsx';
import { SettingsKitStory } from './story.tsx';

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <ThemeProvider>
      <TooltipProvider>
        <SettingsKitStory />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>,
  );
