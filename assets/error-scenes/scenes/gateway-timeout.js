/* 504 gateway-timeout: "Nobody at the window". The Buddy took number 1 and rings the bell at the box office. The window
 * stays dark, the clock runs through the afternoon, a cobweb grows. It is still first in line. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, rel } = S;
  const sin = Math.sin;

  // ---- beats (ms from mount), pool: tune here
  const T = { enter: 60, ring: 1000, hope: 1200, ring2: 1950, lapse: 2300, peer: 2600, web: 3100, clock: 4100, you: 4700, rest: 5500 };
  const GAP = [2600, 5200];
  const CAP = 26;

  S.scene('gateway-timeout', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const bx = x0 + (L.wide ? 0.66 : 0.68) * fw, hx = bx - 88 * k, ly = fy - 42 * k; // the booth, the Buddy's place in line, the counter
      const bell = { x: bx - 41 * k, y: ly }, win = { x: bx, y: fy - 63 * k }, ck = { x: bx + 30 * k, y: fy - 131 * k }, post = { x: x0 + (L.wide ? 0.09 : 0.1) * fw, y: fy };
      const DIM = ctx.dark ? 0.2 : 0.08, NIGHT = ctx.dark ? 0.56 : 0.4;

      // ---- the world: a box office with nobody in it, a bell, a clock, a take-a-number post
      ctx.bg(P.floor(fy));
      const moon = ctx.add(P.disc(k, 9, 'f3'), { z: 1, o: 0 });
      ctx.add(P.glow(k, 44, 'g3', 0.5), { x: ck.x, y: ck.y, z: 1, o: ctx.dark ? 0.9 : 0.5 });
      const booth = ctx.add(P.booth(k), { x: bx, y: fy, z: 2 });
      const note = ctx.add(P.tag(k, 'BACK IN 5', 46), { x: win.x, y: ly, z: 3, pose: { sy: 0 } });
      const clock = ctx.add(P.clock(k, 15), { x: ck.x, y: ck.y, z: 3 });
      const hHour = ctx.add(P.hand(k, 7.5, 'sk fat'), { x: ck.x, y: ck.y, z: 3 });
      const hMin = ctx.add(P.hand(k, 11.5, 'sk'), { x: ck.x, y: ck.y, z: 3 });
      const hSec = ctx.add(P.hand(k, 12.5, 'sdg thin', true), { x: ck.x, y: ck.y, z: 3 });
      const bellP = ctx.add(P.bell(k), { x: bell.x, y: bell.y, z: 6 });
      const web1 = ctx.add(P.web(k), { x: bx - 30 * k, y: fy - 84 * k, z: 3, pose: { s: 0 } }); // in the window
      const web2 = ctx.add(P.web(k), { x: bx + 48 * k, y: fy - 118 * k, z: 3, pose: { s: 0, sx: -1, sy: -1 } }); // between the clock and the roof
      const web3 = ctx.add(P.web(k), { z: 6, o: 0, pose: { s: 0 } }); // on the Buddy itself
      const web4 = ctx.add(P.web(k), { x: W, y: 0, z: 1, pose: { s: 0, sx: -1 } }); // and the corner of the page
      const tall = !L.wide && fy / k > 380, spx = hx - 52 * k, sp1 = Math.max(70 * k, fy - (tall ? 236 : 122) * k), sp2 = fy - 42 * k; // the spider: where it hangs, and how low it comes to look
      const thread = ctx.add(P.thread(k), { x: spx, y: 0, z: 6 }), spider = ctx.add(P.spider(k), { x: spx, y: -20 * k, z: 6 });
      const drop = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: -20 * k } }); // how much thread it has let out
      ctx.add(P.numberPost(k), { x: post.x, y: post.y, z: 2 });
      const weed = ctx.add(P.pass(k * 0.8, 'c3'), { z: 4, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(1, P.held.paddle('No. 1'));
      const fx = ctx.fx(7, CAP);
      const dim = ctx.add({ html: '', w: W, h: L.H }, { z: 8, o: 0, css: 'background:#05060b' }); // the afternoon going, as a wash over the whole stage
      const hrs = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // hours gone by
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1.02, sy: 0.96, lean: -4, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, zz: 0, ex: 0, ask: 0, h1: 0, a1: -26, a2: -4, a3: 52, r1: -4, r2: -5, r3: 4 }, face('flat', { eo: 0.62 }), look);
      const chime = (n) => { for (let i = 0; i <= (n || 0); i++) fx.emit({ k: 'ring', x: bell.x, y: bell.y - 9 * k, sz: (4 + i * 3) * k, grow: 2.6, life: 520 + i * 120, c: C.gold, lw: 1.5 * k, a: 0.9 - i * 0.2, fout: 320 }); };
      const puff = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-8, 8) * k, y: y + span(-4, 4) * k, vx: span(-0.04, 0.04), vy: span(-0.05, -0.01), life: span(500, 900), sz: span(3, 6) * k, c: C.line, a: 0.3, fout: 400 }); };
      // One ring of the bell on seq q: the arm lifts, comes down, and the bell answers.
      const ring = (g, q, n) => {
        q.to({ a3: 26, r3: 12 }, 170, E.antic).to({ a3: 45, r3: 10 }, 80, E.in);
        g.seq(bellP, q.t).to({ sy: 0.68, sx: 1.14 }, 50, E.out).to({ sy: 1, sx: 1 }, 340, E.settle);
        g.call(q.t, () => chime(n));
        return q.to({ a3: 36, r3: 10 }, 200, E.back);
      };

      // ---- the story: in, a ring, a polite wait, and then the whole afternoon
      const q0 = tl.seq(b, 0).set(Object.assign({ x: x0 - 64 * k, y: fy, o: 1 }, POSE.neutral, face('happy'), { lx: 1.6, ly: -0.4 }))
        .at(T.enter).to({ x: hx }, 560, E.out).to(Object.assign({}, POSE.perk, { lx: 2, ly: -0.6 }), 130, E.back).at(T.ring - 250);
      ring(tl, q0, 1).at(T.hope).to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2.2, ly: -0.6 })), 200, E.back) // any second now
        .at(T.ring2 - 250).to(face('neutral', { lx: 2.2, ly: -0.4, sx: 1, sy: 1 }), 160, E.io);
      ring(tl, q0, 1); q0.wait(40); ring(tl, q0, 2)
        .at(T.peer).to(Object.assign({}, face('curious', { lx: 2.4, ly: -0.2 }), { lean: -12, a1: -8, r1: 4, a3: 50, r3: 4 }), 320, E.io) // leans in: hello?
        .wait(260).par({ l2: -20 }, 110, E.out).par({ l2: 0 }, 110, E.in, 110).par({ l2: -20 }, 110, E.out, 300).par({ l2: 0 }, 110, E.in, 410).par({ l2: -20 }, 110, E.out, 600).par({ l2: 0 }, 110, E.in, 710)
        .at(T.web + 200).to(Object.assign({}, POSE.droop, face('flat', { eo: 0.5, lx: 1.6, ly: 0.6 }), { lean: -6, a3: 52, r3: 4 }), 600, E.heavy) // the wind goes out of it
        .at(T.clock).to(face('worried', { lx: 1.9, ly: -2.2, lean: -2, sy: 1.03, sx: 0.98 }), 220, E.out) // is that the time
        .at(T.you).to(Object.assign({}, POSE.shrug, face('flat', { eo: 0.62, lx: look.lx, ly: look.ly }), { lean: 0, sy: 1.04, sx: 0.97 }), 260, E.back).wait(160).to(home, 300, E.io);
      tl.seq(hrs, T.lapse).to({ v: 4 }, T.you - T.lapse, E.io);
      tl.seq(dim, T.lapse).to({ o: DIM }, T.you - T.lapse, E.io);
      tl.seq(web1, T.web).to({ s: 1 }, 800, E.out);
      tl.seq(web2, T.web + 350).to({ s: 0.8 }, 800, E.out);
      tl.seq(web4, T.web + 500).to({ s: tall ? 4.4 : 3 }, 1300, E.out);
      tl.seq(drop, T.clock - 500).to({ v: sp1 + 8 * k }, 1000, E.io).to({ v: sp1 }, 420, E.settle); // long enough for a spider to move in

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0 }, POSE.neutral, face('neutral')), ms || 900, E.io).to(home, 300, E.io);
      const inn = (c) => ({ y: ly + c * 0.6 * k, clip: c }); // behind the counter, c units of it out of sight
      const pool = [
        { name: 'ring', fn(g) { // three rings, each less polite. Something answers: the bell's own echo.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2, ly: -0.6 }), { lean: 0 }), 220, E.io);
          ring(g, q, 0); q.wait(520); ring(g, q, 1); q.wait(120); ring(g, q, 1); ring(g, q, 2); ring(g, q, 2);
          q.to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2.3, ly: -0.6 }), { lean: -6 }), 220, E.back).wait(800);
          g.call(q.t, () => fx.emit({ k: 'ring', x: win.x, y: win.y, sz: 5 * k, grow: 3, life: 900, c: C.muted, lw: k, a: 0.5, fout: 500 }));
          q.to(face('aha', { lx: 2.4, ly: -0.6, sy: 1.06, sx: 0.96 }), 140, E.out).wait(900) // !
            .to(Object.assign({}, POSE.droop, face('flat', { lx: 1.6, ly: 0.8, lean: -2 })), 500, E.heavy).wait(600);
          goHome(q, 300);
        } },
        { name: 'inside', fn(g) { // off round the back, and up behind the counter. Nobody in here either.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2, ly: 0 }), { lean: 0 }), 220, E.io).to({ x: W + 70 * k }, 1500, E.in)
            .set(Object.assign({ x: win.x, s: 0.6, legs: 0, sh: 0, rot: 0 }, POSE.tuck, face('curious', { lx: 0, ly: -1 }), inn(76))).wait(360)
            .to(inn(36), 380, E.out).wait(300).to({ lx: -2.2 }, 160, E.io).wait(380).to({ lx: 2.2 }, 200, E.io).wait(380) // eyes over the counter
            .to(Object.assign(inn(12), face('flat', { eo: 0.62, lx: 0, ly: 0.6 })), 340, E.back).wait(260)
            .to(Object.assign({}, POSE.shrug, { sy: 1.04 }), 240, E.back).wait(900).to(Object.assign({}, POSE.tuck, { sy: 1 }), 220, E.io) // you see the problem
            .to(inn(76), 340, E.in)
            .set(Object.assign({ x: W + 70 * k, y: fy, s: 1, clip: 0, legs: 1, sh: 1 }, POSE.neutral, face('flat', { eo: 0.62, lx: -1.6, ly: 0.2 }))).wait(300);
          goHome(q, 1600);
        } },
        { name: 'night', fn(g) { // the clock runs on, the moon crosses the whole page, the house lights follow it down and back.
          const top = Math.max(40 * k, fy - 250 * k);
          g.seq(hrs, 300).to({ v: rel(12) }, 4600, E.io);
          g.seq(dim, 500).to({ o: NIGHT }, 1300, E.io).wait(1700).to({ o: DIM }, 1300, E.io);
          g.seq(moon, 700).set({ x: W + 20 * k, y: top + 40 * k, o: 1 }).arc({ x: -24 * k, y: top + 40 * k }, 3600, 40 * k, E.io).set({ o: 0 });
          g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('curious', { lx: 1.8, ly: -2 }), { lean: 0 }), 260, E.io).wait(500)
            .to({ lx: 2.4, ly: -1.8 }, 200, E.io).to({ lx: -2.4, ly: -1.6 }, 3300, E.io) // watches it all the way over
            .par({ mo: 1, mor: [1.5, 2], eo: 0.2, sy: 1.07, sx: 0.96, a1: -40, a3: 40 }, 500, E.io, 1300).par({ mo: 0, eo: 0.5, sy: 0.97, sx: 1.02, a1: -26, a3: 30 }, 500, E.io, 2000) // a yawn at midnight
            .to(face('flat', { eo: 0.62, lx: look.lx, ly: look.ly }), 300, E.io).wait(500).to(home, 300, E.io);
        } },
        { name: 'web', fn(g) { // stands still long enough to be built on.
          const w = { x: hx + 26 * k, y: fy - 46 * k };
          const q = g.seq(b, 0).to(Object.assign({}, face('sleepy', { lx: 0.6, ly: 0.8 }), { zz: 1 }), 500, E.io).wait(1500);
          g.seq(web3, 500).set({ x: w.x, y: w.y, r: -8, o: 1, s: 0 }).to({ s: 1.5 }, 1400, E.out);
          q.to(face('startled', { zz: 0, lx: 1.8, ly: 0.6, sy: 1.08, sx: 0.94, ex: 1 }), 110, E.out).wait(500)
            .to({ rot: -7 }, 90, E.io).to({ rot: 7 }, 110, E.io).to({ rot: -6 }, 110, E.io).to({ rot: 5 }, 110, E.io).to({ rot: 0, ex: 0 }, 110, E.io); // and shakes like a wet dog
          g.seq(web3, q.t - 420).to({ r: 30, x: w.x + 14 * k }, 300, E.io).to({ y: fy - 4 * k, r: 80, o: 0 }, 520, E.in);
          g.call(q.t + 400, () => puff(w.x + 14 * k, fy - 6 * k, 3));
          q.to(Object.assign({}, POSE.neutral, face('wince', { lx: 1.4, ly: 1.6 })), 200, E.io).wait(300)
            .to({ a1: -6, a3: 6, r1: 6, r3: 2 }, 110, E.io).to({ r1: 2, r3: 6 }, 110, E.io).to({ r1: 6, r3: 2 }, 110, E.io).to({ r1: 2, r3: 6 }, 110, E.io).wait(200); // dusts itself off
          goHome(q, 300);
        } },
        { name: 'roof', fn(g) { // up on the roof to check the clock is going. It is. That is the problem.
          const rx = ck.x - 44 * k, ry = fy - 118 * k;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 1.6, ly: -2 }), { lean: 0 }), 220, E.io)
            .to(Object.assign({}, POSE.squash, POSE.tuck), 220, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up), 120, E.out).arc({ x: rx, y: ry }, 640, 60 * k, E.io)
            .to(Object.assign({}, POSE.squash, POSE.neutral), 120, E.out).to({ sx: 1, sy: 1 }, 260, E.spring);
          g.seq(booth, q.t - 380).to({ sy: 0.985 }, 80, E.out).to({ sy: 1 }, 320, E.settle);
          q.to(face('curious', { lx: 2, ly: -0.4, lean: -10, a3: 62, r3: 4 }), 300, E.io).wait(500) // an ear to it
            .to({ a3: 40, r3: 8 }, 140, E.antic).to({ a3: 66, r3: 8 }, 90, E.in);
          g.call(q.t, () => { whirl = -1; });
          q.to({ a3: 50, r3: 2 }, 200, E.back).to(face('startled', { lx: 2, ly: -0.4, lean: 0 }), 140, E.out).wait(1500) // gives it a tap. It did not need one.
            .to(face('flat', { eo: 0.62, lx: look.lx, ly: L.wide ? 1.2 : 2, a3: 18, r3: 0 }), 300, E.io).wait(700)
            .to(Object.assign({}, POSE.squash, POSE.tuck, { lx: -2, ly: 1.6 }), 200, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up), 110, E.out).arc({ x: hx, y: fy }, 600, 40 * k, E.io)
            .to(Object.assign({}, POSE.squash, POSE.neutral), 110, E.out).to({ sx: 1, sy: 1 }, 260, E.spring);
          goHome(q, 200);
        } },
        { name: 'tumble', fn(g) { // the only other thing in the queue all day rolls in from one edge of the page and out of the other.
          const y = fy - 11 * k, hop = (at, h) => g.seq(weed, at).to({ y: y - h * k }, 240, E.qo).to({ y }, 240, E.qi).to({ y: y - h * 0.4 * k }, 150, E.qo).to({ y }, 150, E.qi);
          g.seq(weed, 0).set({ x: W + 24 * k, y, r: 0, o: 1 }).to({ x: hx + 96 * k, r: -560 }, 1900, E.out).wait(900).to({ x: -30 * k, r: -1500 }, 2600, E.in).set({ o: 0 });
          hop(200, 22); hop(1000, 12); hop(3200, 10); hop(4300, 24);
          g.seq(b, 300).to(Object.assign({}, POSE.neutral, face('curious', { lx: 2.4, ly: 1 }), { lean: 0 }), 240, E.io).wait(1100)
            .to(face('hopeful', { lx: 2.2, ly: 1.4, a3: 40, r3: 6 }), 240, E.back).to({ a3: 30 }, 160, E.io).to({ a3: 44 }, 160, E.io).to({ a3: 30 }, 160, E.io) // a wave: you waiting too?
            .to(face('neutral', { lx: 1.2, ly: 1.6, a3: 18, r3: 0 }), 200, E.io).to({ lx: -2.4, ly: 1.4 }, 1500, E.in).wait(800) // no. Off it goes.
            .to(face('sad', { lx: look.lx, ly: look.ly }), 240, E.io).to({ sy: 1.05 }, 320, E.io).to({ sy: 0.95, sx: 1.03 }, 520, E.io).wait(200).to(home, 300, E.io);
        } },
        { name: 'spider', fn(g) { // somebody else in the queue at last. Number two?
          g.seq(drop, 0).to({ v: sp2 }, 1500, E.io).wait(2100).to({ v: sp1 - 6 * k }, 1000, E.io).to({ v: sp1 }, 400, E.settle);
          g.seq(b, 400).to(Object.assign({}, POSE.neutral, face('curious', { lx: -1.8, ly: -2.4 }), { lean: 0 }), 260, E.io).to({ lx: -2.5, ly: -0.5 }, 850, E.io) // follows it all the way down
            .to(Object.assign({}, POSE.perk, face('hopeful', { lx: -2.5, ly: -0.5 }), { lean: 5 }), 220, E.back).set({ h1: 1 }).to({ a1: -34, r1: 12 }, 240, E.back) // shows it the number
            .to({ r1: 8 }, 150, E.io).to({ r1: 12 }, 150, E.io).wait(700)
            .to({ lx: -2.2, ly: -1.8 }, 500, E.io).to(face('flat', { eo: 0.62, lx: -1.6, ly: -2.6, a1: -26, r1: -4, lean: 0 }), 400, E.io).set({ h1: 0 }).wait(500) // it had no number
            .to({ lx: look.lx, ly: look.ly }, 260, E.io).wait(240).to(home, 300, E.io);
        } },
      ];
      // Taps on the set: the bell rings, the clock runs away with itself, the window gets a knock, the post gives another number, the spider goes back up.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, whirl = -1e9, thump = -1e9, zip = -1e9;
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const relay = P.taps(ctx, [
        { r: 20 * k, at: () => (live() ? { x: bell.x, y: bell.y - 6 * k } : null), fn() { want = 'ding'; relay(b); } },
        { r: 22 * k, at: () => (live() ? ck : null), fn(x, y) { whirl = now; seen(x, y); } },
        { r: 32 * k, at: () => (live() ? win : null), fn(x, y) { thump = now; seen(x, y); } },
        { r: 20 * k, at: () => (live() ? { x: post.x, y: post.y - 40 * k } : null), fn(x, y) { fx.emit({ k: 'pass', x: post.x + 12 * k, y: post.y - 42 * k, vx: span(0.03, 0.09), vy: -0.12, g: 0.0006, vr: span(-0.3, 0.3), sz: 9 * k, c: C.gold, fl: fy + span(3, 10) * k, lie: span(-8, 8), life: 5000, fout: 500 }); seen(x, y); } },
        { r: 18 * k, at: () => (live() ? { x: spider.p.x, y: spider.p.y + 6 * k } : null), fn(x, y) { if (now - zip > 1700) zip = now; seen(x, y); } },
      ]);
      // Taps on the Buddy: it rings for you. Every third tap the window answers, in writing.
      const ding = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('neutral', { lx: 2, ly: -0.6 }), { lean: 0 }), 160, E.io);
        ring(g, q, 2).to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2.3, ly: -0.6 })), 200, E.back).wait(900).to(face('flat', { eo: 0.62, lx: look.lx, ly: look.ly }), 260, E.io).wait(200).to(home, 300, E.io);
      };
      const backin = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('neutral', { lx: 2, ly: -0.6 }), { lean: 0 }), 160, E.io);
        ring(g, q, 2);
        g.seq(note, q.t + 200).to({ sy: 1 }, 320, E.back).wait(3700).to({ sy: 0 }, 260, E.in);
        g.seq(hrs, q.t + 1500).to({ v: rel(5) }, 1500, E.io);
        q.wait(300).to(Object.assign({}, POSE.perk, face('aha', { lx: 2.2, ly: -0.4 })), 160, E.out).set({ h1: 1 }).to({ a1: -30, r1: 12 }, 260, E.back).wait(600) // five minutes. And it is number one.
          .to(face('curious', { lx: 1.9, ly: -2.2 }), 220, E.io).wait(1300) // one, two, three, four, five
          .to(face('flat', { lx: 2.2, ly: -0.4, a1: -26, r1: -4 }), 300, E.io).set({ h1: 0 }).wait(300)
          .to({ rot: 26, lean: 0, sy: 0.92, sx: 1.05, a3: 70, r3: 6, eo: 0.12 }, 500, E.heavy).wait(900).to({ rot: 0, sy: 1, sx: 1 }, 400, E.io).to(home, 300, E.io); // face down on the counter
      };
      return {
        pool, extra: [{ name: 'ding', fn: ding }, { name: 'backin', fn: backin }],
        frame(t, dt, gu) {
          now = t;
          if (whirl === -1) whirl = t;
          const wu = (t - whirl) / 1700, wh = wu > 0 && wu < 1 ? 1080 * (E.out(wu) - 1) : 0, sec = Math.floor(t / 1000);
          hMin.p.r = hrs.p.v * 360 + wh;
          hHour.p.r = 62 + hrs.p.v * 30 + wh / 12;
          hSec.p.r = (sec - 1 + E.settle(Math.min(1, (t - sec * 1000) / 260))) * 6 + wh * 2;
          if (wu > 0 && wu < 1) clock.p.r = sin(wu * Math.PI * 5) * 5 * (1 - wu);
          { // the spider on its thread: it sways, and a tap sends it up for a moment
            const u = (t - zip) / 1700, up = u > 0 && u < 1 ? 0.82 * (u < 0.22 ? E.out(u / 0.22) : 1 - E.io((u - 0.22) / 0.78)) : 0;
            const len = drop.p.v * (1 - up), a = sin(t / 1900) * 1.8 + sin(t / 730) * 0.5, ar = a * Math.PI / 180;
            thread.p.sy = Math.max(len, 1); thread.p.o = len > 2 ? 1 : 0; thread.p.r = a;
            spider.p.x = spx - sin(ar) * len; spider.p.y = Math.cos(ar) * len; spider.p.r = a * 1.6;
          }
          { const u = (t - thump) / 520; if (u > 0 && u < 1) { const w = sin(u * Math.PI * 3) * 1.3 * (1 - u); booth.p.r = w; bellP.p.y -= Math.abs(w) * 2 * k; } }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'backin' : 'ding'; },
      };
    },
  });
})(ErrorStage);
