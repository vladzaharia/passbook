/* stories.js: the help story ("Staff are on the way" on the Lobby, "See staff" on the Marquee) and the shared extra gags for the rest scenes.
 * Moment (see NOTES.md): a guest is stuck and a little worried about being forgotten. Buddy shows help is really coming (badge, radio, footsteps),
 * keeps them company (juggling, a bell) and makes the wait feel short (a countdown). The words never move; the verdict is up at frame 0.
 * Transform and opacity only (plus the rig's own path writes). Loads after props-screen.js. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S, clamp = S.clamp;
  P.held.walkie = '<rect class="o" x="43.5" y="-10" width="9" height="17" rx="2.2"/><path class="sk" d="M46 -10V-17.5"/><circle data-led class="f1 n" cx="48" cy="-5.5" r="1.5"/><path class="thin dim" d="M45.5 0h5M45.5 3h5"/>';
  P.feet = (k, cls) => P.disc(k, 2.6, cls || 'xa');

  // The Lobby's layout. A short, wide box (an art box under the attract tile, not a screen) is all set: the band is the whole box,
  // the Buddy sized from its height (about half of it drawn), the counter on its bottom. Any screen keeps S.screenLayout as it is.
  S.lbBox = (root, o) => {
    const W = root.clientWidth, H = root.clientHeight;
    if (!(H > 0) || H >= 480 || W < 1.6 * H) return S.screenLayout(root, o);
    const u = Math.round(clamp(Math.min(0.72 * H, 0.3 * W), 64, 250));
    return S.screenLayout(root, Object.assign({}, o, { band: { x: 0, y: 0, w: W, h: H }, u, lip: false }));
  };

  // The help scene: the same desk pose as the react scene (so the verdict frame is identical), then a pool of story gags, forever.
  S.helpScene = (ctx, o) => {
    const wide = o.surface === 'lb', R = S.reactScene(ctx, { surface: o.surface, flourish: { welcome: [], goodbye: [] } });
    const B = R.B, { b, k, u, home, face, line, set } = B, L = B.L, g = B.guest, tl = ctx.tl, C = ctx.C, rng = ctx.rng;
    const I = S.inner(L), AI = 'a' + I.n, RI = 'r' + I.n, HI = 'h' + I.n, fx = S.bandFx(ctx, 9, 70);
    const base = Object.assign({}, home, R.fin), back = (q, ms) => q.to(base, ms || 360, E.move);
    const inb = (x, pad) => clamp(x, L.band.x + (pad || 0), L.band.x + L.band.w - (pad || 0));
    const sideX = (m) => inb(home.x + I.s * m * u, 0.12 * u);          // m units of u towards the screen's middle, kept in the band (the Marquee lane is narrow)
    const eyes = (x, y, a) => face('curious', B.eyes(b, x, y, a == null ? 1.4 : a));
    // The set answers Buddy: Marquee lamps flare, the Lobby counter dips.
    const lamp = S.ctl(ctx, { v: 0.55 });
    const thump = (at, amt) => { if (!set) return; if (set.lit) tl.seq(lamp, at).set({ v: 1 }).to({ v: 0.55 }, 520, E.soft); else tl.seq(set.counter, at).to({ sy: 1 - (amt || 0.1) }, 70, E.out).to({ sy: 1 }, 300, E.settle); };
    const puffs = (x, y, n, c) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + (i - (n - 1) / 2) * 3 * k, y, sz: 2.2 * k, c: c || C.line, a: 0.35, life: 440, grow: 1.5, vx: (i - (n - 1) / 2) * 0.02, vy: -0.03 }); };
    const pops = (x, y, n, r) => { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * (r || 0.17) * Math.sqrt(k), vy: Math.sin(a) * (r || 0.17) * Math.sqrt(k), drag: 0.003, life: 520, sz: 1.4 * k, c: [C.gold, C.acc, C.teal][i % 3], fout: 260 }); } };
    const rings = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'ring', x, y, sz: (5 + i * 3) * k, c: C.gold, life: 520, grow: 1.8, a: 0.8, fout: 400 }); };
    let carry = null; // { el, n, d }: a prop that rides a hand until released
    const tick = [];  // per-frame writers for the running gag

    const pool = [
      // Staff badge: Buddy looks off, a badge arcs in, a squashed catch, a cheer, then it is thrown back out "to staff".
      { name: 'badge', fn(t) {
        const ex = sideX(1.4), ey = L.top + 0.3 * u, tx = home.x + I.s * 0.3 * u, ty = home.y - 0.6 * u;
        const bg = ctx.add(P.ticket(k * 0.8, 'c3', 'STAFF'), { x: ex, y: ey, z: 7, o: 0, pose: { r: -50 } });
        const q = t.seq(b, 0).to(Object.assign({}, POSE.perk, eyes(ex, ey, 1.6), face('hopeful', B.eyes(b, ex, ey, 1.6))), 260, E.back).wait(260)
          .to(Object.assign({ sy: 0.9, sx: 1.06, y: home.y + 2 * k }, POSE.tuck), 200, E.antic)
          .to(Object.assign({ sy: 1.1, sx: 0.93, y: home.y, [AI]: I.s * 80, [RI]: -4 }, face('aha', B.eyes(b, tx, ty, 1))), 160, E.out).wait(220);
        t.seq(bg, 540).set({ o: 1 }).arc({ x: tx, y: ty, r: 24 }, 640, 0.9 * u, E.io);
        t.call(1200, () => { carry = { el: bg, n: I.n, d: 6 }; puffs(tx, ty, 3); });
        q.to({ sy: 0.9, sx: 1.08, y: home.y + 3 * k }, 70, E.out).to(Object.assign({ sy: 1, sx: 1, y: home.y, [AI]: I.s * 120, [RI]: 0 }, face('proud', g)), 220, E.back).wait(160);
        for (let i = 0; i < 2; i++) q.arc(Object.assign({ y: home.y, sy: 1.06, sx: 0.96 }, POSE.up, { [AI]: I.s * 128 }, face('happy', g)), 380, 14 * k).to({ sy: 0.9, sx: 1.08 }, 60, E.out).to({ sy: 1, sx: 1 }, 130, E.settle).call(() => thump(0));
        q.call(() => pops(b.p.x, b.p.y - 0.9 * u, 10)).wait(120)
          .to(Object.assign({ [AI]: I.s * 70, lean: -I.s * 3 }, eyes(ex, ey, 1.6)), 220, E.antic).to({ [AI]: I.s * 150, lean: I.s * 3 }, 120, E.out)
          .call(() => { carry = null; t.seq(bg, 0).set({ x: tx, y: ty }).arc({ x: ex, y: ey, r: -60 }, 600, 0.6 * u, E.io).to({ o: 0 }, 120); });
        q.wait(420).to({ lean: 0 }, 120); back(q, 420);
        t.seq(bg, q.t + 200).to({ o: 0 }, 1);
        return q.t + 100;
      } },
      // Footsteps: prints pop in towards Buddy one by one, Buddy counts them with nods and bobs, then the bell lands and is rung.
      { name: 'steps', fn(t) {
        const far = sideX(2.2), n = clamp(Math.round(Math.abs(far - home.x) / (0.3 * u)), 3, 7), q = t.seq(b, 0);
        const y0 = line - 2 * k, bell = ctx.add(P.bell(k * 1.2), { x: sideX(0.55), y: L.top, z: 9, o: 0 }), step = [];
        q.to(Object.assign({}, POSE.perk, eyes(far, y0, 1.2)), 240, E.back);
        for (let i = 0; i < n; i++) {
          const x = far + (home.x + I.s * 0.7 * u - far) * (i / (n - 1)), at = 320 + i * 300, pr = ctx.add(P.feet(k * 1.3, i % 2 ? 'xa' : 'f3'), { x, y: y0 + (i % 2 ? 1.6 : -1.6) * k, z: 6, o: 0, pose: { sx: 1.5, sy: 0.7, s: 0.2 } });
          t.seq(pr, at).to({ o: 1, s: 1, sx: 1.5, sy: 0.7 }, 140, E.back).wait(n * 300 - i * 300 + 300).to({ o: 0 }, 400); step.push(at);
          t.call(at + 60, () => puffs(x, y0, 2));
        }
        for (let i = 0; i < n; i++) { const x = far + (home.x + I.s * 0.7 * u - far) * (i / (n - 1)); q.wait(i ? 300 - 190 : 80).to(Object.assign({ y: home.y + 2.4 * k, sy: 0.96, lean: I.s * 2.5 }, eyes(x, y0, 1.4)), 90, E.out).to({ y: home.y, sy: 1, lean: 0 }, 100, E.settle); }
        q.wait(160).to(Object.assign({ sy: 1.1, sx: 0.94 }, POSE.up, face('aha', g)), 150, E.out).call(() => { rings(b.p.x, b.p.y - 0.8 * u, 2); thump(0, 0.14); });
        const bt = q.t; t.seq(bell, bt - 100).set({ o: 1, y: L.top }).to({ y: line - 3 * k }, 360, E.in).to({ sy: 0.8 }, 50, E.out).to({ sy: 1 }, 260, E.settle).wait(1200).to({ o: 0 }, 300);
        t.call(bt + 260, () => { rings(bell.p.x, line - 14 * k, 3); puffs(bell.p.x, line - 2 * k, 4); });
        q.arc(Object.assign({ y: home.y, [AI]: I.s * 40 }, face('proud', B.eyes(b, bell.p.x, line, 1))), 340, 12 * k).to({ [AI]: I.s * 74 }, 120, E.out).to({ sy: 0.95 }, 70).to({ sy: 1 }, 180, E.settle).wait(520);
        back(q, 440);
        return q.t + 100;
      } },
      // Walkie-talkie: "on my way" out, an answer back from the far side, a nod and a thumb.
      { name: 'radio', fn(t) {
        const O = S.outer(L), AO = 'a' + O.n, HO = 'h' + O.n;
        b.hold(I.n, P.held.walkie);
        const ex = sideX(1.5), wy = home.y - 0.62 * u, q = t.seq(b, 0).set({ [HI]: 1 });
        const out = [0, 1, 2].map((i) => ctx.add(P.waves(k * 1.1), { x: home.x + I.s * 0.34 * u, y: wy, z: 7, o: 0, pose: { sx: I.s * 0.5, sy: 0.5 } }));
        const back2 = [0, 1, 2].map(() => ctx.add(P.waves(k * 1.1), { x: ex, y: wy, z: 7, o: 0, pose: { sx: -I.s * 0.5, sy: 0.5 } }));
        q.to(Object.assign({ [AI]: I.s * 118, [RI]: 12, lean: I.s * 2 }, face('determined', g)), 300, E.back);
        for (let i = 0; i < 4; i++) q.to(face(i % 2 ? 'determined' : 'happy', g), 130, E.io).to({ y: home.y + 1.5 * k }, 70).to({ y: home.y }, 70);
        out.forEach((w, i) => t.seq(w, 380 + i * 280).set({ o: 0.9, x: home.x + I.s * 0.34 * u, sx: I.s * 0.5, sy: 0.5 }).to({ x: home.x + I.s * (0.34 + 0.55) * u, sx: I.s * 1.5, sy: 1.5, o: 0 }, 760, E.out));
        q.wait(80).to(Object.assign({ [AI]: I.s * 96, [RI]: 4, lean: 0 }, eyes(ex, wy, 1.5), face('hopeful', B.eyes(b, ex, wy, 1.5))), 260, E.move).wait(420);
        back2.forEach((w, i) => t.seq(w, q.t - 380 + i * 260).set({ o: 0.9 }).to({ x: sideX(0.85), sx: -I.s * 1.4, sy: 1.4, o: 0 }, 700, E.out));
        tl.call(q.t - 380 + 520, () => thump(0));
        q.call(() => thump(0)).to(Object.assign({ y: home.y + 3 * k, sy: 0.94 }, face('happy', g)), 90, E.out).to({ y: home.y - 5 * k, sy: 1.06 }, 130, E.out).to({ y: home.y, sy: 1 }, 160, E.settle)
          .to({ [AI]: I.s * 140, [RI]: 0 }, 150, E.back).call(() => pops(b.tip(I.n, 12).x, b.tip(I.n, 12).y, 8, 0.13)).wait(420).to({ [HI]: 0 }, 0);
        back(q, 420);
        return q.t + 100;
      } },
      // Countdown: five lamps over Buddy's head, lit one at a time to Buddy's count, then a burst.
      { name: 'count', fn(t) {
        const d = ctx.add({ html: '', w: 0, h: 0 }, { o: 0 }), N = 5, y = Math.max(L.top + 2 * k, home.y - 1.12 * u), x0 = home.x - 0.46 * u * (N - 1) / 4 * 1;
        const dots = Array.from({ length: N }, (_, i) => ctx.add(P.disc(k, 3.6, 'xl'), { x: x0 + (i * 0.23 * u), y, z: 7, o: 0, pose: { s: 0.4 } }));
        const q = t.seq(b, 0).to(Object.assign({}, POSE.perk, face('hopeful', g)), 220, E.back);
        dots.forEach((dt, i) => {
          const at = 260 + i * 440;
          t.seq(dt, at - 160).to({ o: 0.4, s: 1 }, 140, E.back).wait(i ? 0 : 0);
          t.seq(dt, at).to({ o: 1, s: 1.7 }, 90, E.out).to({ s: 1.15 }, 240, E.settle);
          q.wait(i ? 440 - 150 - 100 : 0).to(Object.assign({ [AI]: I.s * 74, y: home.y + 2 * k, sy: 0.96, lean: I.s * 2 }, face('determined', B.eyes(b, dt.p.x, y, 1.2))), 150, E.out).to({ [AI]: I.s * 50, y: home.y, sy: 1, lean: 0 }, 100, E.settle).call(() => puffs(dt.p.x, y + 4 * k, 1, C.gold));
        });
        q.wait(220).to(Object.assign({ sy: 0.88, sx: 1.08, y: home.y + 3 * k }, POSE.tuck), 120, E.antic);
        const bt = q.t; q.arc(Object.assign({ y: home.y, sy: 1.1, sx: 0.94 }, POSE.up, face('proud', g)), 440, 18 * k).to({ sy: 0.88, sx: 1.1 }, 70, E.out).to({ sy: 1, sx: 1 }, 220, E.settle);
        dots.forEach((dt, i) => t.seq(dt, bt + 200).to({ y: y - 0.3 * u, s: 2, o: 0 }, 320, E.out));
        t.call(bt + 220, () => { pops(home.x, y, 14, 0.2); S.confetti(ctx, fx, home.x, y + 10 * k, 14, 0); thump(0, 0.14); });
        q.wait(420); back(q, 420);
        return q.t + 100;
      } },
      // Juggling: the wait made short. Three balls in a cascade, eyes on the top one, one is dropped, Buddy laughs it off.
      { name: 'juggle', fn(t) {
        const c = S.ctl(ctx, { v: 0, w: 0 }), cls = ['c1', 'c2', 'c3'], hy = home.y - 0.58 * u, xl = home.x - 0.22 * u, xr = home.x + 0.22 * u, peak = 0.62 * u;
        const balls = cls.map((cl, i) => ctx.add(P.disc(k, 3.4, cl), { x: xl, y: hy, z: 7, o: 0 }));
        const q = t.seq(b, 0).to(Object.assign({ sy: 0.94, [AI]: I.s * 60 }, POSE.tuck, face('sheepish', g)), 200, E.antic).to(Object.assign({}, POSE.perk, face('determined', g)), 220, E.back);
        balls.forEach((bl, i) => t.seq(bl, 300 + i * 120).to({ o: 1 }, 60));
        t.seq(c, 300).to({ w: 1 }, 400).wait(3400).to({ w: 0 }, 300);
        t.seq(c, 300).to({ v: 6.2 }, 3900, E.lin);
        const dropAt = 300 + 3500;
        t.seq(balls[0], dropAt).to({ y: home.y + 2 * k }, 520, E.fall).to({ y: home.y - 6 * k }, 160, E.out).to({ y: home.y + 2 * k }, 160, E.in).wait(400).to({ o: 0 }, 300);
        balls.slice(1).forEach((bl) => t.seq(bl, dropAt + 300).to({ o: 0 }, 160));
        q.wait(3440).to(Object.assign({ sx: 1.06, sy: 0.94 }, POSE.shrug, face('sheepish', B.eyes(b, balls[0].p.x, home.y, 1.2))), 140, E.out).wait(260)
          .arc(Object.assign({ y: home.y, sy: 1.04 }, POSE.up, face('happy', g)), 340, 12 * k).to({ sy: 0.92, sx: 1.08 }, 60, E.out).to({ sy: 1, sx: 1 }, 160, E.settle).wait(160);
        back(q, 420);
        tick.push(() => {
          const w = c.p.w, v = c.p.v;
          if (w > 0.01) {
            balls.forEach((bl, i) => {
              if (i === 0 && tl.t != null && 0) return;
              const p = (v * 0.5 + i * (2 / 3)) % 2, qq = p % 1, dir = p < 1;
              if (bl.p.o > 0.5 && !(i === 0 && v > 5.9)) { bl.p.x = (dir ? xl + (xr - xl) * qq : xr - (xr - xl) * qq); bl.p.y = hy - peak * 4 * qq * (1 - qq) * w; }
            });
            const s = Math.sin(v * 3.14159);
            b.p[AI] = I.s * (62 + 14 * s * w); b.p['a' + (I.n === 1 ? 3 : 1)] = -I.s * -(62 - 14 * s * w);
          }
        });
        return q.t + 100;
      } },
      // Fetch: Buddy ducks behind the set (the Lobby also dashes off), rummages, and pops back up ringing a bell.
      { name: 'fetch', fn(t) {
        const bell = ctx.add(P.bell(k * 1.3), { x: home.x + I.s * 0.34 * u, y: home.y, z: 6, o: 0 });
        const far = wide ? sideX(2) : home.x, q = t.seq(b, 0).to(Object.assign({ sy: 0.88, sx: 1.08, y: home.y + 2 * k }, POSE.tuck, face('determined', g)), 160, E.antic);
        if (wide) q.to(Object.assign({ x: far, sx: 0.92, sy: 1.06, lean: I.s * 8 }, face('determined', { lx: I.s * 1.4, ly: 0 })), S.walkMs(B, far - home.x) * 0.7, E.in).call(() => puffs(b.p.x, line, 4)).wait(100);
        q.to({ y: home.y + 0.95 * u, sx: 1, sy: 1, lean: 0 }, 220, E.in).call(() => puffs(b.p.x, line - 2 * k, 4));
        for (let i = 0; i < 3; i++) q.wait(130).call(() => puffs(b.p.x + (i - 1) * 6 * k, line - 1 * k, 2));
        q.wait(120).to({ y: home.y - 3 * k, sx: 0.94, sy: 1.1, [AI]: I.s * 128 }, 260, E.back).call(() => { carry = { el: bell, n: I.n, d: 8 }; bell.p.o = 1; rings(b.tip(I.n, 8).x, b.tip(I.n, 8).y, 2); thump(0, 0.14); });
        for (let i = 0; i < 4; i++) q.to({ [AI]: I.s * (i % 2 ? 110 : 136), rot: i % 2 ? -4 : 4, sy: 1.03 }, 100, E.io).call(() => rings(b.tip(I.n, 8).x, b.tip(I.n, 8).y, 1));
        q.to(Object.assign({ rot: 0, sx: 1, sy: 1 }, face('proud', g)), 160).wait(340);
        if (wide) q.to(Object.assign({ x: home.x }, face('happy', g)), S.walkMs(B, far - home.x) * 0.8, E.move);
        q.call(() => { carry = null; bell.p.o = 0; }); back(q, 380);
        return q.t + 100;
      } },
    ];
    return {
      pool,
      frame(t, dt) {
        R.frame(t, dt);
        if (carry) { const p = b.tip(carry.n, carry.d); carry.el.p.x = p.x; carry.el.p.y = p.y; }
        for (const f of tick) f();
        if (set && set.lit) for (let i = 0; i < set.n; i++) set.lit(i, lamp.p.v);
      },
      B, fin: R.fin,
    };
  };

  // Shared extra gags for the rest scenes (round 2): the same hand, the set answering. Each is tap-or-bag like the scene's own.
  S.moreGags = (ctx, B, o) => {
    const { b, k, u, home, face, line, set } = B, g = B.guest, E2 = S.EASE, I = S.inner(B.L), AI = 'a' + I.n, tl = ctx.tl, fx = S.bandFx(ctx, 9, 40), C = ctx.C;
    const base = Object.assign({}, home, S.POSE.neutral, o && o.hold || {}, face('neutral', g)), back = (q, ms) => q.to(base, ms || 380, E2.move);
    const flare = (at) => { if (set && set.lit) { const c = S.ctl(ctx, { v: 1 }); tl.seq(c, at).to({ v: 0.55 }, 600); } };
    return [
      { name: 'hop', fn(t) { // a happy double hop, the set bumping under it
        const q = t.seq(b, 0).to(Object.assign({ sy: 0.88, sx: 1.08, y: home.y + 2 * k }, S.POSE.tuck), 120, E2.antic);
        for (let i = 0; i < 2; i++) q.arc(Object.assign({ y: home.y, sy: 1.1, sx: 0.94 }, S.POSE.up, face('happy', g)), 360, (16 - i * 4) * k).to({ sy: 0.88, sx: 1.1 }, 60, E2.out).to({ sy: 1, sx: 1 }, 150, E2.settle);
        back(q); return q.t;
      } },
      { name: 'peek', fn(t) { // looks along the lane to one side, then the other, curious, then a little shrug
        const q = t.seq(b, 0).to(Object.assign({ lean: I.s * 3 }, face('curious', { lx: I.s * 1.5, ly: -0.2 })), 260, E2.back).wait(480).to(Object.assign({ lean: -I.s * 3 }, face('think', { lx: -I.s * 1.2, ly: -0.4 })), 300, E2.io).wait(420)
          .to(Object.assign({ sx: 1.04, sy: 0.96 }, S.POSE.shrug, face('sheepish', g)), 160, E2.out).wait(320);
        back(q); return q.t;
      } },
      { name: 'stretch', fn(t) { // a big stretch up and a yawn-wiggle
        const q = t.seq(b, 0).to(Object.assign({ sy: 1.12, sx: 0.92 }, S.POSE.up, { a1: -70, a3: 70 }, face('sleepy', g)), 480, E2.back).wait(260).to({ rot: 3 }, 120, E2.io).to({ rot: -3 }, 120, E2.io).to({ rot: 0 }, 100, E2.io)
          .to(Object.assign({ sy: 0.9, sx: 1.08 }, S.POSE.tuck, face('happy', g)), 160, E2.out);
        back(q); return q.t;
      } },
    ];
  };
})(ErrorStage);
