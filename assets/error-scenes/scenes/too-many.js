/* 429 too-many: "One at a time". The Buddy keeps the turnstile. Two passes go through nicely, then the whole house
 * arrives at once: the rotor whirls, the load dial goes into the red and the gate locks. Paddle up. The line goes round. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, PI = Math.PI;

  // ---- beats (ms from mount), pool: tune here
  const T = { flow: 80, flood: 520, jam: 1500, stop: 1750, settle: 2500, phew: 3200, one: 3900, you: 4700, rest: 5400 };
  const GAP = [2600, 5200];
  const CAP = 30;

  S.scene('too-many', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor, edge = L.wide ? L.card.x + L.card.w : 0;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const gx = x0 + (L.wide ? 26 * k : 0.075 * fw), hx = x0 + (L.wide ? 0.31 : 0.3) * fw, tx = x0 + (L.wide ? 0.5 : 0.53) * fw; // the dial, the Buddy, the gate
      const hub = { x: tx, y: fy - 34 * k }, dial = { x: gx, y: fy - 48 * k };
      const sp = 16.5 * k, qx0 = tx + 27 * k, py = fy - 12.6 * k, N = Math.max(8, Math.ceil((W + 20 * k - qx0) / sp) + 1); // the line runs off the page

      // ---- the world: a turnstile, a load dial, and everybody
      ctx.bg(P.floor(fy));
      const LSC = 0.5, pitch = 21 * k, ly0 = fy - 31 * k, rows = Math.max(4, Math.floor((ly0 - 8 * k) / pitch)), lsp = 22 * k * LSC * 1.3; // and behind them, lane after lane
      const laneA = ctx.add(P.lanes(W, L.H, k, LSC, ly0, pitch, rows, 0), { z: 1, css: 'will-change:auto' }), laneB = ctx.add(P.lanes(W, L.H, k, LSC, ly0, pitch, rows, 1), { z: 1, css: 'will-change:auto' });
      ctx.add(P.glow(k, 40, 'gr', 0.5), { x: dial.x, y: dial.y, z: 1, o: ctx.dark ? 0.8 : 0.45 });
      const gauge = ctx.add(P.gauge(k), { x: gx, y: fy, z: 2 });
      const needle = ctx.add(P.hand(k, 13, 'sk', true), { x: dial.x, y: dial.y, z: 3 });
      const back = [], line = [], tilt = [], ph = [];
      for (let i = 0; i < N - 1; i++) back.push(ctx.add(P.pass(k * 0.68, 'o'), { z: 1, o: 0.9 }));
      ctx.add(P.turnstile(k), { x: tx, y: fy, z: 3 });
      const lamp = ctx.add(P.disc(k, 2.7, 'fr'), { x: tx, y: fy - 16.5 * k, z: 4, o: 0 });
      const rotor = ctx.add(P.rotor(k), { x: hub.x, y: hub.y, z: 4 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(3, P.held.paddle('WAIT'));
      for (let i = 0; i < N; i++) { line.push(ctx.add(P.pass(k * 0.8, ['c1', 'c3', 'c2', 'c1', 'c2', 'c3', 'c1'][i % 7]), { z: 6 })); tilt.push(span(-7, 7)); ph.push(span(0, 6.3)); }
      const sneak = ctx.add(P.pass(k * 0.8, 'fr'), { z: 7, o: 0 }); // the one that will not wait
      const fx = ctx.fx(7, CAP);
      const val = (v) => ctx.add({ html: '', w: 0, h: 0 }, { pose: { v } });
      const adv = val(0), crowd = val(0), press = val(0), fuss = val(0), load = val(-64), jam = val(0), rat = val(0), wv = val(-9);
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: -3, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, sweat: 0, ex: 0, h3: 1, a1: -20, a2: -2, a3: 22, r1: 0, r2: 0, r3: 10 }, face('neutral'), look);
      const steam = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-5, 5) * k, y, vx: span(-0.02, 0.02), vy: span(-0.16, -0.1), life: span(1800, 2800), sz: span(4, 7) * k, c: C.line, a: 0.4, fout: 1200 }); };
      const pend = [], trans = [];
      let done = 0;
      const go = (g, at, d) => g.call(at, () => pend.push(d || 700)); // one through the gate

      // ---- the story: a nice steady door, then all of them, then the paddle
      tl.seq(adv, T.flow).to({ v: 2 }, 560, E.io).to({ v: 5 }, T.jam - T.flow - 560, E.in).at(T.one + 300).to({ v: 6 }, 700, E.io);
      tl.seq(crowd, T.flood - 100).to({ v: 1 }, 1100, E.io);
      tl.seq(load, T.flow).to({ v: -24 }, 440, E.io).to({ v: 88 }, T.jam - T.flow - 440, E.in).to({ v: 72 }, 500, E.settle).at(T.one + 500).to({ v: 54 }, 300, E.out).to({ v: 70 }, 900, E.io);
      tl.seq(press, T.jam - 60).to({ v: 1 }, 220, E.out).to({ v: 0 }, 800, E.settle);
      tl.seq(jam, T.jam).to({ v: 1 }, 80, E.out).at(T.one + 250).to({ v: 0 }, 80, E.out).wait(750).to({ v: 1 }, 80, E.out);
      tl.seq(rat, T.jam).set({ v: 1 }).to({ v: 0 }, 640, E.out);
      tl.seq(fuss, T.flood).to({ v: 1.8 }, 700, E.io).at(T.settle).to({ v: 1 }, 800, E.io);
      tl.call(T.jam + 40, () => steam(hub.x, hub.y - 8 * k, 3));
      tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1 }, POSE.neutral, face('happy'), { lx: 2, ly: 0.5, a3: 40, r3: 6 }))
        .to({ a3: 58, r3: 8 }, 150, E.out).to({ a3: 38 }, 150, E.io).to({ a3: 58 }, 150, E.out) // through you go, and you
        .at(T.flood).to(Object.assign({}, POSE.stretch, face('startled', { lx: 2.4, ly: 0, ex: 1 }), { a1: -40, a3: 44, lean: 4 }), 120, E.out) // all of them
        .wait(200).to({ lean: 10, rot: -4, a1: -52, a3: 30, sx: 1, sy: 1 }, 280, E.io)
        .at(T.jam).to(Object.assign({}, POSE.squash, face('wince', { lx: 2.2, ly: 0.6 }), { rot: 0, lean: 0, ex: 0 }), 100, E.out) // clunk
        .at(T.stop).set({ h3: 1 }).ov(Object.assign({}, POSE.stretch, face('determined', { lx: 2.2, ly: 0.2 }), { a3: 14, r3: 16, a1: -30, lean: -8 }), 200, E.back) // wait
        .to({ sx: 1, sy: 1 }, 260, E.spring)
        .at(T.settle).to({ lean: -4, a3: 22, r3: 10 }, 400, E.io)
        .at(T.phew).to(Object.assign({}, face('sheepish', { lx: 0.6, ly: 1.2 }), { sweat: 1, sy: 0.95, sx: 1.03, a1: -30 }), 320, E.heavy)
        .at(T.one).to(Object.assign({}, face('neutral', { lx: 2.2, ly: 0.6 }), { sweat: 0, sy: 1, sx: 1, a3: 48, r3: 2, a1: -18 }), 240, E.io) // right. One.
        .wait(260).to({ lx: -1.6, ly: 1.2 }, 480, E.io) // and it goes in
        .at(T.you).to(Object.assign({}, POSE.perk, face('determined', look), { a3: 14, r3: 16 }), 220, E.back).wait(160).to(home, 300, E.io);

      const goHome = (q, ms) => q.to(home, ms || 300, E.io);
      const pool = [
        { name: 'one', fn(g) { // the paddle comes down for exactly one of them
          const q = g.seq(b, 0).to(Object.assign({}, face('neutral', { lx: 2.2, ly: 0.6 }), { lean: -6 }), 240, E.io).wait(200)
            .to({ a3: 52, r3: 0 }, 300, E.io).par({ a2: 26, r2: 6 }, 160, E.back, 180).par({ a2: -2, r2: 0 }, 200, E.io, 440).wait(520); // you. Just you.
          go(g, q.t, 720);
          g.seq(jam, q.t).to({ v: 0 }, 80, E.out).wait(700).to({ v: 1 }, 80, E.out);
          g.seq(load, q.t + 200).to({ v: 54 }, 300, E.out).to({ v: 70 }, 900, E.io);
          q.to({ lx: 0.4, ly: 1.2 }, 300, E.io).to({ lx: -2.2, ly: 1.2 }, 480, E.io).wait(160) // sees it through
            .to(face('happy', { lx: -1.8, ly: 1 }), 200, E.io).wait(420)
            .to(Object.assign({}, face('determined', { lx: 2.2, ly: 0.4 }), { a3: 14, r3: 16, lean: -8 }), 200, E.back).wait(760); // the rest of you: wait
          goHome(q);
        } },
        { name: 'surge', fn(g) { // the back of the line pushes. The Buddy puts its shoulder to the gate and pushes back.
          const px = tx - 60 * k;
          g.seq(press, 300).to({ v: 1.15 }, 600, E.in).wait(1290).to({ v: -0.5 }, 240, E.out).to({ v: 0 }, 900, E.settle);
          g.seq(rat, 700).to({ v: 1 }, 200, E.out).wait(1200).to({ v: 0 }, 300, E.out);
          g.seq(load, 600).to({ v: 92 }, 300, E.out).wait(1300).to({ v: 70 }, 900, E.io);
          g.seq(fuss, 300).to({ v: 2.6 }, 500, E.io).wait(1300).to({ v: 1 }, 600, E.io);
          const q = g.seq(b, 200).to(Object.assign({}, POSE.stretch, face('startled', { lx: 2.4, ly: 0.4, ex: 1 })), 130, E.out).wait(260)
            .to(Object.assign({ x: px, lean: -16, ex: 0, sweat: 1, sx: 1.04, sy: 0.95 }, face('determined', { lx: 2.4, ly: 0.6 }), { a1: 26, a2: 46, a3: 66, r1: 2, r2: 4, r3: 2 }), 380, E.io); // the paddle as a barrier
          for (let i = 0; i < 6; i++) q.to({ rot: i % 2 ? -1.6 : 1.6 }, 90, E.io);
          q.wait(400).to({ x: px - 8 * k, lean: -4, rot: 0, sx: 1.08, sy: 0.9 }, 160, E.antic).to({ x: px + 12 * k, lean: -22, sx: 0.96, sy: 1.06 }, 120, E.whip); // and shoves
          g.call(q.t, () => steam(hub.x, hub.y - 8 * k, 3));
          q.wait(300).to(Object.assign({}, POSE.perk, face('proud', { lx: 2, ly: 0.2 }), { lean: 0, sweat: 0, a2: -2, r2: 0, a3: 22, r3: 10 }), 260, E.back).wait(800);
          goHome(q, 520);
        } },
        { name: 'jumper', fn(g) { // one of them goes over the top. It is caught at the top of the page and sent to the back of the line, the long way.
          const sx0 = qx0 + 3 * sp, tLeap = 1100;
          const q = g.seq(b, 500).to(face('curious', { lx: 2.2, ly: 0 }), 200, E.io)
            .at(tLeap + 120).to(Object.assign({}, POSE.squash, POSE.tuck, face('startled', { lx: 1.6, ly: -2.2, ex: 1 })), 160, E.antic)
            .ov(Object.assign({}, POSE.stretch, { a2: 10, r2: 14, a1: -30, a3: 34, ex: 0 }), 110, E.out).to({ x: hx + 24 * k, y: fy - 40 * k }, 350, E.out);
          const tCatch = q.t;
          q.to({ y: fy }, 300, E.in).to(Object.assign({}, POSE.squash, face('flat', { lx: 0.6, ly: -2.4 })), 110, E.out).to({ sx: 1, sy: 1 }, 260, E.spring).wait(420) // looks up at what it is holding
            .to({ a2: -30, lean: 8, sy: 0.95, sx: 1.04 }, 240, E.antic).to({ a2: 56, lean: -12, sy: 1.04, sx: 0.97 }, 110, E.whip); // and throws
          const tThrow = q.t - 60;
          q.to({ lx: 2.6, ly: -2 }, 160, E.out).to({ lx: 2.6, ly: 0.8 }, 800, E.io) // all the way to the back
            .to(Object.assign({}, POSE.neutral, face('proud', { lx: 2, ly: 0.4 }), { x: hx, lean: 0, a3: 22, r3: 10 }), 320, E.io).wait(600);
          goHome(q);
          g.seq(sneak, 300).set({ x: sx0, y: py - 4 * k, r: 0, o: 0, sy: 1, v: 0 }).to({ o: 1, y: py - 20 * k }, 240, E.out) // pops up out of the line
            .at(tCatch - 620 - 200).to({ sy: 0.72, y: py - 16 * k }, 200, E.antic).set({ sy: 1 }).arc({ x: hx + 40 * k, y: fy - 150 * k, r: -200 }, 620, 30 * k, E.out)
            .set({ r: 0 }).to({ v: 1 }, 60, E.out).at(tThrow).to({ v: 0 }, 120, E.out)
            .at(tThrow).arc({ x: W + 30 * k, y: py, r: 760 }, 1050, 110 * k, E.io).set({ o: 0 });
        } },
        { name: 'wave', fn(g) { // boredom starts a wave at the back. It comes down the line, through the gate, through the Buddy and into the dial, and gets sent back.
          g.seq(wv, 300).set({ v: N + 1 }).to({ v: -1.4 }, 1500, E.io).wait(900).to({ v: N + 2 }, 1400, E.io).set({ v: -9 });
          const tA = 1800;
          g.seq(rat, tA - 60).set({ v: 0.8 }).to({ v: 0 }, 300, E.out).at(tA + 880).set({ v: 0.8 }).to({ v: 0 }, 300, E.out);
          g.seq(load, tA + 330).to({ v: 30 }, 120, E.out).to({ v: 70 }, 700, E.settle);
          const hop = (q, m) => q.to(Object.assign({}, POSE.squash, POSE.tuck, { h3: 1 }), 100, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, { y: fy - 18 * k }, face(m, { lx: 0, ly: -0.6 })), 160, E.out)
            .to(Object.assign({}, POSE.squash, { y: fy }), 150, E.in).to(Object.assign({ sx: 1, sy: 1 }, POSE.neutral, { a3: 22, r3: 10 }), 240, E.spring);
          const q = g.seq(b, 500).to(Object.assign({}, face('curious', { lx: 2.6, ly: -0.2 }), { lean: -6 }), 240, E.io).at(tA - 20);
          hop(q, 'startled').to(face('happy', { lx: -2.4, ly: 0.2, lean: 0 }), 200, E.io).wait(240).to({ lx: 2, ly: 0 }, 200, E.io); // it went through me
          hop(q.at(tA + 780), 'happy').to({ lx: 2.6, ly: -0.4, lean: -4 }, 200, E.io).wait(1100) // again, the other way
            .to(Object.assign({}, face('sheepish', look)), 240, E.io).wait(300).to(Object.assign({}, face('determined', look), { a3: 14, r3: 16 }), 200, E.back).wait(500); // ahem
          goHome(q);
        } },
        { name: 'dial', fn(g) { // a tap on the glass and the needle drops into the green. It was stuck. It is not stuck now.
          const q = g.seq(b, 0).to(Object.assign({}, face('curious', { lx: -2.2, ly: -0.2 }), { lean: 0 }), 240, E.io).wait(200)
            .to({ x: gx + 56 * k }, 700, E.io).to({ lean: 12, a1: -44, r1: 4 }, 260, E.io).wait(300)
            .to({ a1: -64, r1: 10 }, 110, E.out).to({ a1: -50, r1: 6 }, 140, E.back);
          const tTap = q.t - 140;
          g.seq(load, tTap).to({ v: -46 }, 700, E.settle).wait(1300).to({ v: 30 }, 500, E.in).to({ v: 92 }, 160, E.out).to({ v: 70 }, 700, E.settle);
          g.seq(gauge, tTap).to({ r: -4 }, 60, E.out).to({ r: 0 }, 400, E.settle).at(tTap + 2500).to({ r: 3 }, 60, E.out).to({ r: 0 }, 500, E.settle);
          g.seq(jam, tTap + 500).to({ v: 0 }, 100, E.out).at(tTap + 2500).to({ v: 1 }, 80, E.out);
          g.call(tTap + 2560, () => steam(dial.x, dial.y - 16 * k, 3));
          q.wait(500).to(Object.assign({}, POSE.perk, face('aha', { lx: -2, ly: -0.4 }), { lean: 0 }), 180, E.back).wait(300) // green
            .to(Object.assign({}, face('happy', { lx: 2.2, ly: 0.2 }), { a3: 50, r3: 4, a1: -18, r1: 0 }), 240, E.io).to({ a3: 30 }, 150, E.io).to({ a3: 52 }, 150, E.io) // turns to wave them in
            .at(tTap + 2580).to(Object.assign({}, POSE.squash, face('startled', { lx: -2.2, ly: -0.2, ex: 1 })), 110, E.out).wait(420) // behind it, the needle
            .to(Object.assign({}, POSE.shrug, face('flat', look), { ex: 0, sx: 1, sy: 1 }), 260, E.back).wait(800);
          goHome(q, 800);
        } },
        { name: 'peek', fn(g) { // the one that will not wait comes round the card instead. Nearly.
          const hide = L.wide ? { x: edge - 13 * k, y: L.card.y + L.card.h * 0.3, r: 24 } : { x: 0.16 * W, y: L.card.y + 15 * k, r: 0 };
          const out = L.wide ? { x: edge + 9 * k, y: hide.y, r: 24 } : { x: hide.x, y: L.card.y - 9 * k, r: 0 };
          const f0 = { x: L.wide ? edge + 26 * k : hide.x + 15 * k, y: py, r: 0 }, st = 13 * k;
          const q = g.seq(b, 0).to(Object.assign({}, face('neutral', { lx: 2.4, ly: 0.4 }), { lean: -5 }), 260, E.io);
          const s = g.seq(sneak, 200).set(Object.assign({ o: 1, v: 0, sy: 1 }, hide)).to(out, 420, E.back).wait(700) // coast clear?
            .arc(f0, 420, 16 * k, E.io).to({ sy: 0.8 }, 80, E.out).to({ sy: 1 }, 160, E.spring).wait(200);
          for (let i = 1; i <= 2; i++) s.arc({ x: f0.x + st * i, r: i % 2 ? 6 : -6 }, 300, 7 * k, E.io).wait(140); // on tiptoe
          const tSpot = s.t + 120;
          s.arc({ x: f0.x + st * 2.5, y: py - 7 * k }, 150, 0, E.out).wait(900) // caught mid-step
            .arc(Object.assign({}, f0, { r: -20 }), 300, 10 * k, E.in).arc(out, 320, 14 * k, E.io).to(hide, 200, E.in).set({ o: 0 });
          q.at(tSpot).to(Object.assign({}, POSE.stretch, face('startled', { lx: -2.4, ly: 1.2, ex: 1 }), { lean: 4 }), 100, E.out).wait(380)
            .to(Object.assign({}, face('squint', { lx: -2.4, ly: 1.2 }), { ex: 0, sx: 1, sy: 1, lean: 8, a1: -66, r1: 10 }), 260, E.back).wait(1300) // I can see you
            .to({ lx: -2.6, ly: L.wide ? -0.6 : 2.2, a1: -20, r1: 0, lean: 0 }, 300, E.io).wait(500);
          goHome(q);
        } },
        { name: 'fan', fn(g) { // the gate is running hot. The paddle makes a good fan.
          [200, 520, 900, 1700, 2300].forEach((at) => g.call(at, () => steam(hub.x, hub.y - 8 * k, 2)));
          g.seq(load, 200).to({ v: 92 }, 500, E.io).wait(900).to({ v: 26 }, 1500, E.io).wait(700).to({ v: 70 }, 1300, E.io);
          const q = g.seq(b, 300).to(face('worried', { lx: 2.2, ly: 0.4 }), 200, E.io).wait(300).to(Object.assign({ x: tx - 58 * k, lean: -12 }, face('determined', { lx: 2.4, ly: 0.2, mo: 1 })), 420, E.io);
          for (let i = 0; i < 7; i++) q.to({ a3: 64, r3: 6 }, 110, E.out).to({ a3: 38, r3: 10 }, 110, E.in);
          q.to(Object.assign({}, face('hopeful', { lx: -2.4, ly: -0.2 }), { lean: 0, a3: 22, mo: 0 }), 300, E.io).wait(700) // and the dial?
            .to(Object.assign({}, POSE.perk, face('proud', look)), 220, E.back).wait(600).to({ x: hx, sx: 1, sy: 1 }, 520, E.io)
            .wait(500).to(Object.assign({}, POSE.droop, face('flat', { lx: -2.2, ly: 0 })), 500, E.heavy).wait(500); // it goes straight back up
          goHome(q);
        } },
      ];
      // Taps on the set: the gate lets one through, the dial jumps, a pass in the line hops.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, kick = -1e9, hopAt = -1e9, hopSlot = -1;
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const targets = [
        { r: 24 * k, at: () => (live() ? hub : null), fn(x, y) { if (trans.length < 2) pend.push(680); seen(x, y); } },
        { r: 22 * k, at: () => (live() ? dial : null), fn(x, y) { kick = now; seen(x, y); } },
      ];
      for (let j = 0; j < Math.min(N, 7); j++) targets.push({ r: 10 * k, at: () => (live() ? { x: qx0 + j * sp, y: py } : null), fn(x, y) { hopAt = now; hopSlot = j; seen(x, y); } });
      const relay = P.taps(ctx, targets);
      // Taps on the Buddy: the paddle, right at you. Every third tap it gives up and lets the whole line through, which changes nothing.
      const wait = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('startled', look)), 90, E.out)
          .ov(Object.assign({}, POSE.stretch, face('determined', look), { a3: 8, r3: 18, a1: -30, lean: 0 }), 160, E.back).to({ sx: 1, sy: 1 }, 240, E.spring)
          .to({ a3: 14 }, 120, E.io).to({ a3: 6 }, 120, E.io).to({ a3: 14 }, 120, E.io).to({ a3: 8 }, 120, E.io) // it says so here
          .wait(500).to(face('sheepish', look), 240, E.io).wait(500);
        goHome(q);
      };
      const rush = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.droop, face('flat', look)), 300, E.heavy).wait(400).set({ h3: 0 })
          .to(Object.assign({}, POSE.neutral, face('flat', { lx: 2, ly: 0.4 }), { x: hx - 14 * k, a3: 62, r3: 6, lean: 4 }), 320, E.io); // fine. After you. All of you.
        const t0 = q.t, run = N * 170;
        for (let i = 0; i < N; i++) go(g, t0 + i * 170, 560);
        g.seq(jam, t0).to({ v: 0 }, 80, E.out).at(t0 + run + 600).to({ v: 1 }, 80, E.out);
        g.seq(fuss, t0).to({ v: 2.6 }, 300, E.io).wait(run).to({ v: 1 }, 500, E.io);
        g.seq(load, t0 + 200).to({ v: 94 }, 700, E.in).wait(run - 300).to({ v: 70 }, 900, E.settle);
        g.seq(rat, t0 + 400).to({ v: 0.5 }, 300, E.io).wait(run - 300).to({ v: 0 }, 300, E.out);
        [600, 1100, 1700].forEach((d) => g.call(t0 + d, () => steam(hub.x, hub.y - 8 * k, 2)));
        q.wait(420).to(Object.assign({}, face('startled', { lx: 1, ly: 1.6, ex: 1 }), { rot: -14, a1: -44, a3: 44 }), 180, E.out)
          .to({ rot: 706, x: hx - 30 * k }, 1250, E.io).set({ rot: -14 }).to({ rot: 9, ex: 0 }, 220, E.io).to({ rot: -6 }, 240, E.io).to({ rot: 3 }, 240, E.io) // swept round like a revolving door
          .to(Object.assign({}, face('wince', { lx: 0, ly: 1 }), { rot: 0, sweat: 1 }), 220, E.io)
          .at(t0 + run + 700).to(Object.assign({}, face('curious', { lx: 2.4, ly: 0.4 }), { sweat: 0 }), 240, E.io).wait(500) // and there they all are again
          .to(Object.assign({}, POSE.droop, face('flat', { lx: 2.4, ly: 0.4 })), 320, E.heavy).wait(400).set({ h3: 1 });
        goHome(q, 520);
      };
      const bump = (d) => Math.max(0, 1 - (d * d) / 1.7);
      const mod = (v) => ((v % N) + N) % N;
      return {
        pool, extra: [{ name: 'wait', fn: wait }, { name: 'rush', fn: rush }],
        frame(t, dt, gu) {
          now = t;
          while (pend.length) trans.push({ t0: t, d: pend.shift() });
          let vt = adv.p.v + done, busy = 0;
          for (let i = trans.length - 1; i >= 0; i--) { const u = (t - trans[i].t0) / trans[i].d; if (u >= 1 || u < 0) { trans.splice(i, 1); done++; vt++; } else { vt += E.io(u); busy = 1; } }
          const pr = press.p.v, cr = crowd.p.v * (1 + (N - 2) * 0.13), fs = fuss.p.v, wp = wv.p.v, hu = (t - hopAt) / 460;
          const slot = (p) => qx0 + p * sp * (1 - 0.3 * pr / (1 + 0.12 * p));
          const put = (q, p, i, row) => {
            let x = slot(p), y = (row ? py - 9 * k : py) - Math.max(0, sin(t * 0.0066 + ph[i % N] + row * 2)) * 2.2 * k * fs, r = tilt[i % N] * (row ? -1 : 1), o = row ? 0.9 : 1, sy = 1;
            const lt = clamp(p - 2, 0, 1) * clamp(1 + (p - 2) * 0.13 - cr, 0, 1); // still on its way in
            if (lt > 0) { x += lt * lt * (W + 30 * k - x); y -= sin(PI * lt) * 30 * k; r += lt * 170; }
            const h = bump(wp - p);
            if (h > 0) { y -= h * 15 * k; sy += h * 0.16; }
            if (!row && hu > 0 && hu < 1 && Math.round(p) === hopSlot) { y -= sin(PI * hu) * 20 * k; r += 360 * E.io(hu); }
            if (!row) { const f = p - Math.floor(p); if (f > 0.02 && f < 0.98 && p <= N - 1) y -= sin(PI * f) * 5 * k; } // shuffles up one
            q.p.x = x; q.p.y = y; q.p.r = r; q.p.o = o; q.p.sy = sy;
          };
          for (let i = 0; i < N; i++) {
            const p = mod(i - vt), q = line[i];
            if (p <= N - 1) { put(q, p, i, 0); continue; }
            const u = N - p; // this one is going through the gate, and round to the back of the line
            if (u < 0.5) { const w = u * 2; q.p.x = lerp(qx0, tx - 70 * k, E.io(w)); q.p.y = py - Math.abs(sin(w * PI * 2.5)) * 11 * k; q.p.r = -24 * w; q.p.o = w > 0.72 ? (1 - w) / 0.28 : 1; q.p.sy = 1; }
            else { const w = (u - 0.5) * 2; q.p.x = lerp(W + 16 * k, slot(N - 1), E.out(w)); q.p.y = py - sin(w * PI) * 14 * k; q.p.r = 0; q.p.o = Math.min(1, w * 4); q.p.sy = 1; }
          }
          for (let i = 0; i < N - 1; i++) put(back[i], i + 0.5, i + 3, 1);
          { const lf = vt - Math.floor(vt), e = 1 - E.out(clamp(crowd.p.v * 1.2, 0, 1)), off = e * (W + 3 * lsp), bob = sin(t * 0.004) * 0.7 * k * fs; // the lanes shuffle up with the line
            laneA.p.x = off - lf * lsp; laneA.p.y = bob; laneB.p.x = lf * lsp - off; laneB.p.y = -bob; }
          rotor.p.r = -vt * 120 + sin(t * 0.085) * 7 * rat.p.v;
          lamp.p.o = busy ? 0 : jam.p.v * (0.62 + 0.38 * sin(t * 0.005));
          { const u = (t - kick) / 900, kv = u > 0 && u < 1 ? -90 * (1 - u) * Math.cos(u * PI * 3) * (1 - u) : 0; needle.p.r = clamp(load.p.v + kv, -84, 94) + sin(t * 0.021) * 1.5 * (load.p.v > 50 ? 1 : 0.2); }
          if (sneak.p.v > 0) { const tp = b.tip(2, 6), v = sneak.p.v; sneak.p.x = lerp(sneak.p.x, tp.x, v); sneak.p.y = lerp(sneak.p.y, tp.y, v); sneak.p.r = lerp(sneak.p.r, tp.a, v); }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'rush' : 'wait'; },
      };
    },
  });
})(ErrorStage);
