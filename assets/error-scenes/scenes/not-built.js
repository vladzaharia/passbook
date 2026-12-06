/* 501 not-built: "Still on the drawing board". The page is a building site: a blueprint grid, a stage that exists only
 * as dashed lines, and one pass the Buddy has started to ink. It rides down on a swing stage in a hard hat, pencil
 * out, gets as far as it has got, and finds you watching. A SOON sign drops in. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp } = S;
  const sin = Math.sin, cos = Math.cos, RAD = Math.PI / 180;

  // ---- beats (ms from mount), durations, pool: tune here
  const T = { grid: 0, lower: 200, ink: 900, stop: 2800, think: 3000, see: 3700, sign: 4000, shrug: 4500, rest: 5400 };
  const D = { ride: 1900, hop: 260, walk: 900 };
  const GAP = [2600, 5200];
  const DW = 74, DH = 104, PERIM = 342.3;          // the drawing, in Buddy units
  const REACH = { a: 62, x: 73, y: 47 };           // pencil arm angle and where its point is from the Buddy's feet
  const INK0 = 49 / PERIM, INK1 = (88 + 12.6 + 56) / PERIM; // inked at rest; inked at the end of the "draw" beat
  const SWING = { amp: 22, settle: 2.2, period: 380, decay: 1300 };
  const CAP = 26;

  S.scene('not-built', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, x1 = W, fw = x1 - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const sx0 = x1 - 70 * k, cx = Math.min(x0 + 0.56 * fw, sx0 - 12 * k - DW * k / 2), dl = cx - DW * k / 2, top = fy - 112 * k;
      const hx = dl - REACH.x * k, rideY = fy - 8 * k, startY = top + (8 + REACH.y) * k;
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const tools = { h3: 1, hat: 1 };

      // ---- the world: grid, a planned stage, the drawing, a swing stage, scaffolding, a barrier along the front
      ctx.bg(`background-image:linear-gradient(var(--l) 1px,transparent 1px),linear-gradient(90deg,var(--l) 1px,transparent 1px);background-size:${(14 * k).toFixed(1)}px ${(14 * k).toFixed(1)}px;background-position:${x0.toFixed(0)}px ${fy.toFixed(0)}px;opacity:.38;-webkit-mask-image:linear-gradient(to bottom,#000 ${fy.toFixed(0)}px,transparent ${fy.toFixed(0)}px);mask-image:linear-gradient(to bottom,#000 ${fy.toFixed(0)}px,transparent ${fy.toFixed(0)}px)`);
      ctx.bg(P.floor(fy));
      const ax = x0 + 10 * k, bx = x1 - 6 * k, ay = Math.max(8, top - 44 * k);
      const arch = `M${ax} ${fy}V${ay + 24 * k}q0 ${-24 * k} ${24 * k} ${-24 * k}H${bx - 24 * k}q${24 * k} 0 ${24 * k} ${24 * k}V${fy}`;
      const plan = ctx.add({ html: `<svg viewBox="0 0 ${W} ${L.H}"><path class="dash thin" d="M${ax} ${fy}V${ay + 24 * k}q0 ${-24 * k} ${24 * k} ${-24 * k}H${bx - 24 * k}q${24 * k} 0 ${24 * k} ${24 * k}V${fy}M${ax + 16 * k} ${fy}V${ay + 30 * k}q0 ${-14 * k} ${14 * k} ${-14 * k}H${bx - 30 * k}q${14 * k} 0 ${14 * k} ${14 * k}V${fy}"/></svg>`, w: W, h: L.H, ox: 0, oy: 0 }, { z: 1, o: 0, pose: { o: 0 } });
      const draw = ctx.add(P.mk(k, DW + 26, DH + 4, 2, 2, `<g transform="translate(2 2)"><rect class="dash thin" width="${DW}" height="${DH}" rx="8"/><path class="dash thin" d="M10 18h30M10 27h20M10 ${DH - 14}h${DW - 20}"/><circle class="dash thin" cx="${DW - 20}" cy="26" r="10"/><rect class="dash thin" x="22" y="48" width="30" height="30" rx="3"/>` +
        `<path class="thin" d="M${DW + 9} 0v${DH}M${DW + 5} 0h8M${DW + 5} ${DH}h8M${DW + 6} 6l3-6l3 6M${DW + 6} ${DH - 6}l3 6l3-6"/>` +
        `<path data-ink class="s1" style="vector-effect:none;stroke-width:2.6" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" d="M0 8V96a8 8 0 0 0 8 8H66a8 8 0 0 0 8-8V8a8 8 0 0 0-8-8H8a8 8 0 0 0-8 8"/>` +
        `<g data-doodle opacity="0"><circle class="s3" cx="37" cy="63" r="11"/><path class="s3" d="M33 60v2M41 60v2M32 66q5 5 10 0"/></g></g>`), { x: dl, y: top, z: 1, pose: { v: 0, s: 1 } }); // v: how much is inked, 0..1
      const scaf = ctx.add(P.scaffold(k, 60, 150), { x: sx0, y: fy, z: 2 });
      const bucket = ctx.add(P.bucket(k), { x: sx0 - 4 * k, y: fy, z: 3 });
      const sign = ctx.add(P.sign(k, 'SOON', 46, 12), { x: sx0 + 30 * k, y: fy - 130 * k, z: 3, o: 0 });
      const plank = ctx.add(P.plank(k, 78, fy / k + 30), { x: hx, y: -20, z: 4, pose: { dx: 0 } }); // dx: along the ceiling track
      const panelWire = ctx.add(P.wire(W, L.H, 'thin', 1), { z: 3 });
      const panel = ctx.add(P.pass(k * 1.5, null, true), { x: cx, y: -60 * k, z: 3 });
      const sheet = ctx.add(P.mk(k, 40, 30, 20, 30, `<rect class="f1" x=".75" y=".75" width="38.5" height="28.5" rx="2"/><path class="hl thin" d="M6 7h16M6 12h10M24 9h10v14H24ZM6 18h12v6H6Z"/>`), { z: 6, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 0, attn: 0.5, o: 0 } });
      b.hold(3, P.held.pencil).hold(1, P.held.cup).wear(P.held.hat);
      const cones = [x0 + 14 * k, x1 - 12 * k].map((x) => ctx.add(P.cone(k), { x, y: fy + 24 * k, z: 6, pose: { s: 0 } }));
      const tape = ctx.add(P.tape(k, (x1 - x0) / k - 26), { x: x0 + 14 * k, y: fy + 12 * k, z: 6, pose: { sx: 0 } });
      // What it is going to be: the same arch built, lit and strung with lights. Only ever seen with its eyes shut.
      const vis = [
        ctx.add({ html: '', w: W, h: fy }, { z: 1, o: 0, css: `background:linear-gradient(to top,color-mix(in srgb,${C.violet} ${ctx.dark ? 26 : 16}%,transparent),transparent 78%)` }),
        ctx.add(P.spot(k, 30, 150, (fy - ay) / k, 'g3'), { x: lerp(ax, bx, 0.3), y: ay, z: 1, o: 0, pose: { r: 8 } }),
        ctx.add(P.spot(k, 30, 150, (fy - ay) / k, 'g1'), { x: lerp(ax, bx, 0.72), y: ay, z: 1, o: 0, pose: { r: -8 } }),
        ctx.add({ html: `<svg viewBox="0 0 ${W} ${L.H}"><path class="s2" style="fill:color-mix(in srgb,var(--f2) 12%,transparent)" d="${arch}Z"/><path class="s1" d="M${ax + 16 * k} ${fy}V${ay + 30 * k}q0 ${-14 * k} ${14 * k} ${-14 * k}H${bx - 30 * k}q${14 * k} 0 ${14 * k} ${14 * k}V${fy}"/></svg>`, w: W, h: L.H, ox: 0, oy: 0 }, { z: 1, o: 0 }),
      ];
      const NB = L.wide ? 11 : 7, fest = ctx.add(P.festoon(W, L.H, ax + 8 * k, ay + 4 * k, bx - 8 * k, ay + 4 * k, 16 * k, NB, 2.6 * k), { z: 2, o: 0 });
      vis.push(fest);
      const cord = ctx.add(P.wire(W, L.H, 'thin', 1), { z: 4, o: 0 });
      const bob = ctx.add(P.mk(k, 10, 15, 5, 0, `<path class="f3" d="M5 .75c2.6 3 4.2 5.2 4.2 8.2a4.2 4.2 0 0 1-8.4 0c0-3 1.6-5.2 4.2-8.2Z"/><path class="hl thin" d="M3 9.6q.4 1.8 2 2"/>`), { z: 4, o: 0, pose: { v: 0 } }); // v: how far the plumb line is let out
      const fx = ctx.fx(7, CAP);
      const draft = { a3: REACH.a, r3: 0 };
      const home = Object.assign({ x: hx, y: rideY, rot: 0, sx: 1, sy: 1, lean: 0, a1: -18, r1: 0, a2: 0, r2: 0, a3: 30, r3: 0, fan: 0, ask: 0, ex: 0, sweat: 0, h1: 0, o: 1, sh: 0 }, tools, face('sheepish'), look);
      const crumbs = (n) => { const p = b.tip(3, 22); for (let i = 0; i < n; i++) fx.emit({ k: 'dot', x: p.x, y: p.y, vx: span(-0.12, 0.12), vy: span(-0.1, 0.05), g: 0.0009, life: span(400, 800), sz: span(1.5, 3) * k / 2, c: i % 2 ? C.rose : C.line, fl: fy + span(2, 12) * k, fout: 300 }); };
      let knock = -1e9, bobK = -1e9;

      // ---- the story: down on the swing stage, inking as it comes; stops where the work stops; oh, hello
      tl.seq(plan, T.grid).to({ o: 0.7 }, 700, E.io);
      tl.seq(tape, T.grid + 150).to({ sx: 1 }, 650, E.out);
      cones.forEach((c, i) => tl.seq(c, T.grid + 80 + i * 520).to({ s: 1 }, 320, E.back));
      tl.seq(plank, T.lower).set({ y: -20 }).to({ y: startY }, T.ink - T.lower, E.out).to({ y: rideY }, D.ride, E.io);
      tl.seq(b, T.lower).set(Object.assign({ x: hx, y: -20, o: 1 }, tools, face('determined'), { lx: 2, ly: -0.4 }))
        .to({ y: startY }, T.ink - T.lower, E.out).par({ a3: REACH.a, r3: 0 }, 300, E.back, T.ink - T.lower - 300)
        .to({ y: rideY, ly: 1 }, D.ride, E.io)
        .at(T.stop).to({ a3: 44, r3: -4, sy: 1.04, sx: 0.97 }, 160, E.back).to({ sx: 1, sy: 1 }, 200, E.spring) // lifts the pencil. That is all there is.
        .at(T.think).to(face('think', { lx: 2, ly: 1.6, ask: 1 }), 200, E.io).to({ r3: 3 }, 110, E.io).to({ r3: -4 }, 110, E.io).to({ r3: 3 }, 110, E.io).to({ r3: -4 }, 110, E.io) // taps it on nothing
        .at(T.see).to(face('startled', { ask: 0, ex: 1, lx: look.lx, ly: look.ly, sy: 1.1, sx: 0.93 }), 110, E.out).wait(240)
        .to(face('sheepish', { ex: 0, sx: 1, sy: 1, lx: 2, ly: -2.2 }), 200, E.io) // looks up: here it comes
        .at(T.shrug).to(Object.assign({}, POSE.shrug, { a3: 30, r3: 0, lx: look.lx, ly: look.ly, sy: 1.05 }), 240, E.back).wait(380).to(home, 300, E.io);
      tl.seq(draw, T.ink).to({ v: INK0 }, D.ride, E.io);
      tl.seq(sign, T.sign).set({ y: fy - 190 * k, o: 1 }).to({ y: fy - 130 * k }, 260, E.in);
      tl.call(T.sign + 260, () => { knock = T.sign + 260; });

      const off = (q, x, ms) => q.to({ y: rideY - 10 * k, sy: 1.06, sx: 0.96 }, 130, E.out).to({ y: fy, x: hx + (x > hx ? 1 : -1) * 8 * k }, 150, E.in).to({ sx: 1.06, sy: 0.93 }, 70).to({ x, sx: 1, sy: 1 }, ms || D.walk, E.io);
      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, a1: -18, a2: 0, a3: 30, r1: 0, r2: 0, r3: 0 }, face('neutral')), ms || D.walk, E.io)
        .to({ y: rideY - 12 * k, sy: 1.08, sx: 0.95 }, 150, E.out).to({ y: rideY, sx: 1.07, sy: 0.92 }, 130, E.in).to(home, 260, E.spring);
      const pool = [
        { name: 'draw', fn(g) { // inks on: down the side, round the corner, along the bottom. Steps back. No. Rubs it all out.
          const q = g.seq(b, 0).to(Object.assign({}, face('determined', { lx: 2, ly: 1 }), draft), 220, E.back).to({ y: fy }, 200, E.io)
            .to({ a3: 90, x: hx - 10 * k, sy: 0.9, sx: 1.05, ly: 2.4 }, 700, E.io).to({ x: hx + 46 * k }, 1100, E.io);
          g.seq(draw, 220).to({ v: (57 + 39) / PERIM }, 900, E.io).to({ v: INK1 }, 1100, E.io);
          q.to({ a3: 30, sy: 1, sx: 1 }, 200, E.back).to({ x: hx - 26 * k, lx: 2, ly: -0.5 }, 700, E.io) // steps back to see it
            .to(face('think', { rot: -7, lx: 2, ly: -0.5 }), 260, E.io).wait(520).to({ rot: 6 }, 300, E.io).wait(380)
            .to(face('flat', { rot: 0, lx: 2, ly: 1.4 }), 200, E.io).to({ x: hx + 30 * k, a3: 88, sy: 0.9 }, 600, E.io);
          const rub = q.t;
          for (let i = 0; i < 5; i++) { q.to({ r3: 6, x: hx + (30 - i * 9) * k }, 110, E.io).to({ r3: -3 }, 110, E.io); g.call(rub + i * 220, () => crumbs(3)); }
          g.seq(draw, rub).to({ v: INK0 }, 1100, E.io);
          q.to(face('neutral', { a3: 30, r3: 0, sy: 1, lx: look.lx, ly: look.ly }), 220, E.back).wait(200);
          goHome(q, 500);
        } },
        { name: 'measure', fn(g) { // sizes the job up against the card: pencil out at arm's length, one look at you, one at the plan
          const mx = L.wide ? x0 + 46 * k : x0 + 50 * k, q = off(g.seq(b, 0).to(face('curious', { lx: -2, ly: 0 }), 180, E.io), mx, 1000);
          q.to({ a3: L.wide ? -58 : 0, r3: 10, a2: 0, rot: L.wide ? -5 : 0, lx: look.lx * 1.2, ly: look.ly }, 300, E.back).to(face('think', { eo: 0.45, lx: look.lx, ly: look.ly }), 200, E.io).wait(500)
            .to({ r3: 2 }, 260, E.io).to({ r3: 12 }, 260, E.io).wait(300) // slides the pencil along the edge
            .to(face('curious', { lx: 2.4, ly: -0.6, rot: 4 }), 260, E.io).wait(420).to({ lx: look.lx, ly: look.ly, rot: -4 }, 240, E.io).wait(320)
            .to(face('happy', { rot: 0, a3: 30, r3: 0, sy: 0.92 }), 200, E.io).to({ sy: 1 }, 160, E.io).to({ sy: 0.92 }, 160, E.io).to({ sy: 1 }, 160, E.io); // nods: it will fit
          goHome(q, 1100);
        } },
        { name: 'tea', fn(g) { // tools down. The swing stage goes up, the cup comes out. Then it remembers you.
          const up = Math.max(top + 40 * k, fy - 86 * k);
          const q = g.seq(b, 0).to(face('neutral', { lx: 0, ly: -2 }), 200, E.io).set({ h3: 0 }).to({ y: up }, 1300, E.io)
            .to({ sy: 0.9, sx: 1.06, legs: 1, l1: 34, l2: -34 }, 260, E.out).set({ h1: 1 }).to(face('happy', { a1: -34, r1: -2, lx: -1.4, ly: -1.6 }), 260, E.back)
            .to({ a1: -8, r1: -10, rot: 4 }, 320, E.io).wait(420).to({ a1: -34, r1: -2, rot: 0 }, 300, E.io).to({ l1: -20, l2: 20 }, 420, E.io).to({ l1: 26, l2: -26 }, 420, E.io)
            .to({ a1: -8, r1: -10, rot: 4 }, 320, E.io).wait(420).to(face('sleepy', { a1: -34, r1: -2, rot: 0 }), 300, E.io).wait(500)
            .to(face('startled', { ex: 1, lx: look.lx, ly: look.ly, sy: 1.1, sx: 0.93, l1: 0, l2: 0 }), 100, E.out).wait(300).set({ h1: 0, ex: 0 })
            .to(Object.assign({}, face('determined', { lx: 2, ly: 0 }), draft, { h3: 1, sx: 1, sy: 1 }), 200, E.back).to({ y: rideY }, 800, E.in).to({ sy: 0.9, sx: 1.07 }, 80).to(home, 300, E.spring);
          g.seq(plank, 200).to({ y: up }, 1300, E.io).at(q.t - 300 - 800 - 80).to({ y: rideY }, 800, E.in);
          g.call(1900, () => { for (let i = 0; i < 3; i++) { const p = b.tip(1, 8); fx.emit({ k: 'ring', x: p.x, y: p.y, vy: -0.03, life: 900 + i * 300, sz: 2 * k, grow: 1.4, c: C.line, lw: 1.2, fout: 500, fin: i * 200 }); } });
        } },
        { name: 'hoist', fn(g) { // a panel comes down on a wire. It guides it in, lets go, is proud. It was not fixed.
          const py = top + 62 * k, ux = cx - 4 * k;
          const q = off(g.seq(b, 0).to(face('curious', { lx: 2, ly: -2.6 }), 180, E.io), ux, 800);
          g.seq(panel, 300).to({ y: py - 30 * k }, 1300, E.out).to({ y: py }, 700, E.io).wait(900).to({ r: 24, y: py + 8 * k }, 160, E.in).to({ r: 17 }, 200, E.io).to({ r: 22 }, 240, E.io).wait(500).to({ y: -60 * k, r: 20 }, 900, E.in);
          q.to(Object.assign({}, POSE.up, face('determined', { lx: 0, ly: -3 }), { a3: 26, r3: 4, a1: -26, r1: 4, sy: 1.06 }), 300, E.back).to({ r1: 8, r3: 8 }, 260, E.io).to({ r1: 2, r3: 2 }, 260, E.io).to({ r1: 7, r3: 7 }, 400, E.io)
            .at(2300).to(Object.assign({}, POSE.neutral, face('happy', { lx: look.lx, ly: look.ly, sy: 1 }), { a3: 30 }), 260, E.back).wait(560) // ta-da
            .at(3200).to(face('startled', { ex: 1, lx: 0, ly: -3, sy: 0.84, sx: 1.1 }), 100, E.out).wait(700).to(face('flat', { ex: 0, sx: 1, sy: 1, ly: -3 }), 240, E.io).wait(700).to({ ly: 1.5 }, 300, E.io);
          goHome(q, 800);
        } },
        { name: 'climb', fn(g) { // up the scaffolding to square the sign, a look out over the site from the top, and down
          const tx = sx0 + 30 * k, d1 = fy - 28 * k, d2 = fy - 62 * k;
          const q = off(g.seq(b, 0).to(face('determined', { lx: 2, ly: -1.4 }), 180, E.io), tx - 4 * k, 1500);
          [d1, d2].forEach((y) => q.to(Object.assign({}, POSE.squash, { ly: -3 }), 150, E.antic).to(Object.assign({ y: y - 14 * k }, POSE.stretch), 200, E.out).to({ y, sx: 1.07, sy: 0.92 }, 130, E.in).to({ sx: 1, sy: 1 }, 160, E.spring));
          q.to({ a2: 8, r2: 14, ly: -3, lx: 0.6 }, 240, E.back);
          g.call(q.t, () => { knock = -1; });
          q.wait(300).to({ a2: 0, r2: 0 }, 200, E.io).to(face('curious', { lx: -2.4, ly: -0.2, a1: -52, r1: -8, rot: -4 }), 260, E.io).wait(700) // hand to its brow: the whole site, from up here
            .to(face('happy', { lx: look.lx, ly: look.ly, a1: -30, r1: 10, rot: 0 }), 220, E.back).to({ r1: 2 }, 160, E.io).to({ r1: 10 }, 160, E.io).to({ r1: 2 }, 160, E.io) // waves
            .to(Object.assign({ x: tx - 44 * k, y: fy - 74 * k, rot: -18 }, POSE.stretch, face('startled')), 240, E.out).to({ y: fy, rot: 0, sx: 1.14, sy: 0.8 }, 300, E.in).to({ sx: 1, sy: 1 }, 260, E.spring);
          g.call(q.t - 260, () => { for (let i = 0; i < 4; i++) fx.emit({ k: 'puff', x: tx - 44 * k + span(-20, 20) * k, y: fy - 2 * k, vx: span(-0.05, 0.05), vy: -0.02, life: span(400, 800), sz: span(3, 6) * k, c: C.line, a: 0.3, fout: 400 }); });
          goHome(q, 1500);
        } },
        { name: 'plans', fn(g) { // gets the plans out. Turns them round. Turns them over. Looks at the wall. Looks at you.
          const mx = lerp(hx, cx, 0.6), q = off(g.seq(b, 0).to(face('curious', { lx: 0, ly: 1.4 }), 180, E.io), mx, 700).set({ h3: 0 });
          g.seq(sheet, q.t).set({ o: 0, s: 0.3, r: 0, sx: 1 }).to({ o: 1, s: 1 }, 240, E.back).wait(700).to({ sx: -1 }, 300, E.io).wait(600).to({ r: 180 }, 420, E.back).wait(800).to({ r: 360 }, 300, E.io).wait(500).to({ s: 0.3, o: 0 }, 220, E.in);
          q.to(Object.assign({}, face('think', { lx: 0, ly: 1.2 }), { a1: -32, a3: 32, r1: -6, r3: -6 }), 240, E.back).wait(700).to({ rot: 6 }, 300, E.io).wait(600).to(face('think', { rot: -8, ask: 1, lx: 0, ly: 1.2 }), 420, E.io).wait(800)
            .to(face('curious', { rot: 0, ask: 0, lx: 2.2, ly: -1 }), 300, E.io).wait(500) // the wall
            .to(Object.assign({}, POSE.shrug, face('sheepish', { lx: look.lx, ly: look.ly })), 240, E.back).wait(600).set({ h3: 1 }); // you
          goHome(q, 600);
        } },
        { name: 'survey', fn(g) { // up, and along the ceiling track to the card. A plumb line down its edge. A nod: it will stand.
          const up = L.wide ? Math.max(76 * k, L.card.y - 16 * k) : Math.max(80 * k, fy * 0.44), far = L.wide ? L.card.x + L.card.w + 8 * k - 57 * k : W - 66 * k, dx = far - hx;
          const q = g.seq(b, 0).to(face('determined', { lx: 0, ly: -2.6 }), 200, E.io).to({ sy: 0.94, sx: 1.04 }, 140, E.antic).to({ y: up, sy: 1, sx: 1, ly: 2 }, 1200, E.io)
            .to({ lean: dx < 0 ? -7 : 7, lx: dx < 0 ? -2.2 : 2.2, ly: 1.6 }, 220, E.io).par({ lean: dx < 0 ? 5 : -5 }, 360, E.io, 1180).to({ x: far }, 1400, E.io).to({ lean: 0 }, 300, E.spring);
          g.seq(plank, 340).to({ y: up }, 1200, E.io).wait(220).to({ dx }, 1400, E.io);
          q.to(face('think', { lx: 1.4, ly: 2.6, a3: 90, r3: 4, a1: -30 }), 260, E.back);
          const drop = q.t;
          g.seq(bob, drop).set({ o: 1, v: 0 }).to({ v: 1 }, 760, E.fall).wait(1900).to({ v: 0 }, 420, E.in).set({ o: 0 });
          g.seq(cord, drop).set({ o: 1 }).wait(760 + 1900 + 420).set({ o: 0 });
          g.call(drop + 760, () => { bobK = -1; });
          q.wait(760).to({ sy: 0.96 }, 90, E.out).to({ sy: 1 }, 200, E.spring).wait(500).to({ rot: -3 }, 260, E.io).wait(300).to({ rot: 0 }, 220, E.io) // sights down the line
            .to(face('happy', { lx: look.lx, ly: L.wide ? 2.4 : look.ly, sy: 0.93 }), 200, E.io).to({ sy: 1 }, 150, E.io).to({ sy: 0.93 }, 150, E.io).to({ sy: 1 }, 150, E.io) // nods at you
            .wait(260).to(face('neutral', { a3: 30, r3: 0, a1: -18, lx: dx < 0 ? 2.2 : -2.2, ly: 1 }), 260, E.io).to({ lean: dx < 0 ? 6 : -6 }, 200, E.io).to({ x: hx }, 1300, E.io).to({ lean: 0 }, 260, E.spring)
            .to({ y: rideY, ly: 1 }, 900, E.io).to({ sy: 0.92, sx: 1.06 }, 90, E.out).to(home, 300, E.spring);
          g.seq(plank, q.t - 300 - 90 - 900 - 260 - 1300).to({ dx: 0 }, 1300, E.io).wait(260).to({ y: rideY }, 900, E.io);
        } },
        { name: 'dream', fn(g) { // shuts its eyes and there it is: built, lit, open. It reaches out to touch it.
          const q = g.seq(b, 0).to(face('think', { lx: 1.6, ly: -2.2, a3: 30 }), 240, E.io).wait(360)
            .to(face('happy', { lx: 0, ly: -1, sy: 1.04, sx: 0.97 }), 300, E.io).par({ a1: -44, r1: 4 }, 900, E.io, 200).par({ a3: 52, r3: 4 }, 900, E.io, 380).par({ a2: 0, r2: 6 }, 900, E.io, 520).wait(500);
          const on = q.t;
          vis.forEach((v, i) => g.seq(v, on + i * 140).to({ o: i === 0 ? 1 : i < 3 ? (ctx.dark ? 0.8 : 0.5) : 1 }, 800, E.io).at(on + 3700).to({ o: 0 }, 110, E.in));
          g.seq(draw, on + 300).to({ v: 1 }, 1300, E.io).at(on + 3700).to({ v: INK0 }, 140, E.in);
          q.wait(1500).to(face('curious', { lx: 2, ly: -1.6, sy: 1, sx: 1 }), 220, E.io).wait(360).to({ lx: -1, ly: -2.6 }, 260, E.io).wait(360) // opens them. It is still there?
            .to(face('happy', { lx: 2, ly: -0.6, a3: 64, r3: 0, lean: 6 }), 260, E.io).to({ r3: 14, lean: 10 }, 420, E.io) // one careful pencil toward it
            .at(on + 3700).to(face('startled', { ex: 1, lean: 0, sy: 1.1, sx: 0.93, r3: 0, a1: -30, r1: 0, a2: 0, r2: 0 }), 90, E.out).wait(520)
            .to(face('flat', { ex: 0, sx: 1, sy: 1, lx: 2, ly: -1, a3: 30 }), 260, E.io).wait(600)
            .to(Object.assign({}, POSE.shrug, face('sheepish', { lx: look.lx, ly: look.ly })), 240, E.back).wait(600).to(home, 300, E.io);
          g.call(on + 3700, () => { const p = b.tip(3, 24); for (let i = 0; i < 3; i++) fx.emit({ k: 'ring', x: p.x, y: p.y, life: 500 + i * 160, sz: 3 * k, grow: 2.6 + i, c: i ? C.line : C.violet, lw: 1.4, fout: 300 }); });
        } },
      ];
      // Taps: it points up at the sign. Every third tap, a small unofficial addition to the plans.
      const soon = (g) => {
        g.call(260, () => { knock = -1; });
        g.seq(b, 0).to(Object.assign({}, face('happy', { lx: 2, ly: -2.4 }), { a3: 40, r3: 12, sy: 1.06, sx: 0.96 }), 220, E.back).to({ r3: 4 }, 150, E.io).to({ r3: 12 }, 150, E.io).wait(300)
          .to({ lx: look.lx, ly: look.ly, sy: 0.93 }, 200, E.io).to({ sy: 1 }, 160, E.io).wait(300).to(home, 260, E.back);
      };
      const doodle = (g) => {
        const q = off(g.seq(b, 0).to(face('happy', { lx: 2, ly: 0 }), 160, E.io), cx - 56 * k, 600).to(Object.assign({}, draft, { a3: 56, lx: 2, ly: -0.6 }), 200, E.back);
        for (let i = 0; i < 4; i++) q.to({ r3: 5, a3: 60 }, 120, E.io).to({ r3: -2, a3: 52 }, 120, E.io);
        g.seq(draw, q.t - 800).to({ s: 2 }, 800, E.io).wait(1700).to({ s: 1 }, 500, E.io);
        q.to(face('happy', { a3: 30, r3: 0, x: cx - 80 * k, lx: 2, ly: 0, mo: 1 }), 400, E.io).wait(500).to(face('startled', { lx: look.lx, ly: look.ly, sweat: 1 }), 120, E.out).wait(400)
          .to(Object.assign({}, face('sheepish', { lx: 2, ly: 0, x: cx - 56 * k, sweat: 0 }), draft), 300, E.io);
        for (let i = 0; i < 2; i++) q.to({ r3: 6 }, 110, E.io).to({ r3: -3 }, 110, E.io);
        g.call(q.t - 300, () => crumbs(5));
        goHome(q.to({ a3: 30, r3: 0 }, 160), 600);
      };
      const ink = draw.el.querySelector('[data-ink]'), dood = draw.el.querySelector('[data-doodle]');
      let vi = -1, vd = -1, now = 0, want = null, tip = -1e9, tipI = 0, hopK = -1e9;
      const live = () => now > T.rest;
      const relay = P.taps(ctx, [
        { r: 30 * k, at: () => (live() ? { x: sign.p.x, y: sign.p.y + 20 * k } : null), fn() { want = 'soon'; relay(b); } },
        { r: 44 * k, at: () => (live() ? { x: cx, y: top + 52 * k } : null), fn() { want = 'doodle'; relay(b); } },
        { r: 20 * k, at: () => (live() ? { x: sx0 - 4 * k, y: fy - 8 * k } : null), fn() { hopK = now; } },
      ].concat(cones.map((c, i) => ({ r: 22 * k, at: () => (live() ? { x: c.p.x, y: c.p.y - 10 * k } : null), fn() { tip = now; tipI = i; } }))));
      return {
        pool, extra: [{ name: 'soon', fn: soon }, { name: 'doodle', fn: doodle }],
        frame(t) {
          now = t;
          { const u = (t - tip) / 900; if (u > 0 && u < 1) cones[tipI].p.r = sin(u * Math.PI * 4) * 16 * (1 - u) * (1 - u); } // a tapped cone rocks and settles
          { const u = (t - hopK) / 520; if (u > 0 && u < 1) { bucket.p.y = fy - sin(u * Math.PI) * 9 * k * (1 - u * 0.5); bucket.p.r = sin(u * Math.PI * 2) * 9; } } // a tapped bucket hops
          if (fest.p.o > 0.01) for (let i = 0; i < NB; i++) fest.attr(`[data-b="${i}"]`, 'opacity', (0.55 + 0.45 * sin(t / 180 + i * 2.1)).toFixed(2));
          if (bobK === -1) bobK = t;
          if (bob.p.o > 0.01) {
            const p = b.tip(3, 2), len = bob.p.v * (fy - 14 * k - p.y), age = t - bobK, a = (bob.p.v > 0.98 ? sin(age / 260) * 7 * Math.exp(-age / 900) : sin(t / 200) * 3) * RAD;
            bob.p.x = p.x + sin(a) * len; bob.p.y = p.y + cos(a) * len; bob.p.r = -a / RAD;
            cord.attr('path', 'd', `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${bob.p.x.toFixed(1)} ${bob.p.y.toFixed(1)}`);
          }
          const v = Math.round((1 - draw.p.v) * 1000) / 10; if (v !== vi) { vi = v; ink.setAttribute('stroke-dashoffset', v); }
          const d = Math.round(Math.max(0, Math.min(1, draw.p.s - 1)) * 20) / 20; draw.p.s = 1; if (d !== vd) { vd = d; dood.setAttribute('opacity', d); } // s carries the doodle; the drawing itself never scales
          if (knock === -1) knock = t;
          const age = t - knock;
          sign.p.r = sin(age / SWING.period) * Math.max(SWING.settle, SWING.amp * Math.exp(-age / SWING.decay));
          plank.p.r = sin(t / 900) * 0.5; plank.p.x = hx + plank.p.dx + sin(t / 900) * 1.2 * k;
          if (Math.abs(b.p.y - plank.p.y) < 2 * k && Math.abs(b.p.x - hx - plank.p.dx) < 12 * k) b.p.x += sin(t / 900) * 1.2 * k; // riding it
          if (sheet.p.o > 0.01) { const p = b.at(48, 20); sheet.p.x = p.x; sheet.p.y = p.y + 14 * k; }
          const py = panel.p.y;
          panelWire.attr('path', 'd', py > -40 * k ? `M${cx.toFixed(1)} -4L${(panel.p.x - sin(panel.p.r * 0.0175) * 22 * k).toFixed(1)} ${(py - 22 * k).toFixed(1)}` : 'M0 0');
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'doodle' : 'soon'; },
      };
    },
  });
})(ErrorStage);
