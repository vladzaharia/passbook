import { startBuddy } from '../buddy/index.ts';
import '../styles/page-features.css';

startBuddy();

void import('./features-plans.ts').then(({ featurePlans }) => {
  const has = featurePlans();
  for (const el of document.querySelectorAll<HTMLElement>('[data-from]')) {
    const text = has[el.dataset.from ?? ''];
    if (text) el.textContent = text;
    else el.remove();
  }
});
