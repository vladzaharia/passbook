/* 504 gateway-timeout: "Nobody at the window". The Buddy holds number 1 at the box office, rings the bell twice and leans in.
 * Nobody comes. The clock moves on, a cobweb spreads, and it keeps your place in line, still hopeful. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, rel } = S;
  const sin = Math.sin, exp = Math.exp;

  // ---- beats (ms from mount), pool: tune here. Inflate runs to about 1100; the first ring lands as the eyes open.
  const T = { ring: 760, lean: 1700, lapse: 1750, clock: 2850, you: 3300, rest: 5000 };
  const GAP = [5000, 9000];

  S.scene('gateway-timeout', {
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [200, 640, 1000, 1400, 2000, 2700, 3400, 5000],
    build(ctx) {
      const { L, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const bx = x0 + (L.wide ? 0.66 : 0.68) * fw, hx = bx - 88 * k, ly = fy - 42 * k; // the booth, the Buddy's place in line, the counter
      const bell = { x: bx - 41 * k, y: ly }, win = { x: bx, y: fy - 63 * k }, ck = { x: bx + 30 * k, y: fy - 131 * k }, post = { x: x0 + (L.wide ? 0.09 : 0.1) * fw, y: fy };

      // ---- the world: a box office with nobody in it, a bell, a clock, a take-a-number post
      ctx.bg(P.floor(fy));
      const moon = ctx.add(P.disc(k, 9, 'f3'), { z: 1, o: 0 });
      ctx.add(P.glow(k, 44, 'g3', 0.5), { x: ck.x, y: ck.y, z: 1, o: ctx.dark ? 0.9 : 0.5 });
      const booth = ctx.add(P.booth(k), { x: bx, y: fy, z: 2 });
      const note = ctx.add(P.tag(k, 'BACK IN 5', 46), { x: win.x, y: ly, z: 3, pose: { sy: 0 } });
      const clock = ctx.add(P.clock(k, 15), { x: ck.x, y: ck.y, z: 3 });
      const hHour = ctx.add(P.hand(k, 7.5, 'sk fat'), { x: ck.x, y: ck.y, z: 3 });
      const hMin = ctx.add(P.hand(k, 11.5, 'sk'), { x: ck.x, y: ck.y, z: 3 });
      ctx.add(P.hand(k, 12.5, 'sdg thin', true), { x: ck.x, y: ck.y, z: 3, pose: { r: 204 } }); // the second hand, stopped
      const bellP = ctx.add(P.bell(k), { x: bell.x, y: bell.y, z: 6 });
      ctx.add(P.web(k), { x: bx - 30 * k, y: fy - 84 * k, z: 3, pose: { s: 1 } }); // in the window: it has been shut a while
      const web2 = ctx.add(P.web(k), { x: bx + 48 * k, y: fy - 118 * k, z: 3, pose: { s: 0, sx: -1, sy: -1 } }); // between the clock and the roof
      const web4 = ctx.add(P.web(k), { x: W, y: 0, z: 1, pose: { s: 0, sx: -1 } }); // and the corner of the page
      const tall = !L.wide && fy / k > 380, spx = hx - 52 * k, sp1 = Math.max(70 * k, fy - (tall ? 236 : 122) * k), sp2 = fy - 42 * k; // the spider: where it hangs, and how low it comes to look
      const thread = ctx.add(P.thread(k), { x: spx, y: 0, z: 6 }), spider = ctx.add(P.spider(k), { x: spx, y: -20 * k, z: 6 });
      const drop = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: -20 * k } }); // how much thread it has let out
      const postP = ctx.add(P.numberPost(k), { x: post.x, y: post.y, z: 2 });
      const weed = ctx.add(P.pass(k * 0.8, 'c3'), { z: 4, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(1, P.held.paddle('No. 1'));
      const hrs = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // hours gone by
      const paddle = { h1: 1, a1: -30, r1: 10 }; // number one, held up where the window can see it
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: -3, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, zz: 0, ex: 0, ask: 0, a2: -4, a3: 40, r2: -4, r3: 4 }, paddle, face('hopeful', { eo: 0.9 }), look);
      // One ring of the bell on seq q: the arm lifts, comes down, and the bell answers with a squash.
      const ring = (g, q) => {
        q.to({ a3: 26, r3: 12 }, 170, E.antic).to({ a3: 45, r3: 10 }, 80, E.in);
        g.seq(bellP, q.t).to({ sy: 0.68, sx: 1.14 }, 50, E.out).to({ sy: 1, sx: 1 }, 340, E.settle);
        return q.to({ a3: 36, r3: 10 }, 200, E.back);
      };

      // ---- the story: already in line with number one. Two rings, a lean in, nobody. A look at the clock, then at you: any minute now.
      const q0 = tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1, legs: 1, sh: 1 }, POSE.perk, paddle, face('hopeful', { lx: 2.2, ly: -0.7 }), { a3: 30, lean: -2 }))
        .at(T.ring);
      ring(tl, q0); q0.wait(40); ring(tl, q0)
        .at(T.lean).to(Object.assign({}, face('curious', { lx: 2.5, ly: -0.3 }), { lean: -11, a3: 50, r3: 4, sy: 1.03, sx: 0.98 }), 320, E.io) // leans in: hello?
        .wait(380).to(Object.assign({}, POSE.droop, paddle, face('flat', { eo: 0.55, lx: 2, ly: 0.2 }), { lean: -5, a3: 46, r3: 4 }), 380, E.heavy) // nobody
        .at(T.clock).to(face('worried', { lx: 1.9, ly: -2.2, lean: -2, sy: 1.02, sx: 0.99 }), 220, E.out) // is that the time
        .at(T.you).to(Object.assign({}, face('sheepish', { lx: look.lx, ly: look.ly }), { lean: 0, sy: 1.03, sx: 0.98, a1: -36, r1: 13 }), 300, E.back) // still first, though
        .wait(380).to(home, 420, E.io);
      tl.seq(hrs, T.lapse).to({ v: 1.25 }, 1300, E.io);
      tl.seq(web2, T.lapse + 200).to({ s: 0.8 }, 900, E.out);
      tl.seq(web4, T.lapse + 400).to({ s: tall ? 4.4 : 3 }, 1300, E.out);
      tl.seq(drop, T.lapse + 300).to({ v: sp1 + 6 * k }, 1200, E.io).to({ v: sp1 }, 420, E.settle); // long enough for a spider to move in

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0 }, POSE.neutral, paddle, face('neutral')), ms || 900, E.io).to(home, 320, E.io);
      const inn = (c) => ({ y: ly + c * 0.6 * k, clip: c }); // behind the counter, c units of it out of sight
      const pool = [
        { name: 'inside', fn(g) { // off round the back, and up behind the counter. Nobody in here either.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, paddle, face('determined', { lx: 2, ly: 0 }), { lean: 0 }), 220, E.io).to({ x: W + 70 * k }, 1500, E.in)
            .set(Object.assign({ x: win.x, s: 0.6, legs: 0, sh: 0, rot: 0 }, POSE.tuck, face('curious', { lx: 0, ly: -1 }), inn(76))).wait(360)
            .to(inn(36), 380, E.out).wait(300).to({ lx: -2.2 }, 160, E.io).wait(380).to({ lx: 2.2 }, 200, E.io).wait(380) // eyes over the counter
            .to(Object.assign(inn(12), face('flat', { eo: 0.62, lx: 0, ly: 0.6 })), 340, E.back).wait(260)
            .to(Object.assign({}, POSE.shrug, { sy: 1.04 }), 240, E.back).wait(900).to(Object.assign({}, POSE.tuck, { sy: 1 }), 220, E.io) // you see the problem
            .to(inn(76), 340, E.in)
            .set(Object.assign({ x: W + 70 * k, y: fy, s: 1, clip: 0, legs: 1, sh: 1 }, POSE.neutral, paddle, face('flat', { eo: 0.62, lx: -1.6, ly: 0.2 }))).wait(300);
          goHome(q, 1600);
        } },
        { name: 'night', fn(g) { // the clock runs on and the moon crosses the whole page. A yawn at midnight; still in line.
          const top = Math.max(40 * k, fy - 250 * k);
          g.seq(hrs, 300).to({ v: rel(2) }, 4600, E.io);
          g.seq(moon, 700).set({ x: W + 20 * k, y: top + 40 * k, o: 1 }).arc({ x: -24 * k, y: top + 40 * k }, 3600, 40 * k, E.io).set({ o: 0 });
          g.seq(b, 0).to(Object.assign({}, POSE.neutral, paddle, face('curious', { lx: 1.8, ly: -2 }), { lean: 0 }), 260, E.io).wait(500)
            .to({ lx: 2.4, ly: -1.8 }, 200, E.io).to({ lx: -2.4, ly: -1.6 }, 3300, E.io) // watches it all the way over
            .par({ mo: 1, mor: [1.5, 2], eo: 0.2, sy: 1.07, sx: 0.96, a3: 40 }, 500, E.io, 1300).par({ mo: 0, eo: 0.5, sy: 0.97, sx: 1.02, a3: 30 }, 500, E.io, 2000) // a yawn
            .to(face('hopeful', { eo: 0.9, lx: look.lx, ly: look.ly }), 300, E.io).wait(500).to(home, 300, E.io);
        } },
        { name: 'roof', fn(g) { // up on the roof to check the clock is going. It is. That is the problem.
          const rx = ck.x - 44 * k, ry = fy - 118 * k;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, paddle, face('determined', { lx: 1.6, ly: -2 }), { lean: 0 }), 220, E.io)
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
          g.seq(b, 300).to(Object.assign({}, POSE.neutral, paddle, face('curious', { lx: 2.4, ly: 1 }), { lean: 0 }), 240, E.io).wait(1100)
            .to(face('hopeful', { lx: 2.2, ly: 1.4, a3: 40, r3: 6 }), 240, E.back).to({ a3: 30 }, 160, E.io).to({ a3: 44 }, 160, E.io).to({ a3: 30 }, 160, E.io) // a wave: you waiting too?
            .to(face('neutral', { lx: 1.2, ly: 1.6, a3: 18, r3: 0 }), 200, E.io).to({ lx: -2.4, ly: 1.4 }, 1500, E.in).wait(800) // no. Off it goes.
            .to(face('flat', { eo: 0.55, lx: look.lx, ly: look.ly }), 240, E.io).wait(500).to(home, 360, E.io);
        } },
        { name: 'spider', fn(g) { // somebody else in the queue at last. Number two?
          g.seq(drop, 0).to({ v: sp2 }, 1500, E.io).wait(2100).to({ v: sp1 - 6 * k }, 1000, E.io).to({ v: sp1 }, 400, E.settle);
          g.seq(b, 400).to(Object.assign({}, POSE.neutral, paddle, face('curious', { lx: -1.8, ly: -2.4 }), { lean: 0 }), 260, E.io).to({ lx: -2.5, ly: -0.5 }, 850, E.io) // follows it all the way down
            .to(Object.assign({}, POSE.perk, face('hopeful', { lx: -2.5, ly: -0.5 }), { lean: 5, a1: -36, r1: 14 }), 240, E.back) // shows it the number
            .to({ r1: 9 }, 150, E.io).to({ r1: 14 }, 150, E.io).wait(700)
            .to({ lx: -2.2, ly: -1.8 }, 500, E.io).to(face('flat', { eo: 0.62, lx: -1.6, ly: -2.6, a1: -30, r1: 10, lean: 0 }), 400, E.io).wait(500) // it had no number
            .to({ lx: look.lx, ly: look.ly }, 260, E.io).wait(240).to(home, 300, E.io);
        } },
      ];
      // Taps on the set: the bell rings, the clock hands go round once, the window gets a knock, the post nods, the spider goes back up.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, whirl = -1e9, thump = -1e9, nod = -1e9, zip = -1e9, swing = -1e9, swung = 0;
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const relay = P.taps(ctx, [
        { r: 20 * k, at: () => (live() ? { x: bell.x, y: bell.y - 6 * k } : null), fn() { want = 'ding'; relay(b); } },
        { r: 22 * k, at: () => (live() ? ck : null), fn(x, y) { if (now - whirl > 1500) whirl = now; seen(x, y); } },
        { r: 32 * k, at: () => (live() ? win : null), fn(x, y) { thump = now; seen(x, y); } },
        { r: 20 * k, at: () => (live() ? { x: post.x, y: post.y - 40 * k } : null), fn(x, y) { nod = now; seen(x, y); } },
        { r: 18 * k, at: () => (live() ? { x: spider.p.x, y: spider.p.y + 6 * k } : null), fn(x, y) { if (now - zip > 1700) zip = now; seen(x, y); } },
      ]);
      // Taps on the Buddy: it rings for you. Every third tap the window answers, in writing.
      const ding = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, paddle, face('neutral', { lx: 2, ly: -0.6 }), { lean: 0 }), 160, E.io);
        ring(g, q).to(Object.assign({}, POSE.perk, paddle, face('hopeful', { lx: 2.3, ly: -0.6 })), 200, E.back).wait(900).to(face('hopeful', { eo: 0.9, lx: look.lx, ly: look.ly }), 260, E.io).wait(200).to(home, 300, E.io);
      };
      const backin = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, paddle, face('neutral', { lx: 2, ly: -0.6 }), { lean: 0 }), 160, E.io);
        ring(g, q);
        g.seq(note, q.t + 200).to({ sy: 1 }, 320, E.back).wait(3700).to({ sy: 0 }, 260, E.in);
        g.seq(hrs, q.t + 1500).to({ v: rel(5 / 60) }, 1500, E.io);
        q.wait(300).to(Object.assign({}, POSE.perk, face('aha', { lx: 2.2, ly: -0.4 }), { a1: -38, r1: 14 }), 200, E.back).wait(600) // five minutes. And it is number one.
          .to(face('curious', { lx: 1.9, ly: -2.2 }), 220, E.io).wait(1300) // one, two, three, four, five
          .to(face('flat', { lx: 2.2, ly: -0.4, a1: -30, r1: 10 }), 300, E.io).wait(300)
          .to({ rot: 22, lean: 0, sy: 0.93, sx: 1.04, a3: 66, r3: 6, eo: 0.12 }, 500, E.heavy).wait(900).to({ rot: 0, sy: 1, sx: 1 }, 400, E.io).to(home, 300, E.io); // head down on the counter
      };
      return {
        pool, extra: [{ name: 'ding', fn: ding }, { name: 'backin', fn: backin }],
        frame(t, dt, gu) {
          now = t;
          if (whirl === -1) whirl = t;
          const wu = (t - whirl) / 1400, wh = wu > 0 && wu < 1 ? 360 * (E.soft(wu) - 1) : 0; // one extra turn of the hands, eased, then still
          hMin.p.r = hrs.p.v * 360 + wh;
          hHour.p.r = 62 + hrs.p.v * 30 + wh / 12;
          clock.p.r = wu > 0 && wu < 1 ? sin(wu * Math.PI * 2) * 2.5 * (1 - wu) : 0;
          { // the spider on its thread: still, except for a swing that dies away after it moves
            const u = (t - zip) / 1700, up = u > 0 && u < 1 ? 0.82 * (u < 0.22 ? E.out(u / 0.22) : 1 - E.io((u - 0.22) / 0.78)) : 0;
            const len = drop.p.v * (1 - up), moved = Math.abs(len - swung) > 0.4 * k;
            swung = len;
            if (moved) swing = t;
            const st = t - swing, a = st > 0 && !moved ? sin(st / 330) * 4 * exp(-st / 900) : 0, ar = a * Math.PI / 180;
            thread.p.sy = Math.max(len, 1); thread.p.o = len > 2 ? 1 : 0; thread.p.r = a;
            spider.p.x = spx - sin(ar) * len; spider.p.y = Math.cos(ar) * len; spider.p.r = a * 1.6;
          }
          { const u = (t - thump) / 520; if (u > 0 && u < 1) { const w = sin(u * Math.PI * 2) * 0.8 * (1 - u); booth.p.r = w; bellP.p.y -= Math.abs(w) * 2 * k; } }
          { const u = (t - nod) / 600; if (u > 0 && u < 1) postP.p.r = sin(u * Math.PI * 2) * 4 * (1 - u); }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'backin' : 'ding'; },
      };
    },
  });
})(ErrorStage);
