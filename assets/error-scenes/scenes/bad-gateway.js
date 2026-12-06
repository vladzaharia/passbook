/* 502 bad-gateway: "Crossed wires". A tin-can line runs down the whole page: in at the top corner, through two
 * cardboard stand-ins, to the can in the Buddy's hand. What goes in at the top is three neat dots. What comes out at
 * the bottom is not. All three states are on the line at once, so the page reads without the card. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp } = S;
  const sin = Math.sin, cos = Math.cos, max = Math.max, min = Math.min, abs = Math.abs, PI = Math.PI;

  // ---- beats (ms from mount), durations, pool: tune here
  const T = { enter: 100, send: 400, r2: 1200, r1: 2000, arrive: 2800, what: 3200, shake: 3450, peer: 4100, zap: 4400, see: 4720, shrug: 5020, rest: 5950 };
  const D = { walk: 900, hop: 640 };
  const GAP = [2600, 5200];
  const SEG = 800, SEG_REST = 1700;                 // ms a message spends on each leg: during the story, and after it
  const GLYPHS = '#%&?@*', BURST = 8, HEAP = 10, CAP = 40; // first arrival; glyphs left lying; particles alive at once
  const LINE = { sag: 0.07, slack: 1.05, hum: 1.1, lean: 16 }; // of a leg's length; rest length of the last leg; px·k; deg
  const R2 = { s: 0.72, up: 96 }, R1 = { s: 0.85 }; // the stand-ins: scale, and how high the top one stands
  const PILL = [
    '<rect class="o" x=".75" y=".75" width="26.5" height="12.5" rx="6.25"/><circle class="f1 n" cx="8" cy="7" r="2.4"/><circle class="f2 n" cx="14" cy="7" r="2.4"/><circle class="f3 n" cx="20" cy="7" r="2.4"/>',
    '<path class="o" d="M7 .75h13.5q7 1 6.5 6.5q-.5 5.5-7 6H6.5Q.5 12.5.75 7Q1 1.5 7 .75Z"/><circle class="f1 n" cx="8" cy="5.6" r="2.4"/><path class="s2 fat" d="M12 4.8l4 4.4M16 4.8l-4 4.4"/><rect class="f3 n" x="18.4" y="5.8" width="4.2" height="4.2" transform="rotate(24 20.5 7.9)"/>',
    `<path class="o dash" d="M5 1.5l8 1.2l9-1.9l5 4.2l-2.2 3.4l1.4 3.6l-8 1.2l-8-1.4l-7 .6L.9 8l2-2.6Z"/>${P.txt(14, 9.7, '#?%', 7.4)}`,
    `<rect class="o" x=".75" y=".75" width="26.5" height="12.5" rx="6.25"/>${P.txt(14, 10.2, '?', 9)}`,
  ];

  S.scene('bad-gateway', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, x1 = W, fw = x1 - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const sx0 = x1 - 84 * k, hx = x0 + max(54 * k, 0.19 * fw), pk = max(k, 1.45), ck = k * 0.8, CL = 15 * ck;
      const r2 = { x: sx0 + 42 * k, y: fy - R2.up * k }, r1 = { x: min(max(x0 + 0.56 * fw, hx + 110 * k), sx0 - 34 * k), y: fy };
      const SRC = { x: x1 - 22 * k, y: -14 };
      const backX = (d) => max(x0 + 38 * k, hx - d * k);
      const startX = x0 - 60 * k;

      // ---- the world: other people's lines crossing overhead, a scaffold tower, two stand-ins, four cans, one string
      ctx.bg(P.floor(fy));
      const farD = (s, dy) => `M${s[0].x} ${s[0].y.toFixed(0)}Q${s[1].x} ${(s[1].y + (dy || 0)).toFixed(1)} ${s[2].x} ${s[2].y.toFixed(0)}`;
      const FAR = [[0.12, 0.46, 30], [0.52, 0.08, 36], [0.3, 0.26, 44]].map((f) => { // other people's lines. Theirs work.
        const s = [{ x: -10, y: fy * f[0] }, { x: W / 2, y: fy * (f[0] + f[1]) / 2 + f[2] * k }, { x: W + 10, y: fy * f[1] }];
        const y0 = Math.floor(min(s[0].y, s[1].y, s[2].y) - 6), fh = Math.ceil(max(s[0].y, s[1].y, s[2].y) + 14 * k + 6 - y0); // a layer no taller than the wire: three page-high layers cost frames
        return { s, y0, sw: 0, p: ctx.add({ html: `<svg viewBox="0 ${y0} ${W} ${fh}"><path class="thin dim" d="${farD(s)}"/></svg>`, w: W, h: fh, ox: 0, oy: 0 }, { z: 1, o: 0.7, y: y0 }),
          blip: ctx.add(P.mk(max(k, 1.45) * 0.55, 28, 14, 14, 7, PILL[0]), { z: 1, o: 0 }) };
      });
      const noise = ctx.add({ html: '', w: W, h: L.H + 12 }, { z: 8, o: 0, y: -6, css: `background:repeating-linear-gradient(0deg,${C.line} 0 1.5px,transparent 1.5px 5px)` }); // a bad line, page wide
      const NZ = ctx.dark ? 0.38 : 0.34;
      const flick = (on, at, a) => on.seq(noise, at).to({ o: NZ * (a || 1) }, 40, E.out).to({ o: NZ * 0.2 }, 60, E.io).to({ o: NZ * 0.7 * (a || 1) }, 50, E.out).to({ o: 0 }, 280, E.out);
      ctx.add(P.scaffold(k, 60, R2.up + 6), { x: sx0, y: fy, z: 2 });
      const r2p = ctx.add(P.cutout(k), { x: r2.x, y: r2.y, z: 3, pose: { s: R2.s } });
      const r1p = ctx.add(P.cutout(k), { x: r1.x, y: r1.y, z: 3, pose: { s: R1.s } });
      const line = ctx.add(P.wire(W, L.H, '', 3), { z: 4, pose: { v: 1, hum: 0 } }); // v: traffic on (1) or off (0); hum: extra shake
      const cans = [0, 1, 2, 3].map(() => ctx.add(P.can(ck, false), { z: 4 }));
      const down = ctx.add(P.can(ck, false), { z: 4, o: 0 }), DOWN = { x: hx + 38 * k, y: fy - 7 * ck }; // the Buddy's can, when it has put it down
      const pks = [0, 1, 2].map((i) => ctx.add(P.mk(pk, 28, 14, 14, 7, PILL[i]), { z: 6, o: 0 }));
      // One message the gags drive by hand. v: where it is on the line (0 top .. 3 the Buddy's can); dir -1: a question going up;
      // hold 0: on the line, 1: in the Buddy's middle hand, 2: free (x, y).
      const msg = ctx.add(P.mk(pk, 28, 14, 14, 7, PILL.map((h, i) => `<g data-s="${i}" opacity="0">${h}</g>`).join('')), { z: 6, o: 0, pose: { v: 0, dir: 1, hold: 0 } });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0, x: startX, y: fy, h3: 1, a3: 24, zip: 0, zu: 0, zw: 0 } }); // zip: on somebody else's line, at zu along it, zw: its weight on it
      b.hold(3, P.held.can).hold(2, P.held.can).hold(1, P.held.can); // the can changes hands in 'aerial' and 'wall'
      const fx = ctx.fx(7, CAP);
      const listen = { a3: 8, r3: -8, rot: 5, a1: -26 };
      const home = Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, a1: -18, r1: 0, a2: 0, r2: 0, a3: 24, r3: 0, fan: 0, ask: 0, ex: 0, sweat: 0, h3: 1, h2: 0, h1: 0, l1: 0, l2: 0, o: 1, zip: 0, zw: 0 }, face('think'), look);
      const L3 = (Math.hypot(r1.x - 16 * k - CL - (hx + 28 * k), 38 * k) + 4 * k) * LINE.slack;

      let heap = 0, lastN = -1, mst = -1, segs = null;
      const arm = () => (b.p.h1 > 0.5 ? 1 : b.p.h2 > 0.5 ? 2 : 3), held = () => b.p.h1 > 0.5 || b.p.h2 > 0.5 || b.p.h3 > 0.5, ear = () => (held() ? b.tip(arm(), 5) : DOWN);
      // n glyphs out of the can. The first few stay where they land.
      const spill = (n, kick) => {
        const p = ear();
        for (let i = 0; i < n; i++) {
          const keep = heap < HEAP; if (keep) heap++;
          fx.emit({ k: 'glyph', ch: GLYPHS[(rng() * GLYPHS.length) | 0], wt: 700, x: p.x, y: p.y, vx: span(-0.09, 0.15) * kick, vy: span(-0.34, -0.1) * kick, g: 0.0011, r: span(0, 360), vr: span(-0.5, 0.5),
            sz: span(11, 15) * pk / 1.45, c: [C.teal, C.violet, C.gold, C.muted][(rng() * 4) | 0], fl: fy + span(3, 15) * k, lie: span(-20, 20), life: keep ? 1e9 : span(1500, 2600), keep, fout: 400 });
        }
      };
      const scoop = (all) => { fx.clear((p) => p.rest && (all || rng() < 0.45)); heap = fx.P.filter((p) => p.keep).length; };
      const puff = (x, n, w) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-w, w), y: fy - span(0, 5) * k, vx: span(-0.05, 0.05), vy: span(-0.04, -0.01), life: span(500, 900), sz: span(4, 7) * k, c: C.line, a: 0.3, fout: 400 }); };
      const sparks = (p, n) => { for (let i = 0; i < n; i++) { const a = span(0, 6.28), v = span(0.12, 0.3); fx.emit({ k: 'spark', x: p.x, y: p.y, vx: cos(a) * v, vy: sin(a) * v, drag: 0.004, life: span(260, 460), sz: 1.4 * k, c: i % 2 ? C.gold : C.rose, fout: 200 }); } };

      // ---- the story: in with the can, ear to it, here it comes... and that is not a message
      tl.seq(b, T.enter).set(Object.assign({ x: startX, y: fy, o: 1, h3: 1, a3: 24 }, face('happy'), { lx: 2, ly: -1 }))
        .to({ x: hx }, 800, E.io).to(Object.assign({}, listen, face('happy', { lx: 2.4, ly: -2.6 })), 260, E.back)
        .at(T.r2).to({ sy: 1.05, sx: 0.97, lx: 2.6, ly: -1.6 }, 160, E.out).to({ sy: 1, sx: 1 }, 200, E.io) // it is on its way
        .at(T.r1).to({ sy: 1.07, sx: 0.96, lx: 2.6, ly: -0.2 }, 160, E.out).to({ sy: 1, sx: 1, a1: -34 }, 200, E.io)
        .at(T.arrive).par({ a3: 36, r3: 9 }, 160, E.back, 30).par({ a1: -40 }, 200, E.back, 80).to(Object.assign({}, face('startled', { ex: 1, lx: 2, ly: -1.4 }), { x: hx - 7 * k, rot: -9, sx: 0.92, sy: 1.1 }), 110, E.out)
        .to({ sx: 1.04, sy: 0.96, rot: -3 }, 220, E.io)
        .at(T.what).to(Object.assign({}, face('think', { lx: 1.7, ly: -2.6 }), { ex: 0, ask: 1, x: hx, rot: 3, a3: 13, r3: -5, a1: -18, sx: 1, sy: 1 }), 220, E.io);
      flick(tl, T.arrive); flick(tl, T.zap, 0.7);
      const sh = tl.seq(b, T.shake);
      for (let i = 0; i < 3; i++) { sh.to({ a3: 26, r3: 5 }, 90, E.io).to({ a3: 8, r3: -6 }, 100, E.io); tl.call(T.shake + i * 190 + 90, () => spill(2, 0.8)); } // shakes it. More falls out.
      sh.at(T.peer).to(Object.assign({}, face('curious', { lx: 1.2, ly: -3, es: 1.15 }), { ask: 0, a3: 5, r3: -15, rot: 6 }), 240, E.back) // an eye to the can
        .at(T.zap).to(Object.assign({}, face('wince'), { sy: 0.9, sx: 1.06, rot: -4, a3: 22, r3: -4 }), 90, E.out).wait(200) // and gets the next one in it
        .at(T.see).to(Object.assign({}, face('startled', { lx: look.lx, ly: look.ly }), { sx: 0.95, sy: 1.07, rot: 0 }), 110, E.out).wait(180)
        .at(T.shrug).to(Object.assign({}, POSE.shrug, face('sheepish', look), { sx: 1, sy: 1.04, a3: 46, r3: 0 }), 240, E.back).wait(380).to(home, 300, E.io);

      const walk = (q, x, ms, more) => q.to(Object.assign({ x, rot: 0, sx: 1, sy: 1 }, more), ms || D.walk, E.io);
      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, a1: -18, a2: 0, a3: 24, r1: 0, r2: 0, r3: 0, ask: 0, ex: 0, sweat: 0 }, face('neutral')), ms || D.walk, E.io).to(home, 260, E.back);
      const hops = (q, ys) => ys.forEach((y) => q.to(Object.assign({}, POSE.squash, { ly: -3 }), 150, E.antic).to(Object.assign({ y: y - 14 * k }, POSE.stretch), 200, E.out).to({ y, sx: 1.07, sy: 0.92 }, 130, E.in).to({ sx: 1, sy: 1 }, 160, E.spring));
      const pool = [
        { name: 'shout', fn(g) { // asks up the line for that again. The question goes up clean. The answer does not come back clean.
          g.seq(line, 0).to({ v: 0 }, 250).at(5700).to({ v: 1 }, 300);
          const q = g.seq(b, 150).to(Object.assign({}, POSE.stretch, face('determined', { lx: 2.2, ly: -2 }), { a3: 6, r3: -12, rot: 4 }), 260, E.antic)
            .to(Object.assign({}, POSE.squash, { mo: 1, rot: 9, a1: -40 }), 140, E.out).wait(360).to({ sx: 1, sy: 1, mo: 0, rot: 4, a1: -18 }, 220, E.io);
          g.seq(msg, 560).set({ o: 1, hold: 0, dir: -1, v: 2.96, s: 1, r: 0 }).to({ v: 2 }, 500, E.io).to({ v: 1 }, 500, E.io).to({ v: 0.02 }, 500, E.io).set({ o: 0 })
            .at(2500).set({ o: 1, dir: 1, v: 0.02 }).to({ v: 1 }, 700, E.io).to({ v: 2 }, 700, E.io).to({ v: 2.97 }, 700, E.in).set({ o: 0 });
          flick(g, 4600);
          q.to(Object.assign({}, listen, face('happy', { lx: 2.4, ly: -2.2 })), 240, E.back);
          for (let i = 0; i < 3; i++) q.to({ sy: 1.05, sx: 0.97 }, 170, E.io).to({ sy: 0.97, sx: 1.02 }, 170, E.io); // on its toes
          q.at(2500).to({ sx: 1, sy: 1, lx: 2.6, ly: -3 }, 200, E.io).to({ ly: -0.6 }, 1200, E.io)
            .at(3950).to(face('curious', { lx: 2.6, ly: -0.2, rot: 2 }), 200, E.io) // it can see what is coming
            .at(4600).to(Object.assign({}, face('startled', { ex: 1 }), { rot: -8, a3: 34, r3: 8, sx: 0.93, sy: 1.1 }), 100, E.out);
          g.call(4600, () => spill(7, 1.3));
          q.wait(400).to(Object.assign({}, face('flat', { lx: 2, ly: 1.8 }), POSE.squash, { ex: 0, rot: 0, a3: 30, r3: 0 }), 300, E.io).wait(520) // watches it land
            .to({ lx: look.lx, ly: look.ly, sx: 1, sy: 1 }, 260, E.io).wait(320).to(home, 300, E.io);
        } },
        { name: 'inspect', fn(g) { // follows the string to the first relay. Knocks. Looks underneath. It is cardboard.
          const ix = r1.x - 62 * k, q = walk(g.seq(b, 0).to(face('curious', { lx: 2.4, ly: -0.6 }), 180, E.io), ix, 1000).to({ a3: 34, r3: 2, rot: 4, lx: 2.6, ly: -0.4 }, 200, E.back);
          const kn = q.t;
          for (let i = 0; i < 2; i++) { q.to({ r3: 9 }, 80, E.out).to({ r3: 2 }, 120, E.io); g.seq(r1p, kn + i * 200 + 70).to({ r: 5 }, 90, E.out).to({ r: -3 }, 140, E.io).to({ r: 0 }, 160, E.io); }
          q.wait(350).to(face('think', { lx: 2.6, ly: -0.4, rot: -6, ask: 1 }), 240, E.io).wait(520)
            .to(Object.assign({}, face('determined', { lx: 2.4, ly: 1 }), { ask: 0, rot: 0, a2: 36, r2: 4, a3: 52 }), 220, E.io); // takes hold of it
          g.seq(r1p, q.t).to({ y: fy - 18 * k, r: 9 }, 300, E.back).wait(940).to({ y: fy, r: 0 }, 240, E.in).to({ sy: R1.s * 0.9 / R1.s, sx: 1.06 }, 70).to({ sy: 1, sx: 1 }, 220, E.spring);
          q.to(Object.assign({}, POSE.squash, { ly: 2.6, lx: 2.6, rot: 8, sy: 0.82 }), 300, E.io).wait(700) // and looks underneath
            .to(Object.assign({}, face('flat', { lx: 2.4, ly: 0 }), { sx: 1, sy: 1, rot: 0, a2: 0, r2: 0, a3: 24 }), 300, E.io).wait(320)
            .to(Object.assign({}, POSE.shrug, face('sheepish', { lx: look.lx * 1.3, ly: look.ly }), { a3: 44 }), 240, E.back).wait(620);
          goHome(q, 1000);
        } },
        { name: 'refill', fn(g) { // scoops the whole heap back into the can, gives it a hopeful shake, and listens. All of it comes back out.
          g.seq(line, 0).to({ v: 0 }, 250).at(3700).to({ v: 1 }, 300);
          const q = g.seq(b, 0).to(face('determined', { lx: 1.6, ly: 2.6 }), 200, E.io).to({ x: backX(14) }, 400, E.io)
            .to(Object.assign({}, POSE.squash, { a3: 76, r3: 4, rot: 10, sy: 0.84 }), 260, E.io); // down to the floor with the can
          for (let i = 0; i < 3; i++) { q.to({ a3: 64, r3: 10 }, 150, E.io).to({ a3: 80, r3: 2 }, 150, E.io); g.call(q.t - 150, () => scoop(i === 2)); }
          q.to(Object.assign({}, POSE.stretch, face('happy', { lx: 2, ly: -2 }), { a3: 16, r3: 0, rot: 0 }), 260, E.back);
          for (let i = 0; i < 3; i++) q.to({ a3: 26, r3: 4 }, 90, E.io).to({ a3: 10, r3: -4 }, 90, E.io); // a hopeful shake
          q.to(Object.assign({ sx: 1, sy: 1 }, listen, face('happy', { lx: 2.4, ly: -2.4, eo: 0.2 })), 240, E.back).wait(700); // eyes shut, listening
          g.call(q.t, () => spill(12, 1.5)); flick(g, q.t);
          q.to(Object.assign({}, face('startled', { ex: 1, lx: 2, ly: -1 }), { x: backX(32), rot: -14, a3: 44, r3: 10, sx: 0.9, sy: 1.12 }), 140, E.out)
            .to({ rot: 0, sx: 1.1, sy: 0.88 }, 160, E.in).to({ sx: 1, sy: 1 }, 220, E.spring).wait(300)
            .to(face('flat', { ex: 0, lx: 2, ly: 2.2, a3: 30 }), 260, E.io).wait(620).to({ lx: look.lx, ly: look.ly }, 240, E.io).wait(320);
          goHome(q, 500);
        } },
        { name: 'aerial', fn(g) { // perhaps the reception is better higher up. Can on its tallest pass, the other two out like an aerial, turning slowly for a signal.
          const q = g.seq(b, 0).to(face('think', { lx: 1.8, ly: -2.4, a3: 14, r3: -4 }), 240, E.io).wait(420)
            .to(face('happy', { ex: 1, sy: 1.08, sx: 0.95, lx: 1.8, ly: -2.4 }), 140, E.out).wait(280)
            .to({ a3: 6, r3: -4, a2: 4, ex: 0, sx: 1, sy: 1 }, 200, E.io).set({ h3: 0, h2: 1 }) // hands it across
            .to(Object.assign({}, face('determined', { lx: 0, ly: -3 }), { a1: -64, a3: 64, r1: 4, r3: 4, a2: 0, r2: 18, sy: 1.08, sx: 0.95 }), 300, E.back).wait(300);
          [-10, 9, -5].forEach((r) => q.to({ rot: r, lx: r / 4 }, 520, E.io).wait(280));
          q.to(face('happy', { rot: -5, lx: 0, ly: -3, eo: 0.2 }), 200, E.io).wait(520); // there. That is the spot
          g.call(q.t, () => spill(6, 0.7));
          q.to(face('flat', { rot: 0, lx: 0, ly: 2.4 }), 200, E.io).wait(900) // it rains past its eyes
            .to({ lx: look.lx, ly: look.ly }, 240, E.io).wait(400)
            .to({ a3: 6, r3: -4, a1: -18, r1: 0, r2: 0, a2: 4, sx: 1, sy: 1 }, 240, E.io).set({ h2: 0, h3: 1 }).to(home, 320, E.back);
        } },
        { name: 'tug', fn(g) { // wanders off with the can. The string runs out before the Buddy does.
          const tx = backX(46), lx = r1.x - 84 * k;
          g.seq(line, 900).to({ v: 0 }, 200).at(4700).to({ v: 1 }, 300);
          const q = g.seq(b, 0).to(face('neutral', { lx: -2.4, ly: 0 }), 180, E.io).to({ x: lerp(hx, tx, 0.5), a3: 50, r3: 6 }, 500, E.io)
            .to(Object.assign({ x: tx, rot: -9, a3: 62, r3: 12 }, face('determined', { lx: -2.6, ly: 0 })), 660, E.io); // leans into it
          g.seq(r1p, 500).to({ r: -14 }, 500, E.io).to({ r: -24 }, 320, E.io).to({ r: -86 }, 260, E.in).to({ r: -80 }, 90, E.out).to({ r: -86 }, 110, E.in)
            .at(3500).to({ r: 7 }, 420, E.back).to({ r: -3 }, 200, E.io).to({ r: 0 }, 180, E.io);
          g.call(1580, () => puff(r1.x - 30 * k, 5, 18 * k));
          q.at(1560).to({ rot: -20, a3: 30, r3: 0, sx: 1.06, sy: 0.94 }, 120, E.out).to({ rot: 0, sx: 1, sy: 1 }, 260, E.spring) // nothing to pull against
            .to(face('curious', { lx: 2.6, ly: 0.6 }), 260, E.io).wait(200)
            .to(Object.assign({}, face('startled', { ex: 1, sweat: 1, lx: 2.6, ly: 0.8 }), POSE.stretch), 110, E.out).wait(420);
          walk(q, lx, 700, face('sheepish', { ex: 0, lx: 2.4, ly: 1.2 })).to({ a2: 44, r2: 8, a3: 60, rot: 8, sy: 0.9, sx: 1.05 }, 240, E.io)
            .at(3500).to({ a2: 24, r2: 10, a3: 40, rot: -2, sy: 1.05, sx: 0.97 }, 420, E.back).to({ rot: 0, sx: 1, sy: 1, r2: 4 }, 200, E.io).wait(200) // heave
            .to({ a2: 30, r2: 8, sweat: 0 }, 140, E.io).to({ r2: 3 }, 120, E.io).to({ r2: 8 }, 120, E.io).to({ r2: 3 }, 120, E.io) // there, there
            .to(Object.assign({}, face('sheepish', { lx: look.lx * 1.3, ly: look.ly }), { a2: 0, r2: 0, a3: 24 }), 260, E.io).wait(420);
          goHome(q, 1000);
        } },
        { name: 'courier', fn(g) { // goes upstream to fetch one by hand: catches it clean at the top, carries it all the way back, presents it. It did not travel well.
          const cx = sx0 + 2 * k, decks = [28, 62, R2.up].map((d) => fy - d * k), jx = sx0 - 30 * k;
          g.seq(line, 500).to({ v: 0 }, 300);
          const q = walk(g.seq(b, 0).to(face('determined', { lx: 2.4, ly: -1.8 }), 180, E.io), cx, 1500);
          hops(q, decks);
          g.seq(r2p, q.t - 200).to({ r: 7 }, 240, E.back); // budges the stand-in over
          q.to(Object.assign({}, face('curious', { lx: 2.4, ly: -3 }), { a2: 24, r2: 4, a3: 62, a1: -30 }), 260, E.io).wait(500);
          const grab = q.t + 160;
          g.seq(msg, grab - 820).set({ o: 1, hold: 0, dir: 1, v: 0.02, s: 1, r: 0 }).to({ v: 0.9 }, 820, E.out).set({ hold: 1 }).to({ s: 1.25 }, 90, E.out).to({ s: 1 }, 200, E.spring);
          q.to({ a2: 40, r2: 15, sy: 1.08, sx: 0.95 }, 160, E.back) // got it
            .to(Object.assign({}, face('happy', { ex: 1, lx: 1.6, ly: -3 }), { a2: 20, r2: 8, sx: 1, sy: 1 }), 220, E.spring).wait(520).set({ ex: 0 });
          g.seq(r2p, q.t).to({ r: 0 }, 300, E.io);
          q.to(Object.assign({ x: jx, y: fy - (R2.up + 16) * k, rot: -14, a3: 30 }, POSE.stretch, face('happy', { lx: -2, ly: 1 })), 260, E.out).to({ y: fy, rot: 0, sx: 1.14, sy: 0.8 }, 360, E.in).to({ sx: 1, sy: 1 }, 260, E.spring);
          g.call(q.t - 260, () => puff(jx, 4, 20 * k));
          walk(q, hx, 1500, Object.assign({ a2: 0, r2: 10, a3: 30 }, face('happy', { lx: look.lx, ly: look.ly })))
            .to({ a2: L.wide ? -30 : 0, r2: 15, rot: L.wide ? -5 : 0, sy: 1.07, sx: 0.96, joy: 1 }, 260, E.back).wait(640); // for you
          const pop = q.t;
          g.seq(msg, pop).to({ s: 1.4 }, 90, E.out).set({ v: 2.5 }).to({ s: 1 }, 220, E.spring).wait(1350).set({ o: 0 });
          g.call(pop + 90, () => sparks(b.tip(2, 8), 6));
          g.call(pop + 1660, () => { const p = b.tip(2, 8); for (let i = 0; i < 5; i++) fx.emit({ k: 'glyph', ch: GLYPHS[i], wt: 700, x: p.x + span(-10, 10) * k, y: p.y, vx: span(-0.08, 0.08), vy: span(-0.12, 0), g: 0.0011, r: span(0, 360), vr: span(-0.4, 0.4), sz: 13 * pk / 1.45, c: C.muted, fl: fy + span(3, 14) * k, life: span(1400, 2200), fout: 400 }); });
          q.wait(200).to(Object.assign({}, face('curious', { lx: L.wide ? -1.6 : 0, ly: -3 }), { joy: 0, sx: 1, sy: 1 }), 260, E.io).wait(420)
            .to(face('flat', { lx: L.wide ? -1.6 : 0, ly: -3 }), 200, E.io).wait(560)
            .to(Object.assign({}, face('sheepish', look), { a2: 0, r2: 0, rot: 0 }), 300, E.io).wait(300);
          g.seq(line, q.t - 200).to({ v: 1 }, 300);
          q.to(home, 300, E.io);
        } },
        { name: 'zip', fn(g) { // follows the string up and off the top of the page to see where it comes from. Comes back down somebody else's line.
          const cx = sx0 + 2 * k, decks = [28, 62, R2.up].map((d) => fy - d * k), F = FAR[1], uOf = (x) => (x + 10) / (W + 20), dropX = hx + 8 * k;
          const yRel = on([F.s[0], { x: F.s[1].x, y: F.s[1].y + 14 * k }, F.s[2]], uOf(dropX)).y + 73 * k;
          const q = g.seq(b, 0).to(face('think', { lx: 2.4, ly: -2.6 }), 220, E.io).wait(300)
            .to(Object.assign({}, POSE.squash, { a3: 76, r3: 4, rot: 8, ly: 2 }), 240, E.io).set({ h3: 0 }) // sets the can down
            .to(Object.assign({ sx: 1, sy: 1, rot: 0, a3: 24, r3: 0 }, face('determined', { lx: 2.4, ly: -1.8 })), 200, E.back);
          walk(q, cx, 1200);
          hops(q, decks);
          g.seq(r2p, q.t - 200).to({ r: 7 }, 240, E.back).wait(1500).to({ r: 0 }, 300, E.io);
          const tx = lerp(cx, SRC.x, 0.7), ty = -14 * k;
          q.to({ a1: -8, r1: 10, ly: -3, lx: 0.8 }, 180, E.back);
          g.seq(line, q.t).to({ hum: 0.7 }, 200, E.io).wait(900).to({ hum: 0 }, 500, E.out);
          for (let i = 1; i <= 4; i++) { const u = i / 4, o = i % 2; q.to({ x: lerp(cx, tx, u), y: lerp(decks[2], ty, u), a1: o ? -22 : -6, r1: o ? 0 : 12, a3: o ? 6 : 22, r3: o ? 12 : 0, rot: o ? 5 : -5, l1: o ? 16 : -10, l2: o ? -10 : 16 }, 300, E.io); } // hand over hand
          q.wait(600).set(Object.assign({ zip: 1, zu: 1.12, rot: 0, a2: 0, r2: 10, a1: -34, r1: 0, a3: 34, r3: 0, l1: 26, l2: 14 }, face('happy', { lx: -2.4, ly: 1.2, mo: 1 })))
            .par({ zw: 1 }, 420, E.spring, 300).par({ l1: 36, l2: 26 }, 600, E.io, 500).par({ a1: -46, a3: 46 }, 600, E.io, 400)
            .to({ zu: uOf(dropX) }, 1700, E.in) // gathers speed
            .set({ zip: 0, x: dropX, y: yRel }).par({ zw: 0 }, 500, E.spring, 0)
            .to(Object.assign({}, face('startled', { ex: 1, lx: 0, ly: 2.4 }), { x: dropX - 8 * k, y: yRel + 6 * k, rot: -10, r2: 0, l1: 0, l2: 0, sy: 1.08, sx: 0.94 }), 130, E.out)
            .to({ y: fy, x: hx - 4 * k, rot: 0, sx: 1.16, sy: 0.78, a1: -18, a3: 24 }, 360, E.in).to({ sx: 1, sy: 1, x: hx, ex: 0 }, 300, E.spring);
          g.call(q.t - 300, () => puff(hx, 5, 22 * k));
          q.to(face('happy', { lx: 1, ly: -3 }), 220, E.io).wait(520) // looks back up at it
            .to(Object.assign({}, POSE.squash, face('neutral', { lx: 2, ly: 2 }), { a3: 76, r3: 4, rot: 8 }), 240, E.io).set({ h3: 1 })
            .to(home, 320, E.back);
        } },
        { name: 'wall', fn(g) { // is it you? The can to the card, like a glass to a wall. A knock. It is not you.
          const wide = L.wide, wx = wide ? L.card.x + L.card.w + 60 * k : hx, at = { lx: wide ? -2.6 : -0.6, ly: wide ? -0.6 : 2.8 };
          const q = g.seq(b, 0).to(face('think', Object.assign({ rot: -4 }, at)), 260, E.io).wait(460) // looks at the card. Hm.
            .par({ a1: 0, r1: 0 }, 200, E.io, 60).to({ a3: 0, r3: 0, rot: 0 }, 260, E.io).set({ h3: 0, h1: 1 }) // passes the can across
            .par({ a3: 24 }, 300, E.io, 80).to(Object.assign({ x: wx }, face('curious', at)), 420, E.io)
            .to(wide ? { a1: -62, r1: 0, rot: -6 } : { a1: -152, r1: 0, rot: -8, sy: 0.88, sx: 1.05 }, 300, E.back) // can to the card
            .to({ eo: 0.2 }, 220, E.io).wait(900); // eyes shut
          const kn = q.t + 200;
          q.to(Object.assign({ eo: 1 }, wide ? { a2: -50, r2: 12 } : {}), 200, E.back);
          for (let i = 0; i < 3; i++) {
            q.to(wide ? { r2: 23 } : { r1: 9 }, 80, E.out).to(wide ? { r2: 12 } : { r1: 0 }, 120, E.io);
            g.call(kn + i * 200 + 80, () => { const p = b.tip(wide ? 2 : 1, wide ? 0 : 13); fx.emit({ k: 'ring', x: p.x, y: p.y, life: 380, sz: 2 * k, grow: 2.2, c: C.line, lw: 1.2, fout: 220 }); });
          }
          q.to({ eo: 0.2, a2: 0, r2: 0 }, 240, E.io).wait(800) // and listens again
            .to(face('flat', at), 220, E.io).wait(360)
            .to(Object.assign({}, face('sheepish', look), { rot: 0, sx: 1, sy: 1, a3: 46, r3: 0 }), 260, E.back).wait(620); // not you, then
          g.call(q.t, () => spill(6, 1.2)); flick(g, q.t, 0.7);
          q.to(Object.assign({}, face('startled', { ex: 1 }), { rot: 8, sx: 0.93, sy: 1.1, a1: wide ? -44 : -120, r1: 8 }), 110, E.out).wait(420)
            .par({ a1: 0, r1: 0 }, 200, E.io, 60).to(Object.assign({}, face('flat', { ex: 0 }), { a3: 0, r3: 0, rot: 0, sx: 1, sy: 1 }), 260, E.io).set({ h1: 0, h3: 1 });
          goHome(q, 500);
        } },
      ];
      // Taps: a burst of static. Every third tap, one arrives the wrong way up, so it reads it the wrong way up.
      const zap = (g) => {
        g.call(60, () => spill(4, 1)); flick(g, 40);
        g.seq(line, 0).to({ hum: 1 }, 60).to({ hum: 0 }, 700, E.out);
        g.seq(b, 0).to(Object.assign({}, face('wince', { lx: 2, ly: -1 }), { a3: 54, r3: 12, rot: -8, sx: 0.94, sy: 1.08 }), 110, E.out).wait(460)
          .to(face('curious', { lx: 2.6, ly: -1.2, eo: 0.6, sx: 1, sy: 1 }), 220, E.io).wait(360).to({ a3: 30, r3: 2, rot: 0 }, 420, E.io).to(home, 260, E.back);
      };
      const flip = (g) => {
        const px = hx + 54 * k, py = fy - 108 * k, up = fy - 54 * k;
        g.seq(line, 0).to({ v: 0 }, 200).at(4700).to({ v: 1 }, 300);
        g.seq(msg, 250).set({ hold: 2, dir: 1, v: 2.5, x: hx + 30 * k, y: fy - 74 * k, s: 0.3, r: 180, o: 1 }).to({ x: px, y: py, s: 1.7 }, 320, E.back)
          .at(3050).to({ r: 0 }, 320, E.back).at(4300).to({ s: 0.3, o: 0, y: py + 20 * k }, 220, E.in);
        const q = g.seq(b, 200).to(Object.assign({}, face('startled', { lx: 1.8, ly: -2.6 }), { a3: 40, sx: 0.95, sy: 1.07 }), 110, E.out).wait(300)
          .to(face('think', { lx: 1.8, ly: -2.6, sx: 1, sy: 1, rot: 18, ask: 1 }), 320, E.io).wait(300).to({ rot: 42, x: hx - 6 * k }, 320, E.io).wait(260)
          .to(Object.assign({}, POSE.squash, { rot: 30, ask: 0 }), 150, E.antic)
          .to(Object.assign({ rot: 100, y: fy - 60 * k, x: hx - 2 * k }, POSE.stretch, POSE.up), 200, E.out).to({ rot: 180, y: up, x: hx, sx: 1.08, sy: 0.9 }, 200, E.in).to({ sx: 1, sy: 1 }, 220, E.spring); // up it goes
        q.to(face('curious', { lx: -1.6, ly: 2.6, l1: 26, l2: -26 }), 200, E.io).to({ l1: -22, l2: 22 }, 340, E.io).to({ l1: 24, l2: -24 }, 340, E.io)
          .at(3050).to({ l1: 0, l2: 0 }, 200, E.io).at(3400).to(face('flat', { lx: -1.6, ly: 2.6 }), 200, E.io).wait(600) // and now it is the other way up
          .to({ rot: 96, y: fy - 44 * k, x: hx - 10 * k }, 220, E.in).to(Object.assign({ rot: 0, y: fy, x: hx, sx: 1.14, sy: 0.8, a1: -18, a3: 24, r1: 0, r2: 0, r3: 0 }, face('sheepish', look)), 200, E.in).to({ sx: 1, sy: 1 }, 260, E.spring).wait(200);
        g.call(q.t - 460, () => puff(hx, 4, 20 * k));
      };

      const aim = (can, m, to) => { const a = Math.atan2(to.y - m.y, to.x - m.x); can.p.x = m.x; can.p.y = m.y; can.p.r = a * 57.2958; return { x: m.x + cos(a) * CL, y: m.y + sin(a) * CL }; };
      const on = (s, u) => { const v = 1 - u, a = s[0], c = s[1], e = s[2]; return { x: v * v * a.x + 2 * v * u * c.x + u * u * e.x, y: v * v * a.y + 2 * v * u * c.y + u * u * e.y }; };
      const phase = (t) => (t < T.rest ? (t - T.send) / SEG : (T.rest - T.send) / SEG + (t - T.rest) / SEG_REST);
      let now = 0, want = null, k1 = -1e9, k2 = -1e9, zdirty = false;
      const live = () => now > T.rest, mid = (i) => () => (live() && segs ? on(segs[i], 0.5) : null);
      const relay = P.taps(ctx, [
        { r: 30 * k, at: () => (live() ? { x: r1p.p.x, y: r1p.p.y - 24 * k } : null), fn() { k1 = now; } },
        { r: 26 * k, at: () => (live() ? { x: r2p.p.x, y: r2p.p.y - 20 * k } : null), fn() { k2 = now; } },
      ].concat([2, 1, 0].map((i) => ({ r: 22 * k, at: mid(i), fn() { want = 'static'; relay(b); } }))));
      return {
        pool, extra: [{ name: 'static', fn: zap }, { name: 'flip', fn: flip }],
        frame(t, dt, gu) {
          const flow = line.p.v, ph = phase(t), n = Math.floor(ph), u = ph - n, ue = u * u * (3 - 2 * u), bump = u < 0.3 ? sin((u / 0.3) * PI) : 0, mv = msg.p.o > 0.01 && msg.p.hold < 0.5 ? msg.p.v : -9;
          now = t;
          // a tapped stand-in rocks on its base and sets the string off
          [k1, k2].forEach((kt, i) => { const w = (t - kt) / 800; if (w > 0 && w < 1) { (i ? r2p : r1p).p.r += sin(w * PI * 5) * 10 * (1 - w) * (1 - w); line.p.hum += (1 - w) * 0.5; } });
          // other people's lines: they hum when ours is plucked, and their messages arrive in one piece
          FAR.forEach((f, i) => {
            f.sw = line.p.hum > 0.004 ? sin(t / 31 + i) * line.p.hum * 1.5 * k : 0; f.p.p.y = f.y0 + f.sw; // they only move when our line is plucked: a constant sway re-composites the page every frame
            const per = 5200 + i * 1500, w = (t / per + i * 0.37) % 1, e = w * w * (3 - 2 * w), q = on(f.s, i % 2 ? 1 - e : e);
            f.blip.p.x = q.x; f.blip.p.y = q.y + f.sw - 5 * k; f.blip.p.o = 0.6 * min(1, w / 0.1, (1 - w) / 0.1);
          });
          if (noise.p.o > 0.004) noise.p.y = -6 + sin(t * 1.7) * 4;
          // on somebody else's line: it sags under the weight, and the Buddy hangs from where its hand is
          { const F = FAR[1], zw = b.p.zw;
            if (abs(zw) > 0.004 || zdirty) { zdirty = abs(zw) > 0.004; F.p.attr('path', 'd', farD(F.s, zw * 14 * k)); }
            if (b.p.zip > 0.5) { const q = on([F.s[0], { x: F.s[1].x, y: F.s[1].y + zw * 14 * k }, F.s[2]], b.p.zu); b.p.x = q.x; b.p.y = q.y + F.sw + (63 + b.p.r2) * k; } }
          if (gu < 0 && t > T.rest && flow > 0.5) { const w = sin(min(1, max(0, (u - 0.5) / 0.5)) * PI) * 0.7; b.p.lx += (2.4 - b.p.lx) * w; b.p.ly += (-1.2 - b.p.ly) * w; } // an eye on the next one coming
          // the stand-ins take each message on the chin
          const j2 = (n >= 1 ? bump * flow : 0) + max(0, 1 - abs(mv - 1) / 0.14), j1 = (n >= 2 ? bump * flow : 0) + max(0, 1 - abs(mv - 2) / 0.14);
          r2p.p.sy -= 0.07 * j2; r2p.p.sx += 0.05 * j2; r1p.p.sy -= 0.07 * j1; r1p.p.sx += 0.05 * j1;
          if (n >= 3 && flow > 0.5 && gu < 0 && t > T.rest && b.p.h3 > 0.5) { b.p.r3 -= 3 * bump; b.p.a3 += 2 * bump; }
          // the line: cans aim down their strings; the last leg hangs by how far the Buddy has wandered
          const m2i = r2p.pt(47 * k, 4 * k), m2o = r2p.pt(12 * k, 13 * k), m1o0 = r1p.pt(11 * k, 14 * k);
          const hand = held(), end = hand ? b.tip(arm(), 13) : aim(down, DOWN, m1o0);
          down.p.o = hand ? 0 : 1;
          const pull = Math.hypot(end.x - m1o0.x, end.y - m1o0.y) - CL - L3;
          if (pull > 0 && r1p.p.r > -30) r1p.p.r -= min(LINE.lean, (pull / k) * 0.6);
          const m1i = r1p.pt(47 * k, 6 * k), m1o = r1p.pt(11 * k, 14 * k);
          const ends = [[SRC, aim(cans[0], m2i, SRC)], [aim(cans[1], m2o, m1i), aim(cans[2], m1i, m2o)], [aim(cans[3], m1o, end), end]];
          segs = ends.map((s, i) => {
            const a = s[0], e = s[1], dx = e.x - a.x, dy = e.y - a.y, d = Math.hypot(dx, dy) || 1, my = (a.y + e.y) / 2;
            let drop = i < 2 ? d * LINE.sag : Math.sqrt(max(0, L3 - d) * d * 0.375) + d * 0.015;
            drop = min(drop, max(0, fy - k - my));
            const busy = (n >= i ? flow : 0) + (mv > i && mv < i + 1 ? 1 : 0) + line.p.hum * 3, hum = sin(t / 23 + i * 2) * LINE.hum * k * min(busy, 3);
            const c = { x: (a.x + e.x) / 2 - (dy / d) * hum, y: my + 2 * drop + (dx / d) * hum };
            line.attr(`[data-i="${i}"]`, 'd', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`);
            return [a, c, e];
          });
          // traffic: one message on each leg, a little worse on each
          for (let i = 0; i < 3; i++) {
            const p = pks[i].p, q = on(segs[i], ue);
            p.x = q.x; p.y = q.y - 9 * pk; p.o = n >= i ? flow * min(1, u / 0.08, (1 - u) / 0.08) : 0;
            p.r = i === 2 ? sin(t / 90) * 14 : i === 1 ? sin(t / 160) * 6 : 0;
          }
          if (n > lastN) { lastN = n; if (n >= 3 && flow > 0.5) spill(n === 3 ? BURST : 1, n === 3 ? 1.3 : 0.7); }
          // the hand-driven message
          const mp = msg.p;
          if (mp.o > 0.01) {
            const st = mp.dir < 0 ? 3 : mp.v < 1 ? 0 : mp.v < 2 ? 1 : 2;
            if (st !== mst) { mst = st; for (let i = 0; i < 4; i++) msg.attr(`[data-s="${i}"]`, 'opacity', i === st ? 1 : 0); }
            if (mp.hold < 0.5) { const i = min(2, Math.floor(mp.v)), q = on(segs[i], mp.v - i); mp.x = q.x; mp.y = q.y - 9 * pk; }
            else if (mp.hold < 1.5) { const q = b.tip(2, 9); mp.x = q.x; mp.y = q.y; }
          }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'flip' : 'static'; },
      };
    },
  });
})(ErrorStage);
