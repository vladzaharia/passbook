import { captureSetupFragment } from './setup-code.ts';

// Imported first by main.tsx, so the fragment is gone before any other module is evaluated.
captureSetupFragment();
