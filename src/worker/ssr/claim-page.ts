import { PRINT_CLAIM_COPY } from '../../shared/copy/print-claims.ts';
import type { PageTheme } from './head.ts';
import { hostedPage } from './hosted.ts';

/**
 * The code stays in the fragment: it never reaches a server log, a referrer or a cache. The script clears
 * the fragment first, keeps the code in memory and claims only on a tap, so a scanner's preview or a
 * prefetch cannot spend it. The request is same-origin: the fragment is never sent in a referrer.
 */
const SCRIPT = `(()=>{
const out=document.getElementById('claim'),say=m=>{out.textContent=m};
const raw=location.hash.slice(1);
try{history.replaceState(null,'',location.pathname)}catch(e){}
let code='';
try{code=decodeURIComponent(raw)}catch(e){}
const L={apple:${JSON.stringify(PRINT_CLAIM_COPY.apple)},google:${JSON.stringify(PRINT_CLAIM_COPY.google)}};
if(!code){say(${JSON.stringify(PRINT_CLAIM_COPY.refused)});return}
const go=document.createElement('button');
go.type='button';go.className='btn';go.textContent=${JSON.stringify(PRINT_CLAIM_COPY.add)};
go.addEventListener('click',()=>{
go.disabled=true;say(${JSON.stringify(PRINT_CLAIM_COPY.working)});
fetch('/api/v1/public/print-claims',{method:'POST',credentials:'omit',referrerPolicy:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({code})})
.then(r=>r.ok?r.json():Promise.reject(r.status))
.then(d=>{out.textContent='';for(const b of d.buttons){const a=document.createElement('a');a.className='btn';a.href=b.href;a.textContent=L[b.provider]||b.provider;out.append(a)}})
.catch(s=>say(s===409?${JSON.stringify(PRINT_CLAIM_COPY.used)}:${JSON.stringify(PRINT_CLAIM_COPY.refused)}));
},{once:true});
out.textContent='';out.append(go);
})();`;

/** The page a printed ticket's QR opens. Static: it reads no code and looks nothing up until a tap. */
export const renderClaimPage = (nonce: string, theme?: PageTheme): string =>
  hostedPage({
    nonce,
    ...(theme ? { theme } : {}),
    title: PRINT_CLAIM_COPY.title,
    art: 'confirm',
    body: `<div id="claim" class="stack" aria-live="polite"></div>`,
    after: `<script nonce="${nonce}">${SCRIPT}</script>`,
  });

export const CLAIM_PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
