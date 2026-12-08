/* Lobby help: "Staff are on the way". The guest is waiting for a person and is not sure anyone is coming. Buddy calls it in,
 * shows the help getting closer and fills the wait. Acts (a long loop, opening order first, then shuffled with no repeat):
 * radio (call, a reply), journey (the STAFF tag hops a track toward the pin, never quite arrives), steps (footprints come
 * closer), flag (waves a pennant; the tag pops up far off), juggle (three tickets, two dropped, one flicked), fetch (dash,
 * rummage under the counter, ring the hand bell), radio2 (no answer, shake, try again), steps2 (slow, a stall, then fast),
 * hum (sways, notes, a bow). Everything stays in the lane on the inner side of the counter; the verdict and words are never touched. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const REST = S.REACT + 900;
  const OPEN = ['radio', 'journey', 'steps', 'flag', 'juggle', 'fetch', 'radio2', 'steps2', 'hum'];
  const CALM = ['radio', 'journey', 'steps', 'hum']; // idle plays these, smaller, with a longer breath after
  const N = 7; // dots on the journey track; the goal pin sits one step past the last

  S.scene('screen-lb-help', {
    rest: REST, still: { t: REST + 20, gag: 'poster', u: 640 }, gap: [400, 900],
    build(ctx) {
      const R = S.reactScene(ctx, { surface: 'lb', flourish: { welcome: [], goodbye: [] } });
      const B = R.B, { b, face, set } = B, L = B.L, g = B.guest, tl = ctx.tl, C = ctx.C;
      let { k, u, home, line, ceil } = B;
      const k0 = k, line0 = line, home0 = home;
      // ---- big stage: when the screen hands over everything below its words (a 'words' keep), Buddy grows into that room
      // about 600 ms after the verdict has painted and plays the acts there. The next cue's blend brings it back to the seat.
      const SF = 16, wk = (L.keeps || []).find((q) => q.kind === 'words'), ak = (L.keeps || []).find((q) => q.kind === 'actions'), FL = ak ? ak.y : L.H - SF; // FL: the floor (the help card's Cancel row + 24 px is a keep)
      let Z = 1, tall = false, uT = 0;
      const top = wk ? wk.y + wk.h + 4 : 0;
      // on a tall band the act floats clear of the floor, so only keeps that reach into the band's rows narrow it
      const hotT = (L.keeps || []).reduce((m, q) => (q.kind !== 'words' && q.kind !== 'actions' && q.y < FL && q.y + q.h > top && q.x < L.W / 2 ? Math.max(m, q.x + q.w) : m), SF);
      if (wk && ctx.opt.stage !== 'seat' && !ctx.opt.reduced) {
        const yF = FL - 2;
        const hot = (L.keeps || []).reduce((m, q) => (q.kind !== 'words' && q.kind !== 'actions' && q.y + q.h > yF - 40 * k && q.x < L.W / 2 ? Math.max(m, q.x + q.w) : m), SF);
        // height: the stretched, jumping Buddy (about 0.9 u above the feet) fits under the words; width: Buddy, its margins and a lane of 1.2 u.
        const Zh = (yF - top) / (0.92 * u + 6 * k), Zw = (L.W - SF - hot) / (72 * k + 1.2 * u);
        Z = Math.min(3.4, Zh, Zw);
        // a tall band (portrait): width binds long before height. Buddy takes about a third of the band's height, the lane gives
        // up to a quarter of its length for it, and the act is lifted off the floor to sit just below the band's middle.
        if (Zh > 1.5 * Zw) {
          const w = L.W - SF - hotT, zt = Math.min(3.4, Zh, Math.max(w / (72 * k + 1.2 * u), (0.31 * (FL - top)) / (72 * k)));
          const lam = Math.max(0.9, Math.min(1.2, (w / zt - 72 * k) / u));
          Z = Math.min(zt, w / (72 * k + lam * u)); tall = true;
        }
        if (Z < 1.3) Z = 1;
      }
      const big = Z > 1;
      if (big) {
        const kb = k * Z, F = FL - top;
        // feet lifted a little: a tilted big Buddy keeps off the bottom safe area. Tall: the stretched, jumping Buddy
        // (about 0.92 u above the feet) is centred in the band, a little low; the hum's notes rise into the room above.
        const yF = tall ? Math.min(FL - 2 - 6 * kb, top + (F + 0.92 * u * Z) / 2 + 0.03 * F) : FL - 2 - 6 * kb;
        const hot = tall ? hotT : (L.keeps || []).reduce((m, q) => (q.kind !== 'words' && q.kind !== 'actions' && q.y + q.h > yF - 40 * kb && q.x < L.W / 2 ? Math.max(m, q.x + q.w) : m), SF);
        const hx = Math.max(hot + 44 * kb, Math.min(L.W - SF - 50 * kb, home.x));
        k = kb; u = u * Z; line = yF - 9 * kb; ceil = top + 2 * kb;
        if (tall) uT = u;
        home = Object.assign({}, home0, { x: hx, y: yF, s: Z });
      }
      let I = S.inner(L), O = S.outer(L);
      { const mid = L.band.x + L.band.w / 2; if (Math.abs(mid - home.x) > 8 * k && Math.sign(mid - home.x) !== I.s) { const x = I; I = O; O = x; } } // the lane runs toward the middle
      const A = 'a' + I.n, Rr = 'r' + I.n, H = 'h' + I.n, AO = 'a' + O.n, RO = 'r' + O.n, HO = 'h' + O.n;
      const idle = ctx.opt.level === 'idle', amp = idle ? 0.6 : 1.45, ar = idle ? 0.6 : 1, tail = idle ? 2500 : 0;
      const sq = (v) => 1 + (v - 1) * amp;
      let cnt = set && set.counter;

      // ---- the lane: from beside Buddy toward the middle, stopping short of the band's end or any keep-out in its rows
      const pad = 22 * k, bx0 = L.band.x, bx1 = L.band.x + L.band.w;
      let lim = I.s < 0 ? bx0 + pad : bx1 - pad;
      for (const kp of L.keeps || []) {
        if (kp.y >= line + 4 * k || kp.y + kp.h <= ceil) continue;
        if (I.s < 0 && kp.x + kp.w <= home.x) lim = Math.max(lim, kp.x + kp.w + pad);
        if (I.s > 0 && kp.x >= home.x) lim = Math.min(lim, kp.x - pad);
      }
      if (big) u = Math.min(u, Math.abs(lim - home.x) / 1.2); // the acts' offsets are in u: keep them inside the lane
      const uv = uT || u; // heights on the body (waves, juggling, notes, dash lines) keep Buddy's own scale when a tall band shortens the lane
      const BB = big ? Object.assign({}, B, { k, u, home }) : B;
      const reach = (x) => { const e = home.x + I.s * Math.max(0, Math.abs(lim - home.x) - (big ? 62 : 14) * k); return I.s > 0 ? Math.max(home.x, Math.min(e, x)) : Math.min(home.x, Math.max(e, x)); };
      const far = home.x + I.s * Math.min(Math.abs(lim - home.x), 4 * u);
      const near = home.x + I.s * (big ? 58 * k : 0.62 * u); // the goal pin
      const lx = (f) => far + (near - far) * f; // 0: the far end, 1: the pin
      const ty = line - 2.6 * k; // the track on the counter's top
      const yw = home.y - 0.4 * uv; // radio waves fly at chest height
      const hand = (ang, r, d) => { const Ln = 55 + (r || 0) + (d || 0), a = (ang * Math.PI) / 180; return { x: home.x + Ln * Math.sin(a) * k, y: home.y - (8 + Ln * Math.cos(a)) * k }; };

      // ---- props, all hidden until an act shows them
      let fx;
      if (big) { fx = ctx.fx(10, 90); fx.c.style.clipPath = `inset(${Math.round(ceil - 2 * k)}px ${SF}px ${Math.max(SF, Math.round(L.H - FL))}px ${SF}px)`; } else fx = S.bandFx(ctx, 10, 90);
      const grw = S.ctl(ctx, { v: 0 });
      if (big) {
        // the big counter: from the lane's far end to just past Buddy; the seat counter steps aside while it rises
        const cx0 = Math.min(home.x - 44 * k, home.x + I.s * (Math.abs(lim - home.x) - 4 * k)), cx1 = Math.max(home.x + 44 * k, home.x + I.s * (Math.abs(lim - home.x) - 4 * k));
        const x0 = Math.max(SF + 2, cx0), x1 = Math.min(L.W - SF - 2, cx1);
        const bc = ctx.add(P.counter(x1 - x0, k), { x: x0, y: line, z: 8, o: 0 });
        const G0 = Math.max(600, +ctx.opt.grow || 0), GD = 560; // the host's grow time waits for the screen's handoff
        if (cnt) tl.seq(cnt, G0).to({ o: 0 }, 260, E.io);
        tl.seq(bc, G0 + 160).to({ o: 1 }, 320, E.io);
        tl.seq(grw, G0).to({ v: 1 }, GD, E.move);
        tl.seq(b, G0).to(Object.assign({}, POSE.tuck, face('hopeful', g), { sy: 0.88, sx: 1.08, y: home0.y + 2 * k0 }), 140, E.out)
          .to(Object.assign({}, POSE.perk, face('happy', g), { x: home.x, y: home.y, s: Z * 1.07, sy: 1.06, sx: 0.96 }), GD - 140, E.move)
          .to({ s: Z, sy: 0.92, sx: 1.05 }, 120, E.out).to({ sy: 1, sx: 1 }, 260, E.settle);
        cnt = bc;
        // what hides the lower body follows the counter as it grows
        B.sink = () => { const ln = line0 + (line - line0) * grw.p.v, d = b.p.y - ln, c = d > 0 ? d / (k0 * b.p.s) : 0; b.p.clip = c > 0.05 ? c : 0; };
      }
      const kp = big ? k * Math.min(1, Math.abs(lim - home.x) / (220 * k)) : k; // lane props keep to the lane's length (portrait lanes are short)
      const dots = [], lits = [];
      for (let i = 0; i < N; i++) {
        dots.push(ctx.add(P.disc(kp, 2.2, 'xl'), { x: lx(i / N), y: ty, z: 9, o: 0 }));
        lits.push(ctx.add(P.disc(kp, 2.8, 'xa'), { x: lx(i / N), y: ty, z: 9, o: 0 }));
      }
      const goal = ctx.add(P.goal(kp * 1.15), { x: near, y: line, z: 9, o: 0 });
      const tag = ctx.add(P.staffTag(kp * 1.2), { x: far, y: line, z: 9, o: 0 });
      const prints = []; for (let i = 0; i < 6; i++) prints.push(ctx.add(P.print(kp * 1.7, 'xa'), { x: far, y: ty, z: 9, o: 0 }));
      const waves = []; for (let i = 0; i < 6; i++) waves.push(ctx.add(P.waves(kp), { x: far, y: yw, z: 9, o: 0 }));
      const bub = {}; for (const n of ['dots', 'check', 'clock']) bub[n] = ctx.add(P.bubble(kp * 1.35, n), { x: far, y: line - 9 * k, z: 9, o: 0, pose: { sx: -I.s } });
      const tix = []; for (let i = 0; i < 3; i++) tix.push(ctx.add(P.ticket(k * 0.5, ['c3', 'c1', 'c3'][i]), { x: home.x, y: home.y, z: 7, o: 0 }));
      const odd = ctx.add(P.ticket(k * 0.62, 'c1'), { x: home.x, y: line, z: 7, o: 0 });
      const notes = []; for (let i = 0; i < 3; i++) notes.push(ctx.add(P.note(k * 1.3, i === 1 ? 'xa' : 'fk'), { x: home.x, y: home.y, z: 9, o: 0 }));
      const dashes = []; for (let i = 0; i < 3; i++) dashes.push(ctx.add(P.dashLine(k, 22 - i * 5), { x: home.x, y: home.y, z: 9, o: 0 }));
      const jug = S.ctl(ctx, { v: 0, w: 0 }), dsh = S.ctl(ctx, { w: 0, d: 1 });

      // ---- shared moves
      const base = Object.assign({}, home, POSE.neutral, face('happy', g), { [H]: 0, [HO]: 0, ex: 0, ask: 0, sweat: 0, blush: 0 });
      const pz = (f, gz, ...o) => Object.assign({}, ...o, face(f, gz || g));
      const at = (x, y, a) => S.lookFrom(BB, home.x, x, y, a == null ? 1.6 : a);
      const dip = (q, a, h, d) => q.to({ [a]: (a === A ? I.s : O.s) * 118, [a.replace('a', 'r')]: -4 }, d || 200, E.antic).set({ [h]: 1 });
      const stow = (q, a, h) => q.to({ [a]: (a === A ? I.s : O.s) * 118, [a.replace('a', 'r')]: -4 }, 200, E.in).set({ [h]: 0 });
      const back = (q, d) => q.to(base, d || 420, E.move);
      const jump = (q, lift, f, gz, o) => q.to(pz(f, gz, o, { sy: sq(0.86), sx: sq(1.08), y: home.y + 2 * k * amp }), 110, E.out)
        .arc(pz(f, gz, o, { y: home.y, sy: sq(1.12), sx: sq(0.92) }), 380, lift * k * amp)
        .to({ sy: sq(0.9), sx: sq(1.07) }, 70, E.out).to({ sy: 1, sx: 1 }, 240, E.settle);
      const nod = (q, n) => { for (let i = 0; i < (n || 2); i++) q.to({ sy: 0.95, y: home.y + 1 * k }, 140, E.io).to({ sy: 1, y: home.y }, 170, E.settle); return q; };
      const thump = (t, t0, amt) => { if (cnt) t.seq(cnt, t0).to({ sy: 1 - amt }, 60, E.out).to({ sy: 1 }, 280, E.settle); };
      const rings = (x, y, n, c) => { for (let i = 0; i < n; i++) fx.emit({ k: 'ring', x, y, sz: (4 + i * 2.5) * k, c: c || C.gold, life: 540, grow: 2, a: 0.8, fout: 380 }); };
      const sparks = (x, y, n, c, up) => { for (let i = 0; i < n; i++) { const a = (up ? -Math.PI / 2 : 0) + ((i / n) - 0.5) * (up ? 2.4 : 6.283), v = (0.09 + (i % 3) * 0.02) * Math.sqrt(k); fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, sz: 1.2 * k, c: c || C.gold, life: 320, fout: 220, drag: 0.004 }); } };
      const puffs = (x, y, n, dir) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + (i - (n - 1) / 2) * 3 * k, y, sz: 2.2 * k, c: C.line, a: 0.3, life: 460, grow: 1.5, vx: ((i - (n - 1) / 2) * 0.02 + (dir || 0) * 0.04) * Math.sqrt(k), vy: -0.03 * Math.sqrt(k) }); };
      let wi = 0, carry = null;
      // a radio wave: three arcs that fly along the lane, swelling, then fade
      const wave = (t, t0, x0, x1, dir, c) => {
        const w = waves[wi++ % waves.length];
        t.seq(w, t0).set({ o: 0, x: x0, y: yw, s: 0.55, sx: dir }).to({ o: 0.95 }, 90).par({ x: x1, s: 1.25 }, 780, E.lin).wait(520).to({ o: 0 }, 260);
        if (c) t.call(t0 + 820, () => rings(x1, yw, 1, c));
      };
      // a bubble pops at the far end, breathes while it holds, and shrinks away
      const pop = (t, el, t0, hold) => {
        const s = t.seq(el, t0).set({ o: 1, s: 0.2, x: far, y: line - 9 * k, r: -I.s * 10 }).to({ s: 1.14, r: I.s * 3 }, 200, E.back).to({ s: 1, r: 0 }, 220, E.settle);
        for (let i = 0; i < Math.floor(hold / 520); i++) s.to({ s: 1.05, y: line - 10.5 * k }, 260, E.io).to({ s: 1, y: line - 9 * k }, 260, E.io);
        s.to({ s: 0.3, o: 0 }, 200, E.in);
      };
      const fade = (t, t0, els, d) => els.forEach((e, i) => t.seq(e, t0 + i * 30).to({ o: 0 }, d || 280, E.io));

      // ---- the story's opening beat, right after the desk cue: gather, a hopeful stretch, settle into the smile
      if (!big) tl.seq(b, S.REACT).to(pz('determined', g, POSE.tuck, { sy: 0.88, sx: 1.08, y: home.y + 3 * k }), 170, E.out)
        .to(pz('hopeful', g, POSE.perk, { sy: 1.08, sx: 0.95, y: home.y - 3 * k }), 230, E.back)
        .to(base, 380, E.settle);

      // RADIO: walkie at the ear, three squashed calls send waves down the lane. Lively: dots, then the reply comes back, a check, an aha jump.
      // radio2: no answer; it shakes the walkie, sweats, tries harder; the reply is a clock (on the way, a moment). Relief.
      const radio = (t, fail) => {
        b.hold(O.n, P.held.radioA);
        const out0 = home.x + I.s * 0.42 * u, back1 = home.x + I.s * 0.5 * u;
        const q = t.seq(b, 0).to(pz('curious', at(far, ty - 10 * k)), 220, E.io);
        dip(q, AO, HO, 200);
        q.to(pz('determined', at(far, yw), { [AO]: O.s * 24, [RO]: -9, lean: O.s * 2 * amp, sy: sq(1.05) }), 300, E.back).to({ sy: 1 }, 160, E.settle);
        const talk = (n, big) => { for (let i = 0; i < n; i++) { q.to({ sy: sq(big ? 0.86 : 0.9), sx: sq(big ? 1.09 : 1.06), y: home.y + (big ? 2.5 : 1.5) * k * amp, [RO]: -12 }, 90, E.out); wave(t, q.t, out0, far, I.s); q.to({ sy: 1, sx: 1, y: home.y, [RO]: -9 }, 180, E.settle).wait(70); } };
        talk(fail ? 2 : 3);
        // listen: lean toward the lane, the free card points down it
        q.to(pz('curious', at(far, line - 18 * k), { lean: I.s * 5 * amp, [A]: I.s * 66, [Rr]: 2, rot: I.s * 2 * ar }), 300, E.back);
        if (fail) {
          q.wait(300).to(pz('squint', at(far, line - 14 * k), { ask: 1, rot: I.s * 5 * ar, lean: I.s * 7 * amp }), 260, E.io).wait(520)
            .to(pz('worried', at(far, line - 14 * k), { ask: 0, sweat: 1, rot: 0, lean: 0, [A]: I.s * 30, [AO]: O.s * 44, [RO]: -6 }), 220, E.back);
          // shake the walkie
          for (let i = 0; i < (idle ? 3 : 6); i++) {
            q.to({ [AO]: O.s * 58, rot: O.s * 3 * ar, sx: 1.03 }, 70, E.io).to({ [AO]: O.s * 32, rot: -O.s * 3 * ar, sx: 0.97 }, 70, E.io);
            if (i % 2) t.call(q.t, () => { const p = b.tip(O.n, -14); puffs(p.x, p.y, 2, O.s); });
          }
          q.to(pz('determined', at(far, yw), { [AO]: O.s * 24, [RO]: -9, rot: 0, sx: 1, lean: I.s * 2 * amp }), 220, E.back).wait(80);
          talk(3, true);
          q.to(pz('pleading', at(far, line - 18 * k), { lean: I.s * 6 * amp, [A]: I.s * 66, [Rr]: 2, rot: I.s * 2 * ar }), 300, E.back);
        } else {
          pop(t, bub.dots, q.t - 120, 1000);
        }
        q.to({ rot: I.s * 4 * ar }, 280, E.io).to({ rot: 0 }, 280, E.io).to({ rot: I.s * 3 * ar }, 280, E.io);
        const rep = q.t;
        for (let i = 0; i < 3; i++) wave(t, rep + i * 180, far, back1, -I.s, i === 2 ? C.acc : null);
        pop(t, fail ? bub.clock : bub.check, rep + 120, idle ? 1600 : 2600);
        t.call(rep + 240, () => sparks(far + (-I.s) * 12 * k, line - 22 * k, 7, C.gold, true));
        q.wait(820).to({ rot: 0 }, 1);
        if (fail) { // relief: a big breath out, then a hop
          q.to(pz('happy', at(far, line - 14 * k), { sweat: 0, sy: sq(0.88), sx: sq(1.07), lean: 0, y: home.y + 2 * k * amp }), 260, E.out).to({ sy: 1, sx: 1, y: home.y }, 300, E.settle);
          jump(q, 7, 'happy', g, { [A]: I.s * 40, [AO]: O.s * 30 });
        } else {
          q.to({ ex: 1 }, 1);
          jump(q, 11, 'aha', at(far, line - 14 * k), POSE.up, { ex: 1 });
          q.to({ ex: 0 }, 120);
        }
        // point down the lane: they're coming. Then a look at the guest and a nod.
        q.to(pz('happy', at(far, line - 8 * k), { [A]: I.s * 64, [Rr]: 7, [AO]: O.s * 24, [RO]: -9, lean: I.s * 4 * amp }), 260, E.back).wait(380)
          .to(pz('happy', g, { [A]: I.s * 36, [Rr]: 0, lean: 0 }), 240, E.io);
        nod(q, 2).wait(260);
        stow(q, AO, HO);
        back(q, 380);
        return q.t;
      };

      // JOURNEY: the track lays out; the STAFF tag hops toward the pin, a dot lights each landing. One more dot each time it plays.
      // It teeters at the last dot, wobbles back; Buddy leans with it, sags, shrugs "almost", and nods: soon.
      let jn = 0;
      const journey = (t) => {
        jn++;
        const end = Math.min(3 + jn, N - 1), st = Math.max(0, end - 3);
        for (let i = 0; i < N; i++) t.seq(dots[i], 50 * i).set({ o: 1, s: 0.2 }).to({ s: 1 }, 220, E.back);
        for (let i = 0; i <= st; i++) t.seq(lits[i], 50 * i + 120).set({ o: 1, s: 0.2 }).to({ s: 1 }, 220, E.back);
        t.seq(goal, 50 * N).set({ o: 1, sy: 0.15 }).to({ sy: 1 }, 320, E.back).to({ r: I.s * 6 }, 160, E.io).to({ r: 0 }, 300, E.settle);
        const t0 = 50 * N + 200, x0 = lx(st / N);
        t.seq(tag, t0).set({ o: 1, x: x0, y: line - 24 * k, sx: 1, sy: 1, r: 0 }).to({ y: line }, 420, E.drop);
        t.call(t0 + 160, () => puffs(x0, line - 1 * k, 3));
        const q = t.seq(b, 0).to(pz('curious', at(x0, line - 8 * k), POSE.tuck, { lean: I.s * 2 * amp }), 300, E.io).wait(t0 + 280 - 300)
          .to(pz('hopeful', at(x0, line - 8 * k), POSE.tuck, { sy: sq(1.04) }), 200, E.back);
        let h0 = q.t + 120, xl = x0;
        for (let i = st + 1; i <= end; i++) {
          const nx = lx(i / N), land = h0 + 70 + 300;
          t.seq(tag, h0).to({ sy: 0.8, sx: 1.12 }, 70, E.out).arc({ x: nx, y: line, sy: 1.1, sx: 0.94, r: -I.s * 9 }, 300, 13 * k)
            .to({ sy: 0.76, sx: 1.18, r: 0 }, 60, E.out).to({ sy: 1, sx: 1 }, 220, E.settle);
          t.seq(lits[i], land).set({ o: 1, s: 0.2 }).to({ s: 1.4 }, 140, E.out).to({ s: 1 }, 220, E.settle);
          t.call(land, () => { sparks(nx, ty, 6, C.gold, true); puffs(nx, line - 1 * k, 2); });
          q.at(h0).to(pz('happy', at(nx, line - 10 * k), POSE.tuck, { sy: sq(0.95), y: home.y + 1 * k }), 200, E.io).to({ sy: sq(1.03), y: home.y }, 260, E.back);
          h0 = land + 280 + 110; xl = nx;
        }
        // "come on": the inner card pumps toward the pin
        q.at(h0).to(pz('determined', at(xl, line - 8 * k), { [A]: I.s * 70, [Rr]: 3, lean: I.s * 3 * amp, a2: 0 }), 200, E.back)
          .to({ [A]: I.s * 48 }, 130, E.io).to({ [A]: I.s * 72 }, 130, E.io).to({ [A]: I.s * 48 }, 130, E.io).to({ [A]: I.s * 72 }, 130, E.io);
        const tt = q.t + 40;
        // the teeter: tips toward the pin, wobbles at the edge, and rocks back
        t.seq(tag, tt).to({ r: -I.s * 17, x: xl - I.s * 2 * k, sx: 0.96 }, 380, E.out).to({ r: -I.s * 11 }, 170, E.io).to({ r: -I.s * 19 }, 200, E.io).wait(140)
          .to({ r: I.s * 8, x: xl, sx: 1 }, 260, E.in).to({ r: 0 }, 480, E.settle);
        q.at(tt).to(pz('determined', at(xl, line - 8 * k), { lean: O.s * 7 * amp, rot: O.s * 4 * ar, [A]: I.s * 60, sy: sq(1.05), sweat: 0.6 }), 380, E.out)
          .to({ rot: O.s * 2 * ar }, 170, E.io).to({ rot: O.s * 5 * ar }, 200, E.io).wait(140)
          .to(pz('wince', at(xl, line - 8 * k), { lean: I.s * 2 * amp, rot: I.s * 3 * ar, sy: sq(0.9), sweat: 0 }), 260, E.in)
          .to(pz('sheepish', g, POSE.shrug, { rot: 0, lean: 0, sy: 1, blush: 0.5 }), 320, E.back).wait(520)
          .to(pz('happy', g, { a1: -18, a3: 18, blush: 0 }), 260, E.io);
        nod(q, 2).wait(240);
        const fo = q.t;
        fade(t, fo, dots.concat(lits));
        fade(t, fo + 60, [goal, tag]);
        back(q, 380);
        return Math.max(q.t, fo + 600);
      };

      // STEPS: a sound far off, Buddy perks up; footprints stamp in from the far end, bigger as they near. Eyes follow. Aha, point.
      // steps2: three slow prints, a stall (squint, a question), then three fast ones and relief.
      const steps = (t, slow) => {
        const x1 = home.x + I.s * (big ? 60 * k : 0.82 * u), px = (i) => far + (x1 - far) * i / 5;
        const q = t.seq(b, 0).to(pz('startled', at(far, line - 10 * k), { ex: 1, sy: sq(1.1), sx: sq(0.94), y: home.y - 2 * k * amp }), 140, E.out)
          .to({ ex: 0, sy: 1, sx: 1, y: home.y }, 260, E.settle)
          .to(pz('curious', at(far, line - 6 * k), { lean: I.s * 5 * amp, [A]: I.s * 26, [Rr]: -4, y: home.y - 2 * k * amp, sy: sq(1.04) }), 300, E.io);
        const gaps = slow ? [640, 640, 640, 1500, 190, 190] : [330, 330, 330, 330, 330, 330];
        let tt = q.t + 120;
        for (let i = 0; i < 6; i++) {
          tt += i ? gaps[i] : 0;
          const x = px(i), y = line - 7 * k + (i % 2 ? -2.6 : 2.6) * k, s0 = 0.7 + (0.45 * i) / 5, last = i === 5;
          t.seq(prints[i], tt).set({ o: 0, x, y, s: s0 * 1.5, r: -I.s * 90 }).to({ o: 1, s: s0 }, 110, E.out).wait(900).to({ o: 0.45 }, 500, E.io);
          t.call(tt + 100, () => puffs(x, line - 1 * k, last ? 3 : 2, -I.s));
          if (last) thump(t, tt + 100, 0.06);
          q.at(tt).to(pz(slow && i === 3 ? 'squint' : 'curious', at(x, ty - 4 * k), { sy: sq(0.9), sx: sq(1.06), y: home.y + 1.5 * k * amp, lean: I.s * (7 - i) * amp, [A]: I.s * (i % 2 ? 84 : 40), [Rr]: i % 2 ? 8 : -6, [AO]: O.s * (i % 2 ? 30 : 54) }), 90, E.out)
            .to({ sy: sq(1.08), sx: sq(0.95), y: home.y - 2.5 * k * amp }, 150, E.back).to({ sy: sq(1.02), sx: 1, y: home.y - 1 * k * amp }, 120, E.settle);
          if (slow && i === 2) { // the stall
            q.wait(160).to(pz('squint', at(px(3), ty - 6 * k), { ask: 1, rot: I.s * 5 * ar, lean: I.s * 8 * amp, sy: 1, y: home.y }), 300, E.io)
              .to({ rot: I.s * 2 * ar }, 500, E.io).to({ rot: I.s * 6 * ar }, 500, E.io);
          }
          if (slow && i === 3) q.to({ ask: 0, rot: 0 }, 1).to(pz('startled', at(x, ty - 4 * k), { ex: 1 }), 90, E.out);
        }
        q.at(tt + 300).to({ ex: 0, ask: 0, rot: 0 }, 1);
        jump(q, 9, 'aha', g, POSE.up, { lean: 0 });
        q.to(pz('happy', at(far, line - 8 * k), { [A]: I.s * 64, [Rr]: 6, lean: I.s * 4 * amp }), 260, E.back).wait(420)
          .to(pz('happy', g, { [A]: I.s * 36, [Rr]: 0, lean: 0 }), 240, E.io);
        nod(q, 2).wait(200);
        fade(t, q.t - 400, prints, 400);
        back(q, 380);
        return q.t;
      };

      // FLAG: a pennant from under the counter, up on tiptoe, five big waves; far off the STAFF tag pops up and waves back. Aha, point, nod.
      const flag = (t) => {
        b.hold(I.n, P.held.pennant);
        const q = t.seq(b, 0).to(pz('determined', g), 160, E.io);
        dip(q, A, H, 200);
        q.to(pz('happy', at(far, line - 20 * k), { [A]: I.s * 48, [Rr]: 0, y: home.y - 3 * k * amp, sy: sq(1.07), sx: sq(0.95) }), 320, E.back);
        const n = idle ? 3 : 5;
        for (let i = 0; i < n; i++) q.to({ [A]: I.s * 78, rot: I.s * 3 * ar, lean: I.s * 2 * amp, sy: sq(1.04) }, 190, E.io).to({ [A]: I.s * 48, rot: -I.s * 2 * ar, lean: 0, sy: sq(1.07) }, 190, E.io);
        const pt = q.t - 380;
        t.seq(tag, pt).set({ o: 1, x: far, y: line, sy: 0.1, sx: 1, r: 0 }).to({ sy: 1.2, sx: 0.9 }, 200, E.out).to({ sy: 1, sx: 1 }, 260, E.settle)
          .to({ r: 11 }, 120, E.io).to({ r: -11 }, 120, E.io).to({ r: 9 }, 120, E.io).to({ r: -6 }, 120, E.io).to({ r: 0 }, 220, E.settle).wait(1500).to({ sy: 0.1, o: 0 }, 240, E.in);
        t.call(pt + 120, () => { rings(far, line - 9 * k, 2, C.acc); sparks(far, line - 18 * k, 7, C.gold, true); });
        q.to({ ex: 1 }, 1);
        jump(q, 10, 'aha', at(far, line - 10 * k), { [A]: I.s * 30, [Rr]: 2, ex: 1, y: home.y, rot: 0, lean: 0 });
        q.to(pz('happy', at(far, line - 10 * k), { ex: 0, [A]: I.s * 64, [Rr]: 6, lean: I.s * 4 * amp }), 260, E.back).wait(160)
          .to({ [A]: I.s * 54 }, 120, E.io).to({ [A]: I.s * 68 }, 120, E.io).wait(220)
          .to(pz('happy', g, { [A]: I.s * 40, [Rr]: 0, lean: 0 }), 240, E.io);
        nod(q, 2).wait(200);
        stow(q, A, H);
        back(q, 380);
        return q.t;
      };

      // JUGGLE: three tickets from under the counter, a cascade that speeds up; two fly off behind the counter, one is caught.
      // A glance at the guest, then the caught one is flicked up, spun and caught again: ta-da, a bow, a blush.
      const jhy = home.y - 0.42 * uv, jpk = Math.max(10 * k, Math.min(0.5 * uv, jhy - ceil - 10 * k)), cx = (x) => Math.max(SF + 14 * k, Math.min(L.W - SF - 14 * k, x)), ji = cx(home.x + I.s * 0.4 * u), jo = cx(home.x - I.s * 0.4 * u);
      const jpos = (i, v) => { const p = (((v + (i * 2) / 3) % 2) + 2) % 2, s = p % 1, a = p < 1 ? ji : jo, z = p < 1 ? jo : ji; return { x: a + (z - a) * s, y: jhy - jpk * 4 * s * (1 - s), r: p * 200 }; };
      const juggle = (t) => {
        const TP = idle ? 420 : 360, nT = idle ? 6 : 10;
        const q = t.seq(b, 0).to(pz('determined', g), 160, E.io)
          .to({ [A]: I.s * 118, [AO]: O.s * 118, [Rr]: -4, [RO]: -4 }, 200, E.antic)
          .to(pz('determined', at(home.x, jhy - jpk), { [A]: I.s * 58, [AO]: O.s * 58, [Rr]: 0, [RO]: 0, sy: sq(1.05) }), 240, E.back);
        const j0 = q.t;
        tix.forEach((e, i) => t.seq(e, j0).set({ o: 1, s: 0.3 }).to({ s: 1 }, 200, E.back));
        t.seq(jug, j0).set({ w: 1, v: 0 }).to({ v: nT }, nT * TP, (x) => x * (0.82 + 0.18 * x));
        for (let j = 0; j < nT; j++) {
          const d = TP * (1 - 0.12 * (j / nT)), inr = j % 2 === 0;
          q.to(pz(j > nT - 3 ? 'squint' : 'determined', at(inr ? jo : ji, jhy - jpk), { [A]: I.s * (inr ? 48 : 68), [AO]: O.s * (inr ? 68 : 48), sy: sq(inr ? 1.03 : 0.97), rot: (inr ? I.s : O.s) * 2 * ar }), d, E.io);
        }
        const jt = j0 + nT * TP;
        // the miss: two tickets fly off and drop behind the counter
        t.seq(jug, jt).set({ w: 0 });
        const p1 = jpos(1, nT), p2 = jpos(2, nT), p0 = jpos(0, nT);
        t.seq(tix[1], jt).set({ x: p1.x, y: p1.y, r: p1.r }).arc({ x: cx(p1.x + O.s * 0.5 * u), y: line - 2 * k, r: p1.r + 420 }, 560, 8 * k, E.lin).to({ o: 0, y: line }, 120, E.in);
        t.seq(tix[2], jt).set({ x: p2.x, y: p2.y, r: p2.r }).arc({ x: p2.x + I.s * 0.7 * u, y: line - 2 * k, r: p2.r - 380 }, 640, 12 * k, E.lin).to({ o: 0, y: line }, 120, E.in);
        t.call(jt + 470, () => puffs(cx(p1.x + O.s * 0.42 * u), line - 1 * k, 3, O.s)); thump(t, jt + 470, 0.07);
        t.call(jt + 560, () => puffs(p2.x + I.s * 0.6 * u, line - 1 * k, 3, I.s)); thump(t, jt + 560, 0.07);
        t.seq(tix[0], jt).set({ x: p0.x, y: p0.y, r: p0.r });
        t.call(jt, () => { carry = { el: tix[0], n: I.n, d: 4 }; });
        q.at(jt).to(pz('startled', at(p1.x + O.s * 0.4 * u, line), { ex: 1, sy: sq(1.1), sx: sq(0.94), [A]: I.s * 70, [AO]: O.s * 110, rot: 0 }), 140, E.out)
          .to(pz('wince', at(p2.x + I.s * 0.6 * u, line), { ex: 0, sy: sq(0.9), sx: sq(1.06) }), 280, E.io).wait(160)
          .to(pz('sheepish', g, { sy: 1, sx: 1, [AO]: O.s * 18, blush: 0.4, [A]: I.s * 56 }), 280, E.back).wait(420);
        // the flick
        const tf = q.t + 120, hp = hand(I.s * 40, 0, 4);
        q.to({ [A]: I.s * 74, sy: sq(0.93) }, 120, E.antic).to(pz('determined', at(hp.x, hp.y - 0.4 * u), { [A]: I.s * 40, sy: sq(1.06), blush: 0 }), 120, E.out).wait(520)
          .to({ [A]: I.s * 46, sy: 0.95 }, 80, E.out).to({ sy: 1 }, 160, E.settle);
        const tc = tf + 760;
        t.call(tf, () => { carry = null; });
        const ft = Math.max(ceil + 8 * k, hp.y - 0.45 * uv);
        t.seq(tix[0], tf).to({ x: hp.x, y: ft, r: 720 }, 380, E.qo).to({ y: hp.y + 2 * k, r: 1080 }, 380, E.qi);
        t.call(tc, () => { carry = { el: tix[0], n: I.n, d: 4 }; sparks(hp.x, hp.y - 4 * k, 7, C.gold, true); });
        q.to(pz('proud', g, POSE.up, { [A]: I.s * 30, sy: sq(1.1), sx: sq(0.93), y: home.y - 2 * k * amp }), 240, E.back).to({ sy: 1, sx: 1, y: home.y }, 220, E.settle).wait(260)
          .to(pz('happy', Object.assign({ eo: 0.15 }, g), { sy: sq(0.86), sx: sq(1.05), y: home.y + 3 * k * amp, a2: 0 }), 260, E.io).wait(260)
          .to(pz('happy', g, { sy: 1, sx: 1, y: home.y, blush: 0.8 }), 300, E.back).wait(420);
        q.to({ [A]: I.s * 118, [Rr]: -4 }, 220, E.in);
        t.call(q.t, () => { carry = null; });
        t.seq(tix[0], q.t).set({ o: 0 });
        q.to({ blush: 0 }, 1);
        back(q, 380);
        return q.t;
      };

      // FETCH: an idea; a dash along the counter, a skid; a rummage underneath (the counter shakes, a wrong ticket flies out);
      // up with the hand bell, ring it; dash home and ring again, proud.
      const fetch = (t) => {
        b.hold(I.n, P.held.handbell);
        const nx = reach(home.x + I.s * 1.5 * u), ms = Math.max(260, S.walkMs(BB, nx - home.x) * 0.5);
        const q = t.seq(b, 0).to(pz('aha', g, { ex: 1, sy: sq(1.08), sx: sq(0.94), y: home.y - 3 * k * amp }), 150, E.out)
          .to(pz('determined', at(nx, line - 6 * k), POSE.tuck, { ex: 0, sy: sq(0.86), sx: sq(1.1), y: home.y + 2 * k, lean: O.s * 6 * amp }), 220, E.antic);
        const d0 = q.t;
        q.to({ x: nx, y: home.y, sy: sq(0.94), sx: sq(1.08), lean: I.s * 12 * amp, rot: I.s * 4 * ar }, ms, E.in);
        t.seq(dsh, d0).set({ w: 1, d: I.s }).wait(ms).to({ w: 0 }, 160);
        q.to({ lean: O.s * 10 * amp, rot: O.s * 6 * ar, sy: sq(0.9), sx: sq(1.08) }, 160, E.out).to({ lean: 0, rot: 0, sy: 1, sx: 1 }, 200, E.settle);
        t.call(d0 + ms, () => puffs(nx + I.s * 0.2 * u, line - 1 * k, 4, I.s));
        // the rummage
        q.to(pz('determined', at(nx + I.s * 12 * k, line + 8 * k), { rot: I.s * 12 * ar, lean: I.s * 5 * amp, sy: sq(0.88), sx: sq(1.06), y: home.y - 4 * k, [A]: I.s * 124, [AO]: O.s * 124, [Rr]: -2, [RO]: -2 }), 240, E.antic);
        const rum = (n) => { for (let i = 0; i < n; i++) { q.to({ rot: I.s * 15 * ar, y: home.y - 6 * k, [A]: I.s * 132, [AO]: O.s * 116 }, 110, E.io).to({ rot: I.s * 8 * ar, y: home.y - 3 * k, [A]: I.s * 116, [AO]: O.s * 132 }, 110, E.io); thump(t, q.t - 60, 0.05); if (i % 2) t.call(q.t, () => puffs(nx + I.s * 0.25 * u, line - 1 * k, 2)); } };
        rum(idle ? 2 : 4);
        const ot = q.t;
        t.seq(odd, ot).set({ o: 1, x: nx + I.s * 0.2 * u, y: line + 4 * k, r: 0 }).arc({ x: nx + O.s * 0.55 * u, y: line - 6 * k, r: O.s * 300 }, 520, 0.35 * u, E.lin)
          .to({ y: line - 7 * k, r: O.s * 350 }, 120, E.out).to({ y: line - 6 * k, r: O.s * 360 }, 160, E.settle).wait(500).to({ o: 0 }, 260);
        q.to(pz('think', at(nx + O.s * 0.5 * u, line - 12 * k), { rot: I.s * 6 * ar, sy: sq(0.92), [A]: I.s * 120, [AO]: O.s * 60 }), 220, E.out).wait(240)
          .to(pz('think', { lx: I.s * 1, ly: 0 }), 120, E.io).to(pz('think', { lx: O.s * 1, ly: 0 }), 120, E.io).to(pz('determined', at(nx, line + 8 * k)), 120, E.io)
          .to({ rot: I.s * 12 * ar, y: home.y - 4 * k, sy: sq(0.84), [AO]: O.s * 124 }, 200, E.antic);
        rum(idle ? 1 : 3);
        q.set({ [H]: 1 }).to(pz('proud', g, { rot: 0, lean: 0, sy: sq(1.14), sx: sq(0.9), y: home.y - 4 * k * amp, [A]: I.s * 60, [Rr]: 2, [AO]: O.s * 30, [RO]: 0 }), 260, E.back)
          .to({ sy: 1, sx: 1, y: home.y }, 200, E.settle);
        const ring = (n) => { for (let i = 0; i < n; i++) { q.to({ [A]: I.s * 52, rot: -I.s * 2 * ar }, 90, E.io).to({ [A]: I.s * 74, rot: I.s * 2 * ar }, 90, E.io); t.call(q.t - 40, () => { const p = b.tip(I.n, -12); rings(p.x, p.y, 1); if (i % 2 === 0) sparks(p.x, p.y, 4, C.gold, true); }); } q.to({ rot: 0, [A]: I.s * 62 }, 140, E.settle); };
        ring(idle ? 3 : 5);
        const d1 = q.t;
        q.to(pz('happy', at(home.x, line - 8 * k), { x: home.x, lean: O.s * 10 * amp, rot: O.s * 3 * ar, sy: sq(0.95), sx: sq(1.06), [A]: I.s * 40 }), ms, E.io)
          .to({ lean: I.s * 7 * amp, rot: I.s * 4 * ar, sy: sq(0.9) }, 140, E.out).to({ lean: 0, rot: 0, sy: 1, sx: 1 }, 200, E.settle);
        t.seq(dsh, d1).set({ w: 1, d: O.s }).wait(ms).to({ w: 0 }, 160);
        t.call(d1 + ms, () => puffs(home.x, line - 1 * k, 3, O.s));
        q.to(pz('proud', g, { [A]: I.s * 62, [Rr]: 2 }), 160, E.io);
        ring(idle ? 2 : 4);
        q.to(pz('proud', g, { blush: 0.5, sy: 1.04 }), 200, E.back).wait(380).to({ blush: 0, sy: 1 }, 200);
        stow(q, A, H);
        back(q, 380);
        return q.t;
      };

      // HUM: passing the time. A sway, eyes half shut, three notes drift up the lane; a bow to the guest, a blush.
      const hum = (t) => {
        const q = t.seq(b, 0).to(pz('happy', Object.assign({ eo: 0.3 }, g), { sy: 1.02 }), 240, E.io);
        const beats = idle ? 6 : 8, BT = 440;
        for (let i = 0; i < beats; i++) {
          const s = i % 2 ? 1 : -1;
          // rock and hop on the off-beat; the cards conduct, one high while the other dips
          q.to({ rot: s * 5.5 * ar, lean: s * 6 * amp, x: home.x + s * 3 * k * amp, [A]: I.s * (s > 0 ? 8 : 64), [AO]: O.s * (s > 0 ? 64 : 8), [Rr]: s > 0 ? -10 : 6, [RO]: s > 0 ? 6 : -10, y: home.y - (i % 2 ? 0 : 5) * k * amp, sy: i % 2 ? sq(0.9) : sq(1.08), sx: i % 2 ? sq(1.06) : sq(0.95) }, BT * 0.6, E.out)
            .to({ sy: 1, sx: 1, y: home.y - (i % 2 ? 0 : 1) * k * amp }, BT * 0.4, E.settle);
          if (i % 3 === 1 && i < beats - 1) {
            const n = notes[(i / 3) | 0], x0 = home.x + I.s * 0.34 * u, y0 = home.y - 0.55 * uv, t0 = 240 + i * BT, y1 = Math.max(ceil + 14 * k, y0 - 0.6 * uv), x1 = Math.max(bx0 + pad, Math.min(bx1 - pad, x0 + I.s * 1.1 * u));
            t.seq(n, t0).set({ o: 0, x: x0, y: y0, s: 0.5, r: -I.s * 10 }).to({ o: 1, s: 1 }, 220, E.out).par({ y: y1 }, 1700, E.out).par({ x: x1 }, 1700, E.io)
              .to({ r: I.s * 12 }, 300, E.io).to({ r: -I.s * 12 }, 300, E.io).to({ r: I.s * 10 }, 300, E.io).to({ r: 0, o: 0, s: 0.7 }, 560, E.io);
          }
        }
        q.to(pz('happy', g, { rot: 0, lean: 0, x: home.x, y: home.y, sy: 1, [A]: I.s * 40, [AO]: O.s * 40, [Rr]: 0, [RO]: 0 }), 260, E.io).wait(160)
          .to(pz('happy', Object.assign({ eo: 0.1 }, g), { sy: sq(0.86), sx: sq(1.05), y: home.y + 3 * k * amp, [A]: I.s * 70, [AO]: O.s * 70 }), 300, E.io).wait(320)
          .to(pz('happy', g, { sy: 1, sx: 1, y: home.y, blush: 0.8, [A]: I.s * 30, [AO]: O.s * 30 }), 320, E.back).wait(600).to({ blush: 0 }, 260);
        back(q, 380);
        return q.t;
      };

      // POSTER (the reduced-motion still): walkie at the ear, a check from far off, the track part lit, the tag halfway, faint steps behind it.
      const poster = (t) => {
        b.hold(O.n, P.held.radioA);
        t.seq(b, 0).to(pz('hopeful', at(far, line - 14 * k), { [HO]: 1, [AO]: O.s * 24, [RO]: -9, [A]: I.s * 40, lean: I.s * 2 }), 300, E.io);
        t.seq(bub.check, 0).set({ o: 1, s: 1, x: far, y: line - 9 * k, r: 0 });
        for (let i = 0; i < N; i++) t.seq(dots[i], 0).set({ o: 1, s: 1 });
        for (let i = 0; i <= 3; i++) t.seq(lits[i], 0).set({ o: 1, s: 1 });
        t.seq(goal, 0).set({ o: 1 });
        t.seq(tag, 0).set({ o: 1, x: lx(3 / N), y: line, r: 0, sx: 1, sy: 1 });
        for (let i = 0; i < 3; i++) t.seq(prints[i], 0).set({ o: 0.4, x: lx((i + 0.5) / N), y: line - 9 * k + (i % 2 ? -2.6 : 2.6) * k, s: 0.75, r: -I.s * 90 });
        return 60000;
      };

      // ---- the director: one 'story' gag that plays the opening order, then a shuffled bag with no act twice in a row
      const acts = { radio: (t) => radio(t, false), journey, steps: (t) => steps(t, false), flag, juggle, fetch, radio2: (t) => radio(t, true), steps2: (t) => steps(t, true), hum };
      const names = idle ? CALM : Object.keys(acts), open = idle ? CALM : OPEN;
      let oi = 0, bag = [], last = null;
      const pick = () => {
        if (oi < open.length) return open[oi++];
        if (!bag.length) { bag = names.slice(); for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(ctx.rng() * (i + 1)); const x = bag[i]; bag[i] = bag[j]; bag[j] = x; } }
        let n = bag.pop();
        if (n === last && bag.length) { const m = bag.pop(); bag.unshift(n); n = m; }
        return n;
      };
      const run = (n, t) => { carry = null; wi = 0; last = n; return acts[n](t) + tail; };
      const pool = [{ name: 'story', fn: (t) => run(pick(), t) }];
      const extra = Object.keys(acts).map((n) => ({ name: n, fn: (t) => run(n, t) })).concat([{ name: 'poster', fn: (t) => { carry = null; return poster(t); } }]);

      return {
        pool, extra,
        frame(t, dt) {
          R.frame(t, dt);
          if (carry) { const p = b.tip(carry.n, carry.d); carry.el.p.x = p.x; carry.el.p.y = p.y; carry.el.p.r = p.a; }
          if (jug.p.w > 0.5) for (let i = 0; i < 3; i++) { if (carry && carry.el === tix[i]) continue; const p = jpos(i, jug.p.v); tix[i].p.x = p.x; tix[i].p.y = p.y; tix[i].p.r = p.r; }
          const w = dsh.p.w;
          for (let i = 0; i < 3; i++) {
            const e = dashes[i];
            if (w < 0.02) { e.p.o = 0; continue; }
            const d = dsh.p.d;
            e.p.x = b.p.x - d * (0.36 * u + (6 + i * 7) * k); e.p.y = b.p.y - (0.22 + i * 0.14) * uv; e.p.sx = -d; e.p.o = w * (0.9 - i * 0.2);
          }
        },
      };
    },
  });
})(ErrorStage);
