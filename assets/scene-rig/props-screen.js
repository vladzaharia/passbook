/* props-screen.js: props and layout for the Marquee and Lobby scenes (17-screen-scenes). Loads after props.js and screen-ext.js; screens only.
 * Same rules as props.js: Buddy units, flat fills, a spec for ctx.add(). Only transform and opacity animate;
 * attribute writes are limited to path d (ropes, cables) and opacity on bulbs.
 *   S.screenLayout(root, opts)   the layout for a screen: opts.band (the set band), opts.keeps (rects nothing may cover), opts.side, opts.lip
 *   S.kit(ctx)                   face, span, spring, and the Buddy's spot */
(function (S) {
  'use strict';
  const P = S.props, mk = P.mk, clamp = S.clamp;
  const f = (v) => Math.round(v * 100) / 100;
  let uid = 0;

  // ---- layout: the bottom edge is the set
  // The band is where a scene may draw; keeps are what it may never cover (verdict, name, buttons, a code plus 24 px).
  // u is the Buddy's width; the spot is the Buddy's place at the reader end; floor is where its feet stand.
  // Options: band, keeps, side, lip (true: a floor strip of 17% u, or a number of px), u (the Buddy's width, fixed), E (the edge gap, 24),
  // safe (px inset on the left, right and bottom: an enclosure lip), fit (default true: the spot moves, then shrinks, to clear every keep).
  S.screenLayout = (root, o) => {
    const W = root.clientWidth, H = root.clientHeight;
    let band = o.band || { x: 0, y: Math.round(H * 0.72), w: W, h: Math.round(H * 0.28) };
    const sf = o.safe || 0;
    if (sf) band = { x: band.x + sf, y: band.y, w: band.w - 2 * sf, h: band.h - sf };
    let u = o.u || Math.round(clamp(Math.min(band.h * (o.lip ? 0.92 : 1.05), H * 0.24, W * 0.3), 64, 250));
    const lipFor = (uu) => (typeof o.lip === 'number' ? o.lip : o.lip ? Math.round(Math.max(24, 0.17 * uu)) : 0);
    const side = o.side === 'left' ? -1 : 1, E = o.E == null ? 24 : o.E;
    const keeps = o.keeps || [];
    const inBand = keeps.filter((q) => q.y + q.h > band.y && q.y < band.y + band.h);
    const make = (uu, drift) => {
      const lip = lipFor(uu), floor = band.y + band.h - lip;
      const sx = (side > 0 ? band.x + band.w - E - 0.56 * uu : band.x + E + 0.56 * uu) - side * (drift || 0);
      return { lip, floor, sx };
    };
    // The Buddy's box (u wide, 0.95 u tall, standing on the floor) must clear every keep: slide it along the band, then shrink it.
    const hit = (m, uu, x) => inBand.some((q) => x + 0.5 * uu > q.x && x - 0.5 * uu < q.x + q.w && m.floor > q.y && m.floor - 0.95 * uu < q.y + q.h);
    let m = make(u, o.drift), moved = 0, shrunk = 0;
    if (o.fit !== false) {
      for (;;) {
        if (!hit(m, u, m.sx)) break;
        let found = null;
        for (let d = 8; d < band.w; d += 8) for (const sg of [-side, side]) { const x = m.sx + sg * d; if (x - 0.5 * u >= band.x + E && x + 0.5 * u <= band.x + band.w - E && !hit(m, u, x)) { found = x; break; } if (found != null) break; }
        if (found != null) { moved = Math.round(found - m.sx); m.sx = found; break; }
        if (u <= 64) break;
        u = Math.max(64, Math.round(u * 0.9)); shrunk++; m = make(u, o.drift);
      }
    }
    const k = u / 96, { lip, floor, sx } = m;
    // The free stretch of the band: from the last keep that sits in the band on the far side of the spot, to the reader edge.
    let x0 = band.x + E;
    for (const q of keeps) if (q.y + q.h > band.y && q.y < band.y + band.h && q.x + q.w / 2 < sx) x0 = Math.max(x0, q.x + q.w + E);
    const cut = o.cut ? Math.round(0.0675 * u) : 0; // the Part B seat: the legs line sits .09 of the Buddy's height below the strip's top
    return { W, H, wide: W >= 900, u, k, floor, lip, cut, band, keeps, side, spot: { x: Math.round(sx), y: floor }, x0, x1: band.x + band.w - E, top: band.y, moved, shrunk, safe: sf,
      card: keeps[0] || { x: 0, y: 0, w: 0, h: 0 }, free: band, cx: band.x + band.w / 2, cy: band.y + band.h / 2, look: o.look || null };
  };

  S.kit = (ctx) => {
    const { MOOD } = S, L = ctx.L, rng = ctx.rng;
    return {
      face: (m, more) => Object.assign({}, MOOD[m], more),
      span: (a, b) => a + rng() * (b - a),
      // A damped spring integrated in frame(): s = { y, v }, target, stiffness, damping, dt ms.
      spring(s, to, K, D, dt) { const h = Math.min(dt, 34) / 1000; s.v += (K * (to - s.y) - D * s.v) * h; s.y += s.v * h; return s.y; },
      // Eyes toward a stage point, from the Buddy's face.
      eyes(b, x, y, amt) { const a = b.at(48, 44); return S.gaze(a.x, a.y, x, y, b.p.rot, amt); },
      spot: L.spot, k: L.k, u: L.u, fy: L.floor,
    };
  };

  // ---- the set
  // A stage lip from the floor to the bottom edge: an accent rule along its top, plank lines, and n footlights in hoods.
  P.lip = (W, k, h, n) => {
    let lights = '';
    const gap = n ? W / n : 0;
    for (let i = 0; i < n; i++) { const x = f(gap / 2 + i * gap); lights += `<path class="o" d="M${f(x - 5 * k)} 0a${f(5 * k)} ${f(4 * k)} 0 0 1 ${f(10 * k)} 0Z"/><circle data-b="${i}" class="f3 n" cx="${x}" cy="${f(-4.4 * k)}" r="${f(2.2 * k)}"/>`; }
    return { html: `<svg viewBox="0 ${f(-10 * k)} ${W} ${f(h + 10 * k)}"><rect class="o" x="-2" y="0" width="${W + 4}" height="${f(h + 2)}"/><path class="xs fat" d="M0 1H${W}"/><path class="thin dim" d="M0 ${f(h * 0.45)}H${W}"/>${lights}</svg>`, w: W, h: h + 10 * k, ox: 0, oy: 10 * k };
  };
  // The Lobby's counter: the slab the Buddy stands behind (its top is the floor), in the org's accent.
  P.counter = (W, k) => mk(1, W, 9 * k, 0, 0, `<rect class="xl" x=".75" y=".75" width="${f(W - 1.5)}" height="${f(9 * k - 1.5)}" rx="${f(2.5 * k)}"/><path class="hl" d="M${f(6 * k)} ${f(2.6 * k)}H${f(W - 6 * k)}"/>`);
  P.carpet = (k, len) => mk(k, len, 6, 0, 6, `<rect class="xa" x="0" y=".75" width="${len}" height="4.5" rx="1"/><path class="thin hl" d="M2 2.4H${len - 2}"/>`);
  // A pool of light on the floor (origin: its centre).
  P.pool = (k, w, cls, a) => { const id = 'esp' + ++uid; return mk(k, w, w * 0.22, w / 2, w * 0.11, `<defs><radialGradient id="${id}"><stop class="${cls || 'g3'}" offset="0" stop-opacity="${a || 0.6}"/><stop class="${cls || 'g3'}" offset="1" stop-opacity="0"/></radialGradient></defs><ellipse class="n" fill="url(#${id})" cx="${w / 2}" cy="${w * 0.11}" rx="${w / 2}" ry="${w * 0.11}"/>`); };
  // A curtain leg hanging at the reader edge (origin: top of its onstage edge), with a tie-back.
  P.leg = (k, w, h, right) => {
    // drawn for a reader on the right (onstage edge at x 0) and mirrored for the left: gathered at the tie-back, swept to the floor, a scalloped valance on top
    const X = (x) => f(right ? x : w - x), tb = h * 0.62, g = w * 0.44;
    const d = `M${X(0)} 0H${X(w)}V${f(h)}H${X(0)}C${X(w * 0.3)} ${f(h * 0.84)} ${X(g)} ${f(tb + 12)} ${X(g)} ${f(tb)}C${X(g)} ${f(tb * 0.6)} ${X(w * 0.06)} ${f(tb * 0.3)} ${X(0)} 0`;
    let folds = '';
    for (let i = 1; i <= 3; i++) { const a = g + (w - g) * (i / 4); folds += `M${X(w * (0.1 + 0.22 * i))} 9L${X(a)} ${f(tb)}L${X(w * (0.1 + 0.22 * i))} ${f(h - 2)}`; }
    const n = Math.max(3, Math.round(w / 14)), sw = w / n;
    let val = `M${X(0)} 0H${X(w)}V6`;
    for (let i = n; i > 0; i--) val += `Q${X((i - 0.5) * sw)} 13 ${X((i - 1) * sw)} 6`;
    return mk(k, w, h, right ? 0 : w, 0, `<path class="xa" d="${d}Z"/><path class="cf thin" d="${folds}"/><path class="xa" d="${val}Z"/><path class="cf thin" d="M${X(0)} 6H${X(w)}"/><path class="fat s3" d="M${X(g - 1)} ${f(tb)}H${X(w)}"/>`);
  };
  // A small confetti cannon on two wheels (origin: between the wheels); the barrel [data-bar] turns about (14, 10).
  P.cannon = (k) => mk(k, 30, 22, 15, 22, `<g data-bar><rect class="xa" x="10" y="1" width="9" height="15" rx="2.5" transform="rotate(-18 14 10)"/><path class="hl thin" d="M12.4 4.2l2 5" /></g><circle class="o" cx="9" cy="17" r="4.2"/><circle class="o" cx="21" cy="17" r="4.2"/><path class="thin" d="M9 17h12"/>`);
  // A desk printer (origin: bottom centre). The pass it prints is a separate ticket that rises out of [data-slot].
  P.printer = (k) => mk(k, 44, 24, 22, 24, `<rect class="o" x=".75" y="4" width="42.5" height="19.25" rx="4"/><rect class="s" x="8" y="1.5" width="28" height="5" rx="2"/><path class="sk" d="M10 4.2h24"/><circle data-led class="f1 n" cx="36" cy="15" r="1.8"/><path class="thin dim" d="M7 15h16"/>`);
  // Pigeonholes with a card stub in some cubbies (origin: bottom centre).
  P.cubbies = (k, cols, rows) => {
    const cw = 13, ch = 11, W = cols * cw + 3, H = rows * ch + 3, cls = ['c1', 'c2', 'c3', 'fr'];
    let s = `<rect class="o" x=".75" y=".75" width="${W - 1.5}" height="${H - 1.5}" rx="2"/>`;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = 1.5 + c * cw, y = 1.5 + r * ch;
      s += `<rect class="s thin" x="${x + 0.6}" y="${y + 0.6}" width="${cw - 1.2}" height="${ch - 1.2}" rx="1"/>`;
      if ((r * 7 + c * 3) % 4 !== 1) s += `<rect class="${cls[(r + c) % 4]} n" x="${x + 2.8}" y="${y + 2.4}" width="${cw - 5.6}" height="${ch - 3.4}" rx=".8"/>`;
    }
    return mk(k, W, H, W / 2, H, s);
  };
  // An open ledger lying on the counter (origin: bottom centre).
  P.ledger = (k) => mk(k, 34, 8, 17, 8, `<path class="o" d="M1 7.2L4 1.5h12.2l.8 1 .8-1H30l3 5.7Z"/><path class="thin dim" d="M7 3.6h7M7 5.4h6M20 3.6h7M20 5.4h5"/>`);
  // A NFC wave: three arcs (origin: left middle), drawn to the reader side.
  P.waves = (k) => mk(k, 16, 20, 0, 10, `<path class="xs" d="M3 6a5 5 0 0 1 0 8"/><path class="xs" d="M7 3a9 9 0 0 1 0 14"/><path class="xs" d="M11 0a13 13 0 0 1 0 20"/>`);


  // ---- the two sets, shared by every scene of a surface so a swap between scenes never moves the floor
  // Footlight writer: opacity only, and only when a lamp's value changes.
  S.lamper = (els) => { const was = els.map(() => -1); return (i, v) => { const q = Math.round(clamp(v, 0, 1) * 20) / 20; if (q !== was[i]) { was[i] = q; els[i].style.opacity = q; } }; };
  // Marquee: the stage lip along the bottom edge, footlights in it. Set pieces carry cls "set" (they may meet the edges).
  // o.band, o.k, o.y, o.lipH: a second lip elsewhere (the big help stage); defaults are the seat's.
  S.mqSet = (ctx, o) => {
    o = o || {};
    const L = ctx.L, k = o.k || L.k, b = o.band || L.band, n = Math.max(5, Math.round(b.w / (44 * k)));
    const lip = ctx.add(P.lip(b.w, k, o.lipH || L.lip + 2, n), { x: b.x, y: o.y == null ? L.floor : o.y, z: 8, cls: 'set', o: o.o });
    const lamps = Array.from(lip.el.querySelectorAll('[data-b]')), lit = S.lamper(lamps), xs = lamps.map((_, i) => b.x + (b.w / n) * (i + 0.5));
    for (let i = 0; i < n; i++) lit(i, o.lit != null ? o.lit : 0.55);
    return { lip, lamps, lit, xs, n, near: (x) => xs.reduce((m, v, i) => (Math.abs(v - x) < Math.abs(xs[m] - x) ? i : m), 0) };
  };
  // Lobby: a front-desk counter across the band; the Buddy stands behind it (its feet out of sight).
  S.lbSet = (ctx) => {
    const L = ctx.L, k = L.k, b = L.band, th = 9 * k, top = L.floor - th;
    const counter = ctx.add(P.counter(b.w, k), { x: b.x, y: top, z: 8, cls: "set" });
    return { counter, top, by: top + 7 * k };
  };

  // ---- shared by every scene of both surfaces
  // Particles stay in the band: the canvas covers the stage, its clip is the band (a static style, set once).
  S.bandFx = (ctx, z, cap, rect) => { const L = ctx.L, b = rect || L.band, fx = ctx.fx(z, cap); fx.c.style.clipPath = `inset(${b.y}px ${Math.max(0, L.W - b.x - b.w)}px ${Math.max(0, L.H - b.y - b.h)}px ${b.x}px)`; return fx; };
  // The base of a screen scene: the set (none when bare), the Buddy at its spot, and what hides its lower body.
  // Marquee: it stands on the lip, feet showing. Lobby: it stands behind the counter. sink() in frame() clips whatever has gone below that line.
  S.stageBase = (ctx, o) => {
    o = o || {};
    const L = ctx.L, k = L.k, u = L.u, mq = o.surface === 'mq', bare = !!ctx.opt.bare, kit = S.kit(ctx);
    const set = bare ? null : mq ? S.mqSet(ctx, o) : S.lbSet(ctx);
    const fy = L.floor + (mq ? L.cut || 0 : 0), line = mq || bare ? fy : set.top;
    const home = Object.assign({ x: L.spot.x, y: fy, legs: mq ? 1 : 0, sh: mq && !bare ? 1 : 0, attn: 0, rot: 0, lean: 0, s: 1, o: 1 }, S.POSE.neutral, kit.face('neutral'), o.home);
    const b = ctx.buddy({ z: 5, pose: Object.assign({}, home) });
    const x0 = L.x0 + 0.5 * u, x1 = L.x1 - 0.5 * u; // where the Buddy's centre may go (24 px from every edge)
    const ceil = L.top + 4 * k; // nothing rises above this
    return Object.assign(kit, { L, k, u, b, set, fy, line, home, x0, x1, ceil, bare, sx: L.spot.x,
      sink() { const d = b.p.y - line; const c = d > 0 ? d / (k * b.p.s) : 0; b.p.clip = c > 0.05 ? c : 0; },
      // the stage point the eyes should go to: the guest, just above the band (they stand in front of the screen)
      guest: { lx: -0.35 * L.side, ly: 0.25 } });
  };

  // ---- the big stage: the Buddy grows out of its seat into a free rect (help only). Shared by Marquee and Lobby.
  // o: top, floor (where the stage's base ends), xl, xr (the rect's sides), hx (preferred centre x), zMax,
  // lane (Buddy widths the act needs beside its centre), base (set height under the feet, seat px, scales with Z), lift (k units above the base).
  // Null when the rect holds less than 1.3 x the seat Buddy.
  S.bigStage = (B, o) => {
    const k = B.k, u = B.u, base = o.base || 0, lift = o.lift || 0, lane = o.lane || 1.2;
    const Z = Math.min(o.zMax || 2.8, (o.floor - o.top) / (0.92 * u + 6 * k + base + lift * k), (o.xr - o.xl) / (72 * k + lane * u));
    if (!(Z >= 1.3)) return null;
    const kb = k * Z, yF = o.floor - base * Z - lift * kb, hx = o.hx == null ? B.home.x : o.hx;
    return { Z, k: kb, u: u * Z, yF, ceil: o.top + 2 * kb, xl: o.xl, xr: o.xr,
      home: Object.assign({}, B.home, { x: clamp(hx, o.xl + 44 * kb, o.xr - 50 * kb), y: yF, s: Z }) };
  };
  // Grow and shrink of the sink line: the Buddy's clip line follows its scale (v 0 seat, 1 big).
  S.bigSink = (B, line0, line1, g) => { const b = B.b; return () => { const ln = line0 + (line1 - line0) * g.p.v, d = b.p.y - ln, c = d > 0 ? d / (B.k * b.p.s) : 0; b.p.clip = c > 0.05 ? c : 0; }; };

  // ---- held and worn (arm space: the pass spans x 37..59, y 9..40; up the arm is -y)
  P.held.bowtie = `<path class="xa" d="M41.6 56L48 59l-6.4 3Z"/><path class="xa" d="M54.4 56L48 59l6.4 3Z"/><circle class="xa" cx="48" cy="59" r="1.7"/>`;
  P.held.rag = `<path class="xl" d="M41 8q7-5 14 0l-1.4 9q-5.6-3.4-11.2 0Z"/>`;
  P.held.punch = `<circle class="o" cx="48" cy="-9.5" r="3.6"/><path class="fl n" d="M44.2 8.5l-2.2-16h3.2l2.8 12 2.8-12h3.2l-2.2 16Z"/>`;
  P.held.stub = `<g transform="translate(40 -12) scale(1)"><path class="c3" d="M2 .75h12a1.25 1.25 0 0 1 1.25 1.25v1.2a1.4 1.4 0 0 0 0 2.6V7A1.25 1.25 0 0 1 14 8.25H2A1.25 1.25 0 0 1 .75 7V5.8a1.4 1.4 0 0 0 0-2.6V2A1.25 1.25 0 0 1 2 .75Z"/></g>`;
  P.held.tophat = `<path class="fk" d="M39.5 9.5h17l-1.8-15.5H41.3Z"/><rect class="fk" x="36.5" y="7.5" width="23" height="3.2" rx="1.6"/><path class="xs fat" d="M41 -1.5h14"/>`;
  P.held.cable = `<rect class="o" x="43.5" y="-1" width="9" height="10" rx="2"/><path class="sk" d="M46 -1v-4.6M50 -1v-4.6"/>`;
  P.held.pen = `<path class="f3" d="M46.6 9V-12h2.8V9Z"/><path class="o" d="M46.6 -12L48 -16.4l1.4 4.4Z"/>`;
  P.held.stamp = `<rect class="o" x="44.5" y="-9" width="7" height="12" rx="2"/><rect class="xa" x="41" y="3" width="14" height="6" rx="1.5"/>`;

  // ---- helpers for the scene files
  // A carrier: an invisible thing the timeline can drive (any keys in pose), read back in frame(). One node.
  S.ctl = (ctx, pose) => ctx.add({ html: '', w: 0, h: 0 }, { o: 0, pose: Object.assign({ v: 0 }, pose) });
  // Back to the story's pose (the end of every gag), with the Buddy's own legs on the Marquee.
  S.goHome = (q, B, ms, more) => q.to(Object.assign({}, B.home, B.face('neutral', B.guest), more), ms || 420, S.EASE.move);
  // The arm on the guest's side (towards the screen's middle) and its sign.
  S.inner = (L) => (L.side > 0 ? { n: 1, s: -1 } : { n: 3, s: 1 });
  // Confetti: dots and little passes from (x, y), thrown up and towards dir (-1 left, 1 right, 0 both).
  S.confetti = (ctx, fx, x, y, n, dir, gold) => {
    const C = ctx.C, k = ctx.L.k, rng = ctx.rng, cs = gold ? [C.gold, C.gold, C.acc] : [C.teal, C.violet, C.gold, C.acc];
    for (let i = 0; i < n; i++) {
      const a = (dir ? dir * (0.25 + rng() * 0.55) : rng() - 0.5) * 1.3, v = (0.22 + rng() * 0.2) * Math.sqrt(k);
      fx.emit({ k: i % 3 ? 'dot' : 'pass', x, y, vx: Math.sin(a) * v, vy: -Math.cos(a) * v, g: 0.0009 * Math.sqrt(k), drag: 0.0012, life: 1300 + rng() * 500, sz: (i % 3 ? 1.6 : 6) * k, c: cs[i % cs.length], ln: C.line, lw: 1.2, vr: (rng() - 0.5) * 0.012, fout: 300, fl: ctx.L.floor });
    }
  };

  // ---- the reaction scene, shared by both surfaces: one pose per cue, a <=480 ms beat into it, an optional flourish after.
  // opts read: cue, level (the set shows unless off), bare (off without a level), flourish (a seed; 0 none), gold, look (the hand-off QR rect).
  // The final pose is the story's last frame, so a hold (seek to rest + 20), a reduced still and a played beat all end the same.
  S.REACT = 520;
  S.reactScene = (ctx, o) => {
    const { EASE: E, POSE } = S, L = ctx.L, opt = ctx.opt, cue = opt.cue || 'rest', R = S.REACT;
    const showSet = !opt.noSet && (opt.level ? opt.level !== 'off' : !opt.bare); // noSet: P6 and P7, no room for a set
    const dark = cue === 'sleep' || cue === 'offline';
    const B = S.stageBase(Object.assign({}, ctx, { opt: Object.assign({}, opt, { bare: !showSet }) }), { surface: o.surface, lit: dark ? 0.1 : 0.55 });
    const { b, k, u, home, face } = B, tl = ctx.tl, g = B.guest, { n, s } = S.inner(L), A = 'a' + n, Rr = 'r' + n;
    b.calm = true; // a held frame must never catch a blink
    let fin;
    const q = tl.seq(b, 0);
    if (cue === 'welcome') {
      fin = Object.assign({}, POSE.perk, face('happy', g));
      q.to({ sx: 1.1, sy: 0.86 }, 80, E.out)
        .arc(Object.assign({ y: home.y, sx: 0.94, sy: 1.08 }, POSE.up, face('happy', g)), 240, 14 * k)
        .to({ sx: 1.08, sy: 0.9 }, 50, E.out).to(fin, 110, E.settle);
    } else if (cue === 'goodbye') {
      fin = Object.assign({}, POSE.neutral, face('happy', g), { [A]: s * 50, [Rr]: 4 });
      q.to(Object.assign({ [A]: s * 64, [Rr]: 6 }, face('happy', g)), 120, E.back)
        .to({ [A]: s * 42 }, 90, E.io).to({ [A]: s * 62 }, 90, E.io).to({ [A]: s * 44 }, 90, E.io).to(fin, 90, E.io);
    } else if (cue === 'desk') {
      // flat and a dip: never sad, never a shake
      fin = Object.assign({}, POSE.flat, face('flat', g));
      q.to(Object.assign({ y: home.y + 4 * k, sy: 0.95 }, face('flat', { lx: g.lx, ly: 1 })), 160, E.out).to(Object.assign({ y: home.y }, fin), 320, E.soft);
    } else if (cue === 'offline') {
      b.hold(n, S.props.held.plug);
      fin = Object.assign({}, POSE.droop, face('flat', { ly: 0.9 }), { [A]: s * 30, ['h' + n]: 1 });
      q.to(fin, 400, E.soft);
    } else if (cue === 'sleep') {
      fin = Object.assign({}, POSE.droop, face('sleepy'), { zz: 1, sy: 0.93 });
      q.to(fin, 400, E.soft);
    } else if (cue === 'handoff' && L.look) {
      // nothing moves near the code: step to the end of the lane away from it, eyes on it, and hold
      const lk = L.look, P = 24, hit = (x) => x + 0.5 * u > lk.x - P && x - 0.5 * u < lk.x + lk.w + P && home.y > lk.y - P && home.y - 0.8 * u < lk.y + lk.h + P;
      let x = home.x;
      if (hit(x)) x = [B.x0, B.x1].sort((a, c) => Math.abs(c - (lk.x + lk.w / 2)) - Math.abs(a - (lk.x + lk.w / 2)))[0];
      b.base.x = b.p.x = x;
      const e = B.eyes(b, lk.x + lk.w / 2, lk.y + lk.h / 2, 1.4);
      fin = Object.assign({}, POSE.neutral, face('neutral', e), { x, o: hit(x) ? 0 : 1 });
      q.to(fin, 300, E.move);
    } else {
      fin = Object.assign({}, POSE.neutral, face('neutral', g));
      q.to(fin, 300, E.move);
    }
    // A flourish (lively only, never on desk, sleep or offline): from R to R + 2200, then back to fin.
    const fl = showSet && (cue === 'welcome' || cue === 'goodbye') && (opt.gold || opt.flourish) ? (opt.gold ? 'gold' : o.flourish[cue][opt.flourish % o.flourish[cue].length]) : null;
    let fr = null;
    if (fl) {
      const fx = S.bandFx(ctx, 9, 60), F = { B, fx, R, fin, n, s, A, Rr, cue };
      fr = S.flourish[fl](ctx, F);
      tl.seq(b, R + 2000).to(fin, 200, E.move);
    }
    // Marquee sleep: the one live loop. wl-b-breathe: 1.012 x 1.022 on the trunk, 4.8 s, the Zs pulsing .35 to 1. Reduced motion and every other cue stay still.
    const breathe = cue === 'sleep' && opt.breathe && !opt.reduced, sx0 = fin.sx == null ? 1 : fin.sx, sy0 = fin.sy == null ? 1 : fin.sy;
    return { pool: [], frame(t, dt) {
      if (fr) fr(t, dt);
      if (breathe && t > R) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (t - R)) / 4800); b.p.sx = sx0 * (1 + 0.012 * w); b.p.sy = sy0 * (1 + 0.022 * w); b.p.zz = 0.35 + 0.65 * w; }
      B.sink();
    }, B, fin, flourish: fl };
  };

  // ---- flourishes: (ctx, F) -> optional frame(t, dt). Each runs inside R .. R + 2000.
  const lampWave = (B, c, phase, base, amp, width) => { const set = B.set; if (!set || !set.lit) return; const W = B.L.band.w; for (let i = 0; i < set.n; i++) { const d = Math.abs((set.xs[i] - B.L.band.x) / W - phase); set.lit(i, base + amp * Math.max(0, 1 - d / width)); } };
  S.flourish = {
    confetti(ctx, F) {
      const { B, fx, R, s } = F, { b, k, u, home, face, fy, line } = B, P = S.props, E = S.EASE, tl = ctx.tl;
      const cx = clamp(home.x + s * 0.85 * u, B.x0 - 0.2 * u, B.x1), cn = ctx.add(P.cannon(k), { x: cx, y: line, z: 6, o: 0, pose: { sx: -s } });
      tl.seq(cn, R).to({ o: 1 }, 160).wait(140).to({ x: cx - s * 4 * k, r: s * 6 }, 60, E.out).to({ x: cx, r: 0 }, 260, E.settle).wait(1000).to({ o: 0 }, 300);
      tl.call(R + 300, () => S.confetti(ctx, fx, cx + s * 6 * k, line - 18 * k, 34, s));
      tl.seq(b, R + 300).to(Object.assign({}, S.POSE.up, face('happy', { lx: s * 1.2, ly: -1 })), 200, E.back).wait(900);
    },
    chase(ctx, F) {
      const { B, R } = F, { b, face } = B, E = S.EASE, tl = ctx.tl, c = S.ctl(ctx, { v: -1 });
      tl.seq(c, R).set({ v: -0.2 }).to({ v: 1.2 }, 900, E.lin).set({ v: -0.2 }).to({ v: 1.2 }, 900, E.lin).set({ v: -1 });
      const q = tl.seq(b, R);
      for (let i = 0; i < 4; i++) q.to(Object.assign({}, S.POSE.up, face('happy')), 220, E.io).to(Object.assign({}, S.POSE.tuck, face('happy')), 220, E.io);
      return () => { const v = c.p.v; if (v > -1) lampWave(B, c, B.L.side > 0 ? 1 - v : v, 0.4, 0.6, 0.12); else lampWave(B, c, -9, 0.55, 0, 1); };
    },
    spin(ctx, F) {
      const { B, fx, R } = F, { b, k, home, face } = B, E = S.EASE, tl = ctx.tl, C = ctx.C;
      tl.seq(b, R).to({ sx: 1.1, sy: 0.86 }, 120, E.out).arc(Object.assign({ y: home.y, rot: -360 * B.L.side, sx: 1, sy: 1 }, S.POSE.tuck, face('happy')), 560, 22 * k, E.io).set({ rot: 0 }).to({ sx: 1.1, sy: 0.88 }, 70, E.out).to(Object.assign({}, S.POSE.up, face('proud')), 260, E.settle).wait(700);
      tl.call(R + 690, () => { for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; fx.emit({ k: 'spark', x: home.x, y: home.y - 30 * k, vx: Math.cos(a) * 0.16 * Math.sqrt(k), vy: Math.sin(a) * 0.16 * Math.sqrt(k), drag: 0.003, life: 520, sz: 1.4 * k, c: [C.gold, C.acc, C.teal][i % 3], fout: 260 }); } });
    },
    tophat(ctx, F) {
      const { B, R, n, s, A, Rr } = F, { b, face } = B, E = S.EASE, tl = ctx.tl;
      b.hold(n, S.props.held.tophat);
      tl.seq(b, R).set({ ['h' + n]: 1 }).to(Object.assign({ [A]: s * 8, [Rr]: 8 }, face('proud')), 240, E.back).wait(260).to({ [A]: s * 34, [Rr]: 2, lean: s * 4 }, 220, E.io).wait(320).to({ [A]: s * 8, [Rr]: 8, lean: 0 }, 220, E.io).wait(300).to({ ['h' + n]: 0 }, 0);
    },
    fade(ctx, F) {
      const { B, R } = F, { b, face } = B, E = S.EASE, tl = ctx.tl, c = S.ctl(ctx, { v: 0.55 });
      tl.seq(c, R).to({ v: 0.08 }, 700, E.soft).wait(500).to({ v: 0.55 }, 600, E.soft);
      tl.seq(b, R).to(Object.assign({}, S.POSE.up, face('happy')), 240, E.back).to({ a1: -44, a3: 44 }, 180, E.io).to({ a1: -28, a3: 28 }, 180, E.io).to({ a1: -44, a3: 44 }, 180, E.io).to(Object.assign({}, face('sleepy'), S.POSE.tuck), 400, E.soft).wait(400).to(face('happy'), 200);
      return () => { const set = B.set; if (set && set.lit) for (let i = 0; i < set.n; i++) set.lit(i, c.p.v); };
    },
    wave2(ctx, F) {
      const { B, R } = F, { b, face } = B, E = S.EASE, tl = ctx.tl;
      const q = tl.seq(b, R).to(face('happy'), 120);
      for (let i = 0; i < 3; i++) q.to({ a1: -64, a3: 30, r1: 6, lean: -3 }, 220, E.io).to({ a1: -30, a3: 64, r3: 6, r1: 0, lean: 3 }, 220, E.io);
      q.to({ lean: 0 }, 160);
    },
    bell(ctx, F) {
      const { B, fx, R, s } = F, { b, k, u, home, face, line } = B, P = S.props, E = S.EASE, tl = ctx.tl, C = ctx.C;
      const bx = clamp(home.x + s * 0.7 * u, B.x0 - 0.2 * u, B.x1), bell = ctx.add(P.bell(k), { x: bx, y: line, z: 9, o: 0 });
      tl.seq(bell, R).to({ o: 1 }, 160).wait(240).to({ sy: 0.8 }, 50, E.out).to({ sy: 1 }, 240, E.settle).wait(160).to({ sy: 0.8 }, 50, E.out).to({ sy: 1 }, 240, E.settle).wait(500).to({ o: 0 }, 300);
      tl.seq(b, R + 160).to(Object.assign({ x: home.x + s * 0.18 * u, rot: s * 6 }, face('happy', { lx: s * 1.4, ly: 1.2 })), 220, E.move).to({ y: home.y + 3 * k, sy: 0.94 }, 60, E.out).to({ y: home.y, sy: 1 }, 180, E.settle).to({ y: home.y + 3 * k, sy: 0.94 }, 60, E.out).to({ y: home.y, sy: 1 }, 180, E.settle).wait(200).to({ x: home.x, rot: 0 }, 320, E.move);
      const ring = () => { for (let i = 0; i < 2; i++) fx.emit({ k: 'ring', x: bx, y: line - 12 * k, sz: (5 + i * 3) * k, c: C.gold, life: 520, grow: 1.8, a: 0.8, fout: 400 }); };
      tl.call(R + 450, ring); tl.call(R + 950, ring);
    },
    stamp(ctx, F) {
      const { B, fx, R, n, s, A, Rr } = F, { b, k, u, home, face, line } = B, P = S.props, E = S.EASE, tl = ctx.tl, C = ctx.C;
      const lx = clamp(home.x + s * 0.75 * u, B.x0 - 0.2 * u, B.x1), led = ctx.add(P.ledger(k), { x: lx, y: line, z: 9, o: 0 }), st = ctx.add(P.star4(k, 7, 'xa'), { x: lx, y: line - 16 * k, z: 9, o: 0, pose: { s: 0.2 } });
      b.hold(n, P.held.stamp);
      tl.seq(led, R).to({ o: 1 }, 160).wait(1500).to({ o: 0 }, 300);
      tl.seq(b, R).set({ ['h' + n]: 1 }).to(Object.assign({ [A]: s * 30, [Rr]: 10, x: home.x + s * 0.12 * u }, face('determined', { lx: s * 1.2, ly: 1.4 })), 320, E.antic).to({ [A]: s * 70, [Rr]: 2, y: home.y + 4 * k }, 110, E.in).wait(90).to(Object.assign({ [A]: s * 24, [Rr]: 6, y: home.y }, face('proud')), 300, E.settle).wait(700).to({ ['h' + n]: 0, x: home.x }, 300);
      tl.call(R + 430, () => { for (let i = 0; i < 6; i++) fx.emit({ k: 'puff', x: lx + (i - 2.5) * 3 * k, y: line - 2 * k, sz: 2.4 * k, c: C.line, a: 0.35, life: 420, grow: 1.4, vx: (i - 2.5) * 0.02, vy: -0.03 }); });
      tl.seq(st, R + 440).to({ o: 1, s: 1, r: 45 }, 260, E.back).wait(600).to({ o: 0, s: 0.6, r: 90 }, 300);
    },
    gold(ctx, F) {
      const { B, fx, R } = F, { b, k, u, home, face, line } = B, P = S.props, E = S.EASE, tl = ctx.tl, c = S.ctl(ctx, { v: 0.55 });
      for (let i = 0; i < 5; i++) {
        const x = clamp(home.x + (i - 2) * 0.32 * u, B.x0 - 0.3 * u, B.x1 + 0.3 * u), st = ctx.add(P.star4(k, 5 + (i % 2) * 2, 'f3'), { x, y: line - 6 * k, z: 4, o: 0, pose: { s: 0.3 } });
        tl.seq(st, R + i * 90).to({ o: 1, s: 1, y: line - (34 + (i % 3) * 10) * k, r: 90 }, 520, E.back).wait(700).to({ o: 0, r: 135 }, 400);
      }
      tl.seq(c, R).to({ v: 1 }, 300).wait(1200).to({ v: 0.55 }, 400);
      tl.call(R + 260, () => S.confetti(ctx, fx, home.x, home.y - 40 * k, 30, 0, true));
      tl.seq(b, R).to(Object.assign({ sx: 1.1, sy: 0.86 }, face('aha')), 100, E.out).arc(Object.assign({ y: home.y, sx: 1, sy: 1 }, S.POSE.up, face('proud')), 300, 16 * k).to({ sx: 1.06, sy: 0.92 }, 60).to({ sx: 1, sy: 1 }, 200, E.settle).wait(1200);
      return () => { const set = B.set; if (set && set.lit) for (let i = 0; i < set.n; i++) set.lit(i, c.p.v); };
    },
  };

  // ---- for the rest scenes
  S.walkMs = (B, dx) => Math.round(260 + (Math.abs(dx) / B.u) * 520); // legs walk on their own when x moves
  S.reach = (B, x) => clamp(x, B.x0, B.x1);
  // The other arm (towards the reader edge) and its sign.
  S.outer = (L) => (L.side > 0 ? { n: 3, s: 1 } : { n: 1, s: -1 });
  // Eyes from a Buddy standing at x (on its home line) to a stage point.
  S.lookFrom = (B, x, tx, ty, amt) => S.gaze(x, B.home.y - 28 * B.k, tx, ty, 0, amt == null ? 1.6 : amt);
})(globalThis.ErrorStage);
