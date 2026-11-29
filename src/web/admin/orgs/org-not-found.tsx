import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { backTo, notFoundTitle } from '@/shared/copy/states.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { Button, StateView } from '@/web/ui/index.ts';

/** An organization route whose org is missing or not the person's: the not-found state, back to Overview. */
export function OrgNotFound() {
  return (
    <StateView
      state="not-found"
      art="torn"
      heading
      title={notFoundTitle(ENTITY.org.label)}
      action={
        <Button asChild variant="outline">
          <Link to="/admin">
            <ArrowLeft aria-hidden />
            {backTo('Overview')}
          </Link>
        </Button>
      }
    />
  );
}
