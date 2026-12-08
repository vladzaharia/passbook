import { Link } from '@tanstack/react-router';
import { ImagePlus, Plus, Upload } from 'lucide-react';
import { Button } from '../../ui/index.ts';
import { DescribeLink } from '../assistant/describe-link.tsx';

export function CreateActions({ variant }: { variant: 'primary' | 'outline' }) {
  return (
    <>
      <DescribeLink />
      <Button asChild variant="outline" iconStart={<Upload aria-hidden />} data-tour="im-open">
        <Link to="/admin/passes/import">Import</Link>
      </Button>
      <Button asChild variant="outline" iconStart={<ImagePlus aria-hidden />}>
        <Link to="/admin/passes/photos">Photos</Link>
      </Button>
      <Button asChild variant={variant} iconStart={<Plus aria-hidden />}>
        <Link to="/admin/passes/new" data-tour="passes-new">
          New pass
        </Link>
      </Button>
    </>
  );
}
