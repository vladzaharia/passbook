import { LEGAL_LINKS } from '@/shared/copy/legal-links.ts';
import './legal-links.css';

/**
 * Terms and Privacy at the foot of a page. One markup for the SPA and the worker's SSR pages
 * (rendered to static markup there); the links open the canonical pages in a new tab, so a form
 * in progress stays put.
 */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav className={className ? `legal-links ${className}` : 'legal-links'} aria-label="Legal">
      {LEGAL_LINKS.map((l) => (
        <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer">
          {l.label}
        </a>
      ))}
    </nav>
  );
}
