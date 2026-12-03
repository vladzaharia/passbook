import { Link } from '@tanstack/react-router';
import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';
import { Button } from '@/web/ui/index.ts';

/** The custom groups count and the way to their editors on Platform › Groups. */
export function GroupsFooter({ custom }: { custom: number }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-fg">
      <span>{T.custom(custom)}</span>
      <Button asChild size="sm" variant="outline">
        <Link to="/admin/platform/groups">{T.manage}</Link>
      </Button>
    </div>
  );
}
