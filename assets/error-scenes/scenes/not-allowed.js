/* 403 not-allowed: "Not this door". One shut double door with a no-entry sign over it and a rope clipped across.
 * The Buddy is the door host: it sees you, steps in front of the door, spreads its arms and shakes its head, sorry.
 * The door never opens. Everything it does afterwards is a host minding a door you may not use. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, clamp } = S;
  const sin = Math.sin, RAD = Math.PI / 180;

  // ---- beats (ms from mount), durations, sizes (Buddy units): tune here
  const T = { see: 260, wind: 620, step: 760, plant: 1400, arms: 1470, sorry: 2000, no: 2260, rest: 3250 };
  const D = { shake: 165 };
  const GAP = [2600, 5200];
  const DOOR = { w: 124, h: 128 }, POST = 100, SAG = 23, CAP = 16;
  const BLOCK = { a1: -64, r1: 14, a2: 0, r2: 3, a3: 64, r3: 14 }; // arms out across the door
  const BIG = { a1: -72, r1: 19, a2: 0, r2: 7, a3: 72, r3: 19 }; // the same, at full stretch
  const RELAX = { a1: -22, r1: 0, a2: 0, r2: 0, a3: 22, r3: 0 };
  let uid = 0;

  S.scene('not-allowed', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, tl, ptr } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fy = L.floor, dx = (x0 + W) / 2;
      const DH = clamp(fy / k - 44, 90, DOOR.h), DW = DOOR.w;
      const post = clamp((W - x0) / (2 * k) - 60, 78, POST), sL = dx - post * k, sR = dx + post * k, ry = fy - 53 * k;
      const face = (m, more) => Object.assign({}, M[m], more);
      const walk = (a, c) => clamp((Math.abs(c - a) / k) * 9, 140, 1000);
      // where to stand so that an arm of extension r tops out hgt above the floor: its angle and how far to the side
      const reach = (hgt, r) => { const len = 55 + r, a = Math.acos(clamp((hgt - 8) / len, 0.2, 0.98)) / RAD; return { a, r, d: sin(a * RAD) * len }; };
      const HK = reach(53, 7), KN = reach(DH / 2, 9); // the rope's hook; the door knob
      const hx = sR - HK.d * k, px0 = sL + HK.d * k, kx = dx - (4.5 + KN.d) * k, bx0 = dx + 50 * k;

      // ---- the world: a floor, a shut door, a sign that says no, two posts and a rope
      ctx.bg(P.floor(fy));
      const gid = 'na403g' + ++uid, gO = ctx.dark ? 0.6 : 0.42;
      const glow = ctx.add(P.mk(k, 120, 120, 60, 60, `<defs><radialGradient id="${gid}"><stop offset="0" style="stop-color:var(--dg)" stop-opacity=".55"/><stop offset="1" style="stop-color:var(--dg)" stop-opacity="0"/></radialGradient></defs><circle class="n" fill="url(#${gid})" cx="60" cy="60" r="60"/>`), { x: dx, y: fy - (DH + 19) * k, z: 1, o: gO });
      ctx.add(P.doorFrame(k, DW, DH, 's'), { x: dx, y: fy, z: 2 });
      const leafL = ctx.add(P.doorLeaf(k, DW / 2, DH), { x: dx - (DW / 2) * k, y: fy, z: 3 });
      const leafR = ctx.add(P.doorLeaf(k, DW / 2, DH), { x: dx + (DW / 2) * k, y: fy, z: 3, pose: { sx: -1 } });
      const sign = ctx.add(P.mk(k, 26, 30, 13, 30, '<path class="fat" d="M13 24v6"/><circle class="fd" cx="13" cy="13" r="11.5"/><rect class="n" style="fill:#fff" x="6" y="10.8" width="14" height="4.4" rx="1.2"/>'), { x: dx, y: fy - (DH + 4) * k, z: 3 });
      ctx.add(P.stanchion(k), { x: sL, y: fy, z: 4 });
      ctx.add(P.stanchion(k), { x: sR, y: fy, z: 4 });
      const rope = ctx.add(P.wire(W, L.H, 'sr fat', 1), { z: 4, pose: { hv: 0 } }); // hv: 1 with its hook end in the Buddy's hand
      const hook = ctx.add(P.hook(k), { x: sR, y: ry, z: 5 });
      const b = ctx.buddy({ z: 6, pose: { legs: 1, sh: 1, attn: 0.7, ov: 0.5 } }); // ov: the rig's follow-through at half, so a flung arm never dips to the floor
      const fx = ctx.fx(7, CAP);
      const w = ctx.add({ html: '', w: 0, h: 0 }, { pose: { fl: 0 } }); // fl: the sign flares
      const rs = { y: 0, v: 0 }, dr = { y: 0, v: 0 }; // springs: rope, door
      let flare = 0;

      const sorryFace = face('sheepish', { lx: 0, ly: 0.3, blush: 0 });
      const home = Object.assign({ x: dx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, fan: 0, sweat: 0, ex: 0, ask: 0, blush: 0, zz: 0, attn: 0.7 }, BLOCK, sorryFace);
      const shake = (q, n, deg) => { for (let i = 0; i < n; i++) q.to({ rot: i % 2 ? deg : -deg, lx: i % 2 ? 1.5 : -1.5 }, D.shake, E.io); return q.to({ rot: 0, lx: 0 }, D.shake, E.io); };
      // plants its feet and puts its arms out: left, right, then the middle one
      const plant = (q) => q.to({ sy: 0.9, sx: 1.07 }, 90, E.out).ov(Object.assign({ sx: 0.97, sy: 1.05 }, BIG), 210, E.out, 80, [1, 3, 2]).to(home, 320, E.back);
      const back = (q, from) => plant(q.to(Object.assign({ x: dx, y: fy, rot: 0, sx: 1, sy: 1, lean: 0, blush: 0, sweat: 0, ex: 0, zz: 0, attn: 0.7 }, RELAX, face('neutral', { lx: 0, ly: 0.2 })), walk(from, dx), E.io));
      const ring = (x, y, vx, vy, c) => fx.emit({ k: 'ring', x, y, vx, vy, sz: 4 * k, grow: 2.2, life: 560, c: c || C.teal, lw: 2 * k, fout: 260 });

      // ---- the story: it sees you, steps into the way, arms out, and shakes its head
      tl.seq(b, 0).set(Object.assign({ x: bx0, y: fy, attn: 0 }, RELAX, face('neutral', { lx: 2, ly: -0.5 })))
        .at(T.see).to({ lx: 0, ly: 0.3 }, 90, E.out) // eyes first
        .to(face('startled', { ex: 1, sy: 1.08, sx: 0.95, lx: 0, ly: 0.3 }), 110, E.out).wait(150)
        .at(T.wind).to(face('determined', { ex: 0, sy: 0.9, sx: 1.07, lean: 7, lx: -1.6, ly: 0.2 }), 130, E.antic) // winds up
        .at(T.step).to({ x: dx, sx: 1, sy: 1, lean: 0 }, T.plant - T.step, E.io) // and steps in front of the door
        .at(T.plant).to({ sy: 0.88, sx: 1.09, lx: 0, ly: 0.2 }, 80, E.out).to({ sx: 1, sy: 1 }, 320, E.spring)
        .at(T.sorry).to(face('sad', { lx: 0, ly: 0.3 }), 220, E.io); // it is not happy about it either
      tl.seq(b, T.arms).to({ a1: BIG.a1, r1: BIG.r1 }, 210, E.out).to({ a1: BLOCK.a1, r1: BLOCK.r1 }, 300, E.spring); // left arm
      tl.seq(b, T.arms + 90).to({ a3: BIG.a3, r3: BIG.r3 }, 210, E.out).to({ a3: BLOCK.a3, r3: BLOCK.r3 }, 300, E.spring); // right arm
      tl.seq(b, T.arms + 160).to({ r2: BIG.r2 }, 180, E.back).to({ r2: BLOCK.r2 }, 280, E.spring); // and the one in the middle
      shake(tl.seq(b, T.no), 3, 3.4).wait(120).to(home, 320, E.io);
      tl.seq(sign, T.plant + 40).to({ s: 1.2 }, 120, E.out).to({ s: 1 }, 420, E.spring);
      tl.seq(w, T.plant + 40).to({ fl: 1 }, 120, E.out).to({ fl: 0 }, 700, E.io);
      tl.call(T.plant + 20, () => { dr.v += 28; rs.v += 40; });

      const pool = [
        { name: 'rope', fn(g) { // checks the rope is clipped. It is. It checks again.
          const q = g.seq(b, 0).to(face('think', { lx: 2.2, ly: -0.3, attn: 0 }), 150, E.out).wait(180)
            .ov(RELAX, 200, E.io, 50, [3, 1, 2]).to({ x: hx }, walk(dx, hx), E.io)
            .to({ a3: HK.a, r3: HK.r, lx: 2.2, ly: -1.2 }, 220, E.back);
          for (let i = 0; i < 2; i++) q.to({ a3: HK.a - 5, r3: HK.r - 4 }, 100, E.out).call(() => { rs.v += 95; }).to({ a3: HK.a, r3: HK.r }, 160, E.spring).wait(i ? 60 : 200);
          q.to(face('proud', { lx: 0, ly: 0.1, a3: 22, r3: 0, attn: 0 }), 240, E.back) // tells you so
            .to({ sy: 0.92 }, 130, E.io).to({ sy: 1 }, 150, E.io).wait(220);
          back(q, hx);
        } },
        { name: 'handle', fn(g) { // tries the door for you. It does not give.
          const q = g.seq(b, 0).to(face('curious', { lx: 0.5, ly: -2.1, attn: 0 }), 150, E.out).wait(200) // a look back at it
            .ov(RELAX, 200, E.io, 50, [1, 3, 2]).to({ x: kx }, walk(dx, kx), E.io)
            .to({ a3: KN.a, r3: KN.r, lx: 1.8, ly: -2 }, 240, E.back);
          for (let i = 0; i < 3; i++) q.to({ r3: KN.r - 4, rot: -2.5 }, 90, E.out).call(() => { dr.v += 60; }).to({ r3: KN.r, rot: 0 }, 120, E.io);
          g.seq(w, q.t - 200).to({ fl: 1 }, 100, E.out).to({ fl: 0 }, 600, E.io);
          q.to(face('flat', { lx: 1.8, ly: -2 }), 160, E.io).wait(240)
            .to(Object.assign({}, face('sad', { lx: 0, ly: 0.3 }), POSE.shrug), 260, E.back).wait(760); // see?
          back(q, kx);
        } },
        { name: 'polish', fn(g) { // a host keeps its posts shining
          const q = g.seq(b, 0).to(face('think', { lx: -2.2, ly: -0.3, attn: 0 }), 150, E.out).wait(160)
            .ov(RELAX, 200, E.io, 50, [1, 3, 2]).to({ x: px0 }, walk(dx, px0), E.io)
            .to({ a1: -HK.a, r1: HK.r, lx: -2.2, ly: -1.2 }, 220, E.back);
          for (let i = 0; i < 4; i++) q.to({ a1: -HK.a - 5 }, 80, E.io).to({ a1: -HK.a + 4 }, 80, E.io);
          q.call(() => { for (let i = 0; i < 3; i++) fx.emit({ k: 'spark', x: sL + (i - 1) * 7 * k, y: ry - (4 + (i % 2) * 6) * k, vx: (i - 1) * 0.03, vy: -0.05, life: 620, sz: 3.4 * k, c: C.gold, fout: 300 }); })
            .to(face('proud', { lx: -1.6, ly: -1, a1: -22, r1: 0, attn: 0 }), 240, E.back).wait(420);
          back(q, px0);
        } },
        { name: 'slouch', fn(g) { // a long shift: the arms sink, the eyes go. Then it remembers you are standing there.
          g.seq(b, 0).to(face('flat', { lx: 0.4, ly: 0.6, attn: 0 }), 500, E.io)
            .ov({ a1: -93, r1: 4, a3: 93, r3: 4, r2: -4, sy: 0.95, sx: 1.03 }, 1100, E.io, 220, [3, 1, 2])
            .to(face('sleepy', { lx: 0.4, ly: 1.4, rot: 5, sy: 0.92, sx: 1.05, zz: 1 }), 800, E.io).wait(700)
            .to(face('startled', { ex: 1, zz: 0, rot: 0, sy: 1.13, sx: 0.91, lx: 0, ly: 0, y: fy - 6 * k }), 110, E.out)
            .ov(Object.assign({ y: fy, sy: 0.92, sx: 1.06 }, BIG), 150, E.out, 45, [1, 3, 2])
            .to(face('sheepish', { ex: 0, lx: 0, ly: 0.3, sx: 1, sy: 1 }), 300, E.spring).wait(700)
            .to(home, 320, E.io);
        } },
        { name: 'point', fn(g) { // it cannot let you in, but the card knows who can
          const q = g.seq(b, 0).to(face('neutral', L.wide ? { lx: -2.3, ly: 0.2, attn: 0 } : { lx: 0, ly: 2.2, attn: 0 }), 150, E.out).wait(120); // eyes to the card first
          if (L.wide) q.ov({ a3: 20, r3: -2, a1: -68, r1: 18, a2: -10, r2: -2, rot: -8, lean: -4 }, 260, E.back, 70, [3, 1, 2]);
          else q.ov({ a1: -104, r1: 12, a3: 104, r3: 12, r2: -5, sy: 0.86, sx: 1.08 }, 260, E.back, 70, [1, 3, 2]);
          for (let i = 0; i < 3; i++) {
            q.to(L.wide ? { r1: 7 } : { sy: 0.92, r1: 6, r3: 6 }, 130, E.io).to(L.wide ? { r1: 20 } : { sy: 0.85, r1: 13, r3: 13 }, 150, E.out)
              .call(() => { if (L.wide) { const p = b.tip(1, 6); ring(p.x, p.y, -0.3, -0.03); } else ring(b.p.x, fy + 8 * k, 0, 0.1); });
          }
          q.wait(160).to(face('hopeful', L.wide ? { lx: 0, ly: 0.1, rot: 0, lean: 0, attn: 0 } : { lx: 0, ly: 0.1, sy: 1, sx: 1, attn: 0 }), 220, E.io) // then at you: ask them
            .to({ sy: 0.93 }, 130, E.io).to({ sy: 1 }, 140, E.io).to({ sy: 0.93 }, 130, E.io).to({ sy: 1 }, 140, E.io).wait(160)
            .to(home, 340, E.back);
        } },
        { name: 'pace', fn(g) { // walks its beat, post to post, and does not take its eyes off you
          const a = sL + 34 * k, c = sR - 34 * k;
          const q = g.seq(b, 0).to(Object.assign({}, face('determined', { lx: -1, ly: 0.2 }), POSE.tuck), 260, E.io) // hands behind its back
            .to({ x: a }, walk(dx, a) * 1.5, E.io).to({ sy: 0.94, sx: 1.04, lx: 1 }, 130, E.out).to({ sy: 1, sx: 1 }, 160, E.spring)
            .to({ x: c }, walk(a, c) * 1.5, E.io).to({ sy: 0.94, sx: 1.04, lx: -1 }, 130, E.out).to({ sy: 1, sx: 1 }, 160, E.spring)
            .to({ x: dx, lx: 0 }, walk(c, dx) * 1.5, E.io);
          plant(q);
        } },
        { name: 'bow', fn(g) { // sorry. Truly.
          const q = g.seq(b, 0).to(face('sad', { lx: 0, ly: 0.4, attn: 0 }), 200, E.io)
            .ov({ a1: -42, r1: -4, a3: 42, r3: -4, r2: -6 }, 260, E.io, 60, [1, 3, 2])
            .to({ sy: 0.8, sx: 1.12, ly: 2.2 }, 320, E.io).wait(560)
            .to({ sy: 1, sx: 1, ly: 0.3 }, 300, E.back);
          plant(shake(q, 2, 3).wait(160));
        } },
      ];

      // ---- taps and the pointer
      // On the Buddy: "sorry, not my rule". Every third: it unclips the rope for you. The door has not changed its mind.
      const sorry = (g, px) => {
        const q = g.seq(b, 0).set({ x: px }).to(Object.assign({}, face('startled', { lx: 0, ly: 0, attn: 0 }), { y: fy - 7 * k, sy: 1.1, sx: 0.93 }, POSE.up), 110, E.out)
          .to({ y: fy, sy: 0.9, sx: 1.07 }, 150, E.in).to({ sx: 1, sy: 1 }, 240, E.spring)
          .to(Object.assign({}, face('sad', { lx: 0, ly: 0.3 }), POSE.shrug), 240, E.back).wait(240);
        shake(q, 2, 3).wait(180).to({ lx: 0.5, ly: -2.2 }, 160, E.io); // a look up at the sign: its rule
        g.seq(w, q.t).to({ fl: 1 }, 100, E.out).to({ fl: 0 }, 500, E.io);
        back(q.wait(420).to({ lx: 0, ly: 0.3 }, 160, E.io).wait(180), px);
      };
      const unclip = (g, px) => {
        const ax = sL + 32 * k;
        const q = g.seq(b, 0).set({ x: px }).to(Object.assign({}, RELAX, face('think', { lx: -2.2, ly: 0, attn: 0 })), 200, E.io).wait(170).to({ lx: 2.2 }, 180, E.io).wait(170) // is anyone looking
          .to({ x: hx }, walk(px, hx), E.io).to({ a3: HK.a, r3: HK.r, ly: -1.2 }, 220, E.back);
        g.seq(rope, q.t).to({ hv: 1 }, 100, E.out);
        q.to({ a3: HK.a - 16, r3: HK.r + 3 }, 170, E.out) // lifts it off its post
          .to(face('happy', { lx: -1.6, ly: 0, attn: 0 }), 150, E.io)
          .to({ x: ax, a3: 24, r3: 6 }, walk(hx, ax), E.io) // and walks it open
          .to({ lx: 0, ly: 0.2 }, 150, E.io);
        for (let i = 0; i < 2; i++) q.to({ a3: 64, r3: 9, rot: 4 }, 220, E.back).to({ a3: 30, r3: 6, rot: 0 }, 200, E.io); // after you
        const t0 = q.t;
        g.seq(w, t0 + 150).to({ fl: 1 }, 90, E.out).to({ fl: 0.2 }, 280, E.io).to({ fl: 1 }, 90, E.out).to({ fl: 0 }, 600, E.io);
        g.call(t0 + 150, () => { dr.v += 75; });
        q.wait(230).to(face('startled', { lx: 1.4, ly: -2.2, sy: 1.06, sx: 0.96, a3: 30, r3: 6 }), 120, E.out).wait(520) // the sign. The door. Still shut.
          .to({ lx: 2.2, ly: -0.6, sx: 1, sy: 1 }, 160, E.io).wait(380)
          .to(face('sheepish', { lx: 0, ly: 0.3, blush: 1 }), 220, E.io).wait(640)
          .to({ x: hx, a3: HK.a - 16, r3: HK.r + 3, lx: 2.2, ly: -1.2 }, walk(ax, hx), E.io)
          .to({ a3: HK.a, r3: HK.r }, 140, E.in);
        g.seq(rope, q.t).to({ hv: 0 }, 80, E.out).call(() => { rs.v += 85; });
        back(q.wait(200), hx);
      };
      // On the door or the rope: you tried to go past. It is there first.
      const halt = (g, tx, px) => {
        const q = g.seq(b, 0).set({ x: px }).to(face('startled', { ex: 1, lx: clamp((tx - px) / (16 * k), -2.4, 2.4), ly: -0.3, attn: 0 }), 80, E.out) // eyes first
          .to({ lean: tx > px ? -5 : 5, sy: 0.93, sx: 1.05 }, 90, E.antic)
          .to({ x: tx, lean: 0, sy: 1, sx: 1 }, clamp((Math.abs(tx - px) / k) * 5, 150, 420), E.whip)
          .to({ sy: 0.87, sx: 1.1, lx: 0, ly: 0.2 }, 80, E.out)
          .ov(Object.assign({ sx: 0.96, sy: 1.06 }, BIG), 190, E.out, 55, [1, 3, 2])
          .to(face('determined', { ex: 0, lx: 0, ly: 0.2, sx: 1, sy: 1 }), 240, E.spring).wait(460);
        shake(q.to(face('sad', { lx: 0, ly: 0.3 }), 180, E.io), 2, 3).wait(260);
        back(q, tx);
      };
      // The pointer moves after a quiet spell: it straightens up.
      const attention = (g) => {
        g.seq(b, 0).to(face('startled', { lx: 0, ly: 0, sy: 1.09, sx: 0.94 }), 100, E.out)
          .ov(BIG, 150, E.out, 40, [1, 3, 2])
          .to(face('determined', { sx: 1, sy: 1 }), 260, E.spring).wait(520).to(home, 320, E.io);
      };
      const nearB = (x, y) => { const c = b.at(48, 46); return b.p.o > 0.5 && Math.hypot(x - c.x, y - c.y) < 48 * b.k; };
      P.taps(ctx, [{ at: () => ({ x: dx, y: fy - 62 * k }), r: (post + 12) * k, fn: (x, y) => {
        if (nearB(x, y) || y > fy + 10 * k) return;
        const tx = clamp(x, dx - 60 * k, dx + 60 * k), px = b.p.x;
        dr.v += 55; rs.v += 110; flare = 1;
        ctx.play({ name: 'halt', fn: (g) => halt(g, tx, px) });
      } }]);

      let ropeWas = '', lastX = -1, lastY = -1, moved = -1e9, perked = -1e9;
      return {
        pool,
        extra: [{ name: 'halt', fn: (g) => halt(g, dx + 52 * k, dx) }, { name: 'attention', fn: attention }, { name: 'sorry', fn: (g) => sorry(g, dx) }, { name: 'unclip', fn: (g) => unclip(g, dx) }],
        frame(t, dt, u) {
          const h = Math.min(dt, 34) / 1000;
          rs.v += (-150 * rs.y - 7 * rs.v) * h * 2; rs.y += rs.v * h * 2;
          dr.v += (-320 * dr.y - 9 * dr.v) * h * 2; dr.y += dr.v * h * 2;
          flare = Math.max(0, flare - dt / 450);
          // the door rattles on its hinges and stays shut
          const gap = clamp(Math.abs(dr.y), 0, 3) * 0.008;
          leafL.p.sx = 1 - gap; leafR.p.sx = -1 + gap; leafL.p.r = dr.y * 0.12; leafR.p.r = -dr.y * 0.12;
          const fl = clamp(Math.max(w.p.fl, flare), 0, 1);
          sign.p.s *= 1 + fl * 0.14;
          glow.p.o = Math.min(1, gO * (0.72 + 0.28 * sin(t / 900)) + fl * 0.4); glow.p.s = 1 + fl * 0.25;
          // the rope: hangs on a spring between the posts, or from the left post to the hand that has unclipped it
          const hv = clamp(rope.p.hv, 0, 1), hp = b.tip(3, 3), ex = sR + (hp.x - sR) * hv, ey = ry + (hp.y - ry) * hv;
          const top = (ry + ey) / 2, slack = 2 * SAG + (2 * post - Math.abs(ex - sL) / k) * 0.9 + rs.y + sin(t / 1100) * 2;
          const cy = Math.min(top + slack * k, top + 2 * (fy - 3 * k - top));
          const d = `M${sL.toFixed(1)} ${ry.toFixed(1)}Q${((sL + ex) / 2).toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          if (d !== ropeWas) { ropeWas = d; rope.attr('path', 'd', d); }
          hook.p.x = ex; hook.p.y = ey;
          // straightens up when you move after a quiet spell
          if (ptr && ptr.on && (Math.abs(ptr.x - lastX) + Math.abs(ptr.y - lastY) > 8)) {
            if (lastX >= 0 && u < 0 && t > T.rest + 600 && t - moved > 2600 && t - perked > 7000) { perked = t; ctx.play({ name: 'attention', fn: attention }); }
            lastX = ptr.x; lastY = ptr.y; moved = t;
          }
        },
        poke(n) { const px = b.p.x; return n % 3 === 0 ? { name: 'unclip', fn: (g) => unclip(g, px) } : { name: 'sorry', fn: (g) => sorry(g, px) }; },
      };
    },
  });
})(ErrorStage);
