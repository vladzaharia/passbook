/* gone: "The empty plinth". One pass on a cushion under a lamp. The Buddy reaches for it and, at the touch, it goes down into the plinth.
 * A card comes up where it stood, the lamp lets the light down, and the Buddy shows you the cushion: it was here. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, RAD = Math.PI / 180;

  // ---- beats (ms from mount), pool: tune here
  const T = { touch: 520, fall: 720, gone: 1250, hand: 1750, peer: 2450, card: 3050, read: 3350, dim: 3950, you: 4750, rest: 5400 };
  const GAP = [2600, 5200];
  const CAP = 30;

  S.scene('gone', {
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [200, 640, 1000, 1500, 2200, 3200, 4200, 5400],
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const ph = 58, px = x0 + (L.wide ? 0.62 : 0.57) * fw, top = fy - (ph - 4.6) * k; // the plinth and the top of its cushion
      const hx = px - 62 * k, sunk = top + 33 * k; // the pass, all the way down inside the plinth
      const ly = Math.max(8 * k, fy - (L.wide ? 252 : 400) * k), bh = (top + 2 * k - ly) / k - 16; // the lamp, and how far its light falls
      const GLOW = ctx.dark ? 0.9 : 0.7;

      // ---- the world: a plinth, a lamp over it, what was on it
      ctx.bg(P.floor(fy));
      const th = ctx.add(P.thread(k), { x: px, y: 0, z: 1, pose: { sy: ly } });
      const beam = ctx.add(P.beam(k, 16, 66, bh, 'g3', ctx.dark ? 0.5 : 0.62), { x: px, y: ly + 16 * k, z: 1 });
      const glow = ctx.add(P.glow(k, 40, 'g3', 0.55), { x: px, y: top - 13 * k, z: 1, o: 0 });
      const lamp = ctx.add(P.lamp(k), { x: px, y: ly, z: 3 });
      const lv = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 1 } }); // how much light the lamp gives
      const plinth = ctx.add(P.plinth(k, ph), { x: px, y: fy, z: 3 });
      const tent = ctx.add(P.tent(k, 'GONE', 34), { x: px, y: top + 0.6 * k, z: 3, pose: { sy: 0 } });
      const pass = ctx.add(P.mk(k, 22, 31, 11, 31, '<rect class="c1" x=".75" y=".75" width="20.5" height="29.5" rx="3"/><path class="hl" d="M4.5 5.5h9"/><path class="thin hl" d="M4.5 22h13M4.5 25.5h8"/>'), { x: px, y: top, z: 2, pose: { r: -5 } }); // behind the plinth, so it can go down into it
      const ghost = ctx.add(P.pass(k, null, true), { z: 4, o: 0 });
      const glint = ctx.add(P.star4(k, 3.4, 'f3'), { z: 6, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      const fx = ctx.fx(7, CAP);
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 2, fan: 0, o: 1, legs: 1, sh: 1, l1: 0, l2: 0, ex: 0, ask: 0, sweat: 0, tear: 0, a1: -14, a2: 2, a3: 44, r1: -3, r2: -2, r3: 5 }, face('sad'), look);
      const twinkle = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'spark', x: x + span(-6, 6) * k, y: y + span(-6, 6) * k, vx: span(-0.2, 0.2), vy: span(-0.3, -0.05), g: 0.0006, life: 620, sz: 2.2 * k, c: C.gold, fout: 260 }); };
      const puff = (x, y, n, vx) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-8, 8) * k, y: y + span(-3, 3) * k, vx: (vx || 0) + span(-0.05, 0.05), vy: span(-0.05, -0.01), life: span(500, 900), sz: span(3, 6) * k, c: C.line, a: 0.3, fout: 400 }); };
      const retract = (g, at) => { // it shivers, stands up straight, and goes down into the plinth. No particles: it is not the Buddy.
        g.seq(pass, at).to({ r: -9 }, 60, E.out).to({ r: -2 }, 70, E.io).to({ r: -7 }, 60, E.io).to({ r: 0 }, 60, E.io).par({ o: 0 }, 150, E.in, 330).to({ y: sunk, sx: 0.88 }, 480, E.in);
        g.seq(plinth, at + 250 + 400).to({ sy: 0.975 }, 80, E.out).to({ sy: 1 }, 300, E.settle); // and the plinth swallows
        g.seq(glow, at + 250).to({ s: 0.6 }, 450, E.in);
      };
      const rise = (g, at, up) => g.seq(pass, at).set({ y: sunk, sx: 0.88, sy: 1, r: 0, o: 0 }).par({ o: 0.92 }, 120, E.out).to({ y: top + (1 - up) * 31 * k, sx: 0.88 + 0.12 * up }, 420, E.out);

      // ---- the story: there it is; there it was
      const q0 = tl.seq(b, 0).set(Object.assign({ x: hx - 76 * k, y: fy, o: 1 }, POSE.neutral, face('happy', { lx: 2.4, ly: -1 }), { lean: -9, a3: 28, r3: 2 }))
        .par({ a3: 45, r3: 10 }, 360, E.out, 150).to({ x: hx, lean: -5 }, 500, E.out) // there it is
        .at(T.touch + 130).to(Object.assign({}, face('startled', { lx: 2.3, ly: -0.6 }), { ex: 1, a3: 33, r3: 0, lean: 6, sy: 1.08, sx: 0.95 }), 110, E.out).to({ sy: 1, sx: 1 }, 260, E.settle) // at the touch
        .at(T.gone).to(Object.assign({}, face('worried', { lx: 2.3, ly: -0.3 }), { ex: 0, a3: 45, r3: 10, lean: -5 }), 220, E.io).to({ a3: 53, r3: 6 }, 130, E.io).to({ a3: 41, r3: 11 }, 130, E.io) // feels the air where it stood
        .at(T.hand).to(Object.assign({}, face('curious', { lx: 1.5, ly: -1.9 }), { a3: 22, r3: 3, lean: 0 }), 240, E.io).to({ r3: 8 }, 130, E.io).to({ r3: 1 }, 130, E.io) // nothing on its hand either
        .at(T.peer).to(Object.assign({}, face('worried', { lx: 2.5, ly: 1.3 }), { lean: -10, a3: 30, r3: 4 }), 240, E.io).to({ lx: 2.2, ly: 1.7 }, 200, E.io) // peers down into the plinth after it
        .at(T.card + 90).to(Object.assign({}, face('startled', { lx: 2.4, ly: -0.2 }), { lean: 0, sy: 1.05, sx: 0.97 }), 100, E.out).to({ sy: 1, sx: 1 }, 200, E.settle) // a card
        .at(T.read).to(face('think', { lx: 2, ly: -0.2 }), 160, E.io).to({ lx: 2.7 }, 300, E.io) // reads it
        .to(Object.assign({}, POSE.droop, face('sad', { lx: 2.4, ly: 0.2 }), { a3: 26 }), 300, E.heavy) // oh
        .at(T.dim + 120).to({ lx: 1.7, ly: -2.6 }, 200, E.io) // and the light goes down on it
        .at(T.you).to(Object.assign({}, face('sad', look), { sy: 0.97, sx: 1.02, lean: 2 }), 240, E.io).ov({ a1: -14, a2: 2, a3: 44, r1: -3, r2: -2, r3: 5, sy: 1, sx: 1 }, 260, E.back).to(home, 120, E.io); // it was here
      tl.seq(glow, 0).set({ o: GLOW }).at(T.fall + 500).to({ o: 0 }, 200, E.in);
      retract(tl, T.touch);
      tl.seq(tent, T.card).to({ sy: 1.12 }, 150, E.out).to({ sy: 1 }, 240, E.settle);
      tl.seq(lv, T.dim).to({ v: 0.3 }, 60, E.in).to({ v: 0.9 }, 70, E.out).to({ v: 0.4 }, 60, E.in).to({ v: 0.75 }, 90, E.out).to({ v: 0.5 }, 320, E.io);

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, l1: 0, l2: 0, legs: 1, sh: 1, tear: 0, sweat: 0 }, POSE.neutral, face('neutral')), ms || 900, E.io).to(home, 300, E.io);
      const jump = (q, to, ms, up) => q.to(Object.assign({}, POSE.squash, POSE.tuck), 200, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up), 110, E.out).arc(to, ms, up * k, E.io);
      const bright = (g, at, ms) => g.seq(lv, at).to({ v: 1 }, 180, E.out).wait(ms).to({ v: 0.5 }, 340, E.io);
      const pool = [
        { name: 'knock', fn(g) { // anybody in? It comes up for a look, but only while the Buddy is not watching.
          const drop = (at, ms) => g.seq(pass, at).to({ y: sunk, sx: 0.88 }, ms, E.in).set({ o: 0 });
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('curious', { lx: 2.4, ly: 0.9 }), { lean: -8, a3: 58, r3: 2 }), 260, E.io);
          for (let i = 0; i < 3; i++) { q.to({ a3: 66, r3: 8 }, 90, E.in); g.seq(plinth, q.t - 20).to({ r: 1.2 }, 60, E.out).to({ r: 0 }, 200, E.settle); q.to({ a3: 56, r3: 2 }, 110, E.out); } // knock, knock, knock
          q.to(Object.assign({}, face('think', look), { lean: -13, a3: 30, r3: 0, a1: -40, r1: 6 }), 300, E.io).wait(760); // an ear to it, eyes on you
          rise(g, q.t - 620, 0.8);
          drop(q.t + 20, 170);
          q.to(Object.assign({}, face('curious', { lx: 2.4, ly: -0.4 }), { lean: -6, a1: -14, r1: -3 }), 180, E.io).wait(520) // nothing
            .to(face('flat', look), 220, E.io).wait(420); // back to you
          rise(g, q.t - 300, 1);
          q.wait(380).to(Object.assign({}, face('startled', { lx: 2.4, ly: -0.6 }), { ex: 1, lean: 5, sy: 1.07, sx: 0.96 }), 110, E.whip).to({ sy: 1, sx: 1 }, 240, E.settle); // there
          drop(q.t - 330, 150);
          q.wait(260).set({ ex: 0 }).to(Object.assign({}, face('pleading', look), { lean: -4, a3: 52, r3: 9, a1: -30 }), 260, E.back).wait(620) // you saw that
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: look.lx, ly: look.ly })), 380, E.heavy).wait(480);
          goHome(q, 400);
        } },
        { name: 'polish', fn(g) { // the cushion still gets its polish. Presenting: nothing.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2.3, ly: -0.5 }), { lean: -6, a3: 46, r3: 3 }), 240, E.io);
          for (let i = 0; i < 4; i++) q.to({ a3: 53, r3: 6, lean: -8 }, 105, E.io).to({ a3: 42, r3: 1, lean: -5 }, 105, E.io);
          g.call(q.t - 60, () => twinkle(px - 16 * k, top - 2 * k, 4));
          q.to({ a3: 30, r3: 0, lean: 0 }, 200, E.io).to({ lean: 5, x: hx - 20 * k }, 420, E.io) // one step back, to take it in
            .to(Object.assign({}, POSE.squash, face('proud', look)), 150, E.antic).ov({ a1: -46, a2: -6, a3: 64, r1: 4, r2: 3, r3: 9, sy: 1.07, sx: 0.96, lean: -4 }, 210, E.back); // ta-da
          bright(g, q.t - 240, 1150);
          g.call(q.t - 40, () => twinkle(px, top - 12 * k, 5));
          q.wait(720).to({ lx: 2.4, ly: -0.6 }, 180, E.io).wait(420) // ...at what, exactly
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: 2.4, ly: -0.6 }), { sy: 1, sx: 1, lean: 0 }), 380, E.heavy).wait(520).to({ lx: look.lx, ly: look.ly }, 220, E.io).wait(420);
          goHome(q, 500);
        } },
        { name: 'ghost', fn(g) { // its outline comes up off the cushion, through the light and out of the top of the page.
          g.seq(ghost, 300).set({ x: px, y: top - 15 * k, s: 0.7, r: -5 }).par({ o: 0.9, s: 1 }, 520, E.out).par({ x: px + 10 * k, r: 7 }, 900, E.io).par({ x: px - 6 * k, r: -6 }, 1100, E.io, 900).par({ x: px + 12 * k, r: 5 }, 1400, E.io, 2000).par({ o: 0 }, 300, E.in, 3100)
            .to({ y: -24 * k }, 3400, E.io);
          g.seq(tent, 200).to({ sy: 0.86 }, 140, E.out).to({ sy: 1 }, 260, E.settle);
          const q = g.seq(b, 620).to(Object.assign({}, POSE.neutral, face('startled', { lx: 2.4, ly: -0.5 }), { ex: 1, lean: 4, sy: 1.06, sx: 0.96 }), 120, E.out).to({ sy: 1, sx: 1 }, 240, E.settle)
            .to(Object.assign({}, face('pleading', { lx: 2.3, ly: -1.2 }), { ex: 0, lean: -7, a3: 34, r3: 12, a2: 10, r2: 6 }), 300, E.io) // no, wait
            .to({ a3: 22, r3: 16, sy: 1.1, sx: 0.94, l1: -14, ly: -2.2 }, 320, E.out).wait(260) // on its toes, and still short
            .to({ sy: 1, sx: 1, l1: 0, a3: 30, r3: 8, ly: -2.6, lx: 1.8 }, 300, E.io).to(face('sad', { lx: 1.8, ly: -2.6, tear: 1 }), 220, E.io);
          for (let i = 0; i < 3; i++) q.to({ a3: 46, r3: 8 }, 210, E.io).to({ a3: 26, r3: 9 }, 210, E.io); // goodbye, then
          q.wait(620).to(Object.assign({}, POSE.droop, { lx: 1.2, ly: -1 }), 420, E.heavy).wait(420).to({ lx: look.lx, ly: look.ly, tear: 0 }, 260, E.io).wait(300);
          goHome(q, 400);
        } },
        { name: 'statue', fn(g) { // an empty plinth is a waste of a good plinth.
          const up = { x: px, y: top + 1.5 * k };
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('think', { lx: 2.3, ly: -0.8 }), { lean: -3 }), 260, E.io).wait(460).to(face('aha', { lx: look.lx, ly: look.ly, ex: 1 }), 150, E.out).wait(260).set({ ex: 0 });
          g.seq(tent, q.t + 200).to({ sy: 0 }, 150, E.in);
          jump(q, up, 520, 30).to(Object.assign({}, POSE.squash, { sh: 0, legs: 0, lean: 0 }), 100, E.out);
          const t0 = q.t - 100;
          g.seq(plinth, t0).to({ sy: 0.95 }, 90, E.out).to({ sy: 1 }, 420, E.settle);
          bright(g, t0 + 120, 3500);
          q.to(Object.assign({}, face('neutral', { lx: 0, ly: 0 }), { sx: 1, sy: 1, a1: -18, a2: 0, a3: 18, r1: 6, r2: 9, r3: 6 }), 320, E.spring).wait(900) // exhibit A: a pass. Perfectly still.
            .to({ lx: look.lx, ly: look.ly }, 160, E.io).wait(360).to({ lx: 0, ly: 0 }, 120, E.io).wait(300) // are they buying it
            .to(Object.assign({}, face('proud', { lx: 2, ly: -1.6 }), { a1: -62, a2: -24, a3: 60, r1: 2, r2: 8, r3: 12, lean: -5, l1: -14 }), 300, E.back).wait(820) // exhibit B: after the antique
            .to({ sweat: 1, rot: 4 }, 200, E.io).to({ rot: -5 }, 220, E.io).to({ rot: 3, lx: look.lx, ly: look.ly }, 200, E.io).wait(200)
            .to(Object.assign({}, POSE.neutral, face('sheepish', look), { rot: 0, l1: 0, lean: 0 }), 260, E.io).wait(240);
          jump(q, { x: hx, y: fy }, 460, 20).to(Object.assign({}, POSE.squash, POSE.neutral, { sh: 1, legs: 1 }), 100, E.out).to({ sx: 1, sy: 1 }, 260, E.spring);
          g.call(q.t - 280, () => puff(hx, fy - 4 * k, 3));
          g.seq(tent, q.t - 200).to({ sy: 1.12 }, 150, E.out).to({ sy: 1 }, 240, E.settle);
          goHome(q, 200);
        } },
        { name: 'light', fn(g) { // the lamp has nothing left to light here. It finds the one thing on the page that still works.
          const ang = L.wide ? 51 : 15;
          const q = g.seq(b, 300).to(Object.assign({}, POSE.neutral, face('curious', { lx: 1.6, ly: -2.6 }), { lean: -2 }), 240, E.io);
          const l = g.seq(lamp, 300).to({ r: -7 }, 280, E.antic).to({ r: ang }, 950, E.io);
          g.seq(beam, 580).to({ s: L.wide ? 1.55 : 1.12 }, 950, E.io).wait(2500).to({ s: 1 }, 800, E.io);
          bright(g, 700, 2900);
          if (!L.wide) l.wait(500).to({ r: -ang }, 900, E.io).wait(400).to({ r: 0 }, 700, E.io).wait(500); else l.wait(2300);
          l.to({ r: 2 }, 800, E.io).to({ r: 0 }, 500, E.settle);
          q.wait(320).to(L.wide ? { lx: -2.6, ly: 0.9, lean: 6 } : { lx: -1.6, ly: 2.6, lean: 3 }, 900, E.io) // follows the light across the floor
            .to(Object.assign({}, face('aha', L.wide ? { lx: -2.6, ly: 0.4 } : { lx: 0, ly: 2.6 }), { ex: 1, sy: 1.06, sx: 0.96 }), 130, E.out).wait(260)
            .to(Object.assign({}, face('hopeful', look), { ex: 0, sy: 1, sx: 1 }), 220, E.io).ov(L.wide ? { a1: -74, r1: 10, a2: -30, r2: 2, a3: 4, r3: -4, lean: 8 } : { a1: -40, r1: -4, a2: 0, r2: -6, a3: 40, r3: -4, lean: 0, sy: 0.93, sx: 1.05 }, 240, E.back) // that way
            .to({ sy: 0.94, sx: 1.04 }, 150, E.io).to({ sy: 1.02, sx: 0.99 }, 150, E.io).to({ sy: 0.94, sx: 1.04 }, 150, E.io).to({ sy: 1, sx: 1 }, 170, E.io).wait(900) // go on
            .to({ lx: 1.6, ly: -2.4 }, 300, E.io).wait(500);
          goHome(q, 600);
        } },
        { name: 'glint', fn(g) { // the lamp lets one glint go, down its light and all the way into a waiting hand.
          const hand = { x: hx + 35 * k, y: fy - 67 * k };
          g.seq(glint, 0).set({ x: px + 3 * k, y: ly + 22 * k, s: 0.3, r: 0 }).par({ o: 1, s: 1 }, 400, E.out).par({ x: px - 12 * k, r: 90 }, 950, E.io).par({ x: px + 8 * k, r: 160 }, 950, E.io, 950).par({ x: hand.x, r: 270 }, 1100, E.io, 1900).to({ y: hand.y }, 3000, E.io)
            .wait(520).to({ s: 1.5 }, 90, E.out).to({ s: 0, o: 0 }, 160, E.in);
          g.call(3640, () => fx.emit({ k: 'ring', x: hand.x, y: hand.y, sz: 3 * k, grow: 2.4, life: 480, c: C.gold, lw: 1.3 * k, a: 0.7, fout: 300 }));
          const q = g.seq(b, 500).to(Object.assign({}, POSE.neutral, face('curious', { lx: 1.9, ly: -2.6 }), { lean: -2 }), 260, E.io).wait(500)
            .to(Object.assign({}, face('hopeful', { lx: 2, ly: -2.4 }), { a3: 31, r3: 10, a2: 8, lean: -4 }), 320, E.back) // a hand out for it
            .to({ ly: -1.4, lx: 2.1 }, 1300, E.io).to({ a3: 31, r3: 12, sy: 1.03, sx: 0.98 }, 200, E.io).wait(240)
            .to(Object.assign({}, face('happy', { lx: 2.1, ly: -1.3 }), { sy: 0.96, sx: 1.03, r3: 9 }), 130, E.out).to({ sy: 1, sx: 1 }, 260, E.settle) // got it
            .at(3760).to(face('startled', { lx: 2.1, ly: -1.3 }), 110, E.out).wait(360).to({ r3: 14 }, 140, E.io).to({ r3: 8 }, 140, E.io) // and it is out
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: look.lx, ly: look.ly })), 380, E.heavy).wait(560);
          goHome(q, 300);
        } },
      ];
      // Taps on the set: the lamp swings and stutters, the card hops on its cushion.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, swT = -1e9, hopT = -1e9;
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      P.taps(ctx, [
        { r: 22 * k, at: () => (live() ? { x: px, y: ly + 10 * k } : null), fn(x, y) { swT = now; seen(x, y); } },
        { r: 25 * k, at: () => (live() ? { x: px, y: top - 6 * k } : null), fn(x, y) { hopT = now; seen(x, y); } },
        { r: 20 * k, at: () => (live() ? { x: px, y: fy - 24 * k } : null), fn(x, y) { hopT = now; seen(x, y); } },
      ]);
      // Taps on the Buddy: it shows you the cushion. Every third tap the plinth lets it back up, for a moment.
      const show = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('sad', look), { a3: 26, r3: 0 }), 150, E.antic).ov({ a1: -30, a2: 14, a3: 56, r1: 0, r2: 4, r3: 9, sy: 1.04, sx: 0.98, lean: -5 }, 210, E.back); // here. It was right here.
        g.seq(tent, q.t - 120).to({ y: top - 7 * k, r: -5 }, 150, E.qo).to({ y: top + 0.6 * k, r: 0 }, 150, E.qi);
        q.wait(360).to({ lean: -2, lx: look.lx - 0.5 }, 150, E.io).to({ lean: -7, lx: look.lx + 0.5 }, 150, E.io).to({ lean: -2, lx: look.lx - 0.5 }, 150, E.io).to({ lean: -5, lx: look.lx }, 150, E.io) // no
          .wait(300).to(home, 320, E.io);
      };
      const again = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('curious', { lx: 2.4, ly: 1.2 }), { lean: -5 }), 200, E.io);
        g.seq(tent, 300).to({ sy: 0 }, 160, E.in).at(3300).to({ sy: 1.12 }, 150, E.out).to({ sy: 1 }, 240, E.settle);
        rise(g, 620, 1).to({ r: -5 }, 220, E.back);
        g.seq(glow, 700).set({ s: 1 }).to({ o: GLOW }, 300, E.out).at(2500).to({ o: 0 }, 300, E.in);
        bright(g, 700, 1650);
        q.at(700).to(Object.assign({}, face('startled', { lx: 2.3, ly: -0.8 }), { ex: 1, lean: 6, sy: 1.08, sx: 0.95 }), 110, E.out).to({ sy: 1, sx: 1 }, 260, E.settle)
          .to(Object.assign({}, face('happy', { lx: 2.3, ly: -0.8 }), { ex: 0, lean: -2, a1: -40, a3: 40 }), 240, E.back).wait(300)
          .to(Object.assign({}, face('hopeful', { lx: 2.4, ly: -0.9 }), { lean: -6, a1: -18, a3: 38, r3: 4 }), 240, E.io).to({ a3: 45, r3: 10 }, 420, E.io); // slowly, this time
        retract(g, q.t - 30);
        q.wait(520).to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: 2.3, ly: -0.4 }), { lean: 0 }), 380, E.heavy).wait(360).to({ lx: look.lx, ly: look.ly }, 200, E.io).wait(520).to(home, 320, E.io);
      };
      return {
        pool, extra: [{ name: 'show', fn: show }, { name: 'again', fn: again }],
        frame(t, dt, gu) {
          now = t;
          let fl = 1;
          { const u = (t - swT) / 1900; if (u > 0 && u < 1) { lamp.p.r += sin(u * Math.PI * 5) * 11 * (1 - u) * (1 - u); if (u < 0.2) fl = sin(u * 150) > 0 ? 1 : 0.35; } }
          lamp.p.r += sin(t / 2300) * 1.1;
          const rr = lamp.p.r * RAD;
          th.p.sy = ly;
          beam.p.x = px - 16 * k * sin(rr); beam.p.y = ly + 16 * k * Math.cos(rr); beam.p.r = lamp.p.r; beam.p.o = lv.p.v * fl;
          glow.p.o *= fl;
          { const u = (t - hopT) / 520; if (u > 0 && u < 1) { tent.p.y -= 9 * k * 4 * u * (1 - u); tent.p.r += sin(u * Math.PI * 2) * 7; plinth.p.r = sin(u * Math.PI * 3) * 1.2 * (1 - u); } }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'again' : 'show'; },
      };
    },
  });
})(ErrorStage);
