import { createContext } from 'react';

/**
 * Where tooltips portal. Unset: the body. A popover in the top layer (the lesson panel) sets its own
 * element, since a tooltip in the body would paint under it.
 */
export const TooltipContainerContext = createContext<HTMLElement | null>(null);
