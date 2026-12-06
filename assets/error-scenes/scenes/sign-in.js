/* 401 sign-in: "Pass, please". A stage door at night with a rope across it. The house lights come up as the door opens,
 * the Buddy comes out as door host, takes its post, sweeps a torch over the whole page, finds you, and holds out an arm
 * with an empty pass-shaped slot at the end of it: yours goes here. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, clamp } = S;
  const sin = Math.sin;

  // ---- beats (ms from mount), durations, pool: tune here
  const T = { door: 250, out: 500, walk: 1050, post: 1950, notice: 2150, torch: 2500, sweep: 2800, found: 3850, ask: 4150, rest: 5400 };
  const D = { step: 850, sweep: 1000, beckon: 230, turn: 200 };
  const GAP = [2600, 5200];
  const BULBS = 9, CHASE = 240, FEST = 11, CAP = 26;

  S.scene('sign-in', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, u = L.u, W = L.W, H = L.H;
      const x0 = L.wide ? L.free.x : 0, x1 = W, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const dx = x1 - 0.62 * u, s1 = dx - (L.wide ? 62 : 54) * k, s2 = s1 - (L.wide ? 72 : 56) * k, hx = Math.max(x0 + 62 * k, s2 - 56 * k), ry = fy - 53 * k;
      const ASK = L.wide ? -66 : -52, DIMV = ctx.dark ? 0.62 : 0.5;
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 }; // where you are: the card

      // ---- the world: a door with its marquee, a rope on two posts, a torch beam, and the house lights (dim)
      ctx.bg(P.floor(fy));
      ctx.add(P.glow(k, 90, 'g3', ctx.dark ? 0.3 : 0.2), { x: dx, y: fy - 116 * k, z: 1 });
      const fest = ctx.add(P.festoon(W, H, x0 - 20, H * (L.wide ? 0.07 : 0.03), dx - 30 * k, fy - 136 * k, H * 0.07, FEST, 3.2 * k), { z: 1 });
      const fl = Array.from(fest.el.querySelectorAll('[data-b]'));
      ctx.add(P.doorFrame(k, 78, 96), { x: dx, y: fy, z: 2 });
      const spill = ctx.add(P.glow(k, 62, 'g3', 0.75), { x: dx, y: fy - 46 * k, z: 2, o: 0 });
      const leaf = ctx.add(P.doorLeaf(k, 78, 96), { x: dx - 39 * k, y: fy, z: 3 });
      const sign = ctx.add(P.marquee(k, 96, 'TONIGHT'), { x: dx, y: fy - 128 * k, z: 3 });
      const bulbs = ctx.add(P.bulbs(k, BULBS, 10), { x: dx - 45 * k, y: fy - 132 * k, z: 3 });
      const lamps = Array.from(bulbs.el.querySelectorAll('[data-b]'));
      const dim = ctx.add(P.mk(1, W, H, 0, 0, `<rect class="n" width="${W}" height="${H}" fill="${ctx.dark ? '#000' : '#0a1024'}"/>`), { z: 4, o: 0 });
      const beam = ctx.add(P.beam(k, 7, 96, 230, 'g3', 0.5), { z: 4, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { o: 0, legs: 1, sh: 1, attn: 0.55 } });
      b.hold(2, P.held.torch);
      ctx.add(P.stanchion(k), { x: s1, y: fy, z: 6 });
      ctx.add(P.stanchion(k), { x: s2, y: fy, z: 6 });
      const rope = ctx.add(P.wire(W, H, 'sr fat', 1), { z: 6, pose: { v: 0, hv: 0 } }); // v: 0 hooked, 1 hanging loose; hv: 1 in the Buddy's hand
      const hook = ctx.add(P.hook(k), { x: s2, y: ry, z: 6 });
      const slot = ctx.add(P.pass(k * 0.92, null, true), { z: 6, o: 0 }); // the pass it is waiting for
      const tk = ctx.add(P.ticket(k * 0.9, 'c2'), { z: 7, o: 0 }); // somebody else's pass; v: 1 in the Buddy's grip
      const flash = ctx.add(P.glow(k, 60, 'g3', 0.95), { z: 8, o: 0 });
      const moth = ctx.add(P.stub(k * 1.1, 'c2'), { z: 7, o: 0 });
      const fx = ctx.fx(7, CAP);
      const w = ctx.add({ html: '', w: 0, h: 0 }, { pose: { ask: 0, lit: 1 } }); // ask: the slot is out; lit: the bulbs
      const rs = { y: 0, v: 0 }, sw = { a: 0, v: 0 }, js = { y: 0, v: 0 }; // springs: rope sag, the loose rope end, the marquee
      let hot = -1;
      const slam = () => { rs.v += 60; js.v += 46; };
      const home = Object.assign({ x: hx, y: fy, rot: 0, lean: 0, sx: 1, sy: 1, s: 1, o: 1, h2: 1, a1: ASK, r1: 7, a2: -30, r2: 0, a3: 18, r3: 0, fan: 0, zz: 0, ex: 0, ask: 0, sweat: 0, blush: 0 }, face('hopeful'), look);
      const idle = { a1: -18, r1: 0 }; // the asking arm, put away while it does something else

      // ---- the story: lights up, out of the door, to the post, torch on, sweep, there you are, "pass, please"
      tl.seq(dim, 0).set({ o: DIMV * 0.7 }).at(T.door).to({ o: 0 }, 700, E.io);
      tl.seq(w, 0).set({ lit: 0 }).at(T.door + 60).to({ lit: 0.7 }, 60, E.out).to({ lit: 0.15 }, 80, E.io).to({ lit: 1 }, 160, E.out);
      tl.seq(leaf, T.door).to({ sx: 0.14 }, 320, E.back).at(T.walk + 250).to({ sx: 1.03 }, 220, E.in).call(slam).to({ sx: 1 }, 260, E.spring);
      tl.seq(spill, T.door).to({ o: 1 }, 200, E.out).at(T.walk + 250).to({ o: 0 }, 220, E.in);
      tl.seq(b, T.out)
        .set(Object.assign({ x: dx, y: fy - 3 * k, s: 0.84, o: 0 }, face('curious'), { lx: -2, ly: 0 }))
        .to({ o: 1, s: 1, y: fy }, 300, E.out)
        .to({ lx: 2 }, 150, E.io).wait(60).to({ lx: -2 }, 150, E.io) // checks the street both ways
        .at(T.walk - 110).to({ lean: 5, sx: 1.03, sy: 0.97 }, 110, E.out) // leans away before stepping off
        .at(T.walk).to({ x: hx, lean: -4, sx: 1, sy: 1 }, D.step, E.io)
        .at(T.post).to(Object.assign({ lean: 0 }, POSE.squash), 90, E.out).to({ sx: 1, sy: 1 }, 320, E.spring)
        .at(T.notice).to(face('startled', { ex: 1, sy: 1.08, sx: 0.95, lx: look.lx, ly: look.ly }), 110, E.out).wait(190).to(face('determined', { ex: 0, sx: 1, sy: 1 }), 180, E.io)
        .at(T.torch).to({ a2: -34, r2: -2 }, 80, E.out).to({ h2: 1, a2: 36, r2: 4 }, D.turn, E.back)
        .at(T.sweep - 90).to({ lx: -2, ly: -0.6 }, 90, E.out) // eyes first
        .at(T.sweep).to({ a2: -54, rot: -5 }, D.sweep, E.io) // the beam crosses the whole page
        .at(T.found).to(face('aha', { lx: look.lx, ly: look.ly, a2: -30, r2: 0, rot: 0, sy: 1.07, sx: 0.95 }), 200, E.back).to({ sx: 1, sy: 1 }, 240, E.spring)
        .at(T.ask).to(face('hopeful', { lx: look.lx, ly: look.ly, a1: ASK, r1: 11 }), 260, E.back)
        .to({ r1: 3 }, D.beckon, E.io).to({ r1: 10 }, D.beckon, E.io).to({ r1: 3 }, D.beckon, E.io).to({ r1: 7 }, D.beckon, E.io);
      tl.seq(w, T.ask + 140).to({ ask: 1 }, 320, E.back);
      tl.seq(beam, T.torch + 200).to({ o: 0.2 }, 40, E.out).to({ o: 1 }, 60, E.out).to({ o: 0.4 }, 50, E.io).to({ o: 1 }, 80, E.out).at(T.found + 200).to({ o: 0.7 }, 300, E.io);

      const away = (g, at) => g.seq(w, at || 0).to({ ask: 0 }, 160, E.out);
      const goHome = (g, q, ms) => {
        q.to(Object.assign({ x: hx, y: fy }, idle, face('neutral'), { rot: 0, lean: 0, sx: 1, sy: 1, a2: -30, a3: 18, r2: 0, r3: 0, h2: 1 }), ms || 900, E.io).to(home, 260, E.back);
        g.seq(w, q.t - 200).to({ ask: 1 }, 300, E.back);
      };
      const doorway = (g, open, shut) => {
        g.seq(leaf, open).to({ sx: 0.14 }, 300, E.back).at(shut).to({ sx: 1.03 }, 200, E.in).call(slam).to({ sx: 1 }, 260, E.spring);
        g.seq(spill, open).to({ o: 1 }, 200, E.out).at(shut).to({ o: 0 }, 200, E.in);
      };
      const cheer = (n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'spark', x: dx - 10 * k, y: fy - span(30, 80) * k, vx: span(-0.32, -0.05), vy: span(-0.3, 0.02), g: 0.0006, life: span(700, 1300), sz: span(2, 4) * k, c: [C.gold, C.rose, C.teal, C.violet][i % 4], fout: 300 }); };

      const pool = [
        { name: 'patrol', fn(g) { // walks the line with the torch, leans off the page, checks the bulbs, comes back
          const far = x1 - 44 * k;
          away(g);
          const q = g.seq(b, 0).to(Object.assign({}, idle, face('determined'), { lx: 2, ly: 0 }), 200, E.io)
            .to({ x: (hx + far) / 2, a2: 40 }, 1100, E.io)
            .to({ x: far, a2: 30, ly: -1.8 }, 1000, E.io)
            .to({ lx: 2.4, ly: 0 }, 90, E.out).to({ rot: 9, a2: 62, sx: 0.97, sy: 1.03 }, 260, E.back).wait(520) // leans to look off the page
            .to({ rot: 0, a2: 0, ly: -2.2, lx: 0, sx: 1, sy: 1 }, 300, E.io).wait(380) // and up at the bulbs
            .to(face('flat', { lx: -2 }), 200, E.io);
          goHome(g, q, 1400);
        } },
        { name: 'backstage', fn(g) { // in through the door, round the back, and up behind your card to read it over the top
          const px = L.wide ? L.card.x + L.card.w * 0.74 : W * 0.24, py = L.card.y, show = (n) => py + (57 - n) * k;
          away(g);
          doorway(g, 700, 1650);
          doorway(g, 5500, 6450);
          const q = g.seq(b, 0).to(Object.assign({}, idle, face('determined'), { lx: 2, ly: 0, h2: 0, a2: 0 }), 200, E.io)
            .to({ x: dx }, 900, E.io).to({ lx: -2 }, 120, E.io).to({ o: 0, s: 0.84, y: fy - 3 * k }, 240, E.in)
            .at(2100).set(Object.assign({ x: px, y: show(-6), s: 1, o: 1 }, face('curious'), { lx: 0, ly: 2.4 }))
            .to({ y: show(14) }, 300, E.out).wait(260) // pass tips first
            .to({ y: show(47) }, 380, E.back).wait(200)
            .to({ lx: -2 }, 400, E.io).to({ lx: 1.6, ly: 2.6 }, 500, E.io) // reads it upside down
            .to(face('think', { lx: 0, ly: 2 }), 240, E.io).wait(300)
            .to(face('sheepish', { lx: 0, ly: 0 }), 200, E.io).wait(200)
            .to({ y: show(-6) }, 260, E.in).set({ o: 0 })
            .at(5750).set(Object.assign({ x: dx, y: fy - 3 * k, s: 0.84, o: 0 }, face('neutral'), { lx: -2, ly: 0 })).to({ o: 1, s: 1, y: fy }, 280, E.out);
          goHome(g, q, 1100);
        } },
        { name: 'rope', fn(g) { // unhooks the rope out of habit and bows you in, remembers, fetches the loose end, hooks it back
          const px = s2 - 50 * k, gx = s1 - 30 * k;
          away(g);
          const q = g.seq(b, 0).to(Object.assign({}, idle, face('happy', { lx: 2, ly: 0 })), 200, E.io)
            .to({ x: px }, 260, E.io).to({ a3: 62, r3: 9 }, 220, E.back).call(() => { sw.v -= 110; });
          g.seq(rope, q.t).to({ v: 1 }, 520, E.bounce);
          q.wait(200).to({ a3: 76, r3: 4, rot: 7, sy: 0.96, lx: look.lx, ly: look.ly }, 320, E.back).wait(640) // "after you"
            .to(face('startled', { ex: 1, rot: 0, a3: 18, r3: 0, sy: 1.08, sx: 0.95 }), 140, E.out).wait(280)
            .to(face('wince', { ex: 0, rot: -5, sx: 1, sy: 1 }), 150, E.io).to({ rot: 5 }, 150, E.io).to({ rot: -4 }, 150, E.io).to({ rot: 0 }, 150, E.io) // no, no, no
            .to({ lx: 2, ly: 0.8, lean: 5 }, 120, E.out).to({ x: gx }, 620, E.io)
            .to({ a3: 24, r3: 6, sy: 0.9, sx: 1.06, lean: 0 }, 160, E.out);
          g.seq(rope, q.t - 60).to({ hv: 1 }, 200, E.out);
          q.to({ sx: 1, sy: 1 }, 240, E.spring).to({ x: px, a3: 62, r3: 9, lean: -3, lx: 1, ly: -0.6 }, 760, E.io);
          g.seq(rope, q.t).to({ hv: 0, v: 0 }, 200, E.back).call(() => { rs.v += 80; });
          q.wait(260).to(face('sheepish', { a3: 18, r3: 0, lean: 0, lx: look.lx, ly: look.ly }), 200, E.io).wait(300);
          goHome(g, q, 300);
        } },
        { name: 'doze', fn(g) { // a long shift: the torch droops, it nods off, jolts awake
          away(g, 300);
          const q = g.seq(b, 0).to(Object.assign({}, idle, face('sleepy')), 500, E.io)
            .to({ a2: 58, r2: -3, rot: 4, sy: 0.97 }, 1400, E.in).par({ zz: 1 }, 300, E.out, -500)
            .to({ rot: 9, sy: 0.94, sx: 1.04, a2: 76 }, 900, E.io).to({ rot: 6 }, 500, E.io).to({ rot: 11, a2: 84 }, 600, E.io).wait(300)
            .to(face('startled', { zz: 0, ex: 1, rot: 0, sy: 1.14, sx: 0.92, a2: -30, r2: 6, y: fy - 12 * k }), 120, E.out)
            .to({ y: fy, sx: 1.06, sy: 0.93 }, 140, E.in).to({ sx: 1, sy: 1, ex: 0 }, 300, E.spring)
            .to({ lx: -2 }, 140, E.io).to({ lx: 2 }, 180, E.io).to(face('sheepish', { lx: look.lx, ly: look.ly, r2: 0 }), 220, E.io).wait(500);
          q.to(home, 260, E.back);
          g.seq(w, q.t - 200).to({ ask: 1 }, 300, E.back);
        } },
        { name: 'moth', fn(g) { // something small gets into the beam; it follows it up the page, loses it on its own head
          const top = Math.max(40, fy - 190 * k), mx = hx + 150 * k;
          away(g);
          g.seq(moth, 0).set({ x: x1 + 20, y: top, o: 1, s: 1 }).to({ x: mx, y: top + 60 * k }, 1300, E.out).to({ x: hx - 20 * k, y: top + 10 * k }, 1300, E.io)
            .to({ x: hx + 60 * k, y: top + 76 * k }, 900, E.io).to({ x: hx, y: fy - 58 * k }, 700, E.io).wait(900).to({ x: hx - 90 * k, y: top - 80 * k, o: 0 }, 900, E.in);
          g.seq(b, 300).to(Object.assign({}, idle, face('curious', { lx: 2, ly: -1.6 })), 240, E.io)
            .to({ a2: 44, r2: 6 }, 700, E.io).to({ a2: -10, lx: 0, ly: -2.2 }, 1300, E.io).to({ a2: 22, lx: 1.2 }, 900, E.io)
            .to({ a2: 0, r2: 0, lx: 0, ly: -2.6 }, 700, E.io).to(face('flat', { lx: 0, ly: -2.6, fan: 4 }), 200, E.io).wait(500) // it has landed on its clasp
            .to({ sy: 1.1, sx: 0.94, y: fy - 8 * k }, 120, E.out).to({ sy: 1, sx: 1, y: fy, fan: 0 }, 320, E.spring).to(face('happy', { lx: -1.4, ly: -2 }), 200, E.io).wait(560).to(home, 260, E.back);
          g.seq(w, 5400).to({ ask: 1 }, 300, E.back);
        } },
        { name: 'door', fn(g) { // the door swings open behind it and the party leaks out
          away(g);
          g.seq(leaf, 0).to({ sx: 0.5 }, 500, E.bounce).at(2250).to({ sx: 1.04 }, 160, E.in).call(slam).to({ sx: 1 }, 220, E.spring);
          g.seq(spill, 0).to({ o: 1 }, 300, E.out).at(2250).to({ o: 0 }, 160, E.in);
          g.call(300, () => { cheer(12); hot = ctx.time() + 1900; });
          const q = g.seq(b, 350).to(face('startled', { ex: 1, lx: 2.2, ly: 0, sy: 1.1, sx: 0.94, a1: -18, r1: 0 }), 120, E.out).wait(260)
            .to(face('determined', { ex: 0, sx: 1, sy: 1, lean: 6 }), 120, E.io).to({ x: dx - 56 * k }, 1100, E.in)
            .to({ a3: 70, r3: 10, lean: 0, sx: 0.93, sy: 1.06 }, 160, E.out).to({ sx: 1, sy: 1 }, 260, E.spring) // shoulders it shut
            .to(face('sheepish', { a3: 18, r3: 0, rot: 7, lx: look.lx, ly: look.ly, sweat: 1 }), 260, E.back).wait(800).to({ sweat: 0, rot: 0 }, 200, E.io);
          goHome(g, q, 1200);
        } },
        { name: 'guest', fn(g) { // somebody else's pass flutters down the page: checked by torchlight, waved in. Then: yours?
          const top = fy - 96 * k, tt = 3790;
          away(g);
          g.seq(tk, 0).set({ x: hx + 90 * k, y: -24 * k, o: 1, r: -30, sx: 1, s: 1, v: 0 })
            .to({ x: hx - 50 * k, y: top * 0.3, r: 26, sx: -0.4 }, 620, E.io)
            .to({ x: hx + 40 * k, y: top * 0.62, r: -22, sx: 1 }, 620, E.io)
            .to({ x: hx - 40 * k, y: top * 0.9, r: 14, sx: -0.6 }, 560, E.io)
            .to({ v: 1, sx: 1 }, 220, E.out) // caught
            .at(tt).par({ v: 0 }, 160, E.out).arc({ x: dx, y: fy - 52 * k, r: 380, s: 0.6 }, 640, 60 * k, E.io).to({ o: 0, s: 0.3 }, 120, E.in);
          doorway(g, 3300, tt + 760);
          g.call(tt + 660, () => { cheer(10); hot = ctx.time() + 1500; });
          const q = g.seq(b, 0).to(Object.assign({}, idle, face('curious', { lx: 1.6, ly: -2.4 })), 200, E.io)
            .to({ a2: 30, lx: -1.4 }, 620, E.io).to({ a2: -6, lx: 1.2, ly: -2 }, 620, E.io).to({ a2: -24, lx: -1.6, ly: -1.6, a1: -38, r1: 6 }, 500, E.io) // the beam follows it down
            .to({ r1: -3, sy: 0.95, sx: 1.04 }, 100, E.out).to({ r1: 4, sx: 1, sy: 1 }, 300, E.spring) // the catch: the arm gives
            .to(face('think', { lx: -2, ly: -1.8, a2: -34 }), 220, E.io).wait(420)
            .to(face('aha', { lx: -2, ly: -1.8 }), 160, E.back).call(() => { const p = b.tip(1, 13); fx.emit({ k: 'ring', x: p.x, y: p.y, sz: 8 * k, grow: 2.2, life: 600, c: C.teal, lw: 2 * k }); }).wait(380)
            .at(tt - 270).to({ a1: -70, r1: -4, lean: -4, lx: 2, ly: -0.4 }, 160, E.out) // winds up, eyes already on the door
            .to({ a1: 30, r1: 12, lean: 5 }, 220, E.whip).wait(700)
            .to(face('happy', { lx: 2, ly: 0, lean: 0, a1: -18, r1: 0 }), 240, E.io).wait(500);
          goHome(g, q, 300);
        } },
        { name: 'blackout', fn(g) { // the bulbs trip: one torch, a big dark page, and it makes itself small until they come back
          away(g);
          g.seq(w, 250).to({ lit: 0.2 }, 50, E.out).to({ lit: 0.9 }, 70, E.io).to({ lit: 0 }, 60, E.in).at(4300).to({ lit: 0.6 }, 50, E.out).to({ lit: 0.1 }, 90, E.io).to({ lit: 1 }, 140, E.out);
          g.seq(dim, 380).to({ o: DIMV }, 260, E.out).at(4300).to({ o: DIMV * 0.4 }, 50, E.out).to({ o: DIMV * 0.9 }, 90, E.io).to({ o: 0 }, 300, E.out);
          g.seq(beam, 380).to({ o: 1 }, 200, E.out).at(4500).to({ o: 0.7 }, 300, E.io);
          const q = g.seq(b, 430).to(Object.assign({}, idle, face('startled', { ex: 1, sy: 1.1, sx: 0.94, lx: 0, ly: -2 })), 110, E.out).to({ sx: 1, sy: 1 }, 280, E.spring).wait(200)
            .to(face('worried', { ex: 0, lx: 2, ly: -1.6, a2: 44, r2: 6 }), 300, E.back).wait(420) // torch up at the dead bulbs
            .to({ lx: -2.2, ly: -1.2 }, 100, E.out).to({ a2: -62, rot: -4 }, 900, E.io).wait(300) // across the whole dark page
            .to({ lx: 2, ly: 0.4, sweat: 1 }, 110, E.out).to({ a2: 20, rot: 3, fan: -6 }, 260, E.whip).wait(380) // what was that
            .to({ a1: -6, a3: 6, a2: 0, r2: -6, rot: 0, sy: 0.94, sx: 1.05, lx: 0, ly: -1 }, 300, E.io).wait(500)
            .to(face('startled', { sy: 1.08, sx: 0.95, lx: 0, ly: -2.2, fan: 0 }), 110, E.out).to({ sx: 1, sy: 1 }, 260, E.spring)
            .to(face('sheepish', { sweat: 0, blush: 1, lx: look.lx, ly: look.ly, a1: -18, a3: 18, r2: 0 }), 260, E.io).wait(520);
          goHome(g, q, 300);
        } },
      ];
      // Taps: it turns the torch on you, then is sorry about it. Every third tap it shows off under its own rope.
      const flashGag = (g) => {
        g.seq(flash, 80).set({ s: 0.2 }).to({ o: 1, s: 3.2 }, 140, E.out).to({ o: 0, s: 4 }, 520, E.out);
        g.seq(b, 0).to(face('startled', { a2: 0, r2: 10, sy: 1.1, sx: 0.94 }), 110, E.out).wait(420).to(face('sheepish', { a2: 40, r2: 0, sx: 1, sy: 1, blush: 1 }), 260, E.back).wait(600).to(home, 260, E.back);
      };
      const limbo = (g) => {
        away(g);
        const q = g.seq(b, 0).to(Object.assign({}, idle, face('determined', { lx: 2, ly: 0 })), 180, E.io)
          .to({ x: s2 - 40 * k }, 300, E.io).to({ rot: -16, sy: 0.6, sx: 1.16, a1: -70, a2: -50, a3: -30 }, 260, E.antic)
          .to({ x: s1 + 44 * k }, 1400, E.io).par({ rot: -11 }, 400, E.io, -900).par({ rot: -16 }, 400, E.io, -500)
          .to(Object.assign({ rot: 0, y: fy - 22 * k }, POSE.up, POSE.stretch, face('happy')), 200, E.out)
          .call(() => { rs.v -= 80; for (let i = 0; i < 10; i++) fx.emit({ k: 'spark', x: s1 + 44 * k, y: fy - 70 * k, vx: span(-0.25, 0.25), vy: span(-0.4, -0.1), g: 0.0009, life: 900, sz: 3 * k, c: [C.gold, C.rose, C.teal][i % 3], fout: 300 }); })
          .to({ y: fy, sx: 1.08, sy: 0.92 }, 180, E.in).to({ sx: 1, sy: 1 }, 300, E.spring).wait(500)
          .to(face('sheepish', { a1: -18, a2: -30, a3: 18 }), 200, E.io).to({ rot: -14, sy: 0.62, sx: 1.14 }, 200, E.antic).to({ x: s2 - 40 * k }, 900, E.io).to({ rot: 0, sy: 1, sx: 1 }, 260, E.spring);
        goHome(g, q, 300);
      };
      const twang = (g) => { g.seq(b, 0).to(face('curious', { lx: 2, ly: 0.6, a3: 30 }), 140, E.out).wait(520).to(face('flat', { lx: look.lx, ly: look.ly }), 180, E.io).wait(260).to(home, 260, E.back); };
      // Props you can tap: the rope twangs, the marquee chases, a knock on the door lets the party out.
      const nearB = (x, y) => { const c = b.at(48, 46); return b.p.o > 0.5 && Math.hypot(x - c.x, y - c.y) < 48 * b.k; };
      P.taps(ctx, [
        { at: () => ({ x: (s1 + s2) / 2, y: ry + 8 * k }), r: 34 * k, fn: (x, y) => { if (nearB(x, y)) return; rs.v += 150; ctx.play({ name: 'twang', fn: twang }); } },
        { at: () => ({ x: dx, y: fy - 130 * k }), r: 30 * k, fn: () => { hot = ctx.time() + 2400; js.v -= 60; } },
        { at: () => ({ x: dx, y: fy - 48 * k }), r: 46 * k, fn: (x, y) => { if (nearB(x, y)) return; ctx.play('door'); } },
      ]);

      let lit = -1, ropeWas = '';
      return {
        pool, extra: [{ name: 'flash', fn: flashGag }, { name: 'limbo', fn: limbo }, { name: 'twang', fn: twang }],
        frame(t, dt, u2) {
          const h = Math.min(dt, 34) / 1000, tip = b.tip(2, 14);
          if (beam.p.o > 0.01) { beam.p.x = tip.x; beam.p.y = tip.y; beam.p.r = tip.a + 180; beam.p.o *= b.p.h2 * clamp(b.p.o, 0, 1); }
          flash.p.x = tip.x; flash.p.y = tip.y;
          if (moth.p.o > 0.01) { moth.p.y += sin(t / 110) * 6 * k; moth.p.r = sin(t / 90) * 24; moth.p.sy = 0.55 + 0.45 * Math.abs(sin(t / 60)); }
          if (u2 < 0 && t > T.rest) { b.p.a2 += sin(t / 1900) * 4; b.p.r1 += sin(t / 700) * 1.2; } // waiting: the torch drifts, the hand asks
          const ak = clamp(w.p.ask, 0, 1.2);
          if (ak > 0.01) { // the empty slot rides just past the asking arm
            const a = b.tip(1, 21);
            slot.p.x = a.x; slot.p.y = a.y; slot.p.r = a.a; slot.p.s = 0.7 + 0.3 * ak;
            slot.p.o = Math.min(1, ak) * clamp(b.p.o, 0, 1) * (0.64 + 0.36 * sin(t / 430));
            slot.attr('rect', 'stroke-dashoffset', (-(t / 70) % 12).toFixed(1));
          }
          if (tk.p.o > 0.01 && tk.p.v > 0.001) { const a = b.tip(1, 13), v = tk.p.v; tk.p.x += (a.x - tk.p.x) * v; tk.p.y += (a.y - tk.p.y) * v; tk.p.r += (a.a - tk.p.r) * v; }
          rs.v += (-150 * rs.y - 7 * rs.v) * h * 2; rs.y += rs.v * h * 2;
          sw.v += (-60 * sw.a - 3 * sw.v) * h * 2; sw.a += sw.v * h * 2;
          js.v += (-260 * js.y - 14 * js.v) * h * 2; js.y += js.v * h * 2;
          sign.p.y += js.y * 0.05 * k; bulbs.p.y += js.y * 0.05 * k;
          const v = rope.p.v, hv = clamp(rope.p.hv, 0, 1), hp = b.tip(3, 12);
          let ex = s2 + (s1 - 8 * k - s2) * v + sw.a * k * v * (1 - hv), ey = ry + (fy - 9 * k - ry) * v * v;
          ex += (hp.x - ex) * hv; ey += (hp.y - ey) * hv;
          const d = `M${s1.toFixed(1)} ${ry.toFixed(1)}Q${((s1 + ex) / 2).toFixed(1)} ${(Math.max(ry, ey) + (12 + rs.y) * k * (1 - v * 0.6)).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          if (d !== ropeWas) { ropeWas = d; rope.attr('path', 'd', d); }
          hook.p.x = ex; hook.p.y = ey;
          const fast = t < hot, n = Math.floor(t / (fast ? 70 : CHASE)) % BULBS, lv = Math.round(clamp(w.p.lit, 0, 1) * 10), key = n * 100 + lv + (fast ? 5000 : 0) + Math.floor(t / 900) % 7 * 10000;
          if (key !== lit) {
            lit = key; const a = lv / 10;
            lamps.forEach((el, i) => { el.style.opacity = (0.16 + ((i + n) % 3 === 0 ? 0.2 : 0.84) * a).toFixed(2); });
            fl.forEach((el, i) => { el.style.opacity = (0.2 + ((i * 7 + Math.floor(t / 900)) % 5 === 0 ? 0.2 : 0.8) * a).toFixed(2); });
          }
        },
        poke(n) { return n % 3 === 0 ? 'limbo' : 'flash'; },
      };
    },
  });
})(ErrorStage);
