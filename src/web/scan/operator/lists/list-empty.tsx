import { Buddy } from '../../../ui/art/buddy.tsx';
import { useCurrentInputMode } from '../workspace/input-mode.ts';
import './lists.css';

/**
 * An empty list: one plain line. Touch has the buddy at rest over it; keys mode does not, since
 * the record pane beside the list already has one.
 */
export function ListEmpty({ children }: { children: string }) {
  const keys = useCurrentInputMode() === 'keys';
  return (
    <div className="op-list-empty" data-keys={keys || undefined}>
      {keys ? null : <Buddy scene="scan" size="sm" mood="flat" pose="rest" still />}
      <p>{children}</p>
    </div>
  );
}
