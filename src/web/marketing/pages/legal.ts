import { startBuddy } from '../buddy/index.ts';
import '../styles/page-legal.css';

startBuddy();
document.documentElement.classList.add('js');

const $$ = <T extends Element>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const cards = $$<HTMLElement>('.lg .card');
if (!reduce && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
    },
    { threshold: 0.15 },
  );
  for (const c of cards) io.observe(c);
} else for (const c of cards) c.classList.add('is-in');

const toc = document.querySelector<HTMLDetailsElement>('.toc');
if (toc && window.matchMedia('(max-width: 960px)').matches) toc.open = false;

const secs = $$<HTMLElement>('.sec');
const spy = () => {
  const links = $$<HTMLAnchorElement>('.toc li a');
  if (!('IntersectionObserver' in window)) return links;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting)
          for (const a of links)
            a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`);
    },
    { rootMargin: '-150px 0px -65% 0px' },
  );
  for (const s of secs) io.observe(s);
  return links;
};
spy();

// Chips filter in place; the links still work as plain pages without script.
const chips = $$<HTMLAnchorElement>('.achip');
function apply(key: string, push: boolean) {
  for (const c of chips) {
    if ((c.dataset.for ?? '') === key) c.setAttribute('aria-current', 'true');
    else c.removeAttribute('aria-current');
  }
  for (const el of $$<HTMLElement>('.sec, .toc li')) {
    const aud = (el.dataset.aud ?? '').split(' ');
    el.hidden = !!key && !aud.includes('everyone') && !aud.includes(key);
  }
  if (push) {
    const url = new URL(location.href);
    if (key) url.searchParams.set('for', key);
    else url.searchParams.delete('for');
    history.replaceState(null, '', url);
  }
}
// A page the Worker already filtered lacks the other sections, so its chips stay links.
if (!document.querySelector('.chipbar-in[data-filtered]'))
  for (const c of chips)
    c.addEventListener('click', (e) => {
      e.preventDefault();
      apply(c.dataset.for ?? '', true);
    });
