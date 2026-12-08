/* offline: "Off air". The Buddy is on air beside its mast. The waves go out from the outside in, the dots on their way up
 * fade where they are and the sign goes dark. It looks up at the empty mast, gets out an aerial of its own and holds it up for you. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, RAD = Math.PI / 180;

  // ---- beats (ms from mount), pool: tune here
  const T = { drop: 560, see: 880, dark: 860, slash: 1000, aerial: 1450, high: 1900, you: 2500, rest: 4000 };
  const GAP = [5000, 9000];

  S.scene('offline', {
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [200, 640, 1000, 1250, 1650, 2150, 2900, 4000],
    build(ctx) {
      const { L, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 };
      const mh = clamp((fy / k) * 0.55, 110, 230), mx = x0 + (L.wide ? 0.78 : 0.76) * fw, head = { x: mx, y: fy - (mh - 6) * k }; // the mast and its head
      const hx = mx - 54 * k, tip0 = { x: hx + 21.5 * k, y: fy - 67 * k }; // the Buddy's place, and where its sending arm ends
      const sgx = x0 + (L.wide ? 0.22 : 0.27) * fw, sgy = Math.max(26 * k, fy - (L.wide ? 205 : 250) * k), hang = sgy / k, SW = 58; // the sign: its wires run up off the page
      const sky = Math.max(20 * k, fy - (L.wide ? 235 : 330) * k);
      const GLOW = ctx.dark ? 0.95 : 0.6;

      // ---- the world: a mast, its waves, an ON AIR box on long wires, a few stars
      ctx.bg(P.floor(fy));
      const stars = [[0.09, 0.34], [0.45, 0.1], [0.6, 0.5], [0.91, 0.2], [0.4, 0.3], [0.8, 0.06]].map((s, i) => ctx.add(P.star4(k, i % 2 ? 3 : 4.2, i % 3 === 2 ? 'f1' : 'f3'), { x: x0 + s[0] * fw, y: 14 * k + s[1] * (fy - 110 * k), z: 1, o: ctx.dark ? 0.9 : 0.7, pose: { s: 0.85 } }));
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
      const dots = [0, 1, 2, 3, 4].map(() => ctx.add(P.disc(k, 2.3, 'f1'), { z: 6, o: 0 }));
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      b.hold(2, P.held.aerial).wear(P.held.ears);
      const perch = ctx.add({ html: '', w: 0, h: 0 }, { pose: { v: 0 } }); // on top of the mast
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 2, fan: 0, o: 1, clip: 0, legs: 1, sh: 1, l1: 0, l2: 0, hat: 0, ex: 0, ask: 0, sweat: 0, h2: 1, a1: -30, a2: 4, a3: 26, r1: -3, r2: 15, r3: -3 }, face('hopeful'), look);
      // A wave or the sign comes on and goes off again: always a fade, never a flicker.
      const sig = (g, i, at, ms) => g.seq(arcs[i], at).to({ v: 1 }, 180, E.out).wait(Math.max(0, ms)).to({ v: 0 }, 280, E.io);
      const air = (g, at, ms) => g.seq(on, at).to({ v: 1 }, 220, E.out).wait(Math.max(0, ms)).to({ v: 0 }, 320, E.io);
      const knock = (g, q) => { // one rap on the mast with the right arm; the mast rings
        q.to({ a3: 46, r3: 5 }, 150, E.antic).to({ a3: 71, r3: 2 }, 70, E.in);
        g.seq(mast, q.t).to({ r: 2.2 }, 60, E.out).to({ r: 0 }, 460, E.settle);
        return q.to({ a3: 60, r3: 3 }, 100, E.out);
      };

      // ---- the story: on air, and then not. The eyes open on an empty mast; out comes its own aerial, held up for you.
      tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1 }, POSE.neutral, face('happy'), { lx: 1.4, ly: -1.8, a1: -30, a2: 20, a3: 34, r2: 8, lean: -4, h2: 0 }))
        .at(T.see).to(Object.assign({}, face('curious', { lx: 2, ly: -2.4 }), { a2: 10, r2: 2, lean: 3, sy: 1.04, sx: 0.97 }), 160, E.out).to({ sy: 1, sx: 1 }, 260, E.settle) // the mast?
        .at(T.aerial).to(Object.assign({}, POSE.tuck, face('determined', { lx: 0.4, ly: -1.6 }), { lean: 0, sx: 1.04, sy: 0.95 }), 150, E.antic).set({ h2: 1 })
        .ov({ a1: -26, a2: 0, a3: 26, r1: 0, r2: 15, r3: 0, sy: 1.06, sx: 0.96 }, 220, E.back) // out comes its own aerial
        .at(T.high).to({ a2: 4, r2: 21, sy: 1.1, sx: 0.94, l1: -16, lx: 0.4, ly: -2.6 }, 280, E.out) // as high as it goes
        .at(T.you).to(Object.assign({}, face('hopeful', look), { sy: 1, sx: 1, l1: 0 }), 320, E.io).to(home, 360, E.io); // and holds it up for you
      tl.seq(on, 0).set({ v: 1 }).at(T.dark).to({ v: 0 }, 360, E.io);
      arcs.forEach((a, i) => tl.seq(a, 0).set({ v: 1 }).at(T.drop + (2 - i) * 130).to({ v: 0 }, 260, E.io)); // from the outside in
      tl.seq(slash, T.slash).set({ o: 1 }).to({ s: 1 }, 240, E.back);
      // Dots on their way up. Two get there; three are in the air when it goes, stop where they are and fade.
      const fly = (d, at) => tl.seq(d, at).set({ x: tip0.x, y: tip0.y, o: 1 }).arc({ x: head.x, y: head.y }, 1000, 12 * k, E.io).set({ o: 0 });
      const lost = (d, at, u, t1) => tl.seq(d, at).set({ x: tip0.x, y: tip0.y, o: 1, s: 1 }).to({ x: lerp(tip0.x, head.x, u), y: lerp(tip0.y, head.y, u) - 30 * k * u * (1 - u) }, t1 - at, E.out).to({ o: 0, s: 0.4 }, 320, E.io);
      fly(dots[0], -820); fly(dots[1], -480);
      lost(dots[2], -100, 0.66, T.drop + 100); lost(dots[3], 250, 0.42, T.drop + 160); lost(dots[4], 600, 0.14, T.drop + 220);

      const goHome = (q, ms) => q.to(Object.assign({ x: hx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, l1: 0, l2: 0, legs: 1, sh: 1 }, POSE.neutral, face('neutral'), { r2: 8 }), ms || 900, E.io).to(home, 300, E.io);
      const jump = (q, to, ms, up) => q.to(Object.assign({}, POSE.squash, POSE.tuck), 200, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, { r2: 14 }), 110, E.out).arc(to, ms, up * k, E.io);
      const top = { x: mx, y: head.y - 2 * k };
      const pool = [
        { name: 'knock', fn(g) { // two raps on the mast. One wave comes back, thinks about it, and goes.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('think', { lx: 2, ly: -2.4 }), { lean: -3, a1: -30, a2: 8, r2: 12 }), 280, E.io).wait(200);
          knock(g, q).wait(60); knock(g, q);
          sig(g, 0, q.t + 140, 560);
          q.to(Object.assign({}, POSE.perk, face('hopeful', { lx: 2, ly: -2.4 }), { a3: 40, lean: -2 }), 200, E.back).wait(620)
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: 1.8, ly: -1.6 }), { lean: 0 }), 300, E.heavy).wait(420)
            .to(face('sheepish', look), 260, E.io).wait(420);
          goHome(q, 300);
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
            .at(t3).to(Object.assign({}, face('wince', { lx: 0, ly: 1 }), { lean: -15, sx: 1.08, sy: 0.9, x: hx + 7 * k, a1: -50, a3: 50 }), 80, E.out).to({ lean: 0, sx: 1, sy: 1, x: hx, a1: -26, a3: 26 }, 380, E.settle)
            .wait(240).to(face('curious', { lx: -2.2, ly: 2.2, lean: 5 }), 240, E.io).wait(640) // return to sender
            .to(face('sheepish', { lx: look.lx, ly: look.ly, lean: 0 }), 260, E.io).wait(520);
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
          sig(g, 0, t0, t2 - t0 - 180); sig(g, 1, t1, t2 - t1 - 180); air(g, t1 + 240, t2 - t1 - 460);
          q.to(Object.assign({}, face('startled', { lx: 0, ly: 2 }), { rot: -6, x: hx + 20 * k, l1: 0, l2: -16, sweat: 0 }), 200, E.out).to({ rot: 4, x: hx + 30 * k, l2: 0, l1: -14 }, 180, E.io).to({ rot: 0, l1: 0 }, 200, E.settle)
            .to(Object.assign({}, POSE.tuck, { sx: 1.03, sy: 0.96 }), 160, E.antic).set({ hat: 0 }).to(Object.assign({}, POSE.droop, face('sheepish', { lx: look.lx, ly: look.ly })), 320, E.heavy).wait(420);
          goHome(q, 500);
        } },
        { name: 'sat', fn(g) { // something crosses the whole sky. While it is overhead the waves come back, one by one, and go the same way.
          g.seq(sat, 0).set({ x: -0.1 * W, y: sky + 16 * k, r: -10, o: 1 }).arc({ x: 1.1 * W, y: sky + 16 * k, r: 10 }, 6000, 16 * k, E.io).set({ o: 0 });
          const q = g.seq(b, 1300).to(Object.assign({}, POSE.neutral, face('curious', { lx: -2.5, ly: -1.9 }), { lean: 4, a2: -34, r2: 16 }), 320, E.io)
            .to({ lx: 0.6, ly: -2.6, a2: 6, lean: 0 }, 1650, E.io) // follows it across with the aerial
            .to(Object.assign({}, face('aha', { lx: 1.4, ly: -2.6 }), { sy: 1.08, sx: 0.95 }), 120, E.out) // a bar. Two.
            .to(Object.assign({}, POSE.squash), 130, E.antic).arc({ y: fy }, 300, 20 * k, E.io).to(Object.assign({}, POSE.squash, face('happy', { lx: 1.8, ly: -2.4 }), { a1: -60, a3: 60, a2: 14, r2: 20 }), 90, E.out)
            .to({ sx: 1, sy: 1, a1: -40, a3: 70 }, 170, E.spring).to({ a1: -70, a3: 40 }, 170, E.io).to({ a1: -40, a3: 70, lx: 2.4, ly: -2.2 }, 170, E.io) // here! down here!
            .to(Object.assign({}, face('pleading', { lx: 2.6, ly: -2 }), { lean: -9, a2: 30, a1: -30, a3: 50 }), 240, E.io).to({ x: W - 66 * k }, 700, E.io) // after it, as far as the page goes
            .to({ lean: -12, a2: 36, r2: 22, sy: 1.06, sx: 0.96, l1: -14 }, 220, E.out).wait(700)
            .to(Object.assign({}, POSE.droop, face('flat', { eo: 0.6, lx: 2.2, ly: -1 }), { lean: 0, l1: 0, r2: 4, a2: 10 }), 460, E.heavy).wait(460);
          goHome(q, 1000);
        } },
        { name: 'air', fn(g) { // the sign comes on whenever the Buddy is not looking at it.
          const away = Object.assign({}, POSE.neutral, face('think', { lx: 2.2, ly: -1.9 }), { a2: 12, r2: 12, lean: -4 }), at = Object.assign({}, face('startled', { lx: -2.5, ly: -1.5 }), { lean: 8, a2: -4 });
          const q = g.seq(b, 0).to(away, 300, E.io).wait(420);
          const on1 = q.t;
          q.wait(760).to({ sy: 1.05, sx: 0.97, eo: 1.1 }, 90, E.out).wait(130).to(at, 110, E.whip);
          const off1 = q.t - 120;
          q.wait(520).to(face('squint', { lx: -2.5, ly: -1.5 }), 200, E.io).wait(460).to(away, 520, E.io).wait(240);
          const on2 = q.t;
          q.wait(560).to(at, 100, E.whip);
          const off2 = q.t - 110;
          q.wait(480).to(face('squint', { lx: -2.5, ly: -1.5 }), 180, E.io).wait(300).to(Object.assign({}, away, { lx: 2.2 }), 300, E.io); // turns away. Almost.
          const on3 = q.t - 60;
          q.wait(170).to(Object.assign({}, at, face('aha', { lx: -2.5, ly: -1.5 })), 80, E.whip).to({ a2: -44, r2: 18, lean: 10 }, 200, E.back); // caught
          const off3 = q.t + 180;
          g.seq(on, on1).to({ v: 1 }, 180, E.out).at(off1).to({ v: 0 }, 160, E.io).at(on2).to({ v: 1 }, 180, E.out).at(off2).to({ v: 0 }, 160, E.io).at(on3).to({ v: 1 }, 160, E.out).at(off3).to({ v: 0 }, 420, E.io);
          q.wait(760).to(face('happy', { lx: -2.5, ly: -1.5 }), 240, E.io).wait(420).to({ lx: look.lx, ly: look.ly, a2: 0, r2: 8, lean: 0 }, 260, E.io).wait(560); // you saw that
          goHome(q, 300);
        } },
      ];
      // Taps on the set: the mast rings and gives one wave back, the sign glows and swings, a star turns.
      let now = 0, tapAt = -1e9, tapX = 0, tapY = 0, wob = -1e9, blip = -1e9, flick = -1e9;
      const stT = stars.map(() => -1e9);
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const hits = [
        { r: 30 * k, at: () => (live() ? { x: head.x, y: head.y - 12 * k } : null), fn(x, y) { wob = now; blip = now + 140; seen(x, y); } },
        { r: 18 * k, at: () => (live() ? { x: mx + 4 * k, y: fy - mh * k * 0.45 } : null), fn(x, y) { wob = now; blip = now + 140; seen(x, y); } },
        { r: 34 * k, at: () => (live() ? { x: sgx, y: sgy + 9.5 * k } : null), fn(x, y) { flick = now; seen(x, y); } },
      ];
      stars.forEach((s, i) => hits.push({ r: 16 * k, at: () => (live() ? { x: s.p.x, y: s.p.y } : null), fn(x, y) { stT[i] = now; seen(x, y); } }));
      const relay = P.taps(ctx, hits);
      void relay;
      // Taps on the Buddy: it tries the aerial for you. Every third tap it goes up the mast and becomes the aerial.
      const wave = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: 0.4, ly: -2.4 }), { a2: 0, r2: 4, lean: 0 }), 150, E.antic)
          .to({ r2: 24, sy: 1.12, sx: 0.93, l1: -14 }, 140, E.out);
        sig(g, 0, q.t + 120, 260);
        q.wait(360).to(face('hopeful', { lx: 2.2, ly: -2.2 }), 160, E.io).wait(520)
          .to(Object.assign({}, POSE.shrug, face('sheepish', { lx: look.lx, ly: look.ly }), { sy: 1, sx: 1, l1: 0, r2: 8 }), 260, E.back).wait(300).to(home, 300, E.io);
      };
      const rod = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.tuck, face('determined', { lx: 1.4, ly: -2.5 }), { lean: 0 }), 180, E.antic).set({ hat: 1 });
        jump(q, top, 620, 44).to(Object.assign({}, POSE.squash, { a1: -72, a2: 0, a3: 72, r1: 4, r2: 22, r3: 4, sh: 0 }), 110, E.out);
        const t0 = q.t - 110;
        g.seq(perch, t0).to({ v: 1 }, 220, E.out);
        g.seq(mast, t0).to({ sy: 0.94 }, 100, E.out).to({ sy: 1 }, 460, E.settle);
        q.to({ sx: 0.95, sy: 1.1, l1: -14 }, 300, E.spring).to(face('happy', { lx: 0, ly: -2.4 }), 200, E.io).wait(500)
          .to(face('proud', look), 240, E.io).wait(900); // on air. Nobody move.
        const t1 = q.t;
        for (let i = 0; i < 3; i++) { const s = t0 + 180 + i * 170; sig(g, i, s, t1 - 240 + (2 - i) * 120 - s - 180); } // up one by one, out from the outside in
        air(g, t0 + 760, t1 - 100 - t0 - 760 - 220);
        q.to(Object.assign({}, POSE.shrug, face('sheepish', { lx: look.lx, ly: look.ly }), { sx: 1, sy: 1, l1: 0 }), 260, E.back).wait(360);
        g.seq(perch, q.t).to({ v: 0 }, 160, E.in);
        jump(q, { x: hx, y: fy }, 560, 26).to(Object.assign({}, POSE.squash, POSE.neutral, { sh: 1, hat: 0 }), 110, E.out).to({ sx: 1, sy: 1 }, 300, E.spring);
        goHome(q, 300);
      };
      return {
        pool, extra: [{ name: 'wave', fn: wave }, { name: 'rod', fn: rod }],
        frame(t, dt, gu) {
          now = t;
          { const u = (t - wob) / 760; if (u > 0 && u < 1) mast.p.r += sin(u * Math.PI * 3) * 2.4 * (1 - u); }
          const pv = perch.p.v;
          if (pv > 0.01) mast.p.r += sin(t / 520) * 1.8 * pv;
          const hdx = (mh - 6) * k * sin(mast.p.r * RAD);
          if (pv > 0.01) { b.p.x += hdx * pv; b.p.rot += mast.p.r * 1.3 * pv; }
          // Something passing overhead counts as signal.
          const near = sat.p.o > 0.5 ? clamp(1 - Math.abs(sat.p.x - mx) / (0.24 * W), 0, 1) : 0;
          const bu = (t - blip) / 900, be = bu > 0 && bu < 1 ? Math.min(1, bu / 0.15, (1 - bu) / 0.45) : 0;
          let any = 0;
          for (let i = 0; i < 3; i++) {
            const a = arcs[i], gh = ghosts[i], v = Math.max(a.p.v, clamp((near - 0.25 - i * 0.25) * 8, 0, 1), i === 0 ? be : 0);
            a.p.o = v; a.p.x += hdx; a.p.r = mast.p.r;
            gh.p.o = (1 - v) * 0.5; gh.p.x += hdx; gh.p.r = mast.p.r;
            if (v > any) any = v;
          }
          slash.p.o *= 1 - any; slash.p.x += hdx;
          const fu = (t - flick) / 1100, fe = fu > 0 && fu < 1 ? Math.min(1, fu / 0.15, (1 - fu) / 0.5) * 0.85 : 0;
          const su = (t - flick) / 1500, sw = su > 0 && su < 1 ? sin(su * Math.PI * 3) * 2.4 * (1 - su) : 0;
          const onv = Math.max(on.p.v, clamp((near - 0.8) * 8, 0, 1), fe);
          sign.p.r = lit.p.r = sw; lit.p.o = onv; glow.p.o = onv * GLOW; glow.p.x = sgx - (hang + 9.5) * k * sin(sw * RAD);
          for (let i = 0; i < stars.length; i++) { const s = stars[i], u = (t - stT[i]) / 900, tw = u > 0 && u < 1; s.p.s = 0.85 + (tw ? 0.6 * sin(u * Math.PI) : 0); s.p.r = tw ? 90 * E.io(u) : 0; }
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { return n % 3 === 0 ? 'rod' : 'wave'; },
      };
    },
  });
})(ErrorStage);
