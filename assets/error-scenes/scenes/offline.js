/* offline: "Off air". The Buddy is on air, feeding dots up the mast. The waves die from the outside in, the dots drop out
 * of the sky and the sign goes dark. It knocks on the mast, then gets out an aerial of its own and hunts for one bar. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, RAD = Math.PI / 180;

  // ---- beats (ms from mount), pool: tune here
  const T = { drop: 600, gasp: 900, dark: 1250, mast: 1600, knock: 1900, aerial: 3100, sweep: 3550, you: 5030, rest: 5600 };
  const GAP = [2600, 5200];
  const CAP = 24;

  S.scene('offline', {
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [200, 720, 1000, 1480, 2400, 3500, 4400, 5600],
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const mh = clamp((fy / k) * 0.55, 110, 230), mx = x0 + (L.wide ? 0.78 : 0.76) * fw, head = { x: mx, y: fy - (mh - 6) * k }; // the mast and its head
      const hx = mx - 54 * k, tip0 = { x: hx + 21.5 * k, y: fy - 67 * k }; // the Buddy's place, and where its sending arm ends
      const sgx = x0 + (L.wide ? 0.22 : 0.27) * fw, sgy = Math.max(26 * k, fy - (L.wide ? 205 : 250) * k), hang = sgy / k, SW = 58; // the sign: its wires run up off the page
      const sky = Math.max(20 * k, fy - (L.wide ? 235 : 330) * k), lift = clamp(fy / k - 128, 60, 170);
      const GLOW = ctx.dark ? 0.95 : 0.6;

      // ---- the world: a mast, its waves, an ON AIR box on long wires, a few stars
      ctx.bg(P.floor(fy));
      const stars = [[0.06, 0.34], [0.45, 0.1], [0.6, 0.5], [0.95, 0.2], [0.4, 0.3], [0.8, 0.06]].map((s, i) => ctx.add(P.star4(k, i % 2 ? 3 : 4.2, i % 3 === 2 ? 'f1' : 'f3'), { x: x0 + s[0] * fw, y: 14 * k + s[1] * (fy - 110 * k), z: 1, o: ctx.dark ? 0.9 : 0.7 }));
      const glow = ctx.add(P.glow(k, 64, 'gr', 0.5), { x: sgx, y: sgy + 9.5 * k, z: 1, o: 0 });
      const sign = ctx.add(P.lightbox(k, 'ON AIR', SW, hang), { x: sgx, y: 0, z: 2 });
      const lit = ctx.add(P.lightbox(k, 'ON AIR', SW, hang, true), { x: sgx, y: 0, z: 2, o: 0 });
      const on = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // the sign's switch
      const mast = ctx.add(P.mast(k, mh), { x: mx, y: fy, z: 2 });
      const ghosts = [12, 20, 28].map((r) => ctx.add(P.arc(k, r, 'sm thin dash'), { x: head.x, y: head.y - 5 * k, z: 3, o: 0 }));
      const arcs = [12, 20, 28].map((r) => ctx.add(P.arc(k, r), { x: head.x, y: head.y - 5 * k, z: 3, o: 0, pose: { v: 0 } }));
      const slash = ctx.add(P.slash(k, 13), { x: head.x, y: head.y - 19 * k, z: 3, o: 0, pose: { s: 0 } });
      const sat = ctx.add(P.sat(k), { z: 3, o: 0 });
      const plane = ctx.add(P.plane(k), { z: 6, o: 0 });
      const bal = ctx.add(P.balloon(k), { z: 4, o: 0 });
      const dots = [0, 1, 2, 3, 4].map(() => ctx.add(P.disc(k, 2.3, 'f1'), { z: 6, o: 0 }));
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(2, P.held.aerial).wear(P.held.ears);
      const fx = ctx.fx(7, CAP);
      const perch = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // on top of the mast
      const grip = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // has the balloon by its string
      const high = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // height counts as signal
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 2, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, l1: 0, l2: 0, hat: 0, ex: 0, ask: 0, sweat: 0, h2: 1, a1: -30, a2: 8, a3: 26, r1: -3, r2: 12, r3: -3 }, face('worried'), look);
      const puff = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-10, 10) * k, y: y + span(-3, 3) * k, vx: span(-0.05, 0.05), vy: span(-0.05, -0.01), life: span(500, 900), sz: span(3, 6) * k, c: C.line, a: 0.3, fout: 400 }); };
      const sig = (g, i, at, ms) => g.seq(arcs[i], at).to({ v: 1 }, 80, E.out).wait(ms).to({ v: 0.25 }, 50, E.in).to({ v: 0.8 }, 50, E.out).to({ v: 0 }, 110, E.in);
      const air = (g, at, ms) => g.seq(on, at).to({ v: 0.8 }, 50, E.out).to({ v: 0.3 }, 40, E.in).to({ v: 1 }, 60, E.out).wait(ms).to({ v: 0.2 }, 50, E.in).to({ v: 0.7 }, 50, E.out).to({ v: 0 }, 100, E.in);
      const knock = (g, q) => { // one rap on the mast with the right arm; the mast rings
        q.to({ a3: 46, r3: 5 }, 150, E.antic).to({ a3: 71, r3: 2 }, 70, E.in);
        g.seq(mast, q.t).to({ r: 2.6 }, 60, E.out).to({ r: 0 }, 460, E.settle);
        return q.to({ a3: 60, r3: 3 }, 100, E.out);
      };

      // ---- the story: on air, and then not
      const pump = (q) => q.to({ r2: 1, sy: 0.96, sx: 1.03 }, 130, E.antic).to({ r2: 13, sy: 1.05, sx: 0.97 }, 110, E.out).to({ r2: 8, sy: 1, sx: 1 }, 200, E.settle);
      const q0 = tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1 }, POSE.neutral, face('happy'), { lx: 1.4, ly: -1.8, a1: -30, a2: 20, a3: 34, r2: 8, lean: -4, h2: 0 })).at(110);
      pump(q0).at(460); pump(q0)
        .at(T.gasp).to(Object.assign({}, face('startled', { lx: 1.6, ly: 2.4 }), { ex: 1, sy: 1.08, sx: 0.94, a2: 12, r2: 0, lean: 0 }), 120, E.out).to({ sy: 1, sx: 1 }, 240, E.settle) // that one fell out of the air
        .at(T.dark + 50).to({ lx: -2.3, ly: -1.9, ex: 0, lean: 5 }, 120, E.whip) // and the sign
        .at(T.mast).to(Object.assign({}, face('worried', { lx: 2, ly: -2.4 }), { lean: -3, a2: 4 }), 180, E.io) // the mast?
        .at(T.knock);
      knock(tl, q0).wait(60); knock(tl, q0)
        .to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2, ly: -2.4 }), { a3: 40, lean: -2 }), 200, E.back) // one wave comes back
        .wait(330).to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: 1.8, ly: -1.6 }), { lean: 0 }), 260, E.heavy) // and goes
        .at(T.aerial).to(Object.assign({}, POSE.tuck, face('determined', { lx: 0.4, ly: -1.6 }), { sx: 1.04, sy: 0.95 }), 150, E.antic).set({ h2: 1 })
        .ov({ a1: -26, a2: 0, a3: 26, r1: 0, r2: 15, r3: 0, sy: 1.06, sx: 0.96 }, 200, E.back) // out comes its own aerial
        .at(T.sweep).to({ a2: -32, lean: 7, lx: -1.6, ly: -2.4, sy: 1.02, sx: 0.99 }, 330, E.io).wait(90).to({ a2: 32, lean: -7, lx: 2, ly: -2.4 }, 420, E.io).wait(90) // left. right.
        .to({ a2: 4, lean: 0, r2: 21, sy: 1.1, sx: 0.94, l1: -16, lx: 0.4, ly: -2.6 }, 280, E.out).wait(270) // higher
        .at(T.you).to(Object.assign({}, face('worried', look), { sy: 0.97, sx: 1.02, l1: 0, r2: 10, a2: 10 }), 260, E.io).to(home, 260, E.io);
      tl.seq(on, 0).set({ v: 1 }).at(T.dark).to({ v: 0.25 }, 50, E.in).to({ v: 0.9 }, 60, E.out).to({ v: 0.1 }, 50, E.in).to({ v: 0.6 }, 70, E.out).to({ v: 0 }, 140, E.in);
      arcs.forEach((a, i) => tl.seq(a, 0).set({ v: 1 }).at(T.drop + (2 - i) * 180).to({ v: 0.2 }, 50, E.in).to({ v: 0.8 }, 50, E.out).to({ v: 0 }, 110, E.in));
      tl.seq(arcs[0], T.knock + 620).to({ v: 1 }, 70, E.out).wait(250).to({ v: 0.3 }, 60, E.in).to({ v: 0.9 }, 50, E.out).to({ v: 0 }, 110, E.in);
      tl.seq(slash, T.dark + 260).set({ o: 1 }).to({ s: 1 }, 220, E.back);
      // Dots on their way up. Two get there; three are in the air when it goes and come down where they are.
      const fly = (d, at) => tl.seq(d, at).set({ x: tip0.x, y: tip0.y, o: 1 }).arc({ x: head.x, y: head.y }, 1000, 12 * k, E.io).set({ o: 0 });
      const lost = (d, at, u, t1, lx) => tl.seq(d, at).set({ x: tip0.x, y: tip0.y, o: 1 }).to({ x: lerp(tip0.x, head.x, u), y: lerp(tip0.y, head.y, u) - 30 * k * u * (1 - u) }, t1 - at, E.out).wait(110).par({ x: lx }, 560, E.out).to({ y: fy - 2.6 * k }, 560, E.drop);
      const land = [0, 0, mx + 22 * k, mx - 16 * k, hx + 43 * k];
      fly(dots[0], -820); fly(dots[1], -480);
      lost(dots[2], -100, 0.66, T.drop + 100, land[2]); lost(dots[3], 250, 0.42, T.drop + 200, land[3]); lost(dots[4], 600, 0.14, T.drop + 250, land[4]);

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, l1: 0, l2: 0, legs: 1, sh: 1 }, POSE.neutral, face('neutral'), { r2: 8 }), ms || 900, E.io).to(home, 300, E.io);
      const jump = (q, to, ms, up) => q.to(Object.assign({}, POSE.squash, POSE.tuck), 200, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, { r2: 14 }), 110, E.out).arc(to, ms, up * k, E.io);
      const top = { x: mx, y: head.y - 2 * k };
      const pool = [
        { name: 'hunt', fn(g) { // off one edge with the aerial up and back in from the other. One bar, in one spot, in one pose.
          const spot = x0 + (L.wide ? 0.13 : 0.17) * fw;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 2.2, ly: -1.6 }), { lean: -6, a2: 14, r2: 15 }), 240, E.io).to({ x: W + 70 * k }, 950, E.in)
            .set(Object.assign({ x: -70 * k }, face('curious', { lx: 2, ly: -2 }), { a2: -12 })).wait(240)
            .par({ a2: 18 }, 560, E.io).par({ a2: -16 }, 560, E.io, 560).par({ a2: 4 }, 480, E.io, 1120);
          if (L.wide) { // back in along the top of the card, then down off its corner
            q.set({ y: L.card.y, sh: 0 }).to({ x: L.card.x + L.card.w - 34 * k }, 1700, E.out);
            jump(q, { x: spot, y: fy }, 460, 34).to(Object.assign({}, POSE.squash, { a1: -18, a3: 18, r1: 0, r3: 0, sh: 1 }), 110, E.out).to({ sx: 1, sy: 1 }, 200, E.spring);
          } else q.to({ x: spot }, 1700, E.out); // sweeping as it comes
          q.to(Object.assign({}, face('aha', { lx: 0.4, ly: -2.6 }), { a2: -6, r2: 22, sy: 1.1, sx: 0.94, l1: -18, lean: 3, ex: 1 }), 150, E.out); // there. Nobody move.
          const t0 = q.t - 90;
          q.wait(520).to({ ex: 0, lx: 2.5, ly: -1.4 }, 160, E.io).wait(560).to(face('hopeful', { lx: look.lx, ly: look.ly, sweat: 1 }), 200, E.io).wait(640)
            .to({ x: spot + 14 * k, y: fy - 5 * k, legs: 0 }, 150, E.qo); // carries it home an inch at a time
          const t1 = q.t - 150;
          sig(g, 0, t0, t1 - t0 - 40); sig(g, 1, t0 + 760, t1 - t0 - 860);
          q.to({ y: fy }, 110, E.qi).to(face('startled', { lx: 2.5, ly: -1.4, sweat: 0, sy: 1.04, sx: 0.97, l1: 0, legs: 1 }), 120, E.out).wait(420)
            .to({ x: spot, lean: 4 }, 220, E.io).to({ a2: -6, r2: 22, sy: 1.1, sx: 0.94, l1: -18 }, 200, E.out).wait(520) // same spot, same pose. No.
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: look.lx, ly: look.ly }), { l1: 0, lean: 0, r2: 4 }), 400, E.heavy).wait(420);
          goHome(q, 1300);
        } },
        { name: 'plane', fn(g) { // a message by air. It goes off one side of the page and comes home by the other.
          const py = fy - 104 * k, hit = { x: hx - 27 * k, y: fy - 50 * k };
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('think', { lx: 1.2, ly: 1.2 }), { a2: 8, r2: 8, a3: 26, r3: -5, lean: 0 }), 260, E.io)
            .to({ r3: -1, a3: 22 }, 130, E.io).to({ r3: -6, a3: 28 }, 130, E.io).to({ r3: -1, a3: 22 }, 130, E.io).to({ r3: -5 }, 130, E.io) // folds it
            .to(Object.assign({}, face('determined', { lx: 2.3, ly: -0.9 }), { a3: -16, r3: 7, lean: 9, sx: 1.04, sy: 0.95 }), 250, E.antic).to({ a3: 66, r3: 11, lean: -10, sx: 0.96, sy: 1.04 }, 110, E.whip);
          const t0 = q.t - 50, t2 = t0 + 760 + 1150, t3 = t2 + 1250;
          g.seq(plane, t0).set({ x: hx + 44 * k, y: fy - 62 * k, r: -14, o: 1 }).arc({ x: W + 40 * k, y: py, r: -5 }, 760, 16 * k, E.qo)
            .at(t2).set({ x: -40 * k, y: py - 22 * k, r: 4 }).arc({ x: hit.x, y: hit.y, r: 15 }, 1250, -10 * k, E.qi) // from behind the card, losing height
            .to({ x: hit.x - 20 * k, r: 100 }, 520, E.out).par({ y: fy - 5 * k }, 520, E.drop).wait(1500).to({ o: 0 }, 300, E.io);
          q.to({ a3: 38, r3: 2, lean: -3, sx: 1, sy: 1 }, 260, E.settle).to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2.6, ly: -1 }), { a2: 8, r2: 8, a3: 44 }), 240, E.back) // sent
            .wait(500).to({ sy: 1.07, sx: 0.96 }, 200, E.io).to({ sy: 1.03, sx: 0.98 }, 260, E.io) // any answer
            .at(t3).to(Object.assign({}, face('wince', { lx: 0, ly: 1 }), { lean: -15, sx: 1.08, sy: 0.9, x: hx + 7 * k, ex: 1, a1: -50, a3: 50 }), 80, E.out).to({ lean: 0, sx: 1, sy: 1, x: hx, a1: -26, a3: 26 }, 380, E.settle)
            .wait(240).to(face('curious', { lx: -2.2, ly: 2.2, ex: 0, lean: 5 }), 240, E.io).wait(640) // return to sender
            .to(face('flat', { eo: 0.6, lx: look.lx, ly: look.ly, lean: 0 }), 260, E.io).wait(520);
          goHome(q, 300);
        } },
        { name: 'balloon', fn(g) { // reception is better higher up. The balloon agrees for as long as it lasts.
          const gx = hx - 21.5 * k, gy = fy - 67 * k, ty = fy - lift * k;
          g.seq(bal, 0).set({ x: -24 * k, y: gy - 44 * k, o: 1, r: 8 }).par({ y: gy - 28 * k }, 700, E.io).par({ y: gy - 50 * k }, 700, E.io, 700).par({ y: gy - 3 * k, r: -3 }, 600, E.io, 1400).to({ x: gx }, 2000, E.io);
          g.seq(grip, 1960).to({ v: 1 }, 140, E.out).at(5050).set({ v: 0 });
          g.seq(high, 2100).set({ v: 1 }).at(5900).set({ v: 0 });
          g.seq(bal, 5050).to({ s: 1.4 }, 60, E.out).set({ o: 0 });
          g.call(5110, () => { const p = b.tip(1, 34); for (let i = 0; i < 8; i++) fx.emit({ k: 'spark', x: p.x, y: p.y, vx: span(-0.35, 0.35), vy: span(-0.35, 0.2), g: 0.0012, life: 520, sz: 2.4 * k, c: [C.rose, C.gold][i % 2], fout: 220 }); });
          const q = g.seq(b, 500).to(Object.assign({}, POSE.neutral, face('curious', { lx: -2.5, ly: -1.2 }), { lean: 3, r2: 8 }), 260, E.io).to({ lx: -1.4, ly: -2.2 }, 1000, E.io)
            .to({ a1: -20, r1: 9, sy: 1.06, sx: 0.96, l2: -14 }, 200, E.out).wait(140) // and has it by the string
            .to(Object.assign({}, face('startled', { lx: 0, ly: 2.4 }), { y: fy - 14 * k, legs: 0, sh: 0.5, l1: 14, l2: -12, sy: 1.08, sx: 0.95, a3: 44 }), 420, E.in) // oh
            .to(Object.assign({}, face('happy', { lx: 2, ly: -1.6 }), { y: ty, sh: 0.15, l1: -12, l2: 14, sy: 1.03, sx: 0.98, a2: 14, r2: 16, lean: -3 }), 1700, E.out) // up past where the waves begin
            .to({ a2: -8, l1: 10, l2: -10 }, 320, E.io).to({ a2: 16, l1: -10, l2: 10 }, 320, E.io).to({ a2: 2, l1: 6, l2: -6, lx: look.lx, ly: look.ly }, 300, E.io) // on air!
            .at(5110).to(Object.assign({}, face('startled', { lx: 0, ly: -2.4 }), { ex: 1, a1: -30, r1: 0, l1: 0, l2: 0 }), 90, E.out).wait(200).to({ lx: look.lx, ly: look.ly }, 110, E.io).wait(160) // a held beat in mid air
            .to({ y: fy, sy: 1.14, sx: 0.92, ex: 0, a1: -50, a3: 50, r2: 4 }, 380, E.fall).to(Object.assign({}, POSE.squash, face('wince', { lx: 0, ly: 2 }), { legs: 1, sh: 1, sy: 0.8, sx: 1.14 }), 90, E.out);
          g.call(q.t - 60, () => puff(hx, fy - 4 * k, 5));
          q.to({ sx: 1, sy: 1 }, 380, E.spring).wait(420).to(face('flat', { eo: 0.6, lx: 2, ly: -2.4 }), 260, E.io).wait(420); // gone again
          goHome(q, 300);
        } },
        { name: 'ears', fn(g) { // rabbit ears, one leg, a bit to the left. There: hold that.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.tuck, face('think', { lx: 0, ly: -2.2 }), { lean: 0, sx: 1.03, sy: 0.96 }), 220, E.antic).set({ hat: 1 }).to(Object.assign({}, POSE.perk, { r2: 10, a2: 2 }), 200, E.back).wait(240)
            .to({ rot: -12, l2: -20, a1: -52, a3: 30, lx: -1.2, ly: -2.4 }, 380, E.io).wait(380) // nothing that way
            .to({ rot: 11, l2: 0, l1: -20, a1: -30, a3: 56, lx: 1.8, ly: -2.2 }, 460, E.io);
          const t0 = q.t - 60;
          q.to(Object.assign({}, face('hopeful', { lx: 2.2, ly: -2.2 })), 140, E.out).wait(260).to({ rot: 18, a3: 70, a2: 24, r2: 16 }, 420, E.io); // a little more
          const t1 = q.t - 40;
          q.to({ sweat: 1, lx: -2.4, ly: -1.2 }, 160, E.io).wait(260).to({ rot: 20.5 }, 170, E.io).to({ rot: 16.5 }, 170, E.io).to({ rot: 21.5 }, 170, E.io).to({ rot: 17 }, 170, E.io) // the sign too. Do not breathe.
            .to({ rot: 33, a1: -66, lx: 0, ly: 2 }, 220, E.in);
          const t2 = q.t - 180;
          sig(g, 0, t0, t2 - t0 - 80); sig(g, 1, t1, t2 - t1 - 60); air(g, t1 + 240, t2 - t1 - 420);
          q.to(Object.assign({}, face('startled', { lx: 0, ly: 2 }), { rot: -6, x: hx + 20 * k, l1: 0, l2: -16, sweat: 0 }), 200, E.out).to({ rot: 4, x: hx + 30 * k, l2: 0, l1: -14 }, 180, E.io).to({ rot: 0, l1: 0 }, 200, E.settle)
            .to(Object.assign({}, POSE.tuck, { sx: 1.03, sy: 0.96 }), 160, E.antic).set({ hat: 0 }).to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: look.lx, ly: look.ly })), 320, E.heavy).wait(420);
          goHome(q, 500);
        } },
        { name: 'climb', fn(g) { // up the mast for a look over both edges of the page. Nothing out there either.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('determined', { lx: 1.6, ly: -2.5 }), { lean: 0, a2: 6, r2: 8 }), 220, E.io);
          jump(q, top, 700, 46).to(Object.assign({}, POSE.squash, { a1: -62, a2: 0, a3: 62, r1: 0, r2: 8, r3: 0, sh: 0 }), 110, E.out);
          const t0 = q.t - 110;
          g.seq(perch, t0).to({ v: 1 }, 220, E.out);
          g.seq(mast, t0).to({ sy: 0.94 }, 100, E.out).to({ sy: 1 }, 460, E.settle);
          q.to({ sx: 1, sy: 1 }, 300, E.spring)
            .to(Object.assign({}, face('curious', { lx: -2.6, ly: -0.4 }), { a2: -22, r2: 20, lean: 6, a1: -40, a3: 62 }), 400, E.io).wait(700) // all the way to that edge
            .to({ lx: 2.6, a2: 22, lean: -6, a1: -62, a3: 40 }, 520, E.io).wait(700) // and that one
            .to({ a2: 0, r2: 24, sy: 1.1, sx: 0.94, l1: -16, lean: 0, lx: 0.4, ly: -2.6 }, 280, E.out).wait(520) // and up
            .to(Object.assign({}, POSE.shrug, face('flat', { eo: 0.6, lx: look.lx, ly: L.wide ? 1.4 : 2.2 }), { sy: 1, sx: 1, l1: 0, r2: 6 }), 300, E.back).wait(760);
          g.seq(perch, q.t + 150).to({ v: 0 }, 160, E.in);
          jump(q, { x: hx, y: fy }, 600, 30).to(Object.assign({}, POSE.squash, POSE.neutral, { sh: 1 }), 110, E.out).to({ sx: 1, sy: 1 }, 260, E.spring);
          g.call(q.t - 300, () => puff(hx, fy - 4 * k, 3));
          goHome(q, 200);
        } },
        { name: 'sat', fn(g) { // something crosses the whole sky. While it is overhead the waves come back, one by one, and go the same way.
          g.seq(sat, 0).set({ x: -0.1 * W, y: sky + 16 * k, r: -10, o: 1 }).arc({ x: 1.1 * W, y: sky + 16 * k, r: 10 }, 6000, 16 * k, E.io).set({ o: 0 });
          const q = g.seq(b, 1300).to(Object.assign({}, POSE.neutral, face('curious', { lx: -2.5, ly: -1.9 }), { lean: 4, a2: -34, r2: 16 }), 320, E.io)
            .to({ lx: 0.6, ly: -2.6, a2: 6, lean: 0 }, 1650, E.io) // follows it across with the aerial
            .to(Object.assign({}, face('aha', { lx: 1.4, ly: -2.6 }), { ex: 1, sy: 1.08, sx: 0.95 }), 120, E.out) // a bar. Two.
            .to(Object.assign({}, POSE.squash, { ex: 0 }), 130, E.antic).arc({ y: fy }, 300, 20 * k, E.io).to(Object.assign({}, POSE.squash, face('happy', { lx: 1.8, ly: -2.4 }), { a1: -60, a3: 60, a2: 14, r2: 20 }), 90, E.out)
            .to({ sx: 1, sy: 1, a1: -40, a3: 70 }, 170, E.spring).to({ a1: -70, a3: 40 }, 170, E.io).to({ a1: -40, a3: 70, lx: 2.4, ly: -2.2 }, 170, E.io) // here! down here!
            .to(Object.assign({}, face('pleading', { lx: 2.6, ly: -2 }), { lean: -9, a2: 30, a1: -30, a3: 50 }), 240, E.io).to({ x: W - 36 * k }, 700, E.io) // after it, as far as the page goes
            .to({ lean: -16, a2: 44, r2: 22, sy: 1.06, sx: 0.96, l1: -14 }, 220, E.out).wait(700)
            .to(Object.assign({}, POSE.droop, face('sad', { lx: 2.2, ly: -1 }), { lean: 0, l1: 0, r2: 4, a2: 10 }), 460, E.heavy).wait(460);
          goHome(q, 1000);
        } },
        { name: 'air', fn(g) { // the sign comes on whenever the Buddy is not looking at it.
          const away = Object.assign({}, POSE.neutral, face('think', { lx: 2.2, ly: -1.9 }), { a2: 12, r2: 12, lean: -4 }), at = Object.assign({}, face('startled', { lx: -2.5, ly: -1.5 }), { lean: 8, a2: -4 });
          const q = g.seq(b, 0).to(away, 300, E.io).wait(420);
          const on1 = q.t;
          q.wait(760).to({ sy: 1.05, sx: 0.97, eo: 1.1 }, 90, E.out).wait(130).to(at, 110, E.whip);
          const off1 = q.t - 80;
          q.wait(520).to(face('squint', { lx: -2.5, ly: -1.5 }), 200, E.io).wait(460).to(away, 520, E.io).wait(240);
          const on2 = q.t;
          q.wait(560).to(at, 100, E.whip);
          const off2 = q.t - 70;
          q.wait(480).to(face('squint', { lx: -2.5, ly: -1.5 }), 180, E.io).wait(300).to(Object.assign({}, away, { lx: 2.2 }), 300, E.io); // turns away. Almost.
          const on3 = q.t - 60;
          q.wait(170).to(Object.assign({}, at, face('aha', { lx: -2.5, ly: -1.5 }), { ex: 1 }), 80, E.whip).to({ a2: -44, r2: 18, lean: 10 }, 200, E.back); // caught
          const off3 = q.t + 180;
          g.seq(on, on1).to({ v: 1 }, 70, E.out).at(off1).to({ v: 0 }, 50, E.in).at(on2).to({ v: 1 }, 70, E.out).at(off2).to({ v: 0 }, 50, E.in).at(on3).to({ v: 1 }, 60, E.out).at(off3).to({ v: 0.5 }, 200, E.io).to({ v: 0 }, 260, E.io);
          q.wait(760).to(face('flat', { eo: 0.6, lx: -2.5, ly: -1.5, ex: 0 }), 240, E.io).wait(420).to({ lx: look.lx, ly: look.ly, a2: 0, r2: 8, lean: 0 }, 260, E.io).wait(560); // you saw that
          goHome(q, 300);
        } },
      ];
      // Taps on the set: the mast rings and gives one wave back, the sign flickers and swings, a star spins, a fallen dot hops.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, wob = -1e9, blip = -1e9, flick = -1e9;
      const stT = stars.map(() => -1e9), dT = dots.map(() => -1e9);
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const hits = [
        { r: 30 * k, at: () => (live() ? { x: head.x, y: head.y - 12 * k } : null), fn(x, y) { wob = now; blip = now + 140; seen(x, y); } },
        { r: 18 * k, at: () => (live() ? { x: mx + 4 * k, y: fy - mh * k * 0.45 } : null), fn(x, y) { wob = now; blip = now + 140; seen(x, y); } },
        { r: 34 * k, at: () => (live() ? { x: sgx, y: sgy + 9.5 * k } : null), fn(x, y) { flick = now; seen(x, y); } },
      ];
      stars.forEach((s, i) => hits.push({ r: 16 * k, at: () => (live() ? { x: s.p.x, y: s.p.y } : null), fn(x, y) { stT[i] = now; seen(x, y); } }));
      [2, 3, 4].forEach((i) => hits.push({ r: 11 * k, at: () => (live() ? { x: land[i], y: fy - 3 * k } : null), fn(x, y) { dT[i] = now; seen(x, y); } }));
      const relay = P.taps(ctx, hits);
      void relay;
      // Taps on the Buddy: it tries the aerial for you. Every third tap it becomes the aerial.
      const wave = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: 0.4, ly: -2.4 }), { a2: 0, r2: 4, lean: 0 }), 150, E.antic)
          .to({ r2: 24, sy: 1.12, sx: 0.93, l1: -14 }, 140, E.out);
        g.call(q.t, () => { const p = b.tip(2, 30); for (let i = 0; i < 2; i++) fx.emit({ k: 'ring', x: p.x, y: p.y, sz: (4 + i * 4) * k, grow: 2.8, life: 620 + i * 160, c: C.teal, lw: 1.5 * k, a: 0.85 - i * 0.3, fout: 380 }); });
        sig(g, 0, q.t + 260, 120);
        q.wait(360).to(face('hopeful', { lx: 2.2, ly: -2.2 }), 160, E.io).wait(520)
          .to(Object.assign({}, POSE.shrug, face('flat', { eo: 0.6, lx: look.lx, ly: look.ly }), { sy: 1, sx: 1, l1: 0, r2: 8 }), 260, E.back).wait(300).to(home, 300, E.io);
      };
      const rod = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.tuck, face('determined', { lx: 1.4, ly: -2.5 }), { lean: 0 }), 180, E.antic).set({ hat: 1 });
        jump(q, top, 620, 44).to(Object.assign({}, POSE.squash, { a1: -72, a2: 0, a3: 72, r1: 4, r2: 22, r3: 4, sh: 0 }), 110, E.out);
        const t0 = q.t - 110;
        g.seq(perch, t0).to({ v: 1 }, 220, E.out);
        g.seq(mast, t0).to({ sy: 0.94 }, 100, E.out).to({ sy: 1 }, 460, E.settle);
        q.to({ sx: 0.95, sy: 1.1, l1: -14 }, 300, E.spring).to(face('happy', { lx: 0, ly: -2.4 }), 200, E.io).wait(500)
          .to(face('proud', look), 240, E.io).wait(900) // on air. Nobody move.
          .to(Object.assign({}, face('startled', { lx: 0, ly: 2.4 }), { rot: 14, l1: 12, a1: -40, a3: 80, ex: 1 }), 130, E.out).to({ rot: -12, a1: -80, a3: 40 }, 170, E.io).to({ rot: 26, a1: -50, a3: 84 }, 190, E.in); // a foot goes
        const t1 = q.t - 360;
        for (let i = 0; i < 3; i++) sig(g, i, t0 + 180 + i * 170, t1 - t0 - 260 - i * 170 + (2 - i) * 90);
        air(g, t0 + 760, t1 - t0 - 900);
        [2, 3, 4].forEach((i, n) => { const d = g.seq(dots[i], t0 + 900 + n * 110); for (let j = 0; j < 3; j++) d.to({ y: fy - (12 - j * 3) * k }, 170, E.qo).to({ y: fy - 2.6 * k }, 170, E.qi); });
        g.seq(perch, q.t - 60).to({ v: 0 }, 120, E.in);
        q.arc({ x: hx, y: fy, rot: 0, ex: 0 }, 460, 8 * k, E.qi).to(Object.assign({}, POSE.squash, face('wince', { lx: 0, ly: 2 }), { sy: 0.78, sx: 1.16, sh: 1, l1: 0, r2: 4 }), 90, E.out);
        g.call(q.t - 60, () => puff(hx, fy - 4 * k, 6));
        q.set({ hat: 0 }).to({ sx: 1, sy: 1 }, 400, E.spring).wait(380).to(face('sheepish', { lx: look.lx, ly: look.ly }), 240, E.io).wait(520);
        goHome(q, 300);
      };
      return {
        pool, extra: [{ name: 'wave', fn: wave }, { name: 'rod', fn: rod }],
        frame(t, dt, gu) {
          now = t;
          { const u = (t - wob) / 760; if (u > 0 && u < 1) mast.p.r += sin(u * Math.PI * 4) * 3.2 * (1 - u); }
          const pv = perch.p.v;
          if (pv > 0.01) mast.p.r += sin(t / 520) * 1.8 * pv;
          const hdx = (mh - 6) * k * sin(mast.p.r * RAD);
          if (pv > 0.01) { b.p.x += hdx * pv; b.p.rot += mast.p.r * 1.3 * pv; }
          // What is near enough counts as signal: something passing overhead, or the Buddy itself far enough off the ground.
          const near = Math.max(sat.p.o > 0.5 ? clamp(1 - Math.abs(sat.p.x - mx) / (0.24 * W), 0, 1) : 0, high.p.v * clamp((fy - b.p.y) / (lift * k), 0, 1));
          const bu = (t - blip) / 460, be = bu > 0 && bu < 1 ? (bu < 0.55 || (bu > 0.68 && bu < 0.84) ? 1 : 0.15) : 0;
          let any = 0;
          for (let i = 0; i < 3; i++) {
            const a = arcs[i], gh = ghosts[i], v = Math.max(a.p.v, clamp((near - 0.25 - i * 0.25) * 8, 0, 1), i === 0 ? be : 0);
            const rip = 0.5 + 0.5 * sin(t / 150 - i * 1.2), srch = Math.max(0, sin(t / 560 - i * 0.9));
            a.p.o = v * (0.55 + 0.45 * rip); a.p.s = 1 + 0.06 * rip * v; a.p.x += hdx; a.p.r = mast.p.r;
            gh.p.o = (1 - v) * (0.4 + 0.5 * srch * srch); gh.p.x += hdx; gh.p.r = mast.p.r;
            if (v > any) any = v;
          }
          slash.p.o *= 1 - any; slash.p.x += hdx;
          const fu = (t - flick) / 520, fe = fu > 0 && fu < 1 ? (fu < 0.12 || (fu > 0.2 && fu < 0.62) || (fu > 0.72 && fu < 0.8) ? 1 : 0.12) : 0;
          const su = (t - flick) / 1500, sw = sin(t / 1900) * 0.5 + (su > 0 && su < 1 ? sin(su * Math.PI * 3) * 2.4 * (1 - su) : 0);
          const onv = Math.max(on.p.v, clamp((near - 0.8) * 8, 0, 1), fe);
          sign.p.r = lit.p.r = sw; lit.p.o = onv; glow.p.o = onv * GLOW; glow.p.x = sgx - (hang + 9.5) * k * sin(sw * RAD);
          for (let i = 0; i < stars.length; i++) { const s = stars[i], u = (t - stT[i]) / 900, tw = u > 0 && u < 1; s.p.s = 0.78 + 0.22 * sin(t / 640 + i * 1.9) + (tw ? 1.1 * (1 - E.out(u)) : 0); if (tw) s.p.r = 180 * E.out(u); }
          for (let i = 2; i < 5; i++) { const u = (t - dT[i]) / 620; if (u > 0 && u < 1) dots[i].p.y -= 28 * k * 4 * u * (1 - u); }
          if (grip.p.v > 0.01) { const p = b.tip(1, 1); bal.p.x = lerp(bal.p.x, p.x, grip.p.v); bal.p.y = lerp(bal.p.y, p.y, grip.p.v); bal.p.r = lerp(bal.p.r, -b.p.l1 * 0.2, grip.p.v); }
          if (gu < 0 && t > T.rest) { const w = clamp((t - T.rest) / 600, 0, 1), s = sin((t - T.rest) / 1250); b.p.a2 += s * 6 * w; b.p.lean -= s * 1.2 * w; } // still looking
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'rod' : 'wave'; },
      };
    },
  });
})(ErrorStage);
