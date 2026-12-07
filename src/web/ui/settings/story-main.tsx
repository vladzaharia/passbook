// The settings kit's story page: `npx vite --config tools/dev/settings-kit-story/vite.config.ts`,
// then /tools/dev/settings-kit-story/?view=lobby|scanner|operator&theme=light. Dev only: nothing here ships.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '../../lib/theme.tsx';
import '../../styles/app.css';
import { Toaster } from '../toaster.tsx';
import { TooltipProvider } from '../tooltip.tsx';
import { SettingsKitStory } from './story.tsx';
import { ScanStory } from './story-scan.tsx';

const view = new URLSearchParams(location.search).get('view');

function Page() {
  if (view === 'scanner' || view === 'operator') return <ScanStory kind={view} />;
  return <SettingsKitStory narrow={view === 'narrow'} />;
}

const rootRoute = createRootRoute({ component: Page });
const router = createRouter({
  routeTree: rootRoute.addChildren([createRoute({ getParentRoute: () => rootRoute, path: '/' })]),
  history: createMemoryHistory({ initialEntries: ['/'] }),
});

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <ThemeProvider>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>,
  );
