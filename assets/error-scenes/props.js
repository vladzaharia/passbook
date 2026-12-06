/* props.js: scene props in the Buddy's line-and-flat-colour language. Units are the Buddy's (its body is 64 × 36);
 * every function takes k (px per unit) and returns a spec for ctx.add(): { html, w, h, ox, oy }.
 * ErrorStage.props.held.* are markup strings for buddy.hold(n, ...) / buddy.wear(...), in the Buddy's arm space. */
(function (g) {
  'use strict';
  let uid = 0;
  const mk = (k, vw, vh, ox, oy, body) => ({ html: `<svg viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none">${body}</svg>`, w: vw * k, h: vh * k, ox: ox * k, oy: oy * k });
  const txt = (x, y, s, size, cls) => `<text class="t ${cls || ''}" x="${x}" y="${y}" font-size="${size}">${s}</text>`;
  const P = {
    mk, txt,
    // A wallet pass. cls: c1 | c2 | c3 | fr | fa | o. dashed: the outline of one that is not there.
    pass: (k, cls, dashed) => mk(k, 22, 31, 11, 15.5, dashed ? `<rect class="dash" x=".75" y=".75" width="20.5" height="29.5" rx="3"/>` : `<rect class="${cls || 'c1'}" x=".75" y=".75" width="20.5" height="29.5" rx="3"/><path class="hl" d="M4.5 5.5h9"/>`),
    stub: (k, cls) => mk(k, 16, 9, 8, 4.5, `<path class="${cls || 'c3'}" d="M2 .75h12a1.25 1.25 0 0 1 1.25 1.25v1.2a1.4 1.4 0 0 0 0 2.6V7A1.25 1.25 0 0 1 14 8.25H2A1.25 1.25 0 0 1 .75 7V5.8a1.4 1.4 0 0 0 0-2.6V2A1.25 1.25 0 0 1 2 .75Z"/><path class="thin hl" d="M10.5 2.4v4.2"/>`),
    // Full-stage svg with n paths the scene redraws in stage px: ropes, strings, cables.
    wire: (W, H, cls, n) => ({ html: `<svg viewBox="0 0 ${W} ${H}">${Array.from({ length: n || 1 }, (_, i) => `<path data-i="${i}" class="${cls || ''}" d="M0 0"/>`).join('')}</svg>`, w: W, h: H, ox: 0, oy: 0 }),
    stanchion: (k) => mk(k, 20, 58, 10, 58, `<path class="o" d="M2.5 57.2h15l-2.6-4.4H5.1Z"/><rect class="o" x="8.4" y="8" width="3.2" height="45" rx="1.2"/><circle class="f3" cx="10" cy="5" r="4"/><path class="thin" d="M6.6 11.5h6.8"/>`),
    doorFrame: (k, w, h, cls) => mk(k, w + 8, h + 4, (w + 8) / 2, h + 4, `<path class="o" d="M.75 ${h + 3.25}V3.75a3 3 0 0 1 3-3h${w + 0.5}a3 3 0 0 1 3 3v${h - 0.5}Z"/><rect class="${cls || 's'}" x="4" y="4" width="${w}" height="${h}" rx="1"/>`),
    doorLeaf: (k, w, h, cls) => mk(k, w, h, 0, h, `<rect class="${cls || 'o'}" x="0" y="0" width="${w}" height="${h}" rx="1"/><rect class="thin" x="${w * 0.16}" y="${h * 0.08}" width="${w * 0.68}" height="${h * 0.36}" rx="1.5"/><rect class="thin" x="${w * 0.16}" y="${h * 0.54}" width="${w * 0.68}" height="${h * 0.36}" rx="1.5"/><circle class="f3" cx="${w - 4.5}" cy="${h * 0.5}" r="1.7"/>`),
    bulbs: (k, n, gap) => mk(k, n * gap, 6, 0, 3, Array.from({ length: n }, (_, i) => `<circle data-b="${i}" class="f3" cx="${gap / 2 + i * gap}" cy="3" r="2"/>`).join('')),
    marquee: (k, w, s) => mk(k, w, 22, w / 2, 0, `<rect class="o" x=".75" y=".75" width="${w - 1.5}" height="20.5" rx="3"/>${txt(w / 2, 14.6, s, 9)}`),
    // A hanging sign that swings from its nail (origin).
    sign: (k, s, w, hang, cls) => { w = w || 46; hang = hang == null ? 12 : hang; return mk(k, w, hang + 16, w / 2, 0, `<path class="thin" d="M${w / 2} 0L7 ${hang}M${w / 2} 0L${w - 7} ${hang}"/><rect class="${cls || 'o'}" x=".75" y="${hang}" width="${w - 1.5}" height="15" rx="2.5"/>${txt(w / 2, hang + 10.6, s, 7.2)}<circle class="fl n" cx="${w / 2}" cy="0" r="1.2"/>`); },
    // A curtain panel wU × hU with folds and a scalloped hem; origin at its outer top corner (right: true hangs from the right).
    curtain: (k, wU, hU, right, cls) => {
      const n = Math.max(3, Math.round(wU / 16)), fw = wU / n;
      let hem = `M0 0H${wU}V${hU - 3}`, folds = '';
      for (let i = n; i > 0; i--) hem += `q${-fw / 2} 5 ${-fw} 0`;
      for (let i = 1; i < n; i++) folds += `M${f(i * fw)} 0V${hU - 4 - (i % 2) * 3}`;
      return mk(k, wU, hU, right ? wU : 0, 0, `<path class="${cls || 'fr'}" d="${hem}Z"/><path class="cf thin" d="${folds}"/><path class="fat s3" d="M0 ${hU - 12}H${wU}" opacity=".85"/>`);
    },
    spot: (k, top, bot, h, cls) => { const id = 'esg' + ++uid, w = Math.max(top, bot); return mk(k, w, h, w / 2, 0, `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop class="${cls || 'g3'}" offset="0" stop-opacity=".5"/><stop class="${cls || 'g3'}" offset="1" stop-opacity="0"/></linearGradient></defs><path class="n" fill="url(#${id})" d="M${(w - top) / 2} 0h${top}L${(w + bot) / 2} ${h}H${(w - bot) / 2}Z"/>`); },
    glow: (k, r, cls, a) => { const id = 'esg' + ++uid; return mk(k, r * 2, r * 2, r, r, `<defs><radialGradient id="${id}"><stop class="${cls || 'g3'}" offset="0" stop-opacity="${a || 0.55}"/><stop class="${cls || 'g3'}" offset="1" stop-opacity="0"/></radialGradient></defs><circle class="n" fill="url(#${id})" cx="${r}" cy="${r}" r="${r}"/>`); },
    scaffold: (k, w, h) => {
      let b = `<path d="M3 ${h}V0M${w - 3} ${h}V0"/>`;
      for (let y = h - 26; y > 4; y -= 34) b += `<path class="thin" d="M3 ${y + 26}L${w - 3} ${y}M3 ${y}L${w - 3} ${y + 26}"/><rect class="f3" x="0" y="${y - 2}" width="${w}" height="3.4" rx="1.2"/>`;
      return mk(k, w, h, 0, h, b);
    },
    ladder: (k, h) => { let b = `<path d="M3 ${h}L6 0M21 ${h}L18 0"/>`; for (let y = h - 8; y > 4; y -= 10) b += `<path class="thin" d="M${f(3 + ((h - y) / h) * 3)} ${y}H${f(21 - ((h - y) / h) * 3)}"/>`; return mk(k, 24, h, 12, h, b); },
    // A swing stage: a plank on two ropes that run up out of sight. Origin: middle of the plank's top.
    plank: (k, w, up) => mk(k, w, up + 6, w / 2, up, `<path class="thin" d="M6 ${up}V0M${w - 6} ${up}V0"/><rect class="f3" x=".75" y="${up}" width="${w - 1.5}" height="4.6" rx="1.6"/><path class="thin" d="M${w * 0.3} ${up + 2.3}h${w * 0.4}"/>`),
    stack: (k, n) => { let b = ''; for (let i = 0; i < n; i++) b += `<rect class="c${(i % 3) + 1}" x="${f(2 + ((i * 7) % 4))}" y="${f((n - 1 - i) * 3.3 + 0.75)}" width="26" height="3.3" rx="1.2"/>`; return mk(k, 34, n * 3.3 + 1.5, 17, n * 3.3 + 1.5, b); },
    broom: (k) => mk(k, 22, 62, 11, 0, `<path class="fat s3" d="M11 1V46"/><path class="o" d="M4 46h14l3 15H1Z"/><path class="thin" d="M7.5 50l-1.6 10M11 50v10M14.5 50l1.6 10"/>`),
    can: (k, left) => mk(k, 16, 14, left ? 16 : 0, 7, `<rect class="o" x="${left ? 0.75 : 1.25}" y=".75" width="14" height="12.5" rx="2"/><path class="thin" d="M${left ? 4.5 : 5} .75v12.5M${left ? 11 : 11.5} .75v12.5"/>`),
    // A cardboard stand-in: Buddy-shaped, blank, propped on a strut. Not a Buddy: no face, no colour.
    cutout: (k) => mk(k, 60, 52, 30, 52, `<path class="thin" d="M30 30L48 51.2"/><path class="s" d="M19 6h8l2 10h4l2-12h8l1 12h3a5 5 0 0 1 5 5v24a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V21a5 5 0 0 1 5-5h4Z"/><path class="thin dash" d="M14 24h32M14 34h32"/><path class="thin" d="M6 51.2h48"/>`),
    plug: (k) => mk(k, 16, 10, 0, 5, `<rect class="o" x=".75" y="1.5" width="9" height="7" rx="2"/><path class="sk" d="M9.75 3.4h5M9.75 6.6h5"/>`),
    socket: (k) => mk(k, 14, 14, 7, 7, `<rect class="o" x=".75" y=".75" width="12.5" height="12.5" rx="3"/><path class="sk" d="M5 5v4M9 5v4"/>`),
    cone: (k) => mk(k, 18, 20, 9, 20, `<path class="f3" d="M9 1l5.6 15H3.4Z"/><path class="hl" d="M6.6 8h4.8"/><rect class="o" x=".75" y="16" width="16.5" height="3.2" rx="1.2"/>`),
    bucket: (k) => mk(k, 16, 16, 8, 16, `<path class="o" d="M2 4h12l-1.6 11.2H3.6Z"/><path class="thin" d="M2 4q6-7 12 0"/><path class="s1 fat" d="M4 5h8"/>`),
    tape: (k, w) => { const id = 'esg' + ++uid; return mk(k, w, 6, 0, 3, `<defs><pattern id="${id}" width="8" height="6" patternUnits="userSpaceOnUse" patternTransform="skewX(-30)"><rect class="f3 n" width="8" height="6"/><rect class="fk n" width="3.6" height="6"/></pattern></defs><rect fill="url(#${id})" class="n" width="${w}" height="6" opacity=".9"/><path class="thin" d="M0 0h${w}M0 6h${w}"/>`); },
    // A stage flat: painted scenery on a frame. side: which bottom corner it tips over.
    flat: (k, w, h, right) => mk(k, w, h, right ? w : 0, h, `<rect class="o" x=".75" y=".75" width="${w - 1.5}" height="${h - 1.5}" rx="2"/><circle class="f3" cx="${w * 0.68}" cy="${h * 0.3}" r="${w * 0.12}"/><path class="f1" d="M.75 ${h * 0.72}q${w * 0.25}-${h * 0.3} ${w * 0.5}-${h * 0.06}t${w * 0.5 - 1.5}-${h * 0.1}V${h - 2.75}a2 2 0 0 1-2 2H2.75a2 2 0 0 1-2-2Z"/><path class="f2" d="M.75 ${h * 0.86}q${w * 0.3}-${h * 0.16} ${w * 0.55}-${h * 0.02}t${w * 0.45 - 1.5}-${h * 0.04}V${h - 2.75}a2 2 0 0 1-2 2H2.75a2 2 0 0 1-2-2Z"/>`),
    truss: (k, w) => { let b = `<path d="M0 2h${w}M0 8h${w}"/><path class="thin" d="`; for (let x = 0; x < w - 5; x += 12) b += `M${x} 8l6-6l6 6`; b += '"/>'; for (const x of [w * 0.2, w * 0.5, w * 0.8]) b += `<path class="thin" d="M${f(x)} 8v3"/><path class="o" d="M${f(x - 4)} 11h8l2 7h-12Z"/><path class="s3 fat" d="M${f(x - 4)} 18.6h8"/>`; return mk(k, w, 20, 0, 5, b); },
    lectern: (k) => mk(k, 30, 44, 15, 44, `<path class="o" d="M3 43.2h24l-3-3.6H6Z"/><rect class="o" x="13" y="14" width="4" height="26" rx="1"/><path class="o" d="M1 14.5L27 5.5l2 4L3 18.5Z"/>`),
    flyer: (k, s) => mk(k, 22, 28, 11, 1, `<rect class="o" x=".75" y="1" width="20.5" height="26" rx="1.5"/><rect class="thin dash" x="6.5" y="5" width="9" height="12.5" rx="1.5"/>${txt(11, 24, s, 5)}<circle class="fd n" cx="11" cy="1.6" r="1.5"/>`),
    hatch: (k, w) => mk(k, w, 8, 0, 4, `<rect class="pg" x=".5" y=".75" width="${w - 1}" height="6.5" rx="1.5"/><path class="thin" d="M${w * 0.42} 4h${w * 0.16}"/>`),
    // The page's own corner, peeled. Origin: the corner itself (bottom right); scale it from 0.
    corner: (k, sz) => mk(k, sz, sz, sz, sz, `<path class="s n" d="M${sz} 0V${sz}H0Z"/><path class="o" d="M${sz} 0L0 ${sz}L${sz * 0.16} ${sz * 0.16}Z"/>`),
    clipboardStand: (k) => mk(k, 22, 28, 11, 28, P.held.listBody(0, 0)),
    // A string of festoon lights between two page points (px), bulbs are [data-b].
    festoon: (W, H, ax, ay, bx, by, sag, n, r) => {
      let d = '';
      for (let i = 1; i <= n; i++) { const t = i / (n + 1), x = ax + (bx - ax) * t, y = ay + (by - ay) * t + sag * 4 * t * (1 - t); d += `<path class="thin" d="M${x.toFixed(1)} ${y.toFixed(1)}v${(r * 1.4).toFixed(1)}"/><circle data-b="${i - 1}" class="${['f3', 'fr', 'f1', 'f2'][i % 4]} n" cx="${x.toFixed(1)}" cy="${(y + r * 2.2).toFixed(1)}" r="${r}"/>`; }
      return { html: `<svg viewBox="0 0 ${W} ${H}"><path class="thin" d="M${ax} ${ay}Q${(ax + bx) / 2} ${(ay + by) / 2 + sag * 2} ${bx} ${by}"/>${d}</svg>`, w: W, h: H, ox: 0, oy: 0 };
    },
    // css for ctx.bg(): a floor from y down, with its edge line.
    floor: (y, cls) => `background:linear-gradient(to bottom,transparent ${Math.round(y)}px,var(--l) ${Math.round(y)}px,var(--l) ${Math.round(y) + 1.5}px,var(--${cls || 's'}) ${Math.round(y) + 1.5}px)`,
    wall: (k, w, h, cls) => mk(k, w, h, 0, 0, `<rect class="${cls || 's'} n" width="${w}" height="${h}"/>`),
  };
  function f(v) { return Math.round(v * 100) / 100; }
  // Held and worn things, in the Buddy's units. An arm's pass tops out at (48, 9); up the arm is -y.
  P.held = {
    torch: `<path class="o" d="M45.2 9V-3h5.6V9Z"/><path class="f3" d="M43 -3h10l1.6-6.5H41.4Z"/><path class="thin" d="M45.2 4h5.6"/>`,
    listBody: (x, y) => `<rect class="o" x="${x + 0.75}" y="${y + 2.5}" width="20.5" height="25" rx="2"/><rect class="fl n" x="${x + 7}" y="${y + 0.5}" width="8" height="4" rx="1.2"/><path class="thin" d="M${x + 5} ${y + 10}h12M${x + 5} ${y + 14.5}h12M${x + 5} ${y + 19}h12M${x + 5} ${y + 23.5}h7"/>`,
    get list() { return `<g transform="translate(37 -21)">${this.listBody(0, 0)}</g>`; },
    pencil: `<path class="f3" d="M46.4 9V-14h3.2V9Z"/><path class="o" d="M46.4 -14L48 -19l1.6 5Z"/><path class="fr" d="M46.4 9v3.4h3.2V9Z"/>`,
    lens: `<path class="fat" d="M48 9V1"/><circle class="a" cx="48" cy="-6.5" r="7.5"/><path class="hl thin" d="M44 -9.5q2-3 5.5-2.6"/>`,
    broom: `<path class="fat s3" d="M48 12V-30"/><path class="o" d="M41 -30h14l3-13H38Z"/><path class="thin" d="M44.5 -33l-1.5-8M48 -33v-8M51.5 -33l1.5-8"/>`,
    paddle: (s, cls) => `<path class="fat s3" d="M48 9V-8"/><rect class="${cls || 'o'}" x="31" y="-22" width="34" height="14" rx="2.5"/>${txt(48, -12.2, s, 6.6)}`,
    hat: `<g transform="rotate(-9 30 30)"><path class="f3" d="M19 30.5a12.5 10.5 0 0 1 25 0Z"/><path class="f3" d="M16 30.5h31.5a1.6 1.6 0 0 1 0 3.2H16a1.6 1.6 0 0 1 0-3.2Z"/><path class="hl thin" d="M31.5 21v6"/></g>`,
    can: `<rect class="o" x="41" y="-4" width="14" height="13" rx="2"/><path class="thin" d="M41 -.2h14M41 5h14"/>`,
    cup: `<path class="o" d="M43 9V1h10V9Z"/><path class="thin" d="M53 3h2.4v3.4H53M45.6 -2q1.2-1.6 0-3.2M49.6 -2q1.2-1.6 0-3.2"/>`,
    pass: (cls) => `<rect class="${cls || 'fr'}" x="38" y="-20" width="20" height="28" rx="3"/><path class="hl" d="M41.5 -15.5h8"/>`,
    plug: `<rect class="o" x="43.5" y="-1" width="9" height="10" rx="2"/><path class="sk" d="M46 -1v-4.6M50 -1v-4.6"/>`,
  };
  g.ErrorStage.props = P;
  // Colours the props need beyond the kit's: gradient stops and curtain folds.
  const st = document.createElement('style');
  st.textContent = `.es .g1{stop-color:var(--f1)}.es .g2{stop-color:var(--f2)}.es .g3{stop-color:var(--f3)}.es .gr{stop-color:var(--ro)}.es .ga{stop-color:var(--aa)}.es .gk{stop-color:var(--k)}.es .cf{stroke:color-mix(in srgb,var(--pg) 45%,var(--ro))}.es .n{stroke:none}`;
  document.head.appendChild(st);

  // ---- appended by director B (500 to 503): taps on props. The rig hit-tests only the Buddy, so a scene lists its own
  // targets: P.taps(ctx, [{ at: () => ({ x, y }) | null, r, fn(x, y) }]). One listener per stage root; it removes itself
  // once the root is gone. Returns poke(buddy): a tap handed on to the rig's own Buddy tap, so the scene's poke() can
  // answer a prop tap with a gag.
  P.taps = (ctx, hits) => {
    const root = ctx.root, win = root.ownerDocument.defaultView;
    if (root.__taps) win.removeEventListener('pointerdown', root.__taps);
    root.__taps = null;
    if (ctx.reduced) return () => {};
    const fn = (e) => {
      if (!root.isConnected) { win.removeEventListener('pointerdown', fn); return; }
      if (!e.isTrusted && e.__relay) return;
      if (e.target && e.target.closest && e.target.closest('a,button,input,select,textarea,label,summary,.ec-card,[data-error-card] *')) return;
      const r = root.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      for (const h of hits) { const p = h.at(); if (p && Math.hypot(x - p.x, y - p.y) < h.r) { h.fn(x, y); return; } }
    };
    root.__taps = fn;
    win.addEventListener('pointerdown', fn);
    return (b) => {
      const r = root.getBoundingClientRect(), c = b.at(48, 46), ev = new win.PointerEvent('pointerdown', { clientX: r.left + c.x, clientY: r.top + c.y });
      ev.__relay = true;
      win.dispatchEvent(ev);
    };
  };

  // ---- appended by director A (404, 401, 403)
  // A light cone with a soft edge and a brighter core: top and bot are its widths, h its throw. Origin: middle of the top.
  P.beam = (k, top, bot, h, cls, a) => {
    const id = 'esg' + ++uid, w = Math.max(top, bot) + 16, c = w / 2, st = (o) => `<stop class="${cls || 'g3'}" offset="0" stop-opacity="${o}"/><stop class="${cls || 'g3'}" offset=".7" stop-opacity="${f(o * 0.32)}"/><stop class="${cls || 'g3'}" offset="1" stop-opacity="0"/>`;
    a = a || 0.42;
    return mk(k, w, h, c, 0, `<defs><linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1">${st(a)}</linearGradient><linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1">${st(a * 0.7)}</linearGradient><filter id="${id}f" x="-20%" y="-5%" width="140%" height="110%"><feGaussianBlur stdDeviation="${f(Math.max(1.6, bot * 0.035))} 1"/></filter></defs>` +
      `<path class="n" filter="url(#${id}f)" fill="url(#${id}a)" d="M${c - top / 2} 0h${top}L${c + bot / 2} ${h}H${c - bot / 2}Z"/><path class="n" fill="url(#${id}b)" d="M${c - top * 0.3} 0h${top * 0.6}L${c + bot * 0.24} ${h * 0.94}H${c - bot * 0.24}Z"/>`);
  };
  // A pass seen edge-on to flat: a ticket that can flutter (animate sx) without its outline thinning away.
  P.ticket = (k, cls, s) => mk(k, 22, 31, 11, 15.5, `<rect class="${cls || 'c1'}" x=".75" y=".75" width="20.5" height="29.5" rx="3"/><path class="hl" d="M4.5 5.5h9"/><path class="thin hl" d="M4.5 22h13M4.5 25.5h8"/>${s ? txt(11, 16.5, s, 5.2) : ''}`);
  // A velvet rope end with its hook, for a rope that has been let go. Origin: the hook.
  P.hook = (k) => mk(k, 8, 8, 4, 4, `<circle class="f3" cx="4" cy="4" r="2.6"/><path class="thin" d="M4 1.4v-1"/>`);

  // ---- appended by batch 2 (504, 429, offline, 410, stale-app)
  const st2 = document.createElement('style');
  st2.textContent = `.es .t.ti{fill:#060912}.es .t.td{opacity:.45}`; // ink on a foil fill; a sign that is switched off
  document.head.appendChild(st2);
  P.disc = (k, r, cls) => mk(k, r * 2, r * 2, r, r, `<circle class="${cls || 'f3'} n" cx="${r}" cy="${r}" r="${r}"/>`);
  P.star4 = (k, r, cls) => mk(k, r * 2, r * 2, r, r, `<path class="${cls || 'f3'} n" d="M${r} 0Q${r} ${r} ${r * 2} ${r}Q${r} ${r} ${r} ${r * 2}Q${r} ${r} 0 ${r}Q${r} ${r} ${r} 0Z"/>`);
  // A small card that stands or is held up from its foot (origin: middle of the bottom edge).
  P.tag = (k, s, w, cls, ink) => mk(k, w, 13, w / 2, 13, `<rect class="${cls || 'o'}" x=".75" y=".75" width="${w - 1.5}" height="11.5" rx="2"/>${txt(w / 2, 9.2, s, 6.4, ink ? 'ti' : '')}`);
  // 504. A box office front, 104 × 118: sign band, a dark window with nobody behind it (x 22..82, y 34..76), a counter ledge at y 76. Origin: middle of its foot.
  P.booth = (k, s) => mk(k, 104, 118, 52, 118, `<rect class="o" x="4" y=".75" width="96" height="117.25" rx="3"/><rect class="s" x="4" y=".75" width="96" height="21" rx="3"/>${txt(52, 14.4, s || 'BOX OFFICE', 8)}<rect class="s" x="22" y="34" width="60" height="42" rx="2"/><circle class="thin dim" cx="52" cy="54" r="6.5"/><path class="thin dim" d="M47.5 54h9M52 49.5v9M41 71h22"/><rect class="o" x=".75" y="76" width="102.5" height="5" rx="1.6"/><rect class="thin dim" x="18" y="90" width="68" height="19" rx="2"/>`);
  P.bell = (k) => mk(k, 18, 12, 9, 12, `<circle class="fl n" cx="9" cy="2" r="1.5"/><path class="f3" d="M3 9.2a6 6 0 0 1 12 0Z"/><rect class="o" x=".75" y="9.2" width="16.5" height="2.2" rx="1"/><path class="hl thin" d="M6 6.4q1-2 3-2.4"/>`);
  // A clock face of radius r; its hands are P.hand props turning on its centre.
  P.clock = (k, r) => { let b = `<circle class="o" cx="${r}" cy="${r}" r="${r - 0.75}"/>`; for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, c = Math.sin(a), s = -Math.cos(a), r1 = r - (i % 3 ? 3.4 : 5.6), r2 = r - 2.2; b += `<path class="${i % 3 ? 'thin dim' : ''}" d="M${f(r + c * r1)} ${f(r + s * r1)}L${f(r + c * r2)} ${f(r + s * r2)}"/>`; } return mk(k, r * 2, r * 2, r, r, b); };
  P.hand = (k, len, cls, hub) => mk(k, 6, len + 4, 3, len, `<path class="${cls || 'sk'}" d="M3 ${len + 3}V1"/>${hub ? `<circle class="fk n" cx="3" cy="${len}" r="1.7"/>` : ''}`);
  // A cobweb in a corner: origin at the corner, it spreads right and down (turn or mirror it for other corners).
  P.web = (k) => mk(k, 22, 22, 0, 0, `<path class="thin sm" d="M0 0L21 6M0 0L15 15M0 0L6 21"/><path class="thin sm" d="M7.6 2.2q.6 3.4-2.4 5.4q-2.2 1.4-3 .2M14.4 4.1q1.6 5.6-3.8 9.6q-5 3-6.5.6"/>`);
  // A take-a-number post. The slot is on the right of the box, 42.5 above the foot.
  P.numberPost = (k) => mk(k, 20, 52, 10, 52, `<path class="o" d="M3 51.2h14l-2.4-4H5.4Z"/><rect class="o" x="8.4" y="14" width="3.2" height="34" rx="1.2"/><rect class="fr" x="1.5" y=".75" width="17" height="14" rx="3"/><path class="hl thin" d="M5 4.5h6"/><path class="sk thin" d="M13.5 9.5h4.6"/>`);
  // 429. A turnstile post; its three arms are P.rotor, turning on a hub 34 above the foot.
  P.turnstile = (k) => mk(k, 20, 46, 10, 46, `<rect class="o" x="3" y="4" width="14" height="41.25" rx="3"/><path class="thin dim" d="M3 22h14"/><rect class="f1" x="6" y="27" width="8" height="5" rx="1.5"/><path d="M1 45.25h18"/>`);
  P.rotor = (k) => mk(k, 44, 44, 22, 22, `<path class="fat" d="M22 22V3M22 22L5.5 31.5M22 22L38.5 31.5"/><circle class="f3" cx="22" cy="22" r="4"/>`);
  // A load dial on a pole: green, amber, red. The needle is a P.hand on the dial's centre, 48 above the foot; -78 is empty, 78 is full.
  P.gauge = (k) => mk(k, 40, 70, 20, 70, `<path class="o" d="M13 69.2h14l-2-3.6h-10Z"/><rect class="o" x="18.4" y="22" width="3.2" height="44" rx="1.2"/><path class="o" d="M1.5 23a18.5 18.5 0 0 1 37 0Z"/><path class="s1 fat" d="M5 22A15 15 0 0 1 20 7"/><path class="s3 fat" d="M20 7a15 15 0 0 1 7.5 2"/><path class="sdg fat" d="M27.5 9A15 15 0 0 1 35 22"/>`);
  // Offline. An aerial mast on a tripod; its head (the dish) is 6 below the top. Origin: foot.
  P.mast = (k, h) => mk(k, 30, h, 15, h, `<path d="M15 ${h - 15}L3 ${h - 0.75}M15 ${h - 15}L27 ${h - 0.75}M15 ${h - 15}V${h - 3}"/><path class="fat" d="M15 ${h - 13}V8"/><path class="thin" d="M8.5 17h13M10.5 24h9"/><circle class="f1" cx="15" cy="6" r="3.4"/>`);
  // One signal arc of radius r, opening upward. Origin: its centre (the mast head).
  P.arc = (k, r, cls) => { const d = r * 0.71; return mk(k, r * 2 + 4, r + 4, r + 2, r + 2, `<path class="${cls || 's1 fat'}" d="M${f(r + 2 - d)} ${f(r + 2 - d)}A${r} ${r} 0 0 1 ${f(r + 2 + d)} ${f(r + 2 - d)}"/>`); };
  // A light box on two wires. lit: the same box switched on. Origin: where the wires meet the ceiling (middle of the top).
  P.lightbox = (k, s, w, hang, lit) => mk(k, w, hang + 20, w / 2, 0, `${lit ? '' : `<path class="thin" d="M9 0V${hang}M${w - 9} 0V${hang}"/>`}<rect class="${lit ? 'fr' : 'o'}" x=".75" y="${hang}" width="${w - 1.5}" height="19" rx="3"/>${lit ? '' : `<rect class="thin dim" x="3.5" y="${hang + 2.75}" width="${w - 7}" height="13.5" rx="1.5"/>`}${txt(w / 2, hang + 13.2, s, 8.4, lit ? '' : 'td')}`);
  P.plane = (k) => mk(k, 26, 14, 13, 7, `<path class="o" d="M1 5.5L25 1L15 13L12 8.5Z"/><path class="thin" d="M25 1L12 8.5"/>`);
  // A balloon on its string. Origin: the end of the string.
  P.balloon = (k, cls) => mk(k, 20, 46, 10, 46, `<path class="thin" d="M10 25q-3 6 0 11t0 10"/><ellipse class="${cls || 'fr'}" cx="10" cy="12" rx="9" ry="11.2"/><path class="${cls || 'fr'}" d="M8.6 23.2h2.8L10 25.4Z"/><path class="hl" d="M5.4 8.4q1-3.6 4-4.6"/>`);
  P.held.aerial = `<path class="fat" d="M48 9V-2"/><path d="M48 -2L38.5 -24M48 -2L57.5 -24"/><circle class="f1" cx="38.5" cy="-24" r="1.9"/><circle class="f1" cx="57.5" cy="-24" r="1.9"/><rect class="o" x="44.5" y="-4" width="7" height="5" rx="1.5"/>`;
  P.held.ears = `<path d="M44 31L34 8M52 31L62 8"/><circle class="f1" cx="34" cy="8" r="1.9"/><circle class="f1" cx="62" cy="8" r="1.9"/><rect class="o" x="42" y="27" width="12" height="5" rx="1.6"/>`; // worn
  // 410. A display plinth with a cushion; the cushion's top is 4 below the top. Origin: middle of its foot.
  P.plinth = (k, h) => mk(k, 44, h, 22, h, `<rect class="o" x="1.5" y="${h - 6}" width="41" height="5.25" rx="1.5"/><rect class="o" x="7" y="14" width="30" height="${h - 20}"/><path class="thin dim" d="M13 19V${h - 10}M31 19V${h - 10}"/><rect class="o" x="3" y="9" width="38" height="5.5" rx="1.5"/><path class="f2" d="M8 9q0-4.6 4-4.6h20q4 0 4 4.6Z"/><rect class="f3" x="15" y="${f(h * 0.46)}" width="14" height="6" rx="1"/>`);
  P.tent = (k, s, w) => mk(k, w, 13, w / 2, 13, `<path class="o" d="M1 12.25L3.4 .75h${w - 6.8}L${w - 1} 12.25Z"/><text class="t" style="font-size:5.4px" x="${w / 2}" y="9.3">${s}</text>`);
  P.dustpan = (k) => mk(k, 26, 12, 13, 12, `<path class="o" d="M1 11.25L7 4.5h13l5 6.75Z"/><path class="fat s3" d="M13.5 4.5V.8"/>`);
  P.held.brush = `<path class="fat s3" d="M48 9V-5"/><rect class="o" x="40.5" y="-11" width="15" height="6" rx="1.6"/><path class="thin" d="M42.5 -11v-6.5M46.2 -11v-6.5M49.8 -11v-6.5M53.5 -11v-6.5"/>`;
  // A spot lamp that turns on its yoke (origin: middle of the top). Aim a P.beam from the same point.
  P.lamp = (k) => mk(k, 24, 17, 12, 0, `<path class="thin" d="M12 0v4.5"/><path class="o" d="M6 4.5h12l4 11h-20Z"/><path class="s3 fat" d="M3 16.2h18"/>`);
  // Stale app. A bill board on two legs: the frame, and a face that flips (animate sx). fresh: this season's; otherwise last season's.
  P.bill = (k, w, h, legs) => mk(k, w + 8, h + 8 + legs, (w + 8) / 2, h + 8 + legs, `<path class="fat" d="M12 ${h + 8}V${h + 7.2 + legs}M${w - 4} ${h + 8}V${h + 7.2 + legs}"/><path class="thin" d="M6 ${h + 7.2 + legs}h12M${w - 10} ${h + 7.2 + legs}h12"/><rect class="o" x=".75" y=".75" width="${w + 6.5}" height="${h + 6.5}" rx="3"/>`);
  P.billFace = (k, w, h, fresh) => {
    const cx = w / 2, cy = h / 2;
    let b = `<rect class="s" x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="1.5"/>`;
    if (fresh) {
      b += `<path class="f2 n" d="M${w * 0.1} ${h - 0.5}L${w * 0.46} .5H${w * 0.62}L${w * 0.26} ${h - 0.5}Z"/><path class="f3 n" d="M${w * 0.42} ${h - 0.5}L${w * 0.78} .5H${w * 0.88}L${w * 0.52} ${h - 0.5}Z"/>`;
      b += `<rect class="c1" x="${cx - 11}" y="${cy - 15.5}" width="22" height="31" rx="3"/><path class="hl" d="M${cx - 7} ${cy - 10.5}h9"/><path class="hl thin" d="M${cx - 7} ${cy + 6}h14M${cx - 7} ${cy + 9.6}h9"/>`;
      b += `<rect class="f3" x="3.5" y="3.5" width="19" height="10" rx="2.5"/><text class="t ti" style="font-size:5.6px" x="13" y="10.6">NEW</text>`;
    } else {
      b += `<rect class="thin dash dim" x="${cx - 11}" y="${cy - 15.5}" width="22" height="31" rx="3"/><path class="thin dim" d="M${cx - 7} ${cy - 10.5}h9M${cx - 7} ${cy + 6}h14M${cx - 7} ${cy + 9.6}h9"/>`;
      b += `<rect class="o" x="3.5" y="3.5" width="19" height="10" rx="2.5"/><text class="t td" style="font-size:5.6px" x="13" y="10.6">OLD</text><path class="o" d="M${w - 0.5} ${h - 13}L${w - 13} ${h - 0.5}L${w - 11} ${h - 11}Z"/>`;
    }
    return mk(k, w, h, cx, cy, b);
  };
  // A crank wheel of radius r with the reload arrow on it and a knob on its rim (at the top when r = 0). Origin: its axle.
  P.wheel = (k, r) => {
    const c = r + 3, q = r * 0.56, x = c + q * Math.sin(Math.PI / 3), y = c - q * Math.cos(Math.PI / 3);
    return mk(k, c * 2, c * 2, c, c, `<circle class="o" cx="${c}" cy="${c}" r="${r}"/><path class="s1 fat" d="M${f(x)} ${f(y)}A${f(q)} ${f(q)} 0 1 1 ${c} ${f(c - q)}"/><path class="s1 fat" d="M${f(c - 3.2)} ${f(c - q - 3.2)}L${f(c + 0.8)} ${f(c - q)}L${f(c - 3.2)} ${f(c - q + 3.2)}"/><circle class="fl n" cx="${c}" cy="${c}" r="1.7"/><circle class="f3" cx="${c}" cy="${f(c - r)}" r="2.8"/>`);
  };
  // Bunting between two page points (px): n flags of sz px on a sagging line. Origin: middle of the top of the stage.
  P.bunting = (W, H, ax, ay, bx, by, sag, n, sz) => {
    const pt = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t + sag * 4 * t * (1 - t)];
    let d = '';
    for (let i = 0; i < n; i++) { const a = pt((i + 0.14) / n), b = pt((i + 0.86) / n); d += `<path class="${['f1', 'f2', 'f3', 'fr'][i % 4]}" d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}L${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2 + sz).toFixed(1)}Z"/>`; }
    return { html: `<svg viewBox="0 0 ${W} ${H}"><path class="thin" d="M${ax} ${ay}Q${(ax + bx) / 2} ${(ay + by) / 2 + sag * 2} ${bx} ${by}"/>${d}</svg>`, w: W, h: H, ox: W / 2, oy: 0 };
  };
  // Queue lanes, the whole stage deep (px): every other row of small passes from y0 up, pitch px apart, fading with height.
  // odd picks which rows. Slide it by one spacing (.sp) and it is the same picture. Origin: top of the stage, 2 spacings in.
  P.lanes = (W, H, k, sc, y0, pitch, rows, odd) => {
    const w = 22 * k * sc, h = 31 * k * sc, r = 3 * k * sc, sp = w * 1.3, n = Math.ceil(W / sp) + 4;
    let b = '';
    for (let j = odd ? 1 : 0; j < rows; j += 2) {
      const y = y0 - j * pitch - h; let d = '';
      for (let i = 0; i < n; i++) d += `M${f(i * sp + r)} ${f(y)}h${f(w - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(r)}v${f(h - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(r)}h${f(2 * r - w)}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(-r)}v${f(2 * r - h)}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(-r)}z`;
      b += `<path class="o thin" opacity="${f(0.08 + 0.56 * Math.pow(1 - j / rows, 1.5))}" d="${d}"/>`;
    }
    return { html: `<svg viewBox="0 0 ${f(n * sp)} ${H}">${b}</svg>`, w: n * sp, h: H, ox: 2 * sp, oy: 0, sp };
  };
  // A small spider. Origin: where its thread meets it (top middle). And its thread: 1 unit long, stretch it with sy. Origin: its top.
  P.spider = (k) => mk(k, 14, 11, 7, 0, `<path class="thin" d="M4.6 5.2L1 2.6M4.2 6.6L.8 6.4M4.6 8L1.4 10.2M9.4 5.2L13 2.6M9.8 6.6L13.2 6.4M9.4 8L12.6 10.2"/><ellipse class="fl n" cx="7" cy="6.4" rx="3.3" ry="3.9"/><circle class="fl n" cx="7" cy="2.2" r="1.9"/>`);
  P.thread = (k) => ({ html: `<svg viewBox="0 0 2 1" preserveAspectRatio="none"><path class="thin sm" style="stroke-linecap:butt" d="M1 0V1"/></svg>`, w: 2 * k, h: 1, ox: k, oy: 0 });
  // A satellite passing over. Origin: its middle. And a no-signal slash to lay over P.arc (origin: its middle).
  P.sat = (k) => mk(k, 30, 12, 15, 6, `<path class="thin" d="M8.75 6h2.25M19 6h2.25M15 10v1.6"/><rect class="f1" x=".75" y="3.5" width="8" height="5" rx="1"/><rect class="f1" x="21.25" y="3.5" width="8" height="5" rx="1"/><rect class="o" x="11" y="2" width="8" height="8" rx="1.5"/><circle class="fr n" cx="15" cy="6" r="1.3"/>`);
  P.slash = (k, r) => mk(k, r * 2, r * 2, r, r, `<path class="pg n" d="M${f(r * 0.3 - 1.6)} ${f(r * 1.7 - 1.6)}L${f(r * 1.7 - 1.6)} ${f(r * 0.3 - 1.6)}L${f(r * 1.7 + 1.6)} ${f(r * 0.3 + 1.6)}L${f(r * 0.3 + 1.6)} ${f(r * 1.7 + 1.6)}Z"/><path class="sdg fat" d="M${f(r * 0.3)} ${f(r * 1.7)}L${f(r * 1.7)} ${f(r * 0.3)}"/>`);
})(globalThis);
