/* screen-ext.js: the screen stage's hooks on the shared rig (17-screen-scenes). Loads after buddy-rig.js and props.js,
 * with props-screen.js, on screen pages only: error pages never load it, so their rig is unchanged.
 * It extends the rig only through ErrorStage.scene: a `screen-*` scene (or ErrorStage.screen) is built with
 *   ctx.opt (the stage's mount options), ctx.L (S.screenLayout, or opts.layout), ctx.C.acc (opts.accent, else rose; --x),
 *   the thick line (--sw, --swn: opts.sw, else max(1.5 device px, 1.25 art units)), a Buddy that never inflates, and
 * mounts on its own frame clock (opts.now, raf, caf) over the rig's manual mode. The handle adds
 *   pause(hold) (no frame is requested while held), calm(on) (the running gag ends, no new one starts),
 *   busy() (a gag, or a pose blend, is running), pose() (the Buddy's pose, for opts.carry on the next mount),
 *   blink(on) (blinks and darts), setKeeps(keeps) (re-lays out the scene around new keep rects). */
(function (g) {
  'use strict';
  const S = g.ErrorStage;
  if (!S || S.screen) return;
  const base = S.scene;
  const BLEND = 260, STEP = 1000 / 60, MAX_DT = 50;
  const f2 = (v) => Math.round(v * 100) / 100;
  const mix = (a, b, e) => (Array.isArray(a) && Array.isArray(b) ? a.map((v, i) => mix(v, b[i], e)) : typeof a === 'number' && typeof b === 'number' ? a + (b - a) * e : b);
  const copy = (p) => { const o = {}; for (const k in p) o[k] = Array.isArray(p[k]) ? p[k].slice() : p[k]; return o; };
  const byRoot = new WeakMap();
  let boot = null; // the state of the mount in progress: its first build has no root to look up yet

  // The last screen's Buddy pose blends into this one's over BLEND ms, so a remount reads as one Buddy changing pose.
  function carryOn(st, e) {
    const p = st.buddy.p, c = st.carry;
    if ((c.o != null && c.o < 0.02) || (p.o != null && p.o < 0.02)) return;
    for (const k in c) if (k in p) p[k] = mix(c[k], p[k], e);
  }

  function setCalm(st, on) {
    st.calm = on;
    if (st.pool) st.pool.splice(0, st.pool.length, ...(on ? [] : st.full));
  }

  function build(def, ctx, slug) {
    let st = byRoot.get(ctx.root);
    if (!st) { st = boot; byRoot.set(ctx.root, st); }
    const o = st.opts, root = ctx.root, Lb = ctx.L;
    const L = (o.layout || (/^screen-lb-/.test(slug) && S.lbBox) || S.screenLayout)(root, o);
    const C = Object.assign({}, ctx.C, { acc: o.accent || ctx.C.rose });
    const sw = o.sw != null ? o.sw : Math.max(1.5 / (g.devicePixelRatio || 1), 1.25 * L.k);
    root.classList.add('scr', 'clear');
    root.style.setProperty('--x', C.acc);
    root.style.setProperty('--sw', `${f2(sw)}px`);
    root.style.setProperty('--swn', String(f2(sw)));
    st.ep = false; st.endT = -1e9; st.t = 0; st.buddy = null;
    const buddy = ctx.buddy, fx = ctx.fx;
    Object.assign(ctx, {
      L, C, opt: o, noBuddy: !!o.noBuddy,
      buddy(bo) {
        bo = Object.assign({ noIn: true }, bo);
        bo.scale = ((bo.scale || 1) * L.k) / Lb.k;
        if (st.quiet) bo.calm = true;
        const b = buddy(bo);
        if (o.noBuddy && b.svg) b.svg.style.display = 'none';
        st.buddy = b;
        return b;
      },
      fx(z, cap) {
        const F = fx(z, cap), emit = F.emit;
        F.emit = function (q, ...rest) { if (q && q.lw == null) q.lw = sw; return emit.call(this, q, ...rest); };
        return F;
      },
    });
    const api = def.build(ctx) || {};
    st.pool = api.pool || null;
    st.full = st.pool ? st.pool.slice() : [];
    if (st.calm) setCalm(st, true);
    const frame = api.frame;
    api.frame = function (t, dt, u, name) {
      st.t = t;
      if (u >= 0) st.ep = true;
      else if (st.ep) { st.ep = false; st.endT = t; }
      if (st.carry && st.carryT0 != null && st.buddy) {
        const q = (t - st.carryT0) / BLEND;
        if (q >= 1) st.carry = null;
        else carryOn(st, S.EASE.io(Math.max(0, q)));
      }
      if (frame) frame.call(this, t, dt, u, name);
    };
    return api;
  }

  function screenMount(mountBase, def, el, opts) {
    const o = Object.assign({}, opts, { manual: true });
    const st = { opts: o, ep: false, endT: -1e9, t: 0, calm: false, quiet: false, pool: null, full: [], buddy: null, carry: o.reduced ? null : o.carry || null, carryT0: null };
    boot = st;
    let h;
    try { h = mountBase(el, o); } finally { boot = null; }
    if (st.carry && st.buddy) { st.carryT0 = h.time(); carryOn(st, 0); st.buddy.render(); }
    else st.carry = null;
    const now = o.now || (() => performance.now());
    const raf = o.raf || ((fn) => requestAnimationFrame(fn));
    const caf = o.caf || ((id) => cancelAnimationFrame(id));
    let id = 0, last = 0, acc = 0, held = false, dead = false, relay = false;
    const busy = () => !!(st.ep || st.carry || st.t - st.endT < BLEND);
    // New keeps lay the scene out again between acts: a running gag plays on, the keep cull hides what touches them.
    function relayout() { relay = false; h.seek(Math.min(h.time(), def.rest + 20)); st.ep = false; st.endT = -1e9; }
    function tick() {
      id = 0;
      if (dead || held) return;
      const n0 = now();
      acc += Math.min(MAX_DT, Math.max(0, n0 - last));
      last = n0;
      const n = Math.floor(acc / STEP);
      if (n) { acc -= n * STEP; h.advance(n * STEP); }
      if (relay && !busy()) relayout();
      loop();
    }
    function loop() { if (!id && !dead && !held && !o.reduced) id = raf(tick); }
    function play() { last = now(); loop(); }
    play();
    return Object.assign({}, h, {
      destroy() { dead = true; if (id) caf(id); id = 0; h.destroy(); },
      pause(on) { held = !!on; if (!held) return play(); if (id) caf(id); id = 0; },
      calm(on) { setCalm(st, !!on); },
      busy,
      pose: () => (st.buddy ? copy(st.buddy.p) : null),
      blink(on) { st.quiet = !on; if (st.buddy) st.buddy.calm = !on; },
      setKeeps(keeps) { o.keeps = keeps || []; relay = !dead; if (relay && !busy()) relayout(); },
    });
  }

  S.screen = (slug, def) => {
    base(slug, Object.assign({}, def, { build: (ctx) => build(def, ctx, slug) }));
    const entry = g.ErrorScenes[slug], mountBase = entry.mount;
    entry.mount = (el, o) => screenMount(mountBase, def, el, o);
  };
  S.scene = (slug, def) => (/^screen-/.test(slug) ? S.screen(slug, def) : base(slug, def));
})(typeof window !== 'undefined' ? window : globalThis);
