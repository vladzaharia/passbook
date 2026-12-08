/* Lobby rest: "Cubbies". A 4 x 3 rack of pigeonholes with a light in every cell, on the counter on the inner side.
 * Acts: file (a pass shown to the reader, then tossed into a cubby), findyou (the pass up in its waves while the lights search
 * cell by cell for a name: the signature), juggle (three stubs, filed; the last one headed in), stuck (tug, tug, POP), sneeze,
 * glow (the lights run a welcome wave and the Buddy conducts). Flights and the juggle are driven in frame() from the live hands. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const T = { set: 100, rest: 1400 };
  const PEAK = 4810; // findyou: the pass up in its waves, the pen on the found cell, the cell lit
  const CALM = ['findyou', 'glow', 'file']; // idle: these, smaller (file pushes the pass in by hand), with a longer breath after
  const COLS = 4, ROWS = 3, RW = COLS * 13 + 3, RH = ROWS * 11 + 3, N_JG = 3, PH = 760;

  S.scene('screen-lb-cubbies', {
    rest: T.rest, still: { t: T.rest + 20, gag: 'findyou', u: PEAK }, gap: [1600, 3200],
    build(ctx) {
      const { C, tl } = ctx, B = S.stageBase(ctx, { surface: 'lb' }), { b, k, u, home, face, line } = B, g = B.guest, L = B.L;
      const I = S.inner(L), A = 'a' + I.n, R = 'r' + I.n, H = 'h' + I.n;
      const O = S.outer(L), AO = 'a' + O.n, RO = 'r' + O.n, HO = 'h' + O.n;
      const idle = ctx.opt.level === 'idle', amp = idle ? 0.55 : 1, tail = idle ? 2500 : 0;
      const cl = (x, hw) => Math.min(L.x1 - hw, Math.max(L.x0 + hw, x));
      const sq = (v) => 1 + (v - 1) * amp;
      const lerp = (a, c, z) => a + (c - a) * z;

      // ---- the rack: frame, a light per cell, a stub per cell (the empty ones wait to be filled)
      const kr = k * 1.3, cx = cl(home.x + I.s * 1.2 * u, (RW / 2 + 4) * kr), top = line - RH * kr; // the rack is drawn 1.3x the props
      const cX = (c) => cx + (8 + c * 13 - RW / 2) * kr, cY = (r) => top + (7 + r * 11) * kr, sB = (r) => top + (11.5 + r * 11) * kr;
      const full = (r, c) => (r * 7 + c * 3) % 4 !== 1;
      const nearC = I.s < 0 ? COLS - 1 : 0, farC = COLS - 1 - nearC;
      let fr = `<rect class="o" x=".75" y=".75" width="${RW - 1.5}" height="${RH - 1.5}" rx="2"/>`, lm = '';
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const x = 1.5 + c * 13, y = 1.5 + r * 11;
        fr += `<rect class="s thin" x="${x + 0.6}" y="${y + 0.6}" width="11.8" height="9.8" rx="1"/>`;
        lm += `<rect class="xa n" x="${x + 0.6}" y="${y + 0.6}" width="11.8" height="9.8" rx="1"/>`;
      }
      const rk = ctx.add(P.mk(kr, RW, RH, RW / 2, RH, fr), { x: cx, y: line, z: 3, o: 0 });
      const lt = ctx.add(P.mk(kr, RW, RH, RW / 2, RH, lm), { x: cx, y: line, z: 4, o: 0 });
      const lamp = S.lamper(Array.from(lt.el.querySelectorAll('rect')));
      const CLS = ['c1', 'c2', 'c3', 'fr'], st = [], cells = [];
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        cells.push({ r, c, i: r * COLS + c, full: full(r, c), ord: r * COLS + (r % 2 ? Math.abs(c - nearC) : Math.abs(c - farC)), dn: Math.abs(c - nearC) + r * 0.5 });
        st.push(ctx.add(P.mk(kr, 7.4, 7.6, 3.7, 7.6, `<rect class="${CLS[(r + c) % 4]} n" x="0" y="0" width="7.4" height="7.6" rx=".8"/>`), { x: cX(c), y: sB(r), z: 4, o: 0 }));
      }
      const cell = (r, c) => cells[r * COLS + c];
      const empt = cells.filter((q) => !q.full).sort((a, c) => Math.abs(a.c - nearC) - Math.abs(c.c - nearC));
      const lc = S.ctl(ctx, Object.assign({ srch: -9, si: 0, wv: 0, wi: 0 }, ...cells.map((q) => ({ ['f' + q.i]: 0 }))));
      const rj = S.ctl(ctx, { jx: 0, jy: 0, q: 1 });

      // ---- things that fly: three stubs, a pass, a name tag; the scan waves ride the held pass
      const stubSvg = `<path class="c3" d="M2 .75h12a1.25 1.25 0 0 1 1.25 1.25v1.2a1.4 1.4 0 0 0 0 2.6V7A1.25 1.25 0 0 1 14 8.25H2A1.25 1.25 0 0 1 .75 7V5.8a1.4 1.4 0 0 0 0-2.6V2A1.25 1.25 0 0 1 2 .75Z"/>`;
      const jb = [0, 1, 2].map((i) => ctx.add(P.mk(k, 16, 9, 8, 4.5, stubSvg.replace('c3', ['c3', 'c1', 'c2'][i])), { z: 6, o: 0 }));
      const fp = ctx.add(P.ticket(k, 'c3'), { z: 6, o: 0 });
      const tagSvg = `<rect class="c1" x=".75" y=".75" width="17.5" height="12.5" rx="2.5"/><path class="hl" d="M4 4.5h8"/><path class="thin hl" d="M4 8.5h11"/>`;
      const tg = ctx.add(P.mk(k, 19, 14, 9.5, 7, tagSvg), { z: 6, o: 0 });
      const tagH = `<g transform="translate(38.5 -15)">${tagSvg}</g>`;
      const FLY = jb.concat([fp, tg]);
      const wv = ctx.add(P.waves(k), { z: 6, o: 0 });
      const arcs = S.lamper(Array.from(wv.el.querySelectorAll('path')));
      const sc = S.ctl(ctx, { w: 0 }), jg = S.ctl(ctx, { on: 0, ph: 0 });
      const fx = S.bandFx(ctx, 10, 80);

      const base = Object.assign({}, home, POSE.neutral, face('neutral', g));
      const back = (q, d) => q.to(base, d || 460, E.move);
      const lookAt = (x, tx, ty, amt) => S.lookFrom(B, x, tx, ty, amt);
      const passUp = P.held.pass('c3'), pvY = home.y - 8 * k; // the arms' pivot, from home (the Buddy is not placed yet at build)
      const aim = (x, X, Y) => (Math.atan2(X - x, pvY - Y) * 180) / Math.PI;
      const dip = (q, a, h, on, d) => q.to({ [a]: (a === A ? I.s : O.s) * 118, [a.replace('a', 'r')]: -4 }, d || 200, E.antic).set({ [h]: on ? 1 : 0 });
      const sparks = (x, y, n, c, up) => { for (let i = 0; i < n; i++) { const a = (up ? -Math.PI / 2 : 0) + ((i / n) - 0.5) * (up ? 2.4 : 6.283), v = (0.09 + (i % 3) * 0.02) * Math.sqrt(k); fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, sz: 1.2 * k, c: c || C.gold, life: 300, fout: 200, drag: 0.004 }); } };
      const puffs = (x, y, n, dir, a) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + (i - (n - 1) / 2) * 3 * k, y, sz: 2.2 * k, c: C.line, a: a || 0.28, life: 480, grow: 1.6, vx: ((i - (n - 1) / 2) * 0.02 + (dir || 0) * 0.05) * Math.sqrt(k), vy: -0.03 * Math.sqrt(k) }); };
      const ring = (x, y, c) => fx.emit({ k: 'ring', x, y, sz: 4 * k, c: c || C.gold, life: 520, grow: 2.2, a: 0.8, fout: 380 });
      const flash = (t, at, i, hold) => t.seq(lc, at).set({ ['f' + i]: 1 }).wait(hold || 500).to({ ['f' + i]: 0 }, 500);
      const jolt = (t, at, dx, q) => t.seq(rj, at).to({ jx: dx, q }, 70, E.out).to({ jx: -dx * 0.5, q: 1 + (1 - q) * 0.5 }, 120, E.io).to({ jx: 0, q: 1 }, 320, E.settle);
      const hopAll = (t, at, h, only) => cells.forEach((q) => { if (!q.full && !only) return; t.seq(st[q.i], at + q.dn * 45).to({ y: sB(q.r) - h, r: ((q.i % 3) - 1) * 9 * amp }, 110, E.qo).to({ y: sB(q.r), r: 0 }, 280, E.drop); });
      const fill = (t, at, q) => { t.seq(st[q.i], at).set({ o: 1, s: 1.7 }).to({ s: 1 }, 280, E.back); flash(t, at, q.i, 700); t.call(at, () => { sparks(cX(q.c), cY(q.r), 7, C.gold, true); ring(cX(q.c), cY(q.r)); }); };
      const unfill = (t, at, q) => t.seq(st[q.i], at).to({ o: 0, y: sB(q.r) + 2 * k }, 420, E.in);
      // flights: from (a point, or a function read once at take-off, e.g. a hand) to (a point, or a function read live, e.g. the head)
      let fl = [];
      const fly = (p, t0, d, from, to, o) => fl.push(Object.assign({ p, t0, d, from, to, lift: 0, r0: 0, r1: 0, s0: 1, s1: 1 }, o));

      // the story: the rack rises, its stubs pop in from the near side, a sweep of light, a look and a nod
      tl.seq(rk, T.set).set({ sy: 0.5 }).to({ o: 1, sy: 1 }, 320, E.back);
      tl.seq(lt, T.set).to({ o: 1 }, 200);
      cells.forEach((q) => { if (q.full) tl.seq(st[q.i], T.set + 260 + q.dn * 90).set({ s: 0.2 }).to({ o: 1, s: 1 }, 240, E.back); });
      tl.seq(lc, T.set + 500).to({ wi: 0.8, wv: 0 }, 200).to({ wv: 1.4 }, 600, E.lin).to({ wi: 0 }, 200);
      tl.seq(b, 0).to(face('curious', lookAt(home.x, cx, top + 8 * k)), 260).wait(700)
        .to(Object.assign({ sy: 0.96 }, face('happy', g)), 180, E.soft).to(Object.assign({ sy: 1 }, face('neutral', g)), 220, E.settle);

      const pool = [
        { name: 'file', fn(t) { // the pass shown to the reader with its waves, a wind-up and a toss over its head into an empty cubby; a fist pump
          fl = [];
          const e = empt[0], X = cX(e.c), Y = cY(e.r);
          if (idle) { // by hand: walk up, slide it in, a pat
            const nx = S.reach(B, cx - I.s * 0.95 * u), ms = S.walkMs(B, nx - home.x);
            b.hold(I.n, passUp);
            const q = t.seq(b, 0).to(Object.assign({ x: nx }, face('curious', lookAt(nx, X, Y))), ms, E.move);
            dip(q, A, H, true, 200);
            q.to(Object.assign({ [A]: aim(nx, X, Y) - I.s * 14, [R]: 2 }, face('determined', lookAt(nx, X, Y))), 320, E.back).wait(120)
              .to({ [A]: aim(nx, X, Y), [R]: 8, lean: I.s * 3 * amp }, 260, E.in);
            const hit = q.t;
            q.set({ [H]: 0 }).to(Object.assign({ [R]: 0, lean: 0, [A]: I.s * 40 }, face('proud', g)), 320, E.settle).wait(700);
            fill(t, hit, e); jolt(t, hit, I.s * 1.2 * k, 0.97);
            unfill(t, q.t, e);
            back(q, ms);
            return q.t + tail;
          }
          const x2 = S.reach(B, home.x + I.s * 0.1 * u);
          b.hold(O.n, passUp);
          const q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('curious', g)), 380, E.move);
          dip(q, AO, HO, true, 200);
          q.to(Object.assign({ [AO]: O.s * 22, [RO]: 4, sy: 1.06, sx: 0.96 }, face('happy', { lx: O.s * 1.2, ly: -0.8 })), 320, E.back).to({ sy: 1, sx: 1 }, 300, E.settle);
          const w0 = q.t - 420;
          q.wait(600).to(Object.assign({ lean: I.s * 2 }, face('determined', lookAt(x2, X, Y))), 260, E.move)
            .to({ [AO]: O.s * 100, [RO]: 6, lean: O.s * 8, rot: O.s * 5, sy: 0.88, sx: 1.08, y: home.y + 2 * k, [A]: I.s * 34 }, 420, E.antic).wait(180)
            .to({ [AO]: O.s * -16, [RO]: 3, lean: I.s * 7, rot: I.s * 6, sy: 1.12, sx: 0.93, y: home.y - 3 * k }, 160, E.in);
          const rel = q.t - 30, land = rel + 640;
          t.seq(b, rel).set({ [HO]: 0 });
          fly(fp, rel, 640, () => b.tip(O.n, -14), { x: X, y: Y }, { lift: 36 * k, r1: I.s * 540, s0: 0.85, s1: 0.45, ease: E.io });
          q.to(Object.assign({ [AO]: O.s * 8, lean: I.s * 2, rot: 0, sy: 1, sx: 1, y: home.y }, face('curious', lookAt(x2, (X + x2) / 2, top - 20 * k))), 300, E.settle)
            .to(face('curious', lookAt(x2, X, Y)), 300, E.io).at(Math.max(q.t, land))
            .to(Object.assign({ [A]: I.s * 6, [R]: 6, sy: 1.14, sx: 0.92, y: home.y - 5 * k, ex: 1 }, face('aha', g)), 140, E.out)
            .to({ [A]: I.s * 42, sy: 0.9, sx: 1.06, y: home.y }, 150, E.in)
            .to({ [A]: I.s * 4, sy: 1.1, sx: 0.94, y: home.y - 4 * k }, 140, E.out)
            .to({ [A]: I.s * 40, sy: 0.94, sx: 1.04, y: home.y }, 150, E.in)
            .to(Object.assign({ [A]: I.s * 30, [AO]: O.s * 24, sy: 1, sx: 1, ex: 0 }, face('proud', g)), 280, E.settle).wait(620);
          t.seq(sc, w0).to({ w: 1 }, 220).at(rel - 520).to({ w: 0 }, 220);
          fill(t, land, e); jolt(t, land, I.s * 2.6 * k, 0.92); hopAll(t, land + 30, 1.8 * k, true);
          unfill(t, q.t - 200, e);
          back(q, 420);
          return q.t + tail;
        } },
        { name: 'findyou', fn(t) { // the pass up in its waves (scan), then a pen along every row while the lights search; nothing; ?; there it is
          fl = [];
          const f = cell(1, farC), X = cX(f.c), Y = cY(f.r), x2 = S.reach(B, cx - I.s * 0.95 * u), ms = 480; // a fixed walk, so the peak is the same frame on every screen
          b.hold(O.n, passUp).hold(I.n, P.held.pen);
          const q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('curious', g)), ms, E.move);
          dip(q, AO, HO, true, 200);
          q.to(Object.assign({ [AO]: O.s * 20, [RO]: 4, sy: sq(1.06), sx: sq(0.96) }, face('happy', { lx: O.s * 1.2, ly: -0.8 })), 320, E.back).to({ sy: 1, sx: 1 }, 300, E.settle);
          const w0 = q.t - 420;
          q.wait(300);
          dip(q, A, H, true, 200);
          const ordd = cells.slice().sort((a, c) => a.ord - c.ord), stp = 120;
          const s0 = q.t;
          ordd.forEach((c) => q.to(Object.assign({ [A]: aim(x2, cX(c.c), cY(c.r)), [R]: 3 }, face('squint', lookAt(x2, cX(c.c), cY(c.r)))), stp, E.io));
          t.seq(lc, s0).set({ srch: 0 }).to({ si: 1 }, 120).to({ srch: ROWS * COLS - 1 }, stp * (ROWS * COLS - 1), E.lin).to({ si: 0 }, 200);
          q.to(Object.assign({ [A]: I.s * 40, [R]: 0, rot: -I.s * 5 * amp, ask: 1, sy: sq(1.03) }, face('think', g)), 300, E.back).wait(560);
          const blinkAt = q.t;
          q.to(Object.assign({ rot: 0, ask: 0 }, face('curious', lookAt(x2, X, Y))), 160, E.out).wait(260)
            .to({ [A]: aim(x2, X, Y), [R]: 6, lean: I.s * 4 * amp, sy: 0.96 }, 160, E.in);
          const hit = q.t;
          q.to(Object.assign({ ex: 1, sy: sq(1.12), sx: sq(0.93), y: home.y - 4 * k * amp }, face('aha', lookAt(x2, X, Y))), 120, E.out)
            .to({ sy: 1, sx: 1, y: home.y }, 260, E.settle).wait(idle ? 700 : 420);
          // the tag pops out of its cell and flies to the hand
          const pop = q.t, catchT = pop + 520;
          t.seq(st[f.i], pop).to({ y: sB(f.r) - 3 * k, sy: 1.3 }, 90, E.qo).set({ o: 0 }).at(catchT + 400).set({ y: sB(f.r), sy: 1 }).to({ o: 1 }, 300);
          fly(tg, pop + 90, 430, { x: X, y: Y - 3 * k }, () => b.tip(I.n, -7), { lift: 18 * k * amp, r1: I.s * 360, s0: 0.5, s1: 1 });
          q.to(Object.assign({ ex: 0, [A]: I.s * 52, [R]: 2, lean: 0 }, face('happy', lookAt(x2, X, top - 10 * k))), 360, E.move).set({ [H]: 1 })
            .to(Object.assign({ [A]: I.s * 26, [AO]: O.s * 26, sy: sq(1.08), sx: sq(0.95), y: home.y - 3 * k * amp }, face('happy', g)), 280, E.back)
            .to({ sy: 1, sx: 1, y: home.y }, 260, E.settle);
          const n = idle ? 1 : 3;
          for (let i = 0; i < n; i++) q.to({ rot: I.s * 3 * amp, [A]: I.s * 20, [AO]: O.s * 32 }, 140, E.io).to({ rot: -I.s * 3 * amp, [A]: I.s * 32, [AO]: O.s * 20 }, 140, E.io);
          q.to(Object.assign({ rot: 0, blush: 0.5 }, face('proud', g)), 200, E.settle).wait(idle ? 900 : 600)
            .to({ [A]: I.s * 118, [AO]: O.s * 118, [R]: -4, [RO]: -4, blush: 0 }, 220, E.in).set({ [H]: 0, [HO]: 0 });
          t.call(catchT, () => b.hold(I.n, tagH));
          t.seq(lc, blinkAt).set({ ['f' + f.i]: 0.6 }).wait(80).set({ ['f' + f.i]: 0 }).wait(80).set({ ['f' + f.i]: 0.6 }).wait(80).set({ ['f' + f.i]: 0 })
            .at(hit).set({ ['f' + f.i]: 1 }).wait(1300).to({ ['f' + f.i]: 0 }, 500);
          t.call(hit, () => { sparks(X, Y, 8, C.gold, true); ring(X, Y); });
          if (!idle) t.call(catchT + 300, () => S.confetti(ctx, fx, b.tip(I.n, -8).x, b.tip(I.n, -8).y, 12, 0));
          jolt(t, hit, I.s * 0.8 * k * amp, 0.98);
          t.seq(sc, w0).to({ w: 1 }, 220).wait(900).to({ w: 0.5 }, 300).at(hit).to({ w: 1 }, 200).at(q.t - 500).to({ w: 0 }, 260);
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'juggle', fn(t) { // three stubs juggled; filed one by one; the last bounces off the rack and gets headed in
          fl = [];
          const x2 = S.reach(B, cx - I.s * 1.02 * u), ms = S.walkMs(B, x2 - home.x);
          b.hold(I.n, P.held.stub).hold(O.n, P.held.stub);
          const q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('determined', g)), ms, E.move);
          dip(q, A, H, false, 200); dip(q, AO, HO, false, 0);
          q.to(Object.assign({ [A]: I.s * 36, [AO]: O.s * 36, [R]: 2, [RO]: 2, sy: 1.05 }, face('happy', { lx: 0, ly: -1.2 })), 260, E.back);
          const j0 = q.t, jEnd = j0 + (N_JG + 1) * PH;
          t.seq(jg, j0).set({ on: 1, ph: 0 }).to({ ph: N_JG + 1 }, (N_JG + 1) * PH, E.lin).set({ on: 0 });
          q.to({ sy: 1 }, 200).wait(N_JG * PH - 600)
            .to(face('determined', lookAt(x2, cX(empt[0].c), cY(empt[0].r))), 200).wait(Math.max(0, jEnd - q.t - 200));
          // three releases, at the phase each stub would next be thrown
          const tos = [];
          for (let i = 0; i < 3; i++) {
            const rel = j0 + (N_JG + i / 3) * PH, hand = (N_JG + i) % 2 ? O.n : I.n, e = empt[i];
            tos.push(rel);
            if (i < 2) { fly(jb[i], rel, 520, () => b.tip(hand, -6), { x: cX(e.c), y: cY(e.r) }, { lift: 26 * k, r1: I.s * 360, s1: 0.5 }); fill(t, rel + 520, e); jolt(t, rel + 520, I.s * 1.6 * k, 0.95); }
          }
          // the third: off the rack top, up, off the head, in
          const e2 = empt[2], r2 = tos[2], bx = cX(e2.c) + I.s * 4 * k, bo = r2 + 460, hd = bo + 420, inn = hd + 400;
          fly(jb[2], r2, 460, () => b.tip(I.n, -6), { x: bx, y: top - 2 * k }, { lift: 22 * k, r1: I.s * 300 });
          fly(jb[2], bo, 420, { x: bx, y: top - 2 * k }, () => b.at(48, 6), { lift: 26 * k, r0: I.s * 300, r1: -I.s * 120 });
          fly(jb[2], hd, 400, () => b.at(48, 6), { x: cX(e2.c), y: cY(e2.r) }, { lift: 22 * k, r0: -I.s * 120, r1: I.s * 260, s1: 0.5 });
          t.call(bo, () => { sparks(bx, top, 5, C.line, true); puffs(bx, top - 1 * k, 2, 0); });
          jolt(t, bo, 0, 0.94);
          fill(t, inn, e2); jolt(t, inn, I.s * 2 * k, 0.93);
          q.at(Math.max(q.t, tos[0])).to(Object.assign({ [A]: I.s * 40, [AO]: O.s * 30 }, face('curious', lookAt(x2, cX(empt[0].c), cY(empt[0].r)))), 240, E.settle)
            .to(face('happy', lookAt(x2, cX(empt[1].c), cY(empt[1].r))), 200).at(bo - 60)
            .to(Object.assign({ ex: 1, sy: 1.08, y: home.y - 2 * k }, POSE.up, face('startled', lookAt(x2, bx, top - 20 * k))), 140, E.out)
            .to(Object.assign({ x: x2 + I.s * 0.1 * u, sy: 0.9, sx: 1.06, y: home.y + 2 * k, [A]: I.s * 40, [AO]: O.s * 40, ex: 0 }, face('determined', { lx: I.s * 0.8, ly: -1.4 })), 140, E.antic)
            .to({ sy: 1.14, sx: 0.92, y: home.y - 8 * k, rot: I.s * 9, lean: I.s * 4 }, Math.max(60, hd - q.t), E.out);
          q.to(Object.assign({ sy: 0.86, sx: 1.1, rot: I.s * 4 }, face('wince', g)), 70, E.out)
            .to({ sy: 1, sx: 1, y: home.y, rot: 0, lean: 0 }, 300, E.drop)
            .to(face('curious', lookAt(x2, cX(e2.c), cY(e2.r))), 160).at(Math.max(q.t, inn))
            .to(Object.assign({ [AO]: O.s * -6, [RO]: -2, blush: 1, sweat: 1 }, face('sheepish', g)), 280, E.back)
            .to({ [AO]: O.s * 4 }, 140, E.io).to({ [AO]: O.s * -6 }, 140, E.io).wait(200)
            .to(Object.assign({ [AO]: O.s * 30, [A]: I.s * 30, sweat: 0, sy: 1.06 }, face('proud', g)), 260, E.back)
            .to(Object.assign({ sy: 1, blush: 0 }, face('proud', g)), 200, E.settle).wait(500);
          empt.forEach((e) => unfill(t, q.t - 200, e));
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'stuck', fn(t) { // a stub stuck in its cubby: tug, tug, lean right back, POP; everybody wobbles; it flips into the hand
          fl = [];
          const s = cell(1, nearC), X = cX(s.c), Y = cY(s.r), x2 = S.reach(B, X - I.s * 0.64 * u), ms = S.walkMs(B, x2 - home.x);
          const a0 = aim(x2, X, Y), q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('curious', lookAt(x2, X, Y))), ms, E.move)
            .to(Object.assign({ [A]: a0, [R]: 7, lean: I.s * 3 }, face('determined', lookAt(x2, X, Y))), 280, E.move);
          const tugs = [0.03, 0.06, 0.1], pull = [];
          tugs.forEach((d, i) => {
            q.to(Object.assign({ x: x2 - I.s * d * u, lean: -I.s * (3 + i * 3), [R]: 7 + (i + 1) * 2, sy: 1 + 0.03 * (i + 1), sx: 1 - 0.02 * (i + 1) }, face(i === 2 ? 'wince' : 'determined', lookAt(x2, X, Y))), 200 + i * 60, E.antic);
            pull.push(q.t);
            q.to({ x: x2 - I.s * d * u * 0.4, lean: -I.s * 1, sy: 1, sx: 1, [R]: 7 }, 200, E.settle).wait(i === 1 ? 260 : 120);
          });
          q.to(Object.assign({ x: x2 - I.s * 0.16 * u, lean: -I.s * 12, rot: -I.s * 6, [R]: 14, sy: 1.12, sx: 0.92, [AO]: O.s * 60, sweat: 1 }, face('wince', lookAt(x2, X, Y))), 520, E.heavy);
          const pop = q.t;
          q.to(Object.assign({ x: x2 - I.s * 0.3 * u, rot: -I.s * 14, lean: -I.s * 6, sy: 0.84, sx: 1.12, y: home.y + 2 * k, [A]: I.s * 10, [R]: 0, ex: 1 }, face('startled', lookAt(x2, X, top - 20 * k))), 160, E.out)
            .to({ rot: I.s * 5, sy: 1.06, sx: 0.96, y: home.y }, 240, E.back).to({ rot: 0, sy: 1, sx: 1 }, 260, E.settle);
          const catchT = pop + 620;
          q.at(Math.max(q.t, catchT)).set({ [H]: 1 }).to(Object.assign({ ex: 0, [A]: I.s * 24, sweat: 0, sy: 1.06 }, face('aha', g)), 220, E.back)
            .to(Object.assign({ sy: 1, [AO]: O.s * 18 }, face('proud', g)), 260, E.settle);
          for (let i = 0; i < 2; i++) q.to({ [A]: I.s * 14, rot: I.s * 3 }, 120, E.io).to({ [A]: I.s * 28, rot: -I.s * 2 }, 120, E.io);
          q.to({ rot: 0 }, 160).wait(500).to({ [A]: I.s * 118, [R]: -4 }, 220, E.in).set({ [H]: 0 });
          b.hold(I.n, P.held.stub);
          // the stub creeps with each tug, then is gone; the rack leans after it, then twangs back and everything rattles
          pull.forEach((pt, i) => { t.seq(st[s.i], pt - 200 - i * 60).to({ x: X - I.s * (i + 1) * 0.8 * k, r: -I.s * (i + 1) * 4 }, 200 + i * 60, E.antic).to({ x: X - I.s * (i + 1) * 0.3 * k, r: 0 }, 200, E.settle); t.seq(rj, pt - 160).to({ jx: -I.s * (i + 1) * 0.6 * k }, 160, E.antic).to({ jx: 0 }, 200, E.settle); });
          t.seq(st[s.i], pop - 520).to({ x: X - I.s * 3.4 * k, r: -I.s * 10, sx: 0.8 }, 520, E.heavy).set({ o: 0 }).at(q.t - 300).set({ x: X, r: 0, sx: 1 }).to({ o: 1 }, 300);
          t.seq(rj, pop - 520).to({ jx: -I.s * 3 * k, q: 1.04 }, 520, E.heavy).to({ jx: I.s * 2.4 * k, q: 0.9 }, 90, E.out).to({ jx: -I.s * 1.2 * k, q: 1.04 }, 140, E.io).to({ jx: 0, q: 1 }, 380, E.settle);
          hopAll(t, pop + 40, 2.6 * k, true);
          fly(jb[0], pop, 620, { x: X, y: Y }, () => b.tip(I.n, -6), { lift: 30 * k, r1: -I.s * 540 });
          t.call(pop, () => { puffs(X, Y, 4, -I.s, 0.35); sparks(X, Y, 8, C.gold); });
          t.call(catchT, () => sparks(b.tip(I.n, -6).x, b.tip(I.n, -6).y, 6, C.gold, true));
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'sneeze', fn(t) { // dusting the rows; one puff too many; ah... ah... ACHOO: every stub jumps; a blush
          fl = [];
          const x2 = S.reach(B, cx - I.s * 0.95 * u), ms = S.walkMs(B, x2 - home.x);
          b.hold(I.n, P.held.rag);
          const q = t.seq(b, 0).to(Object.assign({ x: x2 }, face('determined', lookAt(x2, cx, top))), ms, E.move);
          dip(q, A, H, true, 200);
          for (let r = 0; r < ROWS; r++) {
            const a1 = aim(x2, cX(farC), cY(r)), a2 = aim(x2, cX(nearC), cY(r));
            q.to(Object.assign({ [A]: a1, [R]: 6, rot: I.s * 2 }, face('determined', lookAt(x2, cX(farC), cY(r)))), 220, E.io)
              .to(Object.assign({ [A]: a2, [R]: 2, rot: -I.s * 2 }, face('determined', lookAt(x2, cX(nearC), cY(r)))), 220, E.io);
            t.call(q.t - 120, () => { const p = b.tip(I.n, -4); puffs(p.x, p.y, 3, -I.s, 0.32); });
          }
          q.to(Object.assign({ rot: 0, [A]: I.s * 50 }, face('curious', g)), 200, E.settle);
          const tickle = q.t;
          q.wait(260).to(Object.assign({ sy: 1.06, sx: 0.96, rot: -I.s * 4, lean: -I.s * 3, y: home.y - 2 * k }, face('wince', { lx: 0, ly: -1.4 })), 420, E.io).wait(120)
            .to({ sy: 1.04, rot: -I.s * 2 }, 160, E.io)
            .to(Object.assign({ sy: 1.16, sx: 0.91, rot: -I.s * 9, lean: -I.s * 6, y: home.y - 5 * k, [AO]: O.s * 34 }, face('wince', { lx: 0, ly: -1.6 })), 520, E.antic).wait(160)
            .to(Object.assign({ sy: 0.78, sx: 1.16, rot: I.s * 10, lean: I.s * 9, y: home.y + 3 * k, [A]: I.s * 70, [AO]: O.s * 70, ex: 1 }, face('startled', { lx: I.s * 1, ly: 0.4 })), 90, E.in);
          const ach = q.t;
          q.wait(120).to(Object.assign({ sy: 1.05, sx: 0.97, rot: -I.s * 2, lean: 0, y: home.y, ex: 0 }, face('flat', g)), 300, E.back)
            .to({ sy: 1, sx: 1, rot: 0 }, 260, E.settle)
            .to(Object.assign({ blush: 1, [AO]: O.s * -4, [RO]: -3 }, face('sheepish', g)), 260, E.back)
            .to({ [AO]: O.s * 6 }, 120, E.io).to({ [AO]: O.s * -4 }, 120, E.io).to({ [AO]: O.s * 6 }, 120, E.io).wait(500)
            .to({ blush: 0, [AO]: O.s * 18, [RO]: 0 }, 260).to({ [A]: I.s * 118, [R]: -4 }, 220, E.in).set({ [H]: 0 });
          t.call(tickle, () => puffs(b.at(48, 46).x, b.at(48, 46).y, 2, 0, 0.3));
          t.call(ach, () => { const p = b.at(48, 46); for (let i = 0; i < 7; i++) fx.emit({ k: 'puff', x: p.x + I.s * 4 * k, y: p.y + (i - 3) * 1.5 * k, sz: 2.6 * k, c: C.line, a: 0.34, life: 620, grow: 2, vx: I.s * (0.08 + (i % 3) * 0.03) * Math.sqrt(k), vy: (i - 3) * 0.012 * Math.sqrt(k), drag: 0.003 }); });
          jolt(t, ach + 60, I.s * 3 * k, 0.88);
          hopAll(t, ach + 60, 4 * k, true);
          cells.forEach((c) => flash(t, ach + 60 + c.dn * 40, c.i, 120));
          back(q, ms);
          return q.t + tail;
        } },
        { name: 'glow', fn(t) { // the lights run a welcome wave; the Buddy conducts it; a flash of all of them, arms wide
          fl = [];
          const beats = idle ? 4 : 6, bt = idle ? 520 : 440;
          const q = t.seq(b, 0).to(Object.assign({ [A]: I.s * 40, [AO]: O.s * 40, [R]: 2, [RO]: 2 }, face('happy', lookAt(home.x, cx, top + 10 * k))), 300, E.back);
          const c0 = q.t;
          for (let i = 0; i < beats; i++) {
            const up = i % 2 === 0;
            q.to({ [A]: I.s * (up ? 22 : 56), [AO]: O.s * (up ? 56 : 22), sy: sq(up ? 1.06 : 0.96), sx: sq(up ? 0.96 : 1.03), rot: (up ? I.s : O.s) * 3 * amp, y: home.y - (up ? 2 * k * amp : 0) }, bt * 0.55, E.out)
              .to({ sy: 1, sx: 1 }, bt * 0.45, E.io);
          }
          t.seq(lc, c0).to({ wi: 1 }, 300).to({ wv: beats / 2 }, beats * bt, E.lin);
          const fin = q.t;
          q.to(Object.assign({ sy: sq(0.88), sx: sq(1.06), rot: 0, [A]: I.s * 50, [AO]: O.s * 50 }, face('determined', g)), 140, E.antic)
            .to(Object.assign({ sy: sq(1.12), sx: sq(0.93), y: home.y - 5 * k * amp, ex: 1 }, POSE.up, face('aha', g)), 160, E.out)
            .to(Object.assign({ sy: 1, sx: 1, y: home.y, ex: 0 }, face('happy', g)), 320, E.settle).wait(idle ? 900 : 600);
          t.seq(lc, fin).to({ wi: 0 }, 140);
          cells.forEach((c) => t.seq(lc, fin + 140 + c.dn * 50).set({ ['f' + c.i]: 1 }).wait(260).to({ ['f' + c.i]: 0 }, 600));
          jolt(t, fin + 140, 0, sq(0.95));
          if (!idle) t.call(fin + 160, () => S.confetti(ctx, fx, cx, top - 2 * k, 14, 0));
          else t.call(fin + 160, () => sparks(cx, top, 6, C.gold, true));
          back(q, 420);
          return q.t + tail;
        } },
      ];
      const play = idle ? pool.filter((q) => CALM.includes(q.name)) : pool;
      const extra = idle ? pool.filter((q) => !CALM.includes(q.name)) : [];
      let ringAt = -1;
      const jpos = (i, ph, ta, tb) => { const rel = ph + (2 * i) / 3, z = ((rel % 2) + 2) % 2, p = z < 1 ? z : z - 1, from = z < 1 ? ta : tb, to = z < 1 ? tb : ta; return { x: lerp(from.x, to.x, p), y: lerp(from.y, to.y, p) - 30 * k * 4 * p * (1 - p), r: rel * 200 }; };
      return {
        pool: play, extra,
        frame(t, dt, e) {
          B.sink();
          const ceil = B.ceil + 9.2 * k, hdOf = (p) => (p === fp ? 19 : p === tg ? 11.8 : 9.2) * k; // half-diagonals: a spun prop stays clear of the ui keep
          // the juggle: hands bob in turn, stubs ride parabolas between the live hands until each is released
          for (const p of FLY) p.p.o = 0;
          if (jg.p.on > 0.5 && e >= 0) {
            const ph = jg.p.ph;
            b.p[A] += I.s * 9 * (0.5 + 0.5 * Math.cos(2 * Math.PI * ph * 1.5));
            b.p[AO] += O.s * 9 * (0.5 + 0.5 * Math.cos(2 * Math.PI * (ph * 1.5 - 0.5)));
            const ta = b.tip(I.n, -6), tb = b.tip(O.n, -6);
            for (let i = 0; i < 3; i++) {
              if (ph >= N_JG + i / 3) continue;
              const p = ph < i / 3 ? (i === 1 ? tb : ta) : jpos(i, ph, ta, tb);
              Object.assign(jb[i].p, { x: p.x, y: Math.max(ceil, p.y), r: p.r || 0, o: 1, s: 1 });
            }
          }
          if (e >= 0) for (const f of fl) {
            if (e < f.t0 || e > f.t0 + f.d + 30) continue;
            const z = Math.min(1, (e - f.t0) / f.d), ez = f.ease ? f.ease(z) : z;
            if (!f.fp) f.fp = typeof f.from === 'function' ? f.from() : f.from;
            const tp = typeof f.to === 'function' ? f.to() : f.to;
            Object.assign(f.p.p, { x: lerp(f.fp.x, tp.x, ez), y: Math.max(B.ceil + hdOf(f.p) * Math.max(f.s0, f.s1), lerp(f.fp.y, tp.y, ez) - f.lift * 4 * z * (1 - z)), r: lerp(f.r0, f.r1, z), s: lerp(f.s0, f.s1, z), o: z >= 1 ? 0 : 1 });
          }
          // the rack's jolt carries its lights and stubs; stubs squash towards the counter with it
          const j = rj.p;
          for (const p of [rk, lt]) { p.p.x += j.jx; p.p.y += j.jy; p.p.sy = (p.p.sy == null ? 1 : p.p.sy) * j.q; }
          for (const p of st) { p.p.x += j.jx; p.p.y = line + (p.p.y - line) * j.q + j.jy; }
          // the lights: a search head, a welcome wave, flashes, and now and then one cubby glints
          const lp = lc.p, gn = Math.floor((t + 600) / 5300), gph = ((t + 600) % 5300) / 5300, gi = (gn * 5 + 3) % cells.length;
          for (const c of cells) {
            let v = lp['f' + c.i];
            if (lp.si > 0.01) v = Math.max(v, lp.si * Math.max(0, 1 - Math.abs(lp.srch - c.ord) * 0.85));
            if (lp.wi > 0.01) v = Math.max(v, lp.wi * (0.5 + 0.5 * Math.sin(2 * Math.PI * (lp.wv - c.dn * 0.22))) ** 2);
            if (c.i === gi && gph < 0.12) v = Math.max(v, 0.5 * Math.sin((gph / 0.12) * Math.PI));
            lamp(c.i, v * 0.75 * rk.p.o);
          }
          // scan waves on the held pass
          const w = sc.p.w;
          if (w > 0.02 && b.p[HO] > 0.5) {
            const p = b.tip(O.n, 15);
            wv.p.x = cl(p.x + O.s * 13 * k, 17 * k); wv.p.y = Math.max(B.ceil + 11 * k, p.y); wv.p.sx = O.s; wv.p.o = 1;
            for (let i = 0; i < 3; i++) { const ph = (((t / 560 - i * 0.2) % 1) + 1) % 1; arcs(i, w * (0.2 + 0.8 * Math.max(0, 1 - Math.abs(ph - 0.35) * 3))); }
            const n = Math.floor(t / 560);
            if (n !== ringAt) { ringAt = n; fx.emit({ k: 'ring', x: wv.p.x + O.s * 6 * k, y: p.y, sz: 5 * k, c: C.acc, a: 0.55 * w, life: 560, grow: 1.8, fout: 400 }); }
          } else wv.p.o = 0;
        },
      };
    },
  });
})(ErrorStage);
