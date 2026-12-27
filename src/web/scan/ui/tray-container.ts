import { createContext, type RefObject } from 'react';

// A modal dialog makes the rest of the document inert, including a tray portalled to body.
export const TrayContainer = createContext<RefObject<HTMLElement | null> | null>(null);
