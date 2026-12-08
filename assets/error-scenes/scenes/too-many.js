/* 429 too-many: "One at a time". The Buddy keeps the turnstile. The whole house is in line and the dial is in the red,
 * so the WAIT paddle is up. Then it lets exactly one through, paddle back up, and a hopeful look to you: not long now. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, PI = Math.PI;

  // ---- beats (ms from mount), pool: tune here
  const T = { fill: 0, lock: 900, stop: 1150, one: 1700, through: 2400, firm: 3600, you: 4200, rest: 5000 };
  const GAP = [5000, 9000];

  S.scene('too-many', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor, edge = L.wide ? L.card.x + L.card.w : 0;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const gx = x0 + (L.wide ? 26 * k : Math.max(0.075 * fw, 24 + 21 * k)), hx = x0 + (L.wide ? 0.31 : 0.3) * fw, tx = x0 + (L.wide ? 0.5 : 0.53) * fw; // the dial, the Buddy, the gate
      const hub = { x: tx, y: fy - 34 * k }, dial = { x: gx, y: fy - 48 * k };
      const sp = 16.5 * k, qx0 = tx + 27 * k, py = fy - 12.6 * k, N = Math.max(8, Math.ceil((W + 20 * k - qx0) / sp) + 1); // the line runs off the page

      // ---- the world: a turnstile, a load dial, and everybody
      ctx.bg(P.floor(fy));
      const LSC = 0.5, pitch = 21 * k, ly0 = fy - 31 * k, rows = clamp(Math.floor((ly0 - 8 * k) / pitch), 4, 8), lsp = 22 * k * LSC * 1.3; // and behind them, lane after lane, fading out well below the top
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
      const val = (v) => ctx.add({ html: '', w: 0, h: 0 }, { pose: { v } });
      const adv = val(0), crowd = val(0), hop = val(0), load = val(-64), jam = val(0), rat = val(0), wv = val(-9);
      const firm = { a3: 14, r3: 16, a1: -30, a2: -2, r2: 0 }; // the paddle up, at the line
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: -3, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, sweat: 0, ex: 0, h3: 1, a1: -20, a2: -2, a3: 22, r1: 0, r2: 0, r3: 10 }, face('hopeful', look));
      const pend = [], trans = [];
      let done = 0;
      const go = (g, at, d) => g.call(at, () => pend.push(d || 700)); // one through the gate

      // ---- the story: everybody in line, the paddle up; then exactly one through, and a look to you
      tl.seq(crowd, T.fill).to({ v: 1 }, 1000, E.out);
      tl.seq(hop, 200).to({ v: 1 }, 500, E.io).at(T.one).to({ v: 0 }, 900, E.io);
      tl.seq(load, 120).to({ v: 88 }, 820, E.io).to({ v: 72 }, 500, E.settle).at(T.through + 100).to({ v: 54 }, 300, E.out).to({ v: 70 }, 900, E.io);
      tl.seq(jam, T.lock).to({ v: 1 }, 120, E.out).at(T.through - 80).to({ v: 0 }, 100, E.out).wait(720).to({ v: 1 }, 120, E.out);
      tl.seq(adv, T.through).to({ v: 1 }, 760, E.io);
      tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1, h3: 1 }, POSE.neutral, face('determined', { lx: 2.2, ly: 0.2 }), firm, { lean: -6 })) // it opens its eyes on the line, paddle already up
        .at(T.stop).to({ a3: 6, r3: 20, lean: -9, sy: 1.03, sx: 0.98 }, 160, E.back).to({ a3: 14, r3: 16, lean: -6, sx: 1, sy: 1 }, 300, E.spring) // WAIT
        .at(T.one).to(Object.assign({}, face('neutral', { lx: 2.2, ly: 0.6 }), { lean: -4 }), 260, E.io)
        .to({ a3: 52, r3: 0 }, 300, E.io).par({ a2: 26, r2: 6 }, 160, E.back, 100).par({ a2: -2, r2: 0 }, 220, E.io, 340) // you. Just you.
        .at(T.through + 200).to({ lx: 0.4, ly: 1.2 }, 260, E.io).to({ lx: -2, ly: 1 }, 420, E.io) // and in it goes
        .to(face('happy', { lx: -1.8, ly: 1 }), 220, E.io)
        .at(T.firm).to(Object.assign({}, face('determined', { lx: 2.2, ly: 0.3 }), firm, { lean: -6 }), 240, E.back) // the rest of you: wait
        .at(T.you).to(home, 420, E.io); // and you: not long now

      const goHome = (q, ms) => q.to(home, ms || 320, E.io);
      const pool = [
        { name: 'one', fn(g) { // the paddle comes down for exactly one of them
          const q = g.seq(b, 0).to(Object.assign({}, face('neutral', { lx: 2.2, ly: 0.6 }), { lean: -6 }), 260, E.io).wait(200)
            .to({ a3: 52, r3: 0 }, 300, E.io).par({ a2: 26, r2: 6 }, 160, E.back, 180).par({ a2: -2, r2: 0 }, 220, E.io, 440).wait(520);
          go(g, q.t, 760);
          g.seq(jam, q.t).to({ v: 0 }, 100, E.out).wait(700).to({ v: 1 }, 120, E.out);
          g.seq(load, q.t + 200).to({ v: 54 }, 300, E.out).to({ v: 70 }, 900, E.io);
          q.to({ lx: 0.4, ly: 1.2 }, 300, E.io).to({ lx: -2.2, ly: 1.2 }, 480, E.io).wait(160) // sees it through
            .to(face('happy', { lx: -1.8, ly: 1 }), 220, E.io).wait(500)
            .to(Object.assign({}, face('determined', { lx: 2.2, ly: 0.4 }), firm, { lean: -6 }), 240, E.back).wait(900);
          goHome(q, 420);
        } },
        { name: 'wave', fn(g) { // boredom starts a wave at the back. It comes down the line, through the gate and through the Buddy, and goes back.
          g.seq(wv, 300).set({ v: N + 1 }).to({ v: -1.4 }, 1500, E.io).wait(900).to({ v: N + 2 }, 1400, E.io).set({ v: -9 });
          const tA = 1800;
          g.seq(rat, tA - 60).set({ v: 0.6 }).to({ v: 0 }, 420, E.out).at(tA + 880).set({ v: 0.6 }).to({ v: 0 }, 420, E.out);
          g.seq(load, tA + 330).to({ v: 30 }, 160, E.out).to({ v: 70 }, 800, E.settle);
          const jump = (q, m) => q.to(Object.assign({}, POSE.squash, POSE.tuck, { h3: 1 }), 100, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, { y: fy - 16 * k }, face(m, { lx: 0, ly: -0.6 })), 170, E.out)
            .to(Object.assign({}, POSE.squash, { y: fy }), 160, E.in).to(Object.assign({ sx: 1, sy: 1 }, POSE.neutral, { a3: 22, r3: 10 }), 260, E.spring);
          const q = g.seq(b, 500).to(Object.assign({}, face('curious', { lx: 2.6, ly: -0.2 }), { lean: -6 }), 260, E.io).at(tA - 20);
          jump(q, 'startled').to(face('happy', { lx: -2.4, ly: 0.2, lean: 0 }), 220, E.io).wait(240).to({ lx: 2, ly: 0 }, 220, E.io); // it went through me
          jump(q.at(tA + 780), 'happy').to({ lx: 2.6, ly: -0.4, lean: -4 }, 220, E.io).wait(1100) // again, the other way
            .to(face('sheepish', look), 260, E.io).wait(400).to(Object.assign({}, face('determined', look), firm, { lean: -4 }), 220, E.back).wait(600); // ahem
          goHome(q, 420);
        } },
        { name: 'dial', fn(g) { // a tap on the glass and the needle drops into the green. It was stuck. It is not stuck now.
          const q = g.seq(b, 0).to(Object.assign({}, face('curious', { lx: -2.2, ly: -0.2 }), { lean: 0 }), 260, E.io).wait(200)
            .to({ x: gx + 56 * k }, 800, E.io).to({ lean: 12, a1: -44, r1: 4 }, 280, E.io).wait(300)
            .to({ a1: -64, r1: 10 }, 120, E.out).to({ a1: -50, r1: 6 }, 160, E.back);
          const tTap = q.t - 160;
          g.seq(load, tTap).to({ v: -46 }, 800, E.settle).wait(1300).to({ v: 30 }, 600, E.in).to({ v: 86 }, 260, E.out).to({ v: 70 }, 700, E.settle);
          g.seq(gauge, tTap).to({ r: -3 }, 80, E.out).to({ r: 0 }, 420, E.settle);
          g.seq(jam, tTap + 500).to({ v: 0 }, 120, E.out).at(tTap + 2700).to({ v: 1 }, 120, E.out);
          q.wait(500).to(Object.assign({}, POSE.perk, face('aha', { lx: -2, ly: -0.4 }), { lean: 0 }), 200, E.back).wait(300) // green
            .to(Object.assign({}, face('happy', { lx: 2.2, ly: 0.2 }), { a3: 50, r3: 4, a1: -18, r1: 0 }), 260, E.io).to({ a3: 32 }, 180, E.io).to({ a3: 50 }, 180, E.io) // turns to wave them in
            .at(tTap + 2700).to(Object.assign({}, face('curious', { lx: -2.2, ly: -0.2 }), { sx: 1, sy: 1 }), 260, E.io).wait(500) // behind it, the needle
            .to(Object.assign({}, POSE.shrug, face('sheepish', look)), 300, E.back).wait(900);
          q.to(Object.assign({}, POSE.neutral, { x: hx }), 900, E.io);
          goHome(q, 360);
        } },
        { name: 'peek', fn(g) { // the one that will not wait comes round the card instead. Nearly.
          const hide = L.wide ? { x: edge - 13 * k, y: L.card.y + L.card.h * 0.3, r: 24 } : { x: 0.16 * W, y: L.card.y + 15 * k, r: 0 };
          const out = L.wide ? { x: edge + 9 * k, y: hide.y, r: 24 } : { x: hide.x, y: L.card.y - 9 * k, r: 0 };
          const f0 = { x: L.wide ? edge + 26 * k : hide.x + 15 * k, y: py, r: 0 }, st = 13 * k;
          const q = g.seq(b, 0).to(Object.assign({}, face('neutral', { lx: 2.4, ly: 0.4 }), { lean: -5 }), 260, E.io);
          const s = g.seq(sneak, 200).set(Object.assign({ o: 1, v: 0, sy: 1 }, hide)).to(out, 440, E.back).wait(700) // coast clear?
            .arc(f0, 440, 16 * k, E.io).to({ sy: 0.82 }, 90, E.out).to({ sy: 1 }, 180, E.spring).wait(200);
          for (let i = 1; i <= 2; i++) s.arc({ x: f0.x + st * i, r: i % 2 ? 6 : -6 }, 320, 7 * k, E.io).wait(160); // on tiptoe
          const tSpot = s.t + 120;
          s.arc({ x: f0.x + st * 2.5, y: py - 7 * k }, 160, 0, E.out).wait(900) // caught mid-step
            .arc(Object.assign({}, f0, { r: -20 }), 320, 10 * k, E.in).arc(out, 340, 14 * k, E.io).to(hide, 220, E.in).set({ o: 0 });
          q.at(tSpot).to(Object.assign({}, POSE.stretch, face('curious', { lx: -2.4, ly: 1.2 }), { lean: 4 }), 160, E.out).wait(320)
            .to(Object.assign({}, face('squint', { lx: -2.4, ly: 1.2 }), { sx: 1, sy: 1, lean: 8, a1: -66, r1: 10 }), 280, E.back).wait(1300) // I can see you
            .to({ lx: -2.6, ly: L.wide ? -0.6 : 2.2, a1: -20, r1: 0, lean: 0 }, 320, E.io).wait(500);
          goHome(q, 420);
        } },
      ];
      // Taps on the set: the gate lets one through, the dial jumps, a pass in the line hops.
      let now = 0, tapAt = -1e9, tapX = 0, tapY = 0, kick = -1e9, hopAt = -1e9, hopSlot = -1;
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const targets = [
        { r: 24 * k, at: () => (live() ? hub : null), fn(x, y) { if (trans.length < 2) pend.push(720); seen(x, y); } },
        { r: 22 * k, at: () => (live() ? dial : null), fn(x, y) { kick = now; seen(x, y); } },
      ];
      for (let j = 0; j < Math.min(N, 7); j++) targets.push({ r: 10 * k, at: () => (live() ? { x: qx0 + j * sp, y: py } : null), fn(x, y) { hopAt = now; hopSlot = j; seen(x, y); } });
      P.taps(ctx, targets);
      // Taps on the Buddy: the paddle, right at you, and a sheepish smile. Every third tap it lets the whole line through,
      // stands well back while they go, and there they all are again.
      const wait = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('curious', look)), 100, E.out)
          .ov(Object.assign({}, POSE.stretch, face('determined', look), { a3: 8, r3: 18, a1: -30, lean: 0 }), 180, E.back).to({ sx: 1, sy: 1 }, 260, E.spring)
          .to({ a3: 14 }, 140, E.io).to({ a3: 8 }, 140, E.io) // it says so here
          .wait(400).to(face('sheepish', look), 260, E.io).wait(600);
        goHome(q, 360);
      };
      const rush = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.droop, face('flat', look)), 320, E.heavy).wait(400).set({ h3: 0 })
          .to(Object.assign({}, POSE.neutral, face('flat', { lx: 2, ly: 0.4 }), { x: hx - 18 * k, a3: 62, r3: 6, lean: 6 }), 360, E.io); // fine. After you. All of you.
        const t0 = q.t, run = N * 190;
        for (let i = 0; i < N; i++) go(g, t0 + i * 190, 600);
        g.seq(jam, t0).to({ v: 0 }, 100, E.out).at(t0 + run + 600).to({ v: 1 }, 120, E.out);
        g.seq(load, t0 + 200).to({ v: 94 }, 700, E.in).wait(run - 300).to({ v: 70 }, 900, E.settle);
        q.wait(300).to(Object.assign({}, face('startled', { lx: 0.6, ly: 1.4 }), { lean: 12, rot: -4, a1: -40, a3: 44 }), 220, E.out) // whoosh
          .to({ lx: -2.2, ly: 1.2 }, run - 400, E.io).to(Object.assign({}, face('wince', { lx: -1, ly: 1 }), { rot: 0, lean: 4, sweat: 1 }), 260, E.io)
          .at(t0 + run + 700).to(Object.assign({}, face('curious', { lx: 2.4, ly: 0.4 }), { sweat: 0 }), 260, E.io).wait(500) // and there they all are again
          .to(Object.assign({}, POSE.droop, face('flat', { lx: 2.4, ly: 0.4 })), 340, E.heavy).wait(400).set({ h3: 1 });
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
          const cr = crowd.p.v * (1 + (N - 2) * 0.13), hp = hop.p.v, wp = wv.p.v, hu = (t - hopAt) / 460;
          const slot = (p) => qx0 + p * sp;
          const put = (q, p, i, row) => {
            let x = slot(p), y = row ? py - 9 * k : py, r = tilt[i % N] * (row ? -1 : 1), sy = 1;
            const lt = clamp(p - 2, 0, 1) * clamp(1 + (p - 2) * 0.13 - cr, 0, 1); // still on its way in
            if (lt > 0) { x += lt * lt * (W + 30 * k - x); y -= sin(PI * lt) * 12 * k; r += lt * 30; }
            if (hp > 0) y -= Math.max(0, sin(t * 0.0066 + ph[i % N] + row * 2)) * 2.2 * k * hp; // restless while they arrive; still once they are in
            const h = bump(wp - p);
            if (h > 0) { y -= h * 15 * k; sy += h * 0.16; }
            if (!row && hu > 0 && hu < 1 && Math.round(p) === hopSlot) { y -= sin(PI * hu) * 20 * k; r += 360 * E.io(hu); }
            if (!row) { const f = p - Math.floor(p); if (f > 0.02 && f < 0.98 && p <= N - 1) y -= sin(PI * f) * 5 * k; } // shuffles up one
            q.p.x = x; q.p.y = y; q.p.r = r; q.p.o = row ? 0.9 : 1; q.p.sy = sy;
          };
          for (let i = 0; i < N; i++) {
            const p = mod(i - vt), q = line[i];
            if (p <= N - 1) { put(q, p, i, 0); continue; }
            const u = N - p; // this one is going through the gate, and round to the back of the line
            if (u < 0.5) { const w = u * 2; q.p.x = lerp(qx0, tx - 70 * k, E.io(w)); q.p.y = py - Math.abs(sin(w * PI * 1.5)) * 10 * k; q.p.r = -20 * w; q.p.o = w > 0.72 ? (1 - w) / 0.28 : 1; q.p.sy = 1; }
            else { const w = (u - 0.5) * 2; q.p.x = lerp(W + 16 * k, slot(N - 1), E.out(w)); q.p.y = py - sin(w * PI) * 12 * k; q.p.r = 0; q.p.o = Math.min(1, w * 4); q.p.sy = 1; }
          }
          for (let i = 0; i < N - 1; i++) put(back[i], i + 0.5, i + 3, 1);
          { const lf = vt - Math.floor(vt), e = 1 - E.out(clamp(crowd.p.v * 1.2, 0, 1)), off = e * (W + 3 * lsp); // the lanes shuffle up with the line
            laneA.p.x = off - lf * lsp; laneB.p.x = lf * lsp - off; }
          rotor.p.r = -vt * 120 + sin(t * 0.03) * 5 * rat.p.v;
          lamp.p.o = busy ? 0 : jam.p.v * 0.9;
          { const u = (t - kick) / 900, kv = u > 0 && u < 1 ? -70 * (1 - u) * (1 - u) * Math.cos(u * PI * 2) : 0; needle.p.r = clamp(load.p.v + kv, -84, 94); }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { return n % 3 === 0 ? 'rush' : 'wait'; },
      };
    },
  });
})(ErrorStage);
