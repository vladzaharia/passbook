/* 500 our-fault: "It was me". The set is lit and standing. The Buddy carries in a stack of passes far too tall to see
 * over, trips on the power cable, and takes the whole show down with it. It knows. It is tidying up. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp } = S;
  const sin = Math.sin, cos = Math.cos, RAD = Math.PI / 180;

  // ---- beats (ms from mount), durations, pool: tune here
  const T = { enter: 100, trip: 1500, plug: 1640, dark: 1700, flat: 1850, land: 2100, truss: 2350, up: 3200, look: 3600, see: 4500, sorry: 4900, rest: 5700 };
  const D = { fly: 260, plant: 340, slide: 300, fall: 520, walk: 1000 };
  const GAP = [2600, 5200];
  const TRUSS = { drop: 26, swing: 9, settle: 1.6, period: 420, decay: 1500 }; // degrees, ms
  const PASSES = 20, LIE = 9, CAP = 44;

  S.scene('our-fault', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, x1 = W, fw = x1 - x0, fy = L.floor, edge = L.wide ? L.card.x + L.card.w : 0;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const tripX = x0 + 0.24 * fw, hx = x0 + 0.4 * fw, xf = x0 + 0.62 * fw;
      const ty = L.wide ? L.H * 0.13 : L.free.h * 0.1, tx = x0 + 0.34 * fw, tw = Math.min(150, (x1 - tx) / k - 12);
      const sock = { x: x1 - 12 * k, y: fy - 34 * k }, loose = { x: x1 - 84 * k, y: fy - 3 * k }, box = { x: x0 + 0.1 * fw, y: fy - 5 * k };
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const col = [C.teal, C.violet, C.gold];

      // ---- the world: a painted flat, a lighting truss on two wires, a power cable across the floor
      ctx.bg(P.floor(fy));
      const light = ctx.add(P.spot(k, 70, 190, (fy - ty) / k, 'g3'), { x: tx + tw * k / 2, y: ty, z: 1, o: ctx.dark ? 1 : 0.7 });
      const hang = ctx.add(P.wire(W, L.H, 'thin', 2), { z: 2 });
      const truss = ctx.add(P.truss(k, tw), { x: tx, y: ty, z: 3, pose: { v: 0, held: 0 } }); // v: 0 level, 1 one wire gone; held: the Buddy has the loose end
      const flat = ctx.add(P.flat(k, 80, 110, true), { x: xf, y: fy, z: 2 });
      ctx.add(P.socket(k), { x: sock.x, y: sock.y, z: 3 });
      ctx.add(P.socket(k * 0.8), { x: box.x, y: box.y, z: 3 });
      const cable = ctx.add(P.wire(W, L.H, 'sk', 1), { z: 4, pose: { v: 0 } }); // v: 0 plugged in, 1 pulled out
      const plug = ctx.add(P.plug(k), { z: 4 });
      const hero = [x0 + 0.1 * fw, x0 + 0.84 * fw].map((x, i) => ({ x, y: fy + (6 + i * 9) * k, r: i ? 97 : -86, el: ctx.add(P.pass(k * 0.9, 'c' + (i + 1)), { z: 6, o: 0 }) }));
      const stray = ctx.add(P.pass(k * 0.9, 'fr'), { z: 6, o: 0 });
      const pile = ctx.add(P.stack(k, 5), { z: 6, o: 0 });
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(1, P.held.paddle('OOPS')); b.hold(3, P.held.pass('fr'));
      const stack = ctx.add(P.stack(k, 13), { z: 5, o: 0 });
      const broom = ctx.add(P.broom(k), { z: 6, o: 0 });
      const fx = ctx.fx(7, CAP);
      const dim = ctx.add({ html: '', w: W, h: L.H }, { z: 8, o: 0, css: 'background:#05060b' }); // the house lights, as a wash over the whole stage
      const DIM = ctx.dark ? 0.22 : 0.1, LIT = ctx.dark ? 1 : 0.7;
      const home = Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, fan: 0, sweat: 0, ex: 0, h1: 0, h3: 0, o: 1 }, POSE.tuck, face('sheepish'), look);
      const zap = (p, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'spark', x: p.x, y: p.y, vx: span(-0.4, 0.1), vy: span(-0.4, 0.2), g: 0.0012, life: span(300, 700), sz: span(2, 4) * k, c: i % 2 ? C.gold : C.strong, fout: 200 }); };
      const puff = (x, n, w) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-w, w), y: fy - span(0, 6) * k, vx: span(-0.05, 0.05), vy: span(-0.04, -0.01), life: span(500, 900), sz: span(4, 8) * k, c: C.line, a: 0.3, fout: 400 }); };
      let knock = -1e9; // when the truss last took a knock

      // ---- the story: in with the stack, the cable, and then everything
      tl.seq(b, 0).set(Object.assign({ x: x0 - 70 * k, y: fy, o: 1, a1: -9, a2: 0, a3: 9, r1: 9, r2: 9, r3: 9 }, face('happy'), { lx: 0.6, ly: -2.6 }))
        .at(T.enter).par({ rot: 4 }, 340, E.io).par({ rot: -3 }, 340, E.io, 340).par({ rot: 5 }, 340, E.io, 680).par({ rot: 0 }, 300, E.io, 1020).to({ x: tripX }, T.trip - T.enter, E.in)
        .at(T.trip).par({ a3: 62, r3: 10 }, 200, E.out, 40).par({ a2: 12, r2: 12 }, 220, E.out, 90).par({ a1: -50, r1: 10 }, 240, E.back, 140)
        .to(face('startled', { ex: 1, x: tripX + 34 * k, y: fy - 18 * k, rot: 38, sx: 0.94, sy: 1.08 }), D.fly, E.out)
        .to({ x: hx - 26 * k, y: fy, rot: 84, sx: 1.12, sy: 0.82, ex: 0 }, D.plant, E.in).to({ x: hx, sx: 1, sy: 1 }, D.slide, E.out)
        .par({ a3: 30, r3: 0 }, 260, E.spring, 60).par({ a2: 0, r2: 0 }, 260, E.spring, 120).to(face('wince', { a1: -30, r1: 0 }), 200, E.io)
        .at(T.up).to({ rot: 0, sy: 1.08, sx: 0.95 }, 240, E.back).to({ sx: 1, sy: 1 }, 200, E.spring)
        .at(T.look).to(face('startled', { lx: 2.4, ly: 0.4 }), 130, E.out).wait(280).to({ lx: 1.2, ly: -2.6 }, 160, E.io).wait(300).to({ lx: -2, ly: 1.4 }, 160, E.io) // the flat. The truss. The floor.
        .at(T.see).to(face('startled', { lx: look.lx, ly: look.ly, sweat: 1, sy: 1.06, sx: 0.96 }), 120, E.out) // and you saw all of it
        .at(T.sorry).to(Object.assign({}, home, { sy: 0.9, sx: 1.06, sweat: 1 }), 300, E.back).to({ sx: 1, sy: 1 }, 300, E.spring).wait(200).to({ sweat: 0 }, 200);
      tl.seq(stack, 0).set({ o: 1 }).at(T.trip + 60).set({ o: 0 });
      tl.call(T.trip + 60, () => {
        const p = b.at(48, -20);
        for (let i = 0; i < PASSES; i++) { const stay = i < LIE; fx.emit({ k: 'pass', x: p.x + span(-10, 10) * k, y: p.y - i * 2 * k, vx: span(-0.35, 0.75) * k / 2, vy: span(-1.1, -0.35) * k / 2, g: 0.0016 * k / 2, vr: span(-0.5, 0.5), r: span(0, 360), sz: 15 * k, c: col[i % 3], fl: fy + span(4, 30) * k, lie: span(-8, 8), keep: stay, life: stay ? 1e9 : span(1800, 3000), fout: 400 }); }
      });
      hero.forEach((h, i) => tl.seq(h.el, T.trip + 60).set({ x: tripX + 30 * k, y: fy - 100 * k, r: 0, o: 1 }).to({ x: lerp(tripX, h.x, 0.5), y: fy - 190 * k, r: h.r * 2 }, 420, E.out).to({ x: h.x, y: h.y, r: h.r }, 520, E.in).to({ y: h.y - 5 * k }, 90, E.out).to({ y: h.y }, 110, E.in));
      tl.seq(cable, T.trip).to({ v: 1 }, 380, E.out);
      tl.call(T.plug, () => zap(sock, 12));
      tl.seq(light, T.dark).to({ o: 0.15 }, 40).to({ o: 0.9 }, 50).to({ o: 0 }, 50).to({ o: 0.5 }, 40).to({ o: 0 }, 140);
      tl.seq(dim, T.dark).to({ o: 0.5 }, 50, E.out).to({ o: 0.12 }, 50, E.io).to({ o: 0.66 }, 60, E.out).wait(T.up - T.dark - 160).to({ o: DIM }, 1100, E.io);
      tl.seq(flat, T.flat).to({ r: -5 }, 180, E.io).to({ r: 88 }, D.fall, E.in).to({ r: 83 }, 90, E.out).to({ r: 88 }, 110, E.in);
      tl.call(T.flat + 180 + D.fall, () => puff(xf + 60 * k, 5, 50 * k));
      tl.seq(truss, T.truss).to({ v: 1 }, 300, E.in);
      tl.call(T.truss, () => { knock = T.truss; });
      tl.call(T.truss + 300, () => zap({ x: tx + cos(TRUSS.drop * RAD) * tw * k * 0.8, y: ty + sin(TRUSS.drop * RAD) * tw * k * 0.8 + 16 * k }, 8)); // a lamp goes with it

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, rot: 0, sx: 1, sy: 1, lean: 0 }, POSE.neutral, face('neutral')), ms || D.walk, E.io).to(home, 260, E.back);
      const pool = [
        { name: 'gather', fn(g) { // picks two up from opposite ends of the page, balances them on its head, bows. They are back on the floor.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: -2, ly: 1 })), 200, E.io);
          hero.forEach((h, i) => {
            q.to({ x: h.x + (i ? -30 : 30) * k }, i ? 1700 : 1100, E.io).to({ rot: i ? 14 : -14, sy: 0.74, sx: 1.12 }, 180, E.out);
            g.seq(h.el, q.t - 60).to({ x: h.x + (i ? -30 : 30) * k, y: fy - 44 * k, r: 0, s: 0.7 }, 200, E.out).to({ y: fy - 26 * k, o: 0 }, 120, E.in);
            q.wait(220).to({ rot: 0, sy: 1, sx: 1, lx: i ? -2 : 2 }, 220, E.spring);
          });
          q.to({ x: hx, lx: look.lx, ly: look.ly }, 1200, E.io);
          hero.forEach((h, i) => g.seq(h.el, q.t).set({ x: hx + (i ? 5 : -4) * k, y: fy - (64 + i * 4) * k, r: 90, s: 1, o: 0 }).to({ o: 1 }, 120));
          q.wait(200).to(face('happy', { lx: look.lx, ly: look.ly, a1: -30, a3: 30 }), 240, E.back).wait(500)
            .to({ rot: L.wide ? -22 : 22, sy: 0.9 }, 300, E.io); // a bow. Of course.
          hero.forEach((h, i) => g.seq(h.el, q.t - 150 + i * 90).to({ x: lerp(hx, h.x, 0.5), y: fy - 130 * k, r: h.r * 3 }, 420, E.out).to({ x: h.x, y: h.y, r: h.r }, 520, E.in).to({ y: h.y - 4 * k }, 80, E.out).to({ y: h.y }, 100, E.in));
          q.wait(500).to(face('flat', { rot: 0, sy: 1, lx: 0, ly: 1.8 }), 260, E.io).wait(700).to(home, 300, E.back);
        } },
        { name: 'prop', fn(g) { // stands the flat back up, dusts off, walks away. Timber.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2, ly: 0.6 })), 200, E.io).to({ x: xf + 62 * k }, 1100, E.io)
            .to({ a1: -62, r1: 6, a2: -44, r2: 4, rot: -8, sy: 0.9, sx: 1.07 }, 240, E.antic);
          g.seq(flat, q.t).to({ r: 0 }, 760, E.back).wait(1500).to({ r: 5 }, 420, E.io).to({ r: 2 }, 260, E.io).to({ r: 11 }, 380, E.io).to({ r: 88 }, 460, E.in).to({ r: 83 }, 90, E.out).to({ r: 88 }, 110, E.in);
          const end = q.t + 760 + 1500 + 1520;
          g.call(end, () => puff(xf + 60 * k, 5, 50 * k));
          q.to({ x: xf + 38 * k, sy: 1.08, sx: 0.95, rot: -12 }, 640, E.out).to(Object.assign({ rot: 0, sx: 1, sy: 1 }, POSE.neutral, face('happy', { lx: look.lx, ly: look.ly })), 240, E.spring)
            .to({ a1: -6, a3: 6, r1: 6, r3: 2 }, 110, E.io).to({ r1: 2, r3: 6 }, 110, E.io).to({ r1: 6, r3: 2 }, 110, E.io).to({ r1: 0, r3: 0, a1: -18, a3: 18 }, 140, E.io) // dusts its hands
            .to({ x: hx + 30 * k, lx: -1.6, ly: 0 }, 1300, E.io)
            .at(end - 30).to(face('wince', { sy: 0.86, sx: 1.1 }), 100, E.out).to({ sy: 1, sx: 1 }, 300, E.spring).wait(300)
            .to(face('sad', { lx: 0, ly: 1 }), 200, E.io).to({ sy: 1.05 }, 300, E.io).to({ sy: 0.95, sx: 1.03 }, 500, E.io).wait(200); // the sigh
          goHome(q, 500);
        } },
        { name: 'light', fn(g) { // jumps for the hanging end of the truss. Reaches it. Regrets it.
          const ex = tx + cos(TRUSS.drop * RAD) * tw * k - 6 * k, q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('curious', { lx: 1.4, ly: -2.6 })), 200, E.io).to({ x: ex }, 1000, E.io);
          for (let i = 0; i < 2; i++) q.to(Object.assign({}, POSE.squash, POSE.tuck, { ly: -3 }), 180, E.antic).to(Object.assign({ y: fy - (38 + i * 26) * k }, POSE.stretch, POSE.up, { r2: 12 }), 240, E.out).to({ y: fy, sx: 1.08, sy: 0.9, r2: 0 }, 220, E.in).to({ sx: 1, sy: 1 }, 160, E.spring);
          g.call(q.t - 420, () => { knock = -1; }); // -1: stamped with the real time in frame()
          q.to(face('startled', { lx: 0, ly: -3 }), 100).wait(200).to(Object.assign({}, POSE.squash, POSE.tuck, face('wince'), { sy: 0.7, sx: 1.16 }), 140, E.out).wait(900)
            .to(face('flat', { lx: 1, ly: -2.6, eo: 0.5, sy: 0.84, sx: 1.08 }), 200, E.io).wait(500).to({ x: ex - 50 * k, sy: 0.84 }, 500, E.io);
          goHome(q, 900);
        } },
        { name: 'plug', fn(g) { // plugs the show back in. For about a second.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2, ly: 1 })), 200, E.io).to({ x: loose.x - 44 * k }, 1200, E.io)
            .to({ rot: 12, sy: 0.8, sx: 1.1, a3: 64, r3: 8 }, 200, E.out).wait(160).to({ rot: 6, sy: 1, sx: 1, a3: 52, r3: 14, lx: 2.2, ly: -0.6 }, 300, E.back);
          g.seq(cable, q.t - 300).to({ v: 0 }, 420, E.back).wait(1500).to({ v: 1 }, 380, E.out);
          const on = q.t + 120;
          g.seq(light, on).to({ o: 0.4 }, 40).to({ o: 0.1 }, 40).to({ o: LIT }, 120).at(on + 1500).to({ o: 0 }, 60);
          g.seq(dim, on).to({ o: 0 }, 200, E.out).at(on + 1500).to({ o: 0.6 }, 60, E.out).wait(260).to({ o: DIM }, 800, E.io);
          g.call(on, () => zap(sock, 5)); g.call(on + 1500, () => { zap(sock, 14); fx.emit({ k: 'puff', x: sock.x - 8 * k, y: sock.y, vy: -0.05, life: 1100, sz: 7 * k, c: C.line, a: 0.4, fout: 500 }); });
          q.to(Object.assign({ rot: 0, y: fy - 16 * k }, POSE.up, POSE.stretch, face('happy', { lx: look.lx, ly: look.ly })), 200, E.out).to({ y: fy, sx: 1.06, sy: 0.93 }, 180, E.in).to({ sx: 1, sy: 1 }, 260, E.spring) // ta-da
            .at(on + 1500).to(Object.assign({}, face('startled', { ex: 1, fan: 12, sy: 1.12, sx: 0.92, lx: 2, ly: 0 })), 90, E.out).wait(520)
            .to(face('flat', { ex: 0, fan: 0, sx: 1, sy: 1, lx: 0, ly: 0 }), 260, E.io).wait(420).to(face('sheepish', { lx: look.lx, ly: look.ly }), 200).wait(300);
          goHome(q, 1300);
        } },
        { name: 'sweep', fn(g) { // sweeps the evidence under the card. The card does not keep it.
          const px = (bx) => bx - 46 * k, stop = edge + 62 * k, q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('neutral', { lx: -1.6, ly: 1.4 }), { a1: -30, r1: 4 }), 240, E.io);
          g.seq(broom, 100).to({ o: 1 }, 160);
          g.seq(pile, 300).set({ x: px(hx), y: fy + 12 * k, s: 0.4, o: 0 }).to({ o: 1, s: 1, x: px(stop) }, 1700, E.io).to({ x: edge - 40 * k }, 320, E.in)
            .wait(2100).to({ x: edge + 16 * k }, 900, E.io).wait(1300).to({ o: 0 }, 300);
          q.to({ x: stop }, 1700, E.io).to({ a1: -50, r1: 10, rot: -6 }, 300, E.in).to({ a1: -30, r1: 4, rot: 0 }, 240, E.back)
            .to(face('flat', { lx: -2, ly: 0 }), 160).wait(260).to({ lx: 2 }, 200, E.io).wait(260).to(face('happy', { lx: 0, ly: -2, mo: 1 }), 200); // nobody saw
          g.seq(broom, q.t).to({ o: 0 }, 200);
          q.to({ a1: -18, r1: 0, x: hx }, 1300, E.io).wait(500).to(face('flat', { lx: -2.2, ly: 1.6 }), 200, E.io).wait(1100).to(home, 300, E.back); // it is back
        } },
        { name: 'catch', fn(g) { // one last pass comes down. A heroic save, and the price of it.
          const cx = x0 + 0.86 * fw, land = cx - 40 * k;
          g.seq(stray, 0).set({ x: cx - 60 * k, y: -30, r: -30, o: 1 }).to({ x: cx + 20 * k, y: fy * 0.3, r: 30 }, 800, E.io).to({ x: cx - 30 * k, y: fy * 0.6, r: -30 }, 800, E.io).to({ x: cx, y: fy - 16 * k, r: 20 }, 700, E.io).set({ o: 0 });
          const q = g.seq(b, 500).to(Object.assign({}, POSE.neutral, face('curious', { lx: 2, ly: -2.6 })), 200, E.io).wait(300)
            .to(face('determined', { lean: 10, lx: 2, ly: -2 }), 120).to({ x: land - 60 * k }, 900, E.in)
            .to({ x: land, y: fy - 14 * k, rot: 72, lean: 0, a3: 30, r3: 14, sx: 0.92, sy: 1.1 }, 280, E.out).set({ h3: 1 }).to({ y: fy, sy: 0.84, sx: 1.1 }, 140, E.in).to({ x: land + 16 * k, sx: 1, sy: 1 }, 260, E.out) // dives, has it
            .wait(300).to(Object.assign({ rot: 0 }, face('happy', { lx: look.lx, ly: look.ly }), { a3: 10, r3: 12, a1: -34 }), 300, E.back).wait(360);
          g.call(q.t, () => { knock = -1; });
          q.wait(140).to(face('wince', { sy: 0.88, sx: 1.08 }), 100, E.out).wait(400).to(face('sheepish', { sx: 1, sy: 1, a3: 18, r3: 0, a1: -18, lx: 1, ly: -2.4 }), 260, E.io).wait(500).set({ h3: 0 });
          goHome(q, 1400);
        } },
        { name: 'rig', fn(g) { // off at the wing, down the loose wire head first, and the truss goes back up. It holds. Briefly.
          const reach = 75 * k, yb = ty + sin(TRUSS.drop * RAD) * tw * k - reach, yt = ty + 0.1 * tw * k - reach, hx2 = tx + tw * k * 0.95;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 1.6, ly: -2.6 })), 220, E.io).wait(160).to({ x: x1 + 80 * k, lean: 8 }, 1250, E.in)
            .set(Object.assign({ x: hx2, y: -reach - 24 * k, rot: 180, lean: 0, sh: 0, legs: 0 }, POSE.neutral, face('determined', { lx: 0, ly: -2.4 }))).wait(240)
            .par({ rot: 186 }, 420, E.io).par({ rot: 176 }, 460, E.io, 420).par({ rot: 180 }, 300, E.io, 880)
            .to({ y: yb - 10 * k, a1: -150, r1: 8 }, 1150, E.io) // one arm stays on the wire
            .to({ a2: 4, r2: 14, y: yb, sy: 1.06, sx: 0.96 }, 220, E.out);
          const grab = q.t;
          g.seq(truss, grab).set({ held: 1 });
          q.wait(140).to(face('determined', { sy: 0.92, sx: 1.05 }), 160, E.antic)
            .to({ y: lerp(yb, yt, 0.4) }, 420, E.back).wait(120).to({ y: lerp(yb, yt, 0.75) }, 420, E.back).wait(120).to({ y: yt, sy: 1, sx: 1 }, 460, E.back); // three heaves
          const lit = q.t - 120;
          g.seq(light, lit).to({ o: 0.3 }, 40, E.out).to({ o: 0.08 }, 50, E.io).to({ o: LIT }, 140, E.out).at(lit + 1500).to({ o: 0.2 }, 40, E.in).to({ o: 0.8 }, 40, E.out).to({ o: 0 }, 60, E.in);
          g.seq(dim, lit).to({ o: 0 }, 260, E.out).at(lit + 1500).to({ o: 0.6 }, 70, E.out).wait(300).to({ o: DIM }, 900, E.io);
          q.to(face('happy', { lx: look.lx, ly: -look.ly, a3: 96, r3: 6 }), 260, E.back).to({ a3: 82 }, 180, E.io).to({ a3: 100 }, 180, E.io).to({ a3: 88 }, 180, E.io) // ta-da, upside down
            .at(lit + 1500).to(face('startled', { ex: 1, sy: 1.1, sx: 0.93, a3: 40, r3: 0 }), 90, E.out);
          g.seq(truss, lit + 1500).set({ held: 0, v: 0.2 }).to({ v: 1 }, 300, E.in);
          g.call(lit + 1500, () => zap({ x: hx2, y: ty + 20 * k }, 10));
          g.call(lit + 1800, () => { knock = -1; });
          q.wait(260).to({ y: -reach - 30 * k, sy: 1.14, sx: 0.9 }, 300, E.in)
            .set(Object.assign({ x: x1 + 80 * k, y: fy, rot: 0, sx: 1, sy: 1, ex: 0, sh: 1, legs: 1 }, POSE.neutral, face('flat', { lx: -1.6, ly: 0.4 }))).wait(500)
            .to({ x: hx + 40 * k }, 1300, E.io).to(face('flat', { lx: 1.4, ly: -2.6 }), 200, E.io).wait(500); // one long look back up at it
          goHome(q, 400);
        } },
        { name: 'hide', fn(g) { // behind the card, where nobody can see it. One arm comes out with a peace offering.
          const hid = L.wide ? { x: edge + 8 * k, y: fy } : { x: Math.max(60 * k, hx - 30 * k), y: L.card.y + 20 * k }, out = L.wide ? 1 : -1;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.tuck, face('flat', { lx: 2, ly: 0 })), 180, E.io).wait(240).to({ lx: -2 }, 180, E.io).wait(240) // anyone looking?
            .to({ x: hid.x + (L.wide ? 30 * k : 0), lean: -6, lx: look.lx, ly: look.ly }, 1000, E.io).to({ lean: 0, sy: 0.9, sx: 1.07 }, 160, E.antic)
            .to({ x: hid.x, y: hid.y, sy: 1, sx: 1 }, 520, E.io).to(face('sheepish', { lx: out * 1.2, ly: L.wide ? 0 : -1.5 }), 200, E.io).wait(700)
            .to({ lx: out * 2.4 }, 160, E.io).wait(400).to({ lx: look.lx, ly: look.ly }, 200, E.io).wait(300)
            .set({ h3: 1 }).to({ a3: L.wide ? 74 : 30, r3: 14 }, 420, E.back).to({ a3: L.wide ? 66 : 22 }, 200, E.io).to({ a3: L.wide ? 78 : 34 }, 200, E.io).to({ a3: L.wide ? 70 : 26 }, 200, E.io).wait(700); // a pass, held out. Truce?
          const bonk = q.t, top = L.wide ? fy - 70 * k : hid.y - 70 * k;
          g.seq(stray, bonk - 900).set({ x: hid.x + 30 * k, y: -30, r: -40, o: 1 }).to({ x: hid.x - 4 * k, y: top * 0.5, r: 30 }, 500, E.io).to({ x: hid.x + 14 * k, y: top, r: -8 }, 400, E.in)
            .to({ x: hid.x + 44 * k, y: top - 26 * k, r: 80 }, 220, E.out).to({ x: hid.x + 70 * k, y: L.wide ? fy + 8 * k : hid.y - 40 * k, r: 170 }, 300, E.in).wait(900).to({ o: 0 }, 300, E.io);
          q.to(face('wince', { sy: 0.84, sx: 1.1, a3: 30, r3: 0 }), 90, E.out).to({ sy: 1, sx: 1 }, 300, E.spring).set({ h3: 0 }).wait(300)
            .to(face('flat', { lx: 0, ly: -2.6 }), 200, E.io).wait(500).to({ x: hid.x + (L.wide ? 30 * k : 0), y: fy }, 500, E.io);
          goHome(q, 900);
        } },
      ];
      // Taps on the set: the truss swings and spits, the flat thumps, a fallen pass hops, the socket bites.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, thump = -1e9;
      const hop = hero.map(() => -1e9), seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const relay = P.taps(ctx, [
        { r: 44 * k, at: () => (live() ? { x: tx + cos(truss.p.r * RAD) * tw * k * 0.6, y: ty + sin(truss.p.r * RAD) * tw * k * 0.6 } : null), fn() { want = 'flinch'; relay(b); } },
        { r: 30 * k, at: () => (live() ? sock : null), fn(x, y) { zap(sock, 8); seen(x, y); } },
        { r: 44 * k, at: () => (live() && flat.p.r > 60 ? { x: xf + 50 * k, y: fy - 8 * k } : null), fn(x, y) { thump = now; puff(xf + 60 * k, 3, 40 * k); seen(x, y); } },
      ].concat(hero.map((h, i) => ({ r: 22 * k, at: () => (live() && h.el.p.o > 0.5 ? h.el.p : null), fn(x, y) { hop[i] = now; seen(x, y); } }))));
      // Taps: it flinches, sure something else is about to go. Every third tap it owns up with a sign.
      const flinch = (g) => {
        g.call(60, () => { knock = -1; zap({ x: tx + tw * k * 0.5, y: ty + 30 * k }, 6); });
        g.seq(b, 0).to(Object.assign({}, face('startled'), POSE.tuck, { sy: 0.8, sx: 1.12, lx: 0, ly: -2.6 }), 110, E.out).wait(600).to(face('sheepish', { sy: 1, sx: 1, lx: look.lx, ly: look.ly }), 260, E.spring).wait(400).to(home, 240, E.back);
      };
      const oops = (g) => {
        g.seq(b, 0).to({ sy: 0.9, sx: 1.06 }, 120, E.antic).set({ h1: 1 }).to(Object.assign({}, face('sheepish', { lx: look.lx, ly: look.ly }), { a1: -12, r1: 14, sy: 1.06, sx: 0.96 }), 260, E.back).to({ sx: 1, sy: 1 }, 200, E.spring)
          .to({ a1: -20 }, 220, E.io).to({ a1: -6 }, 220, E.io).to({ a1: -20 }, 220, E.io).to({ a1: -12 }, 220, E.io).wait(500)
          .to({ rot: L.wide ? -16 : 0, sy: 0.88 }, 300, E.io).wait(400).to({ rot: 0, sy: 1 }, 260, E.io).to({ r1: 0, a1: -18 }, 200, E.in).set({ h1: 0 }).to(home, 240, E.back);
      };
      return {
        pool, extra: [{ name: 'flinch', fn: flinch }, { name: 'oops', fn: oops }],
        frame(t, dt, gu) {
          now = t;
          hero.forEach((h, i) => { const u = (t - hop[i]) / 620; if (u > 0 && u < 1) { h.el.p.y -= sin(u * Math.PI) * 34 * k; h.el.p.r += E.io(u) * 180; } });
          { const u = (t - thump) / 500; if (u > 0 && u < 1 && flat.p.r > 60) flat.p.r -= sin(u * Math.PI) * 6 * (1 - u); }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); b.p.sy -= 0.06 * w * (u < 0.25 ? 1 : 0); } }
          if (stack.p.o > 0.01) { const p = b.at(48, 9); stack.p.x = p.x; stack.p.y = p.y; stack.p.r = b.p.rot + sin(t / 140) * 4; }
          if (broom.p.o > 0.01) { const p = b.tip(1, 2); broom.p.x = p.x; broom.p.y = p.y; broom.p.r = sin(t / 150) * 16; if (pile.p.o > 0.5 && Math.floor(t / 300) !== Math.floor((t - 17) / 300)) puff(p.x, 1, 6 * k); }
          if (knock === -1) knock = t;
          const tv = truss.p.v, age = t - knock, held = truss.p.held > 0.5;
          const rot = held ? Math.asin(Math.max(0, Math.min(0.6, (b.tip(2, 0).y - ty) / (tw * k)))) / RAD : tv * (TRUSS.drop + sin(age / TRUSS.period) * Math.max(TRUSS.settle, TRUSS.swing * Math.exp(-age / TRUSS.decay)));
          truss.p.r = rot;
          if (held) b.p.x = tx + cos(rot * RAD) * tw * k - 2 * k;
          const roped = b.p.rot > 90 && b.p.o > 0.5; // the Buddy is on the loose wire
          const rx = tx + cos(rot * RAD) * tw * k, ry2 = ty + sin(rot * RAD) * tw * k, sw = sin(t / 600) * 6 * k * tv;
          hang.attr('[data-i="0"]', 'd', `M${tx.toFixed(1)} -4V${ty.toFixed(1)}`);
          hang.attr('[data-i="1"]', 'd', roped ? `M${b.p.x.toFixed(1)} -4L${b.p.x.toFixed(1)} ${Math.max(-4, b.p.y).toFixed(1)}` : tv < 0.02 ? `M${(tx + tw * k).toFixed(1)} -4V${ty.toFixed(1)}` : `M${(tx + tw * k).toFixed(1)} -4q${sw.toFixed(1)} ${(ty * 0.3).toFixed(1)} ${(sw * 1.6).toFixed(1)} ${(ty * 0.55).toFixed(1)}M${rx.toFixed(1)} ${ry2.toFixed(1)}q${(8 * k).toFixed(1)} ${(-6 * k).toFixed(1)} ${(12 * k).toFixed(1)} ${(8 * k).toFixed(1)}`);
          const v = cable.p.v, ex = lerp(sock.x - 9 * k, loose.x, v), ey = lerp(sock.y, loose.y, v), kick = Math.max(0, 1 - Math.abs(t - T.trip - 60) / 160);
          cable.attr('path', 'd', `M${box.x.toFixed(1)} ${box.y.toFixed(1)}Q${tripX.toFixed(1)} ${(fy + 4 * k - kick * 26 * k).toFixed(1)} ${hx.toFixed(1)} ${(fy - k).toFixed(1)}T${lerp(sock.x - 70 * k, loose.x - 50 * k, v).toFixed(1)} ${(fy - k).toFixed(1)}Q${(ex - 12 * k).toFixed(1)} ${(fy + (v - 1) * 6 * k).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`);
          plug.p.x = ex; plug.p.y = ey; plug.p.r = v * 24;
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'oops' : 'flinch'; },
      };
    },
  });
})(ErrorStage);
