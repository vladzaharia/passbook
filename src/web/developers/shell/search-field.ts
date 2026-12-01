/**
 * The bar's collapsible search (kit MenubarSearch `collapsible`). The button expands into an input;
 * the first key, Enter or ArrowDown hands the text to the palette, which lists the results as ever.
 * Escape, leaving the field empty and choosing a result collapse it again.
 */
export interface SearchField {
  expanded(): boolean;
  expand(): void;
  collapse(): void;
  /** The text typed so far; clears the field and collapses it. */
  take(): string;
}

export function initSearchField(
  root: HTMLElement,
  handOff: (text: string) => void,
): SearchField | null {
  const field = root.querySelector<HTMLElement>('[data-search-field]');
  const button = field?.querySelector<HTMLElement>('[data-search-open]');
  const box = field?.querySelector<HTMLElement>('.wl-msf-box');
  const input = field?.querySelector<HTMLInputElement>('[data-search-input]');
  if (!field || !button || !box || !input) return null;

  const expanded = () => field.dataset.open === 'true';
  const collapse = () => {
    field.dataset.open = 'false';
    box.inert = true;
    input.tabIndex = -1;
    input.value = '';
  };
  const expand = () => {
    field.dataset.open = 'true';
    box.inert = false;
    input.tabIndex = 0;
    input.focus();
  };
  const take = () => {
    const text = input.value;
    collapse();
    return text;
  };

  button.addEventListener('click', expand);
  input.addEventListener('input', () => {
    if (input.value.trim()) handOff(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      collapse();
      button.focus();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      handOff(input.value);
    }
  });
  field.addEventListener('focusout', (e) => {
    const to = e.relatedTarget;
    if (expanded() && !input.value && !(to instanceof Node && box.contains(to))) collapse();
  });
  return { expanded, expand, collapse, take };
}
