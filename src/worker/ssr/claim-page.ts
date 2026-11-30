import { PRINT_CLAIM_COPY } from '../../shared/copy/print-claims.ts';
import type { PageTheme } from './head.ts';
import { hostedPage } from './hosted.ts';

/** The code stays in the fragment: it never reaches a server log, a referrer or a cache. The script posts it, clears it and shows the buttons. */
const SCRIPT = `(()=>{
const out=document.getElementById('claim'),say=m=>{out.textContent=m};
const code=decodeURIComponent(location.hash.slice(1));
history.replaceState(null,'',location.pathname);
const L={apple:${JSON.stringify(PRINT_CLAIM_COPY.apple)},google:${JSON.stringify(PRINT_CLAIM_COPY.google)}};
if(!code){say(${JSON.stringify(PRINT_CLAIM_COPY.refused)});return}
fetch('/api/v1/public/print-claims',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',headers:{'content-type':'application/json'},body:JSON.stringify({code})})
.then(r=>r.ok?r.json():Promise.reject())
.then(d=>{out.textContent='';for(const b of d.buttons){const a=document.createElement('a');a.className='btn';a.href=b.href;a.textContent=L[b.provider]||b.provider;out.append(a)}})
.catch(()=>say(${JSON.stringify(PRINT_CLAIM_COPY.refused)}));
})();`;

/** The page a printed ticket's QR opens. Static: it reads no code and looks nothing up. */
export const renderClaimPage = (nonce: string, theme?: PageTheme): string =>
  hostedPage({
    nonce,
    ...(theme ? { theme } : {}),
    title: PRINT_CLAIM_COPY.title,
    art: 'confirm',
    body: `<div id="claim" class="stack" aria-live="polite">${PRINT_CLAIM_COPY.working}</div>`,
    after: `<script nonce="${nonce}">${SCRIPT}</script>`,
  });

export const CLAIM_PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
