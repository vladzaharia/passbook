/* rig-ext-B.js: group B, the Marquee rest scenes (usher, footlights, curtain).
 * Props: a front traveller (two drape panels, a valance, tie-back tassels, a pull cord) and a flying stub.
 * Kit: S.mqB(ctx, B) gives the arm names, a lamp controller with one writer for the footlights, the shared scan act,
 * pins (a prop riding an arm's tip), dizzy stars, and end() for the idle level's stillness. */
(function (S) {
  'use strict';
  const P = S.props, mk = P.mk, E = S.EASE;
  const f = (v) => Math.round(v * 100) / 100;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const RAD = Math.PI / 180;

  // One drape panel (origin: its outer top corner, so sx bunches it to the side). right: it hangs from the right edge.
  // Pleats are thin fold strokes, the hem is scalloped; strokes are non-scaling, so a bunched panel keeps its line.
  P.drapeB = (k, w, h, right) => {
    const X = (x) => f(right ? w - x : x), n = Math.max(3, Math.round(w / 11)), sw = w / n;
    let hem = '';
    for (let i = n - 1; i >= 0; i--) hem += `Q${X((i + 0.5) * sw)} ${f(h + 2.4)} ${X(i * sw)} ${f(h - 1.2)}`;
    let folds = '';
    for (let i = 1; i < n; i++) folds += `M${X(i * sw)} 1.5V${f(h - 3)}`;
    return mk(k, w, h + 3, right ? w : 0, 0, `<path class="xa" d="M${X(0)} 0H${X(w)}V${f(h - 1.2)}${hem}Z"/><path class="cf thin" d="${folds}"/><path class="hl thin" d="M${X(sw * 0.3)} 2V${f(h - 3)}"/>`);
  };
  // The valance across the lane (origin: top left): a scalloped pelmet with a gold rule.
  P.valanceB = (k, w) => {
    const n = Math.max(4, Math.round(w / 13)), sw = w / n;
    let d = `M0 0H${f(w)}V7`;
    for (let i = n; i > 0; i--) d += `Q${f((i - 0.5) * sw)} 13 ${f((i - 1) * sw)} 7`;
    return mk(k, w, 14, 0, 0, `<path class="xa" d="${d}Z"/><path class="fat s3" d="M1 3.6H${f(w - 1)}"/>`);
  };
  // A tie-back tassel (origin: its loop at the top): a cord loop, a knot and a fringed bob. It swings about the loop.
  P.tasselB = (k) => mk(k, 8, 16, 4, 1, `<path class="s3" d="M4 1V5"/><circle class="f3" cx="4" cy="6.2" r="2"/><path class="f3" d="M2.2 7.6h3.6l1.4 7H.8Z"/><path class="thin dim" d="M3 9v5M5 9v5"/>`);
  // The pull cord (origin: its top): a line down to a toggle. Jerks with sy.
  P.cordB = (k, h) => mk(k, 6, h + 6, 3, 0, `<path class="s3" d="M3 0V${f(h)}"/><rect class="f3" x="1.2" y="${f(h - 0.6)}" width="3.6" height="6" rx="1.8"/>`);
  // A ticket stub on its own (origin: its centre), for throws and balancing.
  P.stubB = (k) => mk(k, 17, 10, 8.5, 5, `<path class="c3" d="M2 .75h13a1.25 1.25 0 0 1 1.25 1.25v1.6a1.4 1.4 0 0 0 0 2.8V8A1.25 1.25 0 0 1 15 9.25H2A1.25 1.25 0 0 1 .75 8V6.4a1.4 1.4 0 0 0 0-2.8V2A1.25 1.25 0 0 1 2 .75Z"/><path class="thin dim" d="M11.4 2.4v5.2"/>`);
  // A rose (origin: the bloom), thrown at the bow.
  P.roseB = (k) => mk(k, 8, 18, 4, 4, `<path class="sk thin" d="M4 7V17.2"/><path class="fr" d="M4 .9c2.2 0 3.3 1.5 3.3 3.2S5.8 7.4 4 7.4.7 5.8.7 4.1 1.8.9 4 .9Z"/><path class="thin" d="M2.4 3.6Q4 5.4 5.6 3.4"/><path class="f2 n" d="M4 12q2.6-2.4 3.4-.4Q5.6 13 4 12Z"/>`);
  // A baton, held (arm space): a thin white stick with a grip.
  P.held.baton = '<path class="o" d="M47.2 9V-16h1.6V9Z"/><rect class="fk" x="45.8" y="2" width="4.4" height="7" rx="1.6"/>';

  // ---- the kit
  S.mqbPeak = 1400; // ms from the scan act's start to its peak, at either level (the scene's reduced still)
  S.mqB = (ctx, B) => {
    const { b, k, L, home } = B, C = ctx.C, rng = ctx.rng, set = B.set;
    const I = S.inner(L), O = S.outer(L), side = L.side, POSE = S.POSE;
    const K = { I, O, AI: 'a' + I.n, AO: 'a' + O.n, RI: 'r' + I.n, RO: 'r' + O.n, HI: 'h' + I.n, HO: 'h' + O.n };
    K.idle = ctx.opt.level === 'idle';
    K.fx = B.fx || S.bandFx(ctx, 9, 90);
    const n = set ? set.n : 0;
    // lamp order from the guest's end (0) to the reader's end (1)
    const pos = (i) => (n < 2 ? 0 : side > 0 ? i / (n - 1) : 1 - i / (n - 1));
    K.ri = n ? (side > 0 ? n - 1 : 0) : -1; // the lamp nearest the reader
    K.mi = set ? set.near(home.x) : -1; // the lamp in front of the Buddy
    K.lampX = (i) => (set ? set.xs[i] : home.x);
    K.n = n;
    K.li = (p) => (n ? (side > 0 ? Math.round(p * (n - 1)) : n - 1 - Math.round(p * (n - 1))) : -1); // the lamp at position p
    K.pos = pos;
    // lv every lamp; a bump of light at ph (width w, height am); cnt lamps lit to hi from the guest end; rd the reader lamp;
    // oi/out one lamp dark, fk flickering it; si/sh one lamp shining; all a flash of every lamp; br a breathe (multiplies).
    K.lamp = S.ctl(ctx, { lv: 0.55, ph: -1, w: 0.2, am: 0, cnt: -1, hi: 1, rd: 0, oi: -1, out: 0, fk: 0, si: -1, sh: 0, all: 0 });
    K.waves = ctx.add(P.waves(k), { z: 7, o: 0 });
    K.wv = S.ctl(ctx, { v: 0 });
    const pins = [];
    K.pin = (prop, n2, d, r, gate) => { pins.push({ prop, n: n2, d, r: r || 0, gate }); return prop; };
    // stars orbiting the head while dz > 0
    const stars = [0, 1, 2].map(() => ctx.add(P.star4(k, 3.4, 'f3'), { z: 7, o: 0 }));
    K.dz = S.ctl(ctx, { v: 0 });
    // where an arm's tip is at the base pose with that arm at angle a (the Buddy on its mark, upright, unscaled)
    K.tipAt = (a, d) => { const Ln = 55 + (d || 0); return { x: home.x + Ln * Math.sin(a * RAD) * k, y: home.y + (64 - Ln * Math.cos(a * RAD) - 72) * k }; };
    // a stage point the eyes can go to: the reader end of the lip, high
    K.readerPt = { x: (B.bd || L.band).x + (side > 0 ? (B.bd || L.band).w + 40 * k : -40 * k), y: home.y - 40 * k };
    K.end = (q) => q.t + (K.idle ? 2500 + rng() * 2000 : 0);
    K.rings = (at, nRing) => { for (let i = 0; i < (nRing || 2); i++) ctx.tl.call(at + i * 170, () => { const p = b.tip(O.n, 6); K.fx.emit({ k: 'ring', x: p.x, y: p.y, sz: 5 * k, grow: 2.4, life: 620, c: C.teal, a: 0.9, fout: 420 }); }); };
    K.sparks = (x, y, nS, c, sp) => { for (let i = 0; i < nS; i++) { const a = (i / nS) * Math.PI * 2 + rng() * 0.4, v = (sp || 0.09) * (0.7 + rng() * 0.5) * Math.sqrt(k / 1.9); K.fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.02, drag: 0.004, life: 380 + rng() * 140, sz: 1.1 * k, c: c || C.gold, fout: 200 }); } };
    K.glyph = (x, y, ch, c, sz) => K.fx.emit({ k: 'glyph', ch, x, y, vy: -0.03, drag: 0.002, life: 900, sz: (sz || 9) * k, wt: 700, c: c || C.strong, fin: 80, fout: 360 });

    // The scan act, shared: wind up, hold the pass out to the reader, waves and the reader lamp, then turn and beckon the guest.
    // q is a seq on the Buddy, at the time to start; extra keys ride every pose (what the scene holds). Both levels take
    // K.SCAN_PEAK ms from the start to the peak (the pass out, eyes on the guest, the inner card out in a beckon), so the
    // reduced still lands on it at either level. The inner card stays under 40 degrees: past that it reaches the seal's keep.
    K.scan = (t, q, base, extra, o) => {
      o = o || {};
      const x = extra || {}, face = B.face, g = B.guest, rp = K.readerPt, t0 = q.t, calm = K.idle;
      const out = O.s * 38, look = (a) => face(a, S.lookFrom(B, home.x, rp.x, rp.y, 1.4));
      if (!calm) q.to(Object.assign({ [K.AO]: O.s * 6, [K.RO]: -6, lean: I.s * 4, sy: 0.92, sx: 1.05, y: home.y + 2 * k }, POSE.tuck, x, face('determined', S.lookFrom(B, home.x, rp.x, rp.y, 1.2))), 280, E.antic);
      else q.to(Object.assign({}, x, face('curious', S.lookFrom(B, home.x, rp.x, rp.y, 1.2))), 280, E.io);
      const hit = q.t;
      q.to(Object.assign({ [K.AO]: out, [K.RO]: 6, lean: O.s * (calm ? 2 : 5), sy: calm ? 1 : 1.05, sx: calm ? 1 : 0.97, y: home.y }, x, look('happy')), calm ? 340 : 220, calm ? E.io : E.back);
      if (!calm) for (let i = 0; i < 3; i++) q.to({ [K.AO]: out + O.s * (i % 2 ? 3 : -3) }, 40, E.io);
      q.to({ [K.AO]: out, sy: 1, sx: 1 }, 120, E.settle).wait(260);
      // turn to the guest, the pass still out, and beckon with the inner card
      q.to(Object.assign({ lean: I.s * 2 }, face('happy', g)), 200, E.io);
      const beck = Math.max(1, o.beckon == null ? (calm ? 1 : 2) : o.beckon);
      let peak = 0;
      for (let i = 0; i < beck; i++) { q.to({ [K.AI]: I.s * 36, [K.RI]: 4 }, 200, E.io); if (!i) peak = q.t; q.to({ [K.AI]: I.s * 12, [K.RI]: -2 }, 200, E.io); }
      q.wait(calm ? 500 : 200);
      const done = q.t;
      t.seq(K.wv, hit + 120).to({ v: 1 }, 160, E.out).at(done - 160).to({ v: 0 }, 260, E.soft);
      t.seq(K.lamp, hit + 120).to({ rd: 1 }, 140, E.out).at(done - 100).to({ rd: 0 }, 400, E.soft);
      K.rings(hit + 160, calm ? 1 : 3);
      if (o.lampsBeckon) for (let i = 0; i < beck; i++) t.seq(K.lamp, peak + i * 400 - 140).to({ all: 0.45 }, 120, E.out).to({ all: 0 }, 260, E.soft);
      return { peak, hit, t0 };
    };
    K.SCAN_PEAK = S.mqbPeak; // lively 280 + 220 + 3 x 40 + 120 + 260 + 200 + 200; calm 280 + 340 + 120 + 260 + 200 + 200

    // what rides on frame(): lamps, waves, pins, stars
    K.frame = (t) => {
      B.sink();
      if (set) {
        const p = K.lamp.p;
        for (let i = 0; i < n; i++) {
          const x = pos(i);
          let v = p.lv;
          if (p.am > 0) v += p.am * Math.max(0, 1 - Math.abs(x - p.ph) / p.w);
          if (p.cnt > -1) v = Math.max(v, p.lv + (p.hi - p.lv) * clamp(p.cnt - x * (n - 1), 0, 1));
          if (i === K.ri) v += p.rd * (1 - v);
          if (i === p.si) v += p.sh * (1 - v);
          if (i === p.oi) { let o2 = p.out; if (p.fk > 0) o2 = Math.max(o2, p.fk * (0.5 + 0.5 * Math.sin(t * 0.047) * Math.sin(t * 0.0131 + 1))); v *= 1 - o2; }
          v += p.all * (1 - v);
          set.lit(i, v);
        }
      }
      const wv = K.wv.p.v, wp = K.waves.p;
      if (wv > 0.01) {
        const tp = b.tip(O.n, 3), ph = (t % 560) / 560;
        const bd = B.bd || ctx.L.band, m = 16 * k; wp.x = clamp(tp.x, bd.x + m, bd.x + bd.w - m); wp.y = tp.y; wp.r = tp.a - 90; wp.s = 0.5 + 0.14 * ph; wp.o = wv * (1 - 0.45 * ph);
        if (side < 0) wp.sy = -1;
      } else wp.o = 0;
      for (const pn of pins) {
        const on = pn.gate ? pn.gate() : 1;
        if (!on) continue;
        const tp = b.tip(pn.n, pn.d);
        pn.prop.p.x = tp.x; pn.prop.p.y = tp.y; pn.prop.p.r = tp.a + pn.r;
      }
      const dz = K.dz.p.v;
      for (let i = 0; i < 3; i++) {
        const sp = stars[i].p;
        if (dz < 0.01) { sp.o = 0; continue; }
        const a = t * 0.006 + (i * Math.PI * 2) / 3, c = b.at(48, 20);
        sp.x = c.x + Math.cos(a) * 16 * k; sp.y = c.y + Math.sin(a) * 4 * k; sp.o = dz * (0.55 + 0.45 * Math.sin(a)); sp.r = t * 0.3;
      }
    };
    return K;
  };
})(ErrorStage);
