/* Lobby rest: "Printer". A desk printer on the counter whose light talks. Acts: print (a pass tugged free and shown), twoways
 * (a pass and a name tag fly out together: scan your pass, or find yourself; the signature), jam (tug, slip, think, THUMP, an
 * overhead catch), spree (it runs away; every card full), chat (blinks traded with the light), plane (folded and flown).
 * The slot, the tug, the flights and the plane's loop are driven in frame() from the live hands and the printer's pose. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const T = { set: 100, rest: 1400 };
  const PEAK = 3500; // twoways: the pass up in its waves on the reader side, the name tag up and glinting on the other
  const CALM = ['twoways', 'chat', 'plane']; // idle plays these, smaller, with a longer breath after
  const RAD = Math.PI / 180;

  S.scene('screen-lb-printer', {
    rest: T.rest, still: { t: T.rest + 20, gag: 'twoways', u: PEAK }, gap: [1600, 3200],
    build(ctx) {
      const { C, tl } = ctx, B = S.stageBase(ctx, { surface: 'lb' }), { b, k, u, home, face, line } = B, g = B.guest, L = B.L;
      const I = S.inner(L), A = 'a' + I.n, R = 'r' + I.n, H = 'h' + I.n;
      const O = S.outer(L), AO = 'a' + O.n, RO = 'r' + O.n, HO = 'h' + O.n;
      const idle = ctx.opt.level === 'idle', amp = idle ? 0.55 : 1, tail = idle ? 2500 : 0;
      const cl = (x, hw) => Math.min(L.x1 - hw, Math.max(L.x0 + hw, x));
      const lerp = (a, c, z) => a + (c - a) * z, clamp = (v, a, c) => Math.min(c, Math.max(a, v));
      const sq = (v) => 1 + (v - 1) * amp; // squash and stretch, scaled for idle
      const kp = k * 1.3, TS = 0.85, hh = 15.5 * k * TS; // the printer's scale; the printed pass's scale and half height
      const px = cl(home.x + I.s * 1.1 * u, 24 * kp), sY = line - 22.5 * kp, ledX = px + 14 * kp, ledY = line - 9 * kp;
      const nb = S.reach(B, px - I.s * 0.56 * u), msN = S.walkMs(B, nb - home.x); // where the Buddy stands to work the printer

      // ---- the printer, its light, the prints
      const pr = ctx.add(P.printer(kp), { x: px, y: line, z: 7, o: 0 });
      const led = S.lamper([pr.el.querySelector('[data-led]')]);
      const halo = ctx.add(P.disc(k, 3.4, 'f1'), { z: 8, o: 0 });
      const tk = ctx.add(P.ticket(k, 'c3'), { z: 6, o: 0, pose: { s: TS } }); // the print in the slot
      const sh = ctx.add(P.mk(k, 22, 31, 11, 15.5, `<rect class="o" x=".75" y=".75" width="20.5" height="29.5" rx="1.2"/><path class="thin dim" d="M11 2v27M2 9.5l9-7 9 7"/>`), { z: 6, o: 0, pose: { s: TS } });
      const SP = ['c3', 'c1', 'c2', 'c3', 'c1'].map((c) => ctx.add(P.ticket(k, c), { z: 8, o: 0, pose: { s: TS } }));
      const tagSvg = `<rect class="c1" x=".75" y=".75" width="17.5" height="12.5" rx="2.5"/><path class="hl" d="M4 4.5h8"/><path class="thin hl" d="M4 8.5h11"/>`;
      const tg = ctx.add(P.mk(k, 19, 14, 9.5, 7, tagSvg), { z: 8, o: 0 });
      const pl = ctx.add(P.plane(k), { z: 8, o: 0 });
      const gl = ctx.add(P.star4(k, 4, 'fl'), { z: 8, o: 0 });
      const wv = ctx.add(P.waves(k), { z: 6, o: 0 });
      const arcs = S.lamper(Array.from(wv.el.querySelectorAll('path')));
      const sl = S.ctl(ctx, { on: 0, rho: 0, st: 0, sh: 0 }); // the slot: shown, how far out, its top pinned to the inner hand, the plain sheet
      const hm = S.ctl(ctx, { hum: 0 }), lc = S.ctl(ctx, { led: 0.2, br: 1, fz: 0 }), pf = S.ctl(ctx, { on: 0, z: 0 }), sc = S.ctl(ctx, { w: 0, gl: 0 });
      const fx = S.bandFx(ctx, 10, 90);

      // ---- held things, in arm space (up the arm is -y; a held pass's centre is 15 units past the card's end)
      const passUp = P.held.pass('c3'), tagH = `<g transform="translate(38.5 -15)">${tagSvg}</g>`;
      const sheetH = `<rect class="o" x="38" y="-20" width="20" height="28" rx="1.2"/><path class="thin dim" d="M48 -19v26"/>`;
      const foldH = `<path class="o" d="M39 8V-8l9-12 9 12V8Z"/><path class="thin" d="M48 -20V8"/>`;
      const planeBody = `<path class="o" d="M1 5.5L25 1L15 13L12 8.5Z"/><path class="thin" d="M25 1L12 8.5"/>`;
      const planeH = `<g transform="translate(48 -6) rotate(-80) translate(-13 -7)">${planeBody}</g>`;

      const base = Object.assign({}, home, POSE.neutral, face('neutral', g));
      const back = (q, d) => q.to(base, d || 460, E.move);
      const lookAt = (x, tx, ty, amt) => S.lookFrom(B, x, tx, ty, amt);
      const pvY = home.y - 8 * k; // the arms' pivot, from home (the Buddy is not placed yet at build)
      const aim = (x, X, Y) => (Math.atan2(X - x, pvY - Y) * 180) / Math.PI;
      const ar = (x, X, Y, d) => ({ [A]: aim(x, X, Y), [R]: clamp(Math.hypot(X - x, pvY - Y) / k - 55 - (d || 0), -8, 16) });
      const topAt = (rho) => sY + lerp(hh + 2 * k, -hh + 3 * k, rho) - hh; // the print's top edge at rho
      const sparks = (x, y, n, c, up) => { for (let i = 0; i < n; i++) { const a = (up ? -Math.PI / 2 : 0) + ((i / n) - 0.5) * (up ? 2.4 : 6.283), v = (0.09 + (i % 3) * 0.02) * Math.sqrt(k); fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, sz: 1.2 * k, c: c || C.gold, life: 300, fout: 200, drag: 0.004 }); } };
      const puffs = (x, y, n, dir, a) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + (i - (n - 1) / 2) * 3 * k, y, sz: 2.2 * k, c: C.line, a: a || 0.28, life: 480, grow: 1.6, vx: ((i - (n - 1) / 2) * 0.02 + (dir || 0) * 0.05) * Math.sqrt(k), vy: -0.03 * Math.sqrt(k) }); };
      const ring = (x, y, c, sz) => fx.emit({ k: 'ring', x, y, sz: (sz || 4) * k, c: c || C.gold, life: 520, grow: 2.2, a: 0.8, fout: 380 });
      // the light: n quick blinks, then back to breathing
      const blink = (t, at, n, on, off) => { const q = t.seq(lc, at).set({ br: 0 }); for (let i = 0; i < n; i++) q.to({ led: 1 }, 50).wait(on || 90).to({ led: 0.08 }, 60).wait(off || 90); q.to({ led: 0.2, br: 1 }, 240); return q.t; };
      // the printer bucks: squash to s, rebound, ring down
      const buck = (t, at, s, hop) => t.seq(pr, at).to({ sy: s, sx: 2 - s }, 60, E.out).to({ sy: 1 + (1 - s) * 0.6, sx: 1 - (1 - s) * 0.4, y: line - (hop || 0) }, 130, E.qo).to({ sy: 1, sx: 1, y: line }, hop ? 260 : 300, hop ? E.drop : E.settle);
      // flights: from (a point, or a function read once at take-off, e.g. a hand) to (a point, or a function read live);
      // stay: keep riding `to` after landing until that episode time, fading the last 300 ms; align: add the arm's angle
      let fl = [], plane = null;
      const fly = (p, t0, d, from, to, o) => fl.push(Object.assign({ p, t0, d, from, to, lift: 0, r0: 0, r1: 0, s0: TS, s1: TS }, o));
      const fresh = () => { fl = []; plane = null; };

      // the story: the printer pops up on the counter, the light blinks hello twice, a look and a nod
      tl.seq(pr, T.set).set({ sy: 0.4, sx: 1.3 }).to({ o: 1, sy: 1.12, sx: 0.92 }, 220, E.qo).to({ sy: 1, sx: 1 }, 380, E.settle);
      blink(tl, T.set + 420, 2);
      tl.seq(b, 0).to(face('curious', lookAt(home.x, ledX, ledY)), 260).wait(560)
        .to(Object.assign({ sy: 0.96 }, face('happy', g)), 180, E.soft).to(Object.assign({ sy: 1 }, face('neutral', g)), 220, E.settle);

      const pool = [
        { name: 'print', fn(t) { // chunk, chunk, chunk; a lean and a squint; grip, a heavy tug, a bigger one; POP; the pass shown off
          fresh(); b.hold(I.n, passUp);
          blink(t, 0, 2);
          t.seq(hm, 260).to({ hum: 1 }, 120).wait(1000).to({ hum: 0 }, 200);
          t.seq(sl, 300).set({ on: 1, rho: 0, st: 0, sh: 0 });
          [0.35, 0.65, 0.92].forEach((r, i) => { t.seq(sl, 380 + i * 340).to({ rho: r }, 200, E.back); buck(t, 380 + i * 340, 0.94); });
          const tg0 = topAt(0.92);
          const q = t.seq(b, 0).to(Object.assign({ x: nb }, face('curious', lookAt(nb, px, sY - 8 * k))), msN, E.move);
          q.at(Math.max(q.t, 1100)).to(Object.assign({ lean: I.s * 5 * amp, sy: sq(0.96) }, face('squint', lookAt(nb, px, tg0))), 260, E.move)
            .to(Object.assign(ar(nb, px, tg0, -3), { lean: I.s * 3 * amp }), 220, E.move);
          const grip = q.t;
          q.to(Object.assign({ x: nb - I.s * 5 * k * amp, lean: -I.s * 8 * amp, rot: -I.s * 3 * amp, sy: sq(1.06), sx: sq(0.96) }, face('determined', lookAt(nb, px, sY))), 380, E.heavy)
            .to({ x: nb - I.s * 2 * k * amp, lean: -I.s * 3 * amp, sy: 1, sx: 1 }, 160, E.io)
            .to(Object.assign({ x: nb - I.s * 9 * k * amp, lean: -I.s * 12 * amp, rot: -I.s * 5 * amp, sy: sq(1.1), sx: sq(0.93), sweat: 0.6 }, face('wince', lookAt(nb, px, sY))), 320, E.heavy);
          const pop = q.t;
          q.set({ [H]: 1 }).to(Object.assign({ x: nb - I.s * 16 * k * amp, rot: -I.s * 9 * amp, sy: sq(0.86), sx: sq(1.1), lean: -I.s * 4 * amp, [A]: I.s * 34, [R]: 2, ex: 1 }, face('startled', g)), 170, E.out)
            .to({ rot: 0, sy: 1, sx: 1, lean: 0, ex: 0, sweat: 0 }, 320, E.settle)
            .to(Object.assign({ [A]: I.s * 10, [R]: 7, sy: sq(1.08), sx: sq(0.95), y: home.y - 4 * k * amp }, face('proud', g)), 300, E.back);
          const show = q.t;
          q.to({ sy: 1, sx: 1, y: home.y }, 240, E.settle);
          for (let i = 0; i < 2; i++) q.to({ rot: I.s * 4 * amp, [A]: I.s * 4 }, 120, E.io).to({ rot: -I.s * 4 * amp, [A]: I.s * 16 }, 120, E.io);
          q.to(Object.assign({ rot: 0, blush: 0.5 }, face('happy', g)), 160, E.settle).wait(480).to({ [A]: I.s * 118, [R]: -4 }, 220, E.in).set({ [H]: 0, blush: 0 });
          t.seq(sl, grip).set({ st: 1 }).at(pop).set({ on: 0, st: 0 });
          t.seq(pr, grip).to({ r: -I.s * 4 * amp }, 380, E.heavy).to({ r: -I.s * 2 * amp }, 160, E.io).to({ r: -I.s * 8 * amp, x: px - I.s * 1.5 * k * amp }, 320, E.heavy)
            .to({ r: I.s * 6 * amp, x: px }, 120, E.out).to({ r: 0 }, 520, E.settle);
          buck(t, pop, 0.8);
          blink(t, pop, 1, 260);
          t.call(pop, () => { puffs(px, sY, 4, 0, 0.32); sparks(px, sY - 4 * k, 6, C.gold, true); });
          t.call(show, () => { const p = b.tip(I.n, 15); sparks(p.x, p.y, 9, C.gold); ring(p.x, p.y); });
          back(q, msN);
          return q.t + tail;
        } },
        { name: 'twoways', fn(t) { // the two ways in: a pass flies to the reader hand, a name tag to the other; weighed like scales; both up
          fresh(); b.hold(O.n, passUp).hold(I.n, tagH);
          const nt = S.reach(B, px - I.s * 0.78 * u), src = { x: px, y: sY - 6 * k };
          blink(t, 0, 2, 70, 70);
          t.seq(hm, 200).to({ hum: idle ? 0.5 : 1 }, 100).wait(900).to({ hum: 0 }, 200);
          buck(t, 500, 0.88, 3 * k * amp); buck(t, 1080, 0.88, 3 * k * amp);
          t.call(500, () => { puffs(px, sY, 3, 0, 0.22); }); t.call(1080, () => { puffs(px, sY, 3, 0, 0.22); });
          fly(SP[0], 520, 560, src, () => b.tip(O.n, 15), { lift: 34 * k * amp, r1: O.s * 360, align: 1, s0: 0.4, ease: E.io });
          fly(tg, 1100, 460, src, () => b.tip(I.n, 17), { lift: 24 * k * amp, r1: I.s * 360, align: 1, s0: 0.4, s1: 1, ease: E.io });
          const q = t.seq(b, 0).to(Object.assign({ x: nt }, face('curious', lookAt(nt, px, sY - 10 * k))), 480, E.move)
            .to(Object.assign({ [AO]: O.s * 24, [RO]: 2, sy: sq(1.04) }, face('curious', lookAt(nt, lerp(px, nt, 0.5), sY - 40 * k))), 260, E.back)
            .to(face('curious', lookAt(nt, nt, sY - 40 * k)), 300, E.io);
          // catch the pass: the arm gives with it, the body squashes
          q.at(1080).set({ [HO]: 1 }).to({ [AO]: O.s * 40, sy: sq(0.92), sx: sq(1.05), y: home.y + 2 * k * amp }, 90, E.out)
            .to(Object.assign({ [AO]: O.s * 26, sy: 1, sx: 1, y: home.y, [A]: I.s * 26, [R]: 2 }, face('happy', lookAt(nt, px, sY - 20 * k))), 260, E.settle);
          q.at(1560).set({ [H]: 1 }).to({ [A]: I.s * 44, sy: sq(0.93), sx: sq(1.04) }, 90, E.out).to({ [A]: I.s * 28, sy: 1, sx: 1 }, 240, E.settle);
          // weigh them: arms out, one down, the other down, level
          q.to(Object.assign({ [AO]: O.s * 52, [A]: I.s * 52, [RO]: 0, [R]: 0 }, face('think', { lx: O.s * 1.4, ly: -0.6 })), 200, E.move)
            .to(Object.assign({ [AO]: O.s * 64, [A]: I.s * 40, rot: O.s * 3 * amp }, face('think', { lx: O.s * 1.6, ly: -0.4 })), 260, E.io)
            .to(Object.assign({ [AO]: O.s * 40, [A]: I.s * 64, rot: I.s * 3 * amp }, face('think', { lx: I.s * 1.6, ly: -0.4 })), 300, E.io)
            .to(Object.assign({ [AO]: O.s * 52, [A]: I.s * 52, rot: 0 }, face('curious', g)), 160, E.io);
          const up1 = q.t; // about 2500: the pass up to the reader, waves
          q.to(Object.assign({ [AO]: O.s * 10, [RO]: 1, sy: sq(1.05), sx: sq(0.97) }, face('happy', { lx: O.s * 1.4, ly: -1 })), 280, E.back).to({ sy: 1, sx: 1 }, 220, E.settle);
          q.at(up1 + 600).to(Object.assign({ [A]: I.s * 10, [R]: 1, sy: sq(1.05), sx: sq(0.97) }, face('happy', { lx: I.s * 1.4, ly: -1 })), 280, E.back)
            .to(Object.assign({ sy: 1, sx: 1 }, face('happy', g)), 220, E.settle);
          const hop = Math.max(q.t, PEAK) + 200;
          q.at(hop).to({ sy: sq(0.9), sx: sq(1.06) }, 90, E.in)
            .arc(Object.assign({ y: home.y, sy: sq(1.08), sx: sq(0.95), blush: 0.6 }, face('happy', g)), 340, 7 * k * amp)
            .to({ sy: sq(0.94), sx: sq(1.04) }, 70, E.out).to({ sy: 1, sx: 1 }, 240, E.settle).wait(idle ? 900 : 600)
            .to({ [A]: I.s * 118, [AO]: O.s * 118, [R]: -4, [RO]: -4, blush: 0 }, 220, E.in).set({ [H]: 0, [HO]: 0 });
          t.seq(sc, up1).to({ w: 1 }, 220).wait(hop + 900 - up1).to({ w: 0 }, 260);
          t.seq(sc, up1 + 600).to({ gl: 1 }, 160).wait(1200).to({ gl: 0 }, 300);
          if (!idle) t.call(hop + 90, () => S.confetti(ctx, fx, nt, sY - 30 * k, 16, 0));
          back(q, 480);
          return q.t + tail;
        } },
        { name: 'jam', fn(t) { // half a pass, stuck; tug, tug, it slips; a think; wind-up, THUMP; the printer jumps, the pass flies, caught overhead
          fresh(); b.hold(2, passUp);
          const rj = topAt(0.5), hx = S.reach(B, nb + I.s * 0.14 * u);
          t.seq(hm, 0).to({ hum: 1 }, 100).wait(500).to({ hum: 0 }, 60);
          t.seq(sl, 250).set({ on: 1, rho: 0, st: 0, sh: 0 }).to({ rho: 0.5 }, 400, E.lin);
          t.seq(lc, 650).set({ br: 0, led: 1 }).to({ fz: 1 }, 80).wait(900).to({ fz: 0, led: 0.2, br: 1 }, 300);
          t.seq(pr, 650).to({ x: (v) => v + 1.5 * k }, 50).to({ x: (v) => v - 3 * k }, 50).to({ x: (v) => v + 3 * k }, 50).to({ x: px }, 60);
          const q = t.seq(b, 0).to(Object.assign({ x: nb }, face('worried', lookAt(nb, px, rj))), Math.max(msN, 560), E.move)
            .to(Object.assign(ar(nb, px, rj, -3), { lean: I.s * 3 * amp }, face('determined', lookAt(nb, px, rj))), 240, E.move);
          const grip = q.t;
          q.to({ x: nb - I.s * 4 * k * amp, lean: -I.s * 9 * amp, sy: sq(1.06), sx: sq(0.95) }, 340, E.heavy)
            .to({ x: nb - I.s * 1 * k * amp, lean: -I.s * 2 * amp, sy: 1, sx: 1 }, 180, E.io)
            .to(Object.assign({ x: nb - I.s * 7 * k * amp, lean: -I.s * 13 * amp, sy: sq(1.1), sx: sq(0.92), sweat: 0.8 }, face('wince', lookAt(nb, px, rj))), 360, E.heavy);
          const slip = q.t;
          q.to(Object.assign({ x: nb - I.s * 15 * k * amp, rot: -I.s * 11 * amp, sy: sq(0.86), sx: sq(1.1), [A]: I.s * 30, ex: 1 }, face('startled', lookAt(nb, px, rj))), 160, E.out)
            .to({ rot: I.s * 3 * amp, sy: 1, sx: 1, ex: 0 }, 260, E.settle).to({ rot: 0, x: nb - I.s * 8 * k * amp }, 200, E.io)
            .to(Object.assign({ ask: 1, rot: -I.s * 5 * amp, [AO]: O.s * 46, [RO]: -3, [A]: I.s * 20, sweat: 0 }, face('think', { lx: I.s * 1.2, ly: -1 })), 280, E.back)
            .wait(620).to(Object.assign({ ask: 0, ex: 1, rot: 0, [AO]: O.s * 18, [RO]: 0, sy: sq(1.08) }, face('aha', g)), 160, E.out)
            .to({ ex: 0, sy: 1, x: nb }, 260, E.move)
            .to(Object.assign({ [A]: I.s * 4, [R]: 10, lean: -I.s * 6 * amp, sy: sq(1.1), sx: sq(0.94), y: home.y - 3 * k * amp }, face('determined', lookAt(nb, px, sY))), 380, E.antic).wait(140)
            .to(Object.assign(ar(nb, px - I.s * 6 * kp, line - 20 * kp, -2), { lean: I.s * 7 * amp, sy: sq(0.86), sx: sq(1.1), y: home.y + 2 * k * amp }), 100, E.in);
          const hit = q.t, apex = { x: lerp(nb, px, 0.4), y: Math.max(B.ceil + hh + 6 * k, line - 92 * k) }, up = hit + 60, dn = up + 420, catchT = dn + 380;
          q.wait(60).to(Object.assign({ sy: 1, sx: 1, y: home.y, lean: 0, [A]: I.s * 40 }, face('startled', lookAt(nb, apex.x, apex.y))), 220, E.out)
            .to(Object.assign({ x: hx }, POSE.up, { a2: 0, r2: 4 }, face('curious', lookAt(hx, apex.x, apex.y - 10 * k))), dn - q.t, E.move)
            .to(face('determined', lookAt(hx, hx, B.ceil)), catchT - q.t - 80, E.io);
          q.at(catchT).set({ h2: 1 }).to(Object.assign({ sy: sq(0.84), sx: sq(1.1), y: home.y + 3 * k * amp, r2: -2 }, face('wince', g)), 90, E.out)
            .to(Object.assign({ sy: 1, sx: 1, y: home.y, r2: 6, blush: 0.6 }, face('proud', g)), 360, E.settle).wait(520)
            .to(Object.assign({ r2: -40 }, POSE.neutral), 240, E.in).set({ h2: 0, blush: 0 });
          t.seq(sl, grip).set({ st: 1 }).at(slip).set({ st: 0 }).at(up).set({ on: 0 });
          t.seq(pr, grip).to({ r: -I.s * 4 * amp }, 340, E.heavy).to({ r: 0 }, 180, E.io).to({ r: -I.s * 7 * amp }, 360, E.heavy).to({ r: I.s * 5 * amp }, 140, E.out).to({ r: 0 }, 400, E.settle)
            .at(hit).to({ sy: 0.68, sx: 1.2 }, 50, E.out).to({ y: line - 9 * k * amp, sy: 1.14, sx: 0.9, r: I.s * 6 * amp }, 160, E.qo).to({ y: line, sy: 1, sx: 1, r: 0 }, 300, E.drop)
            .to({ sy: 0.9, sx: 1.08 }, 60, E.out).to({ sy: 1, sx: 1 }, 260, E.settle);
          blink(t, hit, 3, 60, 60);
          fly(SP[0], up, dn - up, { x: px, y: sY - 2 * k }, apex, { r1: I.s * 300, ease: E.qo });
          fly(SP[0], dn, catchT - dn, apex, () => b.tip(2, 15), { r0: I.s * 300, r1: I.s * 360, align: 1, ease: E.qi });
          t.call(slip, () => { sparks(px, sY - 6 * k, 5, C.line, true); });
          t.call(hit, () => { puffs(px, line - 2 * k, 5, 0, 0.34); sparks(px - I.s * 6 * kp, line - 21 * kp, 9, C.gold, true); ring(px, line - 14 * k, C.gold, 5); });
          t.call(catchT, () => { const p = b.tip(2, 15); sparks(p.x, p.y, 8, C.gold); ring(p.x, p.y); });
          back(q, 460);
          return q.t + tail;
        } },
        { name: 'spree', fn(t) { // it runs away: passes fountain out; outer hand, inner hand, middle card, head, the counter. Stops, coughs. A droop, then a grin
          fresh(); b.hold(O.n, passUp).hold(I.n, passUp).hold(2, passUp);
          const src = { x: px, y: sY - 4 * k }, gap = 480, t0 = 420, end = t0 + gap * 5 + 2600;
          const cx = cl(home.x + O.s * 0.85 * u, 12 * k), ix = cl(home.x + I.s * 0.42 * u, 12 * k), flat = line - 9.35 * k;
          t.seq(lc, 0).set({ br: 0, led: 1 }).to({ fz: 1 }, 100).at(t0 + gap * 5).to({ fz: 0, led: 0.05 }, 200).wait(900).to({ led: 0.2, br: 1 }, 400);
          t.seq(hm, 0).to({ hum: 1.4 }, 160).at(t0 + gap * 5).to({ hum: 0 }, 120);
          for (let i = 0; i < 5; i++) { buck(t, t0 + i * gap - 40, 0.86, 4 * k); t.call(t0 + i * gap, () => puffs(px, sY, 2, 0, 0.2)); }
          const land = (i) => t0 + i * gap + 520;
          fly(SP[0], t0, 520, src, () => b.tip(O.n, 15), { lift: 30 * k, r1: O.s * 360, align: 1, s0: 0.4 });
          fly(SP[1], t0 + gap, 520, src, () => b.tip(I.n, 15), { lift: 26 * k, r1: I.s * 360, align: 1, s0: 0.4 });
          fly(SP[2], t0 + gap * 2, 520, src, () => b.tip(2, 15), { lift: 30 * k, r1: I.s * 360, align: 1, s0: 0.4 });
          const head = () => { const p = b.at(48, 4); return { x: p.x, y: p.y - 9 * k, r: 90 + b.p.rot }; };
          const slide = land(3) + 1500;
          fly(SP[3], t0 + gap * 3, 520, src, head, { lift: 30 * k, r1: I.s * 450, s0: 0.4, stay: slide });
          fly(SP[3], slide, 520, head, { x: ix, y: flat, r: 90 }, { lift: 8 * k, r0: 90, r1: 90 + I.s * 180, stay: end });
          fly(SP[4], t0 + gap * 4, 560, src, { x: cx, y: flat, r: 90 }, { lift: 46 * k, r1: O.s * 450, s0: 0.4, stay: end });
          const q = t.seq(b, 0).to(Object.assign({ ex: 1, sy: sq(1.1), y: home.y - 4 * k }, face('startled', lookAt(home.x, px, sY - 10 * k))), 160, E.out)
            .to(Object.assign({ ex: 0, sy: 1, y: home.y, [AO]: O.s * 30, [A]: I.s * 30, a2: 0, r2: 2 }, face('determined', lookAt(home.x, px, sY - 30 * k))), 240, E.settle);
          const hands = [[HO, AO, O.s], [H, A, I.s], ['h2', 'a2', 0]];
          for (let i = 0; i < 3; i++) {
            const [h, a, s] = hands[i];
            q.at(land(i)).set({ [h]: 1 }).to(Object.assign({ [a]: s * 42, sy: sq(0.9), sx: sq(1.06), sweat: 0.3 * (i + 1) }, i === 2 ? { r2: -4 } : {}), 80, E.out)
              .to(Object.assign({ [a]: s * 24, sy: 1, sx: 1 }, i === 2 ? { r2: 4 } : {}, face(i ? 'worried' : 'determined', lookAt(home.x, px, sY - 30 * k))), 240, E.settle);
          }
          q.at(land(3)).to(Object.assign({ sy: sq(0.84), sx: sq(1.1), y: home.y + 2 * k, ex: 1 }, face('wince', { lx: 0, ly: -1.4 })), 80, E.out).to({ sy: 1, sx: 1, y: home.y, ex: 0 }, 260, E.settle)
            .at(land(4) - 200).to(face('startled', lookAt(home.x, cx, flat)), 200, E.out).wait(260);
          const stop = t0 + gap * 5 + 200;
          q.at(stop + 200).to(Object.assign({ sy: sq(0.9), sx: sq(1.05), y: home.y + 2 * k, [AO]: O.s * 46, [A]: I.s * 46, r2: -6, sweat: 1 }, face('flat', g)), 420, E.heavy).wait(500)
            .to({ rot: O.s * 6 * amp }, 260, E.in).to(face('sheepish', lookAt(home.x, ix, flat)), 200).wait(500)
            .to(Object.assign({ rot: 0, sy: sq(1.08), sx: sq(0.95), y: home.y, sweat: 0, blush: 0.8, [AO]: O.s * 38, [A]: I.s * 38, a2: 0, r2: 8 }, face('happy', g)), 300, E.back)
            .to({ sy: 1, sx: 1 }, 220, E.settle);
          for (let i = 0; i < 2; i++) q.to({ y: home.y - 4 * k * amp, sy: sq(1.05) }, 130, E.qo).to({ y: home.y, sy: sq(0.95) }, 130, E.qi);
          q.to({ sy: 1 }, 160, E.settle).wait(360)
            .to({ [A]: I.s * 118, [AO]: O.s * 118, [R]: -4, [RO]: -4, r2: -40, blush: 0 }, 240, E.in).set({ [H]: 0, [HO]: 0, h2: 0 });
          t.seq(pr, t0 + gap * 5).to({ r: I.s * 4 }, 80, E.out).to({ r: -I.s * 3 }, 100, E.io).to({ r: 0, sy: 0.9 }, 120, E.io).to({ sy: 1 }, 300, E.settle);
          t.call(stop, () => { puffs(px, sY - 2 * k, 5, I.s, 0.4); });
          t.call(stop + 260, () => { puffs(px, sY - 2 * k, 3, I.s, 0.3); });
          back(q, 460);
          return Math.max(q.t, end) + tail;
        } },
        { name: 'chat', fn(t) { // the light blinks; the Buddy blinks back. A long one; a long one back. A tricky one: muddled. The light laughs; so does the Buddy
          fresh();
          const look = (o) => face(o || 'curious', lookAt(home.x, ledX, ledY, 1.3));
          const q = t.seq(b, 0).to(Object.assign({ lean: I.s * 3 * amp }, look()), 300, E.move);
          blink(t, 400, 2, 90, 110);
          // each blink back flashes the cards open, as if signalling with them
          q.at(1080).to({ eo: 0.08, fan: 8 * amp, sy: sq(1.04) }, 60, E.out).to({ eo: 1, fan: 0, sy: 1 }, 100, E.settle).wait(80)
            .to({ eo: 0.08, fan: 8 * amp, sy: sq(1.04) }, 60, E.out).to({ eo: 1, fan: 0, sy: 1 }, 100, E.settle).to(look('happy'), 160);
          t.seq(lc, 1800).set({ br: 0 }).to({ led: 1 }, 80).wait(560).to({ led: 0.08 }, 120).wait(200).to({ led: 0.2, br: 1 }, 200);
          q.at(2400).to({ [A]: I.s * 30, [R]: 4, sy: sq(1.04) }, 160, E.back).to({ eo: 0.08, sy: sq(0.95), fan: 10 * amp }, 100, E.out).wait(560)
            .to(Object.assign({ eo: 1, sy: 1, fan: 0 }, look('proud')), 160, E.back).to({ [A]: POSE.neutral[A], [R]: 0 }, 260, E.settle);
          blink(t, 3400, 5, 40, 50);
          q.at(3500).to({ eo: 0.1 }, 50).to({ eo: 1 }, 70).to({ eo: 0.1 }, 50).to({ eo: 1 }, 90).wait(100)
            .to(Object.assign({ ask: 1, rot: -I.s * 6 * amp, sweat: 0.5 }, face('think', lookAt(home.x, ledX, ledY, 1.3))), 260, E.back).wait(480);
          const laugh = q.t;
          t.seq(lc, laugh).set({ br: 0, led: 0.6 }).to({ fz: 1 }, 60).wait(800).to({ fz: 0, led: 0.2, br: 1 }, 240);
          for (let i = 0; i < 3; i++) t.seq(pr, laugh + i * 200).to({ y: line - 2 * k * amp, sy: 1.05 }, 80, E.qo).to({ y: line, sy: 1 }, 120, E.drop);
          q.to(Object.assign({ ask: 0, rot: 0, sweat: 0, ex: 1 }, face('sheepish', g)), 180, E.out).to(Object.assign({ ex: 0 }, face('happy', g)), 160);
          for (let i = 0; i < 3; i++) q.to({ y: home.y - 3 * k * amp, sy: sq(1.05), rot: I.s * 2 * amp }, 110, E.qo).to({ y: home.y, sy: sq(0.95), rot: -I.s * 2 * amp }, 110, E.qi);
          q.to({ sy: 1, rot: 0 }, 200, E.settle).wait(200);
          const wink = q.t;
          blink(t, wink, 1, 140);
          q.wait(320).to(Object.assign({ eo: 0.1, blush: 0.8 }, look('happy')), 80).to({ eo: 1 }, 140).wait(600);
          back(q, 360).to({ blush: 0 }, 200);
          return q.t + tail;
        } },
        { name: 'plane', fn(t) { // a plain sheet prints; three folds; admired; launched over the printer, a loop, a turn, caught (idle: swooped by hand, parked)
          fresh(); b.hold(I.n, sheetH);
          const tg0 = topAt(0.92);
          blink(t, 0, 1);
          t.seq(hm, 200).to({ hum: 0.7 }, 100).wait(700).to({ hum: 0 }, 200);
          t.seq(sl, 240).set({ on: 1, rho: 0, st: 0, sh: 1 }).to({ rho: 0.92 }, 800, E.io);
          const q = t.seq(b, 0).to(Object.assign({ x: nb }, face('curious', lookAt(nb, px, sY - 10 * k))), msN, E.move);
          q.at(Math.max(q.t, 880)).to(Object.assign(ar(nb, px, tg0, -3), face('curious', lookAt(nb, px, tg0))), 220, E.move);
          const grip = q.t;
          q.to({ lean: -I.s * 4 * amp, sy: sq(1.04) }, 200, E.io);
          const pull = q.t;
          q.set({ [H]: 1 }).to(Object.assign({ x: home.x, lean: 0, sy: 1, [A]: I.s * 6, [R]: 4 }, face('happy', { lx: I.s * 0.8, ly: -1.2 })), Math.max(300, msN), E.move);
          // three folds: the outer card comes across and creases it
          const f0 = q.t;
          for (let i = 0; i < 3; i++) q.to({ [AO]: -O.s * 4, [RO]: 6, rot: I.s * 2 * amp }, 140, E.in).to({ [AO]: O.s * 22, [RO]: 0, rot: 0 }, 160, E.out);
          const f1 = q.t;
          q.to(Object.assign({ [A]: I.s * 14, [R]: 8, sy: sq(1.05) }, face('proud', { lx: I.s * 1, ly: -1.4 })), 260, E.back).to({ sy: 1 }, 200, E.settle).wait(280);
          t.call(f0 + 140, () => { b.hold(I.n, foldH); const p = b.tip(I.n, 12); puffs(p.x, p.y, 2, 0, 0.2); });
          t.call(f0 + 440, () => { const p = b.tip(I.n, 12); sparks(p.x, p.y, 4, C.line); });
          t.call(f1 - 160, () => { b.hold(I.n, planeH); const p = b.tip(I.n, 12); sparks(p.x, p.y, 7, C.gold); });
          t.seq(sl, grip).set({ st: 1 }).at(pull).set({ on: 0, st: 0, sh: 0 });
          buck(t, pull, 0.92);
          if (!idle) {
            const D = 2600, throwT = q.t + 320 + 160 + 110;
            q.to(Object.assign({ [A]: -I.s * 24, [R]: 6, lean: -I.s * 7, sy: sq(1.08), sx: sq(0.95) }, face('determined', { lx: I.s * 1.4, ly: -1 })), 320, E.antic).wait(160)
              .to({ [A]: I.s * 78, [R]: 8, lean: I.s * 7, sy: 0.92, sx: 1.06 }, 110, E.whip).set({ [H]: 0 })
              .to(Object.assign({ lean: 0, sy: 1, sx: 1, [A]: I.s * 40, [R]: 2 }, face('curious', { lx: I.s * 1.6, ly: -1 })), 300, E.settle)
              .to(Object.assign({ ex: 1 }, face('aha', { lx: I.s * 1.6, ly: -1.6 })), 400, E.io).to(Object.assign({ ex: 0, rot: I.s * 4 }, face('happy', { lx: I.s * 1.8, ly: -0.4 })), 600, E.io)
              .to(Object.assign({ rot: 0, [A]: I.s * 34, [R]: 4 }, face('curious', { lx: I.s * 1.2, ly: -0.6 })), 500, E.io);
            const catchT = throwT + D;
            q.at(catchT - 260).to(Object.assign({ [A]: I.s * 46, [R]: 6 }, face('determined', { lx: I.s * 0.6, ly: -0.6 })), 240, E.move)
              .set({ [H]: 1 }).to({ [A]: I.s * 60, sy: sq(0.9), sx: sq(1.06) }, 80, E.out)
              .to(Object.assign({ [A]: I.s * 14, [R]: 6, sy: 1, sx: 1, blush: 0.6 }, face('proud', g)), 320, E.back).wait(520)
              .to({ [A]: I.s * 118, [R]: -4, blush: 0 }, 220, E.in).set({ [H]: 0 });
            t.seq(pf, throwT).set({ on: 1, z: 0 }).to({ z: 1 }, D, E.lin).set({ on: 0 });
            blink(t, catchT, 3, 60, 60);
            t.call(throwT, () => { const p = b.tip(I.n, 12); puffs(p.x, p.y, 2, I.s, 0.2); });
            t.call(catchT, () => { const p = b.tip(I.n, 12); sparks(p.x, p.y, 8, C.gold); });
          } else {
            const top = () => ({ x: px - I.s * 4 * kp, y: line - 20 * kp - 5 * k, r: I.s > 0 ? -8 : 8 });
            q.to({ [A]: -I.s * 10, lean: -I.s * 3 }, 360, E.io).to(Object.assign({ [A]: I.s * 50, lean: I.s * 3 }, face('happy', { lx: I.s * 1.4, ly: -0.8 })), 760, E.io)
              .to({ [A]: I.s * 20, lean: 0 }, 420, E.io).to(Object.assign({ x: nb }, face('curious', lookAt(nb, px, sY))), msN, E.move)
              .to(Object.assign(ar(nb, px - I.s * 4 * kp, line - 22 * kp, 6)), 300, E.move);
            const park = q.t;
            q.set({ [H]: 0 }).to(Object.assign({ [A]: I.s * 30 }, face('happy', lookAt(nb, px, sY))), 260, E.move)
              .to(Object.assign(ar(nb, px + I.s * 4 * kp, line - 20 * kp, -2)), 220, E.move).to({ [A]: (v) => v - I.s * 10 }, 120, E.io)
              .to(Object.assign(ar(nb, px + I.s * 4 * kp, line - 20 * kp, -2)), 120, E.in).to({ [A]: I.s * 30, blush: 0.5 }, 260, E.settle).wait(700);
            fly(pl, park, 260, () => b.tip(I.n, 12), top, { s0: 1, s1: 1, r0: 0, r1: 0, stay: q.t + 400 });
            buck(t, park + 600, 0.94); buck(t, park + 840, 0.94);
            blink(t, park + 700, 2);
            q.to({ blush: 0 }, 200);
          }
          back(q, 460);
          return q.t + tail;
        } },
      ];
      const play = idle ? pool.filter((q) => CALM.includes(q.name)) : pool;
      const extra = idle ? pool.filter((q) => !CALM.includes(q.name)) : [];
      let ringAt = -1;
      // the printer at a point of its own art (44 x 24, origin bottom centre), following its pose
      const pt = (lx, ly) => {
        const p = pr.p, s = p.s == null ? 1 : p.s, a = (p.r || 0) * RAD;
        const dx = (lx - 22) * kp * s * (p.sx == null ? 1 : p.sx), dy = (ly - 24) * kp * s * (p.sy == null ? 1 : p.sy);
        return { x: p.x + dx * Math.cos(a) - dy * Math.sin(a), y: p.y + dx * Math.sin(a) + dy * Math.cos(a), r: p.r || 0 };
      };
      const qb = (a, m, c, s) => ({ x: (1 - s) * (1 - s) * a.x + 2 * (1 - s) * s * m.x + s * s * c.x, y: (1 - s) * (1 - s) * a.y + 2 * (1 - s) * s * m.y + s * s * c.y });
      // the plane's path: out to p1, a loop, on to p2, a climbing turn, home to the hand
      const route = (z, hand) => {
        const { h0, p1, R, p2, F } = plane;
        if (z < 0.2) return qb(h0, { x: lerp(h0.x, p1.x, 0.55), y: p1.y }, p1, z / 0.2);
        if (z < 0.52) { const th = ((z - 0.2) / 0.32) * 2 * Math.PI; return { x: p1.x + F * R * Math.sin(th), y: p1.y - R + R * Math.cos(th) }; }
        if (z < 0.66) { const s = (z - 0.52) / 0.14; return { x: lerp(p1.x, p2.x, s), y: lerp(p1.y, p2.y, s) + 3 * k * Math.sin(Math.PI * s) }; }
        const s = (z - 0.66) / 0.34;
        return qb(p2, { x: cl(p2.x + F * R * 2.4, 8 * k), y: p2.y - 16 * k }, hand, s);
      };
      return {
        pool: play, extra,
        frame(t, dt, e) {
          B.sink();
          const ceil = B.ceil + 15 * k; // the plane's centre: its half length below the band's top
          // the hum shakes the printer; everything that sits on it reads its pose after
          const hum = hm.p.hum;
          if (hum > 0.01) { pr.p.x += Math.sin(t * 0.11) * 0.5 * k * hum; pr.p.sy = (pr.p.sy == null ? 1 : pr.p.sy) * (1 + 0.02 * hum * Math.sin(t * 0.07)); }
          // the light: breathing between acts, blinks on cue, a flicker when it panics or laughs
          const lp = lc.p;
          let v = Math.max(lp.led, lp.br * (0.3 + 0.3 * Math.sin(t / 520)));
          if (lp.fz > 0.01) v = lerp(v, Math.sin(t * 0.07) * Math.sin(t * 0.023) > 0 ? 1 : 0.1, lp.fz);
          led(0, v * pr.p.o);
          const lq = pt(36, 15);
          Object.assign(halo.p, { x: lq.x, y: lq.y, o: Math.max(0, v - 0.3) * 0.5 * pr.p.o, s: 0.6 + 0.9 * v });
          // the slot: the print rises with rho; when gripped its top rides the hand and it stretches out of the slot
          const s = sl.p, slot = s.sh > 0.5 ? sh : tk;
          if (s.on > 0.5) {
            const c = pt(22, 1.5 + lerp(hh + 2 * k, -hh + 3 * k, s.rho) / kp);
            let x = c.x, y = c.y, r = c.r, sy = 1;
            if (s.st > 0.01) {
              const gp = b.tip(I.n, -3), seat = pt(22, 6), dx = gp.x - seat.x, dy = gp.y - seat.y, d = Math.hypot(dx, dy);
              const len = clamp(d, 1.2 * hh, 3.6 * hh), ux = dx / (d || 1), uy = dy / (d || 1);
              x = lerp(x, seat.x + (ux * len) / 2, s.st); y = lerp(y, seat.y + (uy * len) / 2, s.st);
              r = lerp(r, Math.atan2(dx, -dy) / RAD, s.st); sy = lerp(1, len / (2 * hh), s.st);
            }
            Object.assign(slot.p, { x, y, r, sy, o: 1 });
          }
          // flights
          if (e >= 0) for (const f of fl) {
            const endT = f.t0 + f.d;
            if (e < f.t0 || (e > endT + 30 && !(f.stay && e < f.stay))) continue;
            const z = Math.min(1, (e - f.t0) / f.d), ez = f.ease ? f.ease(z) : z;
            if (!f.fp) f.fp = typeof f.from === 'function' ? f.from() : f.from;
            const tp = typeof f.to === 'function' ? f.to() : f.to;
            const r1 = (tp.r != null ? tp.r + f.r1 - (f.r1 % 360) : f.r1) + (f.align && tp.a != null ? tp.a : 0); // a set landing angle keeps the whole turns
            const o = z < 1 ? 1 : f.stay ? clamp((f.stay - e) / 300, 0, 1) : 0;
            const sc1 = lerp(f.s0, f.s1, z), hd = (f.p === tg ? 11.6 : f.p === pl ? 14.7 : 19) * k * sc1; // half the diagonal: it never pokes above the band
            Object.assign(f.p.p, { x: lerp(f.fp.x, tp.x, ez), y: Math.max(B.ceil + hd, lerp(f.fp.y, tp.y, ez) - f.lift * 4 * z * (1 - z)), r: lerp(f.r0, r1, z), s: sc1, o });
          }
          // the plane in flight (lively): heading from the path; it stays the right way up except in the loop, and rolls through the turn
          if (pf.p.on > 0.5 && e >= 0) {
            const hand = b.tip(I.n, 12);
            if (!plane) {
              const F = I.s, avail = line - ceil, p1y = line - Math.min(50 * k, avail * 0.55);
              plane = { h0: hand, F, p1: { x: cl(px + F * 0.15 * u, 14 * k), y: p1y }, R: Math.max(0, Math.min(13 * k, (p1y - ceil) / 2.2)), p2: { x: cl(px + F * 0.75 * u, 12 * k), y: p1y + 4 * k } };
            }
            const z = clamp(pf.p.z, 0, 1), a = route(z, hand), c = route(Math.min(1, z + 0.006), hand);
            const dx = c.x - a.x, dy = c.y - a.y, h = Math.atan2(dy, dx) / RAD, loop = z >= 0.2 && z < 0.52;
            const fwd = loop ? plane.F : dx * plane.F >= 0 ? plane.F : -plane.F, roll = loop ? 1 : clamp((Math.abs(dx) / (Math.hypot(dx, dy) || 1)) * 2.5, 0.15, 1);
            Object.assign(pl.p, { x: a.x, y: Math.max(ceil, a.y), sx: fwd * roll, r: fwd > 0 ? h + 10.6 : h - 190.6, s: 1, o: z < 1 ? 1 : 0 });
            if (Math.floor(e / 90) % 3 === 0 && z < 0.96) fx.emit({ k: 'dot', x: a.x, y: a.y, sz: 0.9 * k, c: C.line, a: 0.35, life: 360, fout: 300 });
          }
          // scan waves on the reader hand's pass; a glint on the name tag
          const w = sc.p.w;
          if (w > 0.02 && b.p[HO] > 0.5) {
            const p = b.tip(O.n, 15);
            wv.p.x = p.x + O.s * 13 * k; wv.p.y = Math.max(p.y, B.ceil + 11 * k); wv.p.sx = O.s; wv.p.o = 1;
            for (let i = 0; i < 3; i++) { const ph = (((t / 560 - i * 0.2) % 1) + 1) % 1; arcs(i, w * (0.2 + 0.8 * Math.max(0, 1 - Math.abs(ph - 0.35) * 3))); }
            const n = Math.floor(t / 560);
            if (n !== ringAt) { ringAt = n; fx.emit({ k: 'ring', x: wv.p.x + O.s * 6 * k, y: p.y, sz: 5 * k, c: C.acc, a: 0.55 * w, life: 560, grow: 1.8, fout: 400 }); }
          } else wv.p.o = 0;
          const gv = sc.p.gl;
          if (gv > 0.02 && b.p[H] > 0.5) {
            const p = b.tip(I.n, 17), e2 = 0.5 + 0.5 * Math.sin(t / 140);
            Object.assign(gl.p, { x: p.x + I.s * 8 * k, y: Math.max(p.y - 4 * k, B.ceil + 5 * k), o: gv * e2, s: 0.5 + 0.7 * e2, r: t * 0.2 });
          }
        },
      };
    },
  });
})(ErrorStage);
