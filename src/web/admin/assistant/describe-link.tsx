import { Link } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';
import { Button } from '../../ui/index.ts';
import { useDescribeEntry } from './api.ts';

/** "Describe it": hidden without templates:author and while the assistant is off. */
export function DescribeLink({ variant = 'outline' }: { variant?: 'primary' | 'outline' }) {
  const { visible, orgId } = useDescribeEntry();
  if (!visible || !orgId) return null;
  return (
    <Button asChild variant={variant} iconStart={<Sparkles aria-hidden />}>
      <Link to="/admin/o/$orgId/templates/describe" params={{ orgId }}>
        Describe it
      </Link>
    </Button>
  );
}
