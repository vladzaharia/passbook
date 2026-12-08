/* Lobby rest: "Concierge". A top hat on the middle card, a bell and the register on the counter. Acts: ding (the bell and a hat
 * tip), twoways (a pass up with scan waves, then a name found in the register: the signature), guestbook, stamp, tidy, lookout.
 * Props live on the inner side; the pass and its waves go up on the reader side. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const T = { set: 100, rest: 1100 };
  const PEAK = 2960; // twoways: the pass up in its waves, the lens over the register, the found line lit
  const CALM = ['twoways', 'guestbook', 'lookout']; // idle plays these, smaller, with a longer breath after

  S.scene('screen-lb-concierge', {
    rest: T.rest, still: { t: T.rest + 20, gag: 'twoways', u: PEAK }, gap: [1600, 3200],
    build(ctx) {
      const { C, tl } = ctx, B = S.stageBase(ctx, { surface: 'lb' }), { b, k, u, home, face, line } = B, g = B.guest, L = B.L;
      const I = S.inner(L), A = 'a' + I.n, R = 'r' + I.n, H = 'h' + I.n;
      const O = S.outer(L), AO = 'a' + O.n, RO = 'r' + O.n, HO = 'h' + O.n;
      const idle = ctx.opt.level === 'idle', amp = idle ? 0.55 : 1, tail = idle ? 2500 : 0;
      const cl = (x, hw) => Math.min(L.x1 - hw, Math.max(L.x0 + hw, x));
      const sq = (v) => 1 + (v - 1) * amp; // squash and stretch, scaled for idle
      const lx = cl(home.x + I.s * 0.95 * u, 18 * k), bx = cl(home.x + I.s * 1.75 * u, 10 * k);

      // ---- the set on the counter
      const reg = ctx.add(P.ledger(k), { x: lx, y: line, z: 6, o: 0 });
      const page = ctx.add(P.mk(k, 17, 8, 0, 8, `<path class="o" d="M0 7.2V2.5l.8-1H13l3 5.7Z"/><path class="thin dim" d="M3 3.6h7M3 5.4h5"/>`), { x: lx, y: line, z: 7, o: 0 });
      const lit = ctx.add(P.mk(k, 10, 3, 5, 1.5, `<rect class="xa n" x="0" y="0" width="10" height="3" rx="1.5"/>`), { x: lx + 6.5 * k, y: line - 4.4 * k, z: 7, o: 0 });
      const bell = ctx.add(P.bell(k), { x: bx, y: line, z: 7, o: 0 });
      const glint = ctx.add(P.star4(k, 3.2, 'fl'), { x: bx + 2 * k, y: line - 11 * k, z: 8, o: 0 });
      const star = ctx.add(P.star4(k, 6, 'xa'), { x: lx + 6.5 * k, y: line - 16 * k, z: 8, o: 0, pose: { s: 0.2 } });
      const tk = ctx.add(P.ticket(k, 'c3'), { x: cl(home.x + I.s * 0.62 * u, 8 * k), y: line + 14 * k, z: 6, o: 0, pose: { s: 0.62 } });
      const mark = ctx.add(P.disc(k, 3.4, 'xa'), { x: tk.p.x, y: line - 9.6 * k, z: 7, o: 0, pose: { s: 0.2 } });
      const tkY = line - 9.6 * k;
      // the scan waves ride the pass on the reader side
      const wv = ctx.add(P.waves(k), { z: 6, o: 0 });
      const arcs = S.lamper(Array.from(wv.el.querySelectorAll('path')));
      const sc = S.ctl(ctx, { w: 0 });
      const fx = S.bandFx(ctx, 10, 60);

      const base = Object.assign({}, home, POSE.neutral, { h2: 1 }, face('neutral', g));
      const back = (q, d) => q.to(base, d || 460, E.move);
      const lookAt = (x, tx, ty, amt) => S.lookFrom(B, x, tx, ty, amt);
      const passUp = P.held.pass('c3'), stamped = P.held.pass('c3') + `<circle class="xa n" cx="48" cy="-3" r="4.4"/>`;
      // fetch from behind the counter: the arm dips out of sight, the thing appears in it, the arm comes up with it
      const dip = (q, a, h, on, d) => q.to({ [a]: (a === A ? I.s : O.s) * 118, [a.replace('a', 'r')]: -4 }, d || 200, E.antic).set({ [h]: on ? 1 : 0 });
      const rings = (t, at, x, y, n, c) => { for (let i = 0; i < n; i++) t.call(at + i * 150, () => fx.emit({ k: 'ring', x, y, sz: (3 + i) * k, c: c || C.gold, life: 520, grow: 2.2, a: 0.8, fout: 380 })); };
      const sparks = (x, y, n, c, up) => { for (let i = 0; i < n; i++) { const a = (up ? -Math.PI / 2 : 0) + ((i / n) - 0.5) * (up ? 2.4 : 6.283), v = (0.09 + (i % 3) * 0.02) * Math.sqrt(k); fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, sz: 1.2 * k, c: c || C.gold, life: 300, fout: 200, drag: 0.004 }); } };
      const puffs = (x, y, n, dir) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + (i - (n - 1) / 2) * 3 * k, y, sz: 2.2 * k, c: C.line, a: 0.28, life: 460, grow: 1.5, vx: ((i - (n - 1) / 2) * 0.02 + (dir || 0) * 0.03) * Math.sqrt(k), vy: -0.03 * Math.sqrt(k) }); };
      const flip = (t, at, d, rev) => t.seq(page, at).set({ o: 1, sx: rev ? -1 : 1, sy: 1 }).to({ sx: rev ? 1 : -1 }, d, E.io).par({ sy: 1.5 }, d / 2, E.qo).wait(0).set({ o: 0, sx: 1 })
        .on(page).at(at + d / 2).to({ sy: 1 }, d / 2, E.qi);
      const hop = (t, at, p, y0, h, r) => t.seq(p, at).to({ y: y0 - h, r: r || 0 }, 120, E.qo).to({ y: y0, r: 0 }, 300, E.drop);
      const glow = (t, at, hold) => { t.seq(lit, at).set({ o: 1, sx: 0.2 }).to({ sx: 1 }, 160, E.back).wait(hold).to({ o: 0 }, 300); t.seq(star, at).set({ o: 1, s: 0.2, r: 0 }).to({ s: 1, r: 45 }, 260, E.back).wait(300).to({ s: 0.2, o: 0, r: 90 }, 260, E.in); };

      // the story: the register and the bell set out, the hat pops on, a look at the bell and a nod to the guest
      b.hold(2, P.held.tophat);
      tl.seq(reg, T.set).set({ s: 0.6 }).to({ o: 1, s: 1 }, 260, E.back);
      tl.seq(bell, T.set + 140).set({ s: 0.6 }).to({ o: 1, s: 1 }, 260, E.back);
      tl.seq(b, 0).to(face('curious', lookAt(home.x, bx, line - 8 * k)), 260).wait(140)
        .set({ h2: 1, r2: -8 }).to({ r2: 0 }, 300, E.settle)
        .to(Object.assign({ sy: 0.96 }, face('happy', g)), 180, E.soft).to(Object.assign({ sy: 1 }, face('neutral', g)), 220, E.settle);

      const pool = [
        { name: 'ding', fn(t) { // crouch, slap, the bell jumps and rings; it listens, then springs up, arms wide, and tips its hat
          const nb = S.reach(B, bx - I.s * 0.6 * u), ms = S.walkMs(B, nb - home.x);
          const q = t.seq(b, 0).to(Object.assign({ x: nb }, face('curious', lookAt(nb, bx, line - 8 * k))), ms, E.move)
            .to(Object.assign({ sy: sq(0.84), sx: sq(1.08), y: home.y + 1.5 * k * amp, [A]: I.s * 22, [R]: 5, lean: -I.s * 3 * amp }, face('determined', lookAt(nb, bx, line - 6 * k))), 300, E.antic).wait(120)
            .to({ [A]: I.s * 86, [R]: 2, sy: sq(0.9), sx: sq(1.05), lean: I.s * 5 * amp }, 90, E.in);
          const hit = q.t;
          q.wait(60).to(Object.assign({ rot: I.s * 5 * amp, [A]: I.s * 70 }, face('curious', { lx: I.s * 1.4, ly: -0.6 })), 160, E.out).wait(260)
            .to(Object.assign({ sy: sq(0.86), sx: sq(1.06), rot: 0 }, face('happy', g)), 120, E.in)
            .arc(Object.assign({ y: home.y, sy: sq(1.1), sx: sq(0.93), [A]: I.s * 50, [AO]: O.s * 50, [R]: 6, [RO]: 6, lean: 0 }, face('happy', g)), 420, 9 * k * amp)
            .to({ sy: sq(0.9), sx: sq(1.06) }, 70, E.out).to({ sy: 1, sx: 1, [A]: I.s * 30, [AO]: O.s * 30 }, 260, E.settle)
            .to(Object.assign({ a2: I.s * 18, r2: 7, lean: I.s * 3 * amp }, face('happy', Object.assign({ eo: 0.55 }, g))), 220, E.back).wait(420)
            .to(Object.assign({ a2: 0, r2: 0, lean: 0 }, face('happy', g)), 220, E.io).wait(280);
          // the bell: squashed flat, then up and ringing, down with a bounce
          t.seq(bell, hit).to({ sy: 0.6, sx: 1.26 }, 50, E.out).to({ y: line - 8 * k * amp, sy: 1.12, sx: 0.92, r: -I.s * 10 }, 170, E.qo)
            .to({ y: line, sy: 1, sx: 1, r: I.s * 4 }, 320, E.drop).to({ r: 0 }, 300, E.settle);
          t.call(hit, () => sparks(bx, line - 12 * k, 7, C.gold, true));
          rings(t, hit + 40, bx, line - 13 * k, idle ? 2 : 3);
          hop(t, hit + 30, reg, line, 2 * k * amp);
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'twoways', fn(t) { // the two ways in: a pass held up to the reader with its waves, then a name found in the register
          const x2 = S.reach(B, lx - I.s * 64 * k);
          const q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('curious', g)), 520, E.move);
          dip(q, AO, HO, true, 220);
          q.to(Object.assign({ [AO]: O.s * 22, [RO]: 4, sy: sq(1.06), sx: sq(0.96) }, face('happy', { lx: O.s * 1.2, ly: -0.8 })), 320, E.back)
            .to({ sy: 1, sx: 1 }, 340, E.settle).wait(100);
          dip(q, A, H, true, 200);
          q.to(Object.assign({ [A]: I.s * 68, [R]: 2, lean: I.s * 3 * amp }, face('think', lookAt(x2, lx, line - 4 * k))), 320, E.back).wait(30);
          const fl = q.t;
          for (let i = 0; i < 4; i++) q.to({ [A]: I.s * (i % 2 ? 72 : 64) }, 150, E.io);
          q.to({ [A]: I.s * 77, sy: 0.97 }, 90, E.in);
          const hit = q.t;
          q.to(Object.assign({ [A]: I.s * 66, sy: 1, ex: 1 }, face('aha', lookAt(x2, lx, line - 4 * k))), 170, E.settle).wait(60)
            .to(Object.assign({ [A]: I.s * 36, [AO]: O.s * 30, lean: 0, sy: sq(1.06), ex: 0 }, face('happy', g)), 360, E.back)
            .to({ sy: 1 }, 220, E.settle).wait(520)
            .to({ [A]: I.s * 118, [AO]: O.s * 118, [R]: -4, [RO]: -4 }, 220, E.in).set({ [H]: 0, [HO]: 0 });
          b.hold(I.n, P.held.lens).hold(O.n, passUp);
          flip(t, fl + 10, 260); flip(t, fl + 340, 260);
          glow(t, hit, 1100);
          t.call(hit, () => sparks(lx + 6.5 * k, line - 6 * k, 6, C.gold, true));
          t.seq(sc, 980).to({ w: 1 }, 220).wait(720).to({ w: 0.45 }, 300).at(hit).to({ w: 1 }, 200).wait(900).to({ w: 0 }, 260);
          back(q, 520);
          return q.t + tail;
        } },
        { name: 'guestbook', fn(t) { // leans in, flips fast, loses the place, runs a card down the page, aha
          const ng = S.reach(B, lx - I.s * 52 * k), ms = S.walkMs(B, ng - home.x), n = idle ? 2 : 3;
          const q = t.seq(b, 0).to(Object.assign({ x: ng }, face('curious', lookAt(ng, lx, line - 4 * k))), ms, E.move)
            .to(Object.assign({ lean: I.s * 6 * amp, sy: sq(0.96), [A]: I.s * 70, [R]: 2 }, face('squint', lookAt(ng, lx, line - 4 * k))), 240, E.move);
          for (let i = 0; i < n; i++) { flip(t, q.t + 40, 200); q.to({ [A]: I.s * 82, rot: I.s * 2 * amp }, 70, E.in).to({ [A]: I.s * 62, rot: -I.s * 2 * amp }, 160, E.out); }
          q.to(Object.assign({ rot: -I.s * 5 * amp, lean: 0, sy: sq(1.02), [A]: I.s * 48, ask: 1 }, face('think', g)), 260, E.back)
            .to({ [AO]: O.s * 46, [RO]: -3 }, 160, E.io).wait(520).to({ [AO]: O.s * 18, [RO]: 0 }, 160, E.io);
          flip(t, q.t + 40, 240, true);
          q.to(Object.assign({ rot: 0, ask: 0, lean: I.s * 5 * amp, [A]: I.s * 72 }, face('squint', lookAt(ng, lx - 8 * k, line - 4 * k))), 280, E.move)
            .to(Object.assign({ [A]: I.s * 80 }, face('squint', lookAt(ng, lx + 8 * k, line - 4 * k))), 700, E.io)
            .to({ [A]: I.s * 84, sy: 0.97 }, 80, E.in);
          const hit = q.t;
          q.to(Object.assign({ ex: 1, sy: sq(0.88), sx: sq(1.06), lean: 0 }, face('aha', g)), 90, E.out)
            .arc(Object.assign({ y: home.y, sy: sq(1.08), sx: sq(0.95), [A]: I.s * 40, [R]: 4 }, face('aha', g)), 360, 7 * k * amp)
            .to({ sy: 1, sx: 1 }, 220, E.settle).to(Object.assign({ ex: 0 }, face('proud', g)), 200).wait(560);
          glow(t, hit, 1200);
          if (!idle) t.call(hit + 90, () => S.confetti(ctx, fx, lx + 6 * k, line - 10 * k, 14, 0));
          t.call(hit, () => sparks(lx + 6.5 * k, line - 6 * k, 6, C.gold, true));
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'stamp', fn(t) { // a ticket on the counter; wind up, THUMP; the whole counter jumps; the stamped pass shown off with a wiggle
          b.hold(I.n, P.held.stamp);
          const q = t.seq(b, 0).to(face('curious', lookAt(home.x, tk.p.x, tkY)), 260);
          t.seq(tk, 0).set({ o: 0, y: tkY + 8 * k, sy: 1 }).to({ o: 1, y: tkY }, 380, E.back); // slides up from behind the counter, clear of the safe strip
          dip(q, A, H, true, 200);
          q.to(Object.assign({ [A]: I.s * 12, [R]: 6, lean: -I.s * 4, sy: 1.08, sx: 0.95, y: home.y - 2 * k }, face('determined', lookAt(home.x, tk.p.x, tkY))), 420, E.antic).wait(200)
            .to({ [A]: I.s * 78, [R]: 2, lean: I.s * 6, sy: 0.86, sx: 1.1, y: home.y + 2 * k }, 110, E.in);
          const hit = q.t;
          q.wait(90).to(Object.assign({ sy: 1, sx: 1, y: home.y, lean: I.s * 2, [A]: I.s * 50 }, face('proud', g)), 320, E.settle)
            .to({ [A]: I.s * 118, [R]: -4 }, 200, E.antic).set({ [H]: 0 })
            .to(Object.assign({ [A]: I.s * 80, [R]: 2 }, face('happy', lookAt(home.x, tk.p.x, tkY))), 240, E.move);
          const grab = q.t;
          q.set({ [H]: 1 }).to(Object.assign({ [A]: I.s * 26, [R]: 6, sy: 1.05, lean: 0 }, face('proud', g)), 320, E.back);
          for (let i = 0; i < 3; i++) q.to({ rot: I.s * 4, [A]: I.s * 20 }, 110, E.io).to({ rot: -I.s * 4, [A]: I.s * 32 }, 110, E.io);
          q.to(Object.assign({ rot: 0, sy: 1, blush: 0.6 }, face('happy', g)), 160, E.settle).wait(420).to({ [A]: I.s * 118 }, 220, E.in).set({ [H]: 0 });
          t.call(grab, () => b.hold(I.n, stamped));
          t.seq(tk, hit).to({ sx: 1.2, sy: 0.82 }, 60, E.out).to({ sx: 1, sy: 1 }, 260, E.settle).at(grab).set({ o: 0, y: line + 14 * k });
          t.seq(mark, hit).set({ o: 1, s: 0.2, x: tk.p.x, y: tkY }).to({ s: 1 }, 200, E.back).at(grab).set({ o: 0 });
          t.call(hit, () => { puffs(tk.p.x, line - 3 * k, 5); sparks(tk.p.x, tkY, 8, C.acc); });
          hop(t, hit + 20, bell, line, 6 * k, -I.s * 12);
          hop(t, hit + 40, reg, line, 3 * k);
          flip(t, hit + 40, 220);
          back(q, 460);
          return q.t + tail;
        } },
        { name: 'tidy', fn(t) { // the rag along the counter, a bump, the bell skids and spins; a catch, set straight, a blush
          b.hold(I.n, P.held.rag);
          const nt = S.reach(B, bx - I.s * 0.62 * u), ms = S.walkMs(B, nt - home.x);
          const sk = cl(bx + I.s * 0.45 * u, 10 * k), nc = S.reach(B, sk - I.s * 0.62 * u);
          const q = t.seq(b, 0).to(face('determined', lookAt(home.x, lx, line)), 200);
          dip(q, A, H, true, 200);
          const strokes = 4;
          for (let i = 0; i < strokes; i++) {
            const x = home.x + ((nt - home.x) * (i + 1)) / strokes;
            q.to({ x, [A]: I.s * 88, [R]: 4, rot: I.s * 2 }, ms / strokes * 0.6 + 120, E.io).to({ [A]: I.s * 74, rot: -I.s * 2 }, 160, E.io);
            t.call(q.t - 100, () => { const p = b.tip(I.n, 6); puffs(p.x, line - 2 * k, 2, I.s); });
          }
          q.to({ [A]: I.s * 92, rot: I.s * 3 }, 100, E.in);
          const bump = q.t;
          q.to(Object.assign({ y: home.y - 7 * k, sy: 1.12, sx: 0.92, ex: 1, rot: 0 }, POSE.up, face('startled', { lx: I.s * 1.6, ly: 0 })), 200, E.out)
            .to({ y: home.y, sy: 0.92, sx: 1.06 }, 180, E.qi)
            .to(Object.assign({ x: nc, sy: 1, sx: 1, lean: I.s * 8, ex: 0, [A]: I.s * 86, [R]: 4, a3: 18, a1: -18 }, face('determined', lookAt(nc, sk, line - 6 * k)), { [A]: I.s * 86 }), 340, E.move);
          const caught = q.t;
          const ms2 = S.walkMs(B, nt - nc);
          q.to({ x: nt, lean: -I.s * 3 }, ms2, E.move).to({ lean: 0, [A]: I.s * 40 }, 200, E.settle)
            .to(Object.assign({ rot: -I.s * 4, blush: 1, sweat: 1, [A]: I.s * 10, [R]: 2 }, face('sheepish', g)), 300, E.back)
            .to({ [A]: I.s * 22 }, 140, E.io).to({ [A]: I.s * 10 }, 140, E.io).wait(500).to({ sweat: 0 }, 200);
          // the bell skids away, spinning (a flip of its width) and wobbling, until the rag catches it; then it rides back
          t.seq(bell, bump).to({ x: sk, sx: -1, r: -I.s * 16 }, 300, E.out).to({ sx: 1, r: I.s * 10 }, 200, E.io).to({ r: -I.s * 6 }, 160, E.io)
            .at(caught).to({ r: 0, sx: 1 }, 160, E.settle).to({ x: bx }, ms2, E.move).to({ y: line - 3 * k }, 90, E.qo).to({ y: line }, 200, E.drop);
          t.call(bump, () => sparks(bx, line - 10 * k, 6, C.gold, true));
          rings(t, bump, bx, line - 12 * k, 2);
          t.call(caught, () => puffs(sk, line - 2 * k, 3, -I.s));
          back(q, S.walkMs(B, nt - home.x));
          return q.t + tail;
        } },
        { name: 'lookout', fn(t) { // up on its toes, peers round the lobby, spots someone, a big wave and a hat tip
          const q = t.seq(b, 0).to(Object.assign({ y: home.y - 5 * k * amp, sy: sq(1.06), sx: sq(0.96), a2: 0, r2: 5 }, face('curious', { lx: I.s * 1.6, ly: -0.5 })), 320, E.back)
            .to(Object.assign({ lean: O.s * 4 * amp }, face('curious', { lx: O.s * 1.6, ly: -0.5 })), 900, E.io)
            .to(Object.assign({ lean: I.s * 3 * amp }, face('think', { lx: I.s * 1.4, ly: -0.2 })), 700, E.io)
            .to(Object.assign({ lean: 0, r2: 0, ex: 1, sy: sq(1.1), y: home.y - 7 * k * amp }, face('aha', g)), 160, E.out)
            .to(Object.assign({ ex: 0, sy: 1, y: home.y, [A]: I.s * 56, [R]: 6 }, face('happy', g)), 260, E.back);
          const n = idle ? 2 : 4;
          for (let i = 0; i < n; i++) q.to({ [A]: I.s * 70, rot: I.s * 2 * amp }, 170, E.io).to({ [A]: I.s * 46, rot: -I.s * 2 * amp }, 170, E.io);
          q.to(Object.assign({ rot: 0, a2: I.s * 16, r2: 6 }, face('happy', g)), 200, E.back).wait(380).to({ a2: 0, r2: 0 }, 200, E.io);
          back(q, 380);
          return q.t + tail;
        } },
      ];
      const play = idle ? pool.filter((q) => CALM.includes(q.name)) : pool;
      const extra = idle ? pool.filter((q) => !CALM.includes(q.name)) : [];
      let ringAt = -1;
      return {
        pool: play, extra,
        frame(t) {
          B.sink();
          // waves on the held pass: three arcs ripple outwards, a ring every beat
          const w = sc.p.w;
          if (w > 0.02 && b.p[HO] > 0.5) {
            const p = b.tip(O.n, 15);
            wv.p.x = p.x + O.s * 13 * k; wv.p.y = p.y; wv.p.sx = O.s; wv.p.o = 1;
            for (let i = 0; i < 3; i++) { const ph = (((t / 560 - i * 0.2) % 1) + 1) % 1; arcs(i, w * (0.2 + 0.8 * Math.max(0, 1 - Math.abs(ph - 0.35) * 3))); }
            const n = Math.floor(t / 560);
            if (n !== ringAt) { ringAt = n; fx.emit({ k: 'ring', x: wv.p.x + O.s * 6 * k, y: p.y, sz: 5 * k, c: C.acc, a: 0.55 * w, life: 560, grow: 1.8, fout: 400 }); }
          } else wv.p.o = 0;
          // the bell catches the light now and then
          const gph = ((t + 900) % 4700) / 4700;
          if (bell.p.o > 0.9 && gph < 0.09) { const e = Math.sin((gph / 0.09) * Math.PI); glint.p.o = e; glint.p.s = 0.4 + 0.8 * e; glint.p.r = gph * 900; glint.p.x = bell.p.x + 2 * k; glint.p.y = bell.p.y - 11 * k; } else glint.p.o = 0;
        },
      };
    },
  });
})(ErrorStage);
