import { PRINT_COPY } from '../../shared/copy/print.ts';
import { PAPER_CSS } from '../../web/paper/css.ts';
import { RIBBON_CSS } from './test-ribbon.tsx';

/** Screen: the sheet under its actions. Print: the sheet alone, at its true size. */
export const PAGE_CSS = `${RIBBON_CSS}
.hosted.wide{max-width:40rem}
.pp-stage{display:flex;flex-direction:column;gap:1rem}
.pp-actions{display:flex;flex-wrap:wrap;gap:.5rem}
.pp-actions .btn{width:auto;flex:1 1 7.5rem}
.pp-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin:0;padding:.75rem 1rem;border:1px solid var(--pk-border-strong);border-radius:var(--pk-radius-md);background:var(--pk-surface-sunken)}
.pp-confirm p{flex:1 1 12rem;margin:0}
.pp-confirm .btn{width:auto}
.pp-confirm[hidden],.pp-error[hidden]{display:none}
.pp-error{margin:0;color:var(--pk-danger-fg,var(--pk-text-strong))}
.callout.pp-lossy{margin:0;border-color:var(--pk-warning-border);background:var(--pk-warning-subtle)}
.callout.pp-lossy>svg{color:var(--pk-warning)}
.pp-empty p{margin:0}
.pp-scene-sheet{display:flex;flex-direction:column;gap:.75rem}
.pp-face svg{display:block;max-width:100%;height:auto;border-radius:1.5mm;box-shadow:0 0 0 1px rgb(0 0 0/.14),0 8px 24px rgb(0 0 0/.18)}
.pp-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
${PAPER_CSS}`;

export const PRINT_ONLY_CSS = `@media print{
html,body{background:#fff}
.pp-face{break-after:page}.pp-face:last-of-type{break-after:auto}
.pp-face svg{border-radius:0;box-shadow:none}
body{min-height:0;padding:0}
.band,.body>div:first-child,.body>a.btn,.pp-noprint,.pp-head,.pp-actions,.pp-confirm,.pp-error,.pp-empty,.pp-ribbon,.pp-scene,.pp-back,.card::before{display:none!important}
.hosted,.hosted.wide{display:block;max-width:none;min-height:0;padding:0}
.card{display:block;overflow:visible;border:0;border-radius:0;background:#fff;box-shadow:none}
.body{display:block;padding:0}
.pp-main{display:block;max-width:none;margin:0;padding:0}
}`;

export const SCRIPT = (nonce: string) => `<script nonce="${nonce}">(()=>{
const err=document.querySelector('[data-error]');
const say=(m)=>{if(err){err.textContent=m;err.hidden=false}};
const post=async(path)=>{if(err)err.hidden=true;try{const r=await fetch(location.pathname+path,{method:'POST',credentials:'same-origin',headers:{accept:'application/json'}});if(r.status===429)return say(${JSON.stringify(PRINT_COPY.limited)});if(!r.ok){const b=await r.json().catch(()=>null);return say(b&&typeof b.detail==='string'&&b.detail?b.detail:${JSON.stringify(PRINT_COPY.failed)})}location.reload()}catch{say(${JSON.stringify(PRINT_COPY.failed)})}};
// Records a redraw. A staff session also needs its CSRF token; a holder's link does not.
const drawn=async(staff)=>{try{const h={};if(staff){const s=await (await fetch('/api/v1/session',{credentials:'same-origin'})).json();h['x-csrf-token']=s.csrfToken}await fetch(location.pathname+'/drawn'+location.search,{method:'POST',credentials:'same-origin',headers:h,keepalive:true})}catch{}};
const ask=(which)=>{for(const c of document.querySelectorAll('[data-confirm]'))c.hidden=c.dataset.confirm!==which};
document.addEventListener('click',(e)=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act;
if(a==='print'){const go=()=>window.print();if(document.fonts&&document.fonts.ready)document.fonts.ready.then(go,go);else go();if(b.dataset.drawn)drawn(b.dataset.drawn==='staff')}
else if(a==='make')post('');
else if(a==='reprint'||a==='void')ask(a);
else if(a==='cancel')ask('');
else if(a==='yes')post(b.dataset.path||'')});
})();</script>`;
