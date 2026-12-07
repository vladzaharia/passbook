import { createContext, useContext } from 'react';

/** The PassBook surface a page is in ("Console", "Workbench"): the end of the tab title. Unset on public and holder pages. */
export const SurfaceContext = createContext<string | undefined>(undefined);

export const useSurface = (): string | undefined => useContext(SurfaceContext);
