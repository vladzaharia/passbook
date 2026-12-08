/* Marquee help: "See staff". The guest is stuck at the lane, a bit embarrassed, wondering if anyone noticed.
 * Buddy's story is "help is coming": it radios, hears back and jumps for joy; dives out of sight and pops up flashing its staff badge;
 * rings a big bell on rising hops; peers down the lane and waves staff over; keeps the guest company with a little dance;
 * and checks the clock, leans to look for staff, teeters and catches itself: nearly there. Still: poster (badge up, a smile).
 * Idle plays radio, badge and clock, slower and smaller. Jumps use the band's free height above the seat (tall bands jump high);
 * dives go below the lip (the rig clips there). The verdict and words never move. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P, clamp } = S;
  const REST = 1500;

  S.scene('screen-mq-staff', {
    rest: REST, still: { t: REST + 20, gag: 'poster', u: 900 }, gap: [1200, 2400],
    build(ctx) {
      const { C, tl, L } = ctx;
      const R = S.reactScene(ctx, { surface: 'mq', flourish: { welcome: [], goodbye: [] } });
      // ---- big stage: when the screen leaves a free area below its words (a 'words' keep), Buddy grows into it on a wide lip
      // (about 2.4 u) at max(600, tone handoff end) and plays the acts there. Rapid scans and the next cue's blend bring it back to the seat.
      const B0 = R.B, SF = 16, wk = (L.keeps || []).find((q) => q.kind === 'words'), grw = S.ctl(ctx, { v: 0 });
      let big = null;
      if (wk && ctx.opt.stage !== 'seat' && B0.set && !ctx.opt.bare) {
        const top = wk.y + wk.h + 4;
        let foot = L.H - SF;
        for (const q of L.keeps) if (q !== wk && q.y >= wk.y + wk.h - 1 && q.y - 4 < foot) foot = q.y - 4;
        // sized from the free rect F (words keep to the next keep down): the body (the wallet, 36 k) about 35% of F, bounded by width.
        // A thin ledge (LT k thick, 2.4 u wide) under the feet, which sink LS k into it. The group (HR k of head room for held props
        // and jumps, the 72 k art, the ledge) sits centred in F; the ceiling is the words keep.
        const F = foot - top, HR = 26, LT = 5, LS = 1.5, GH = HR + 72 + LT - LS;
        const bg = S.bigStage(B0, { top, floor: foot, xl: SF, xr: L.W - SF, hx: L.W / 2, zMax: Math.min(0.355 * F / 36, F / GH) / L.k, lane: 1.2 });
        if (bg) {
          const kb = bg.k, floor = foot - Math.max(0, F - GH * kb) / 2;
          bg.yF = floor - (LT - LS) * kb; bg.home.y = bg.yF;
          const lipW = Math.round(Math.min(2.4 * bg.u, bg.xr - bg.xl)), lipX = Math.round(clamp(L.W / 2 - lipW / 2, bg.xl, bg.xr - lipW));
          const lipR = { x: lipX, y: Math.round(bg.yF - LS * kb), w: lipW, h: Math.round(LT * kb) };
          const bigSet = S.mqSet(ctx, { band: lipR, k: kb, y: lipR.y, lipH: lipR.h, o: 0 });
          const home2 = Object.assign({}, bg.home, { x: clamp(L.W / 2, lipX + 44 * kb, lipX + lipW - 50 * kb) });
          const fxR = { x: bg.xl, y: top, w: bg.xr - bg.xl, h: floor - top };
          big = { Z: bg.Z, home0: B0.home, lipR, bigSet, kb,
            B: Object.assign({}, B0, { k: kb, u: bg.u, home: home2, line: bg.yF, ceil: bg.ceil, x0: lipX + 44 * kb, x1: lipX + lipW - 50 * kb, set: bigSet, bd: lipR,
              fx: S.bandFx(ctx, 9, 90, fxR), sink: S.bigSink(B0, B0.line, bg.yF, grw) }) };
        }
      }
      const B = big ? big.B : B0, K = S.mqB(ctx, B), { b, k, home, face, line } = B, g = B.guest, bd = B.bd || L.band;
      const { I, O, AI, AO, RI, RO, HI, HO } = K;
      b.calm = !!ctx.reduced; // the react base holds still for frames; this story is live
      const idle = K.idle, sl = idle ? 1.35 : 1, m = idle ? 0.55 : 1; // idle: slower, smaller
      const ms = (v) => Math.round(v * sl);
      const at = (x, y, a, mood) => face(mood || 'curious', B.eyes(b, x, y, a == null ? 1.4 : a));
      const mid = (v, r) => ({ a2: v, r2: r == null ? Math.abs(v) * 0.15 : r }); // the middle card answers, a beat late
      const xIn = (f) => clamp(home.x + f, B.x0, B.x1);

      // ---- room: the band's free height above the Buddy (art is 72 units tall); jumps and bubbles size to it
      const headY = home.y - 72 * k, room = Math.max(0, headY - B.ceil);
      const J = clamp(room - (big ? 10 : 5) * k, 6 * k, 74 * k) * m; // the top of a big jump
      const ia = (v) => I.s * (v + (big ? 32 : 0)); // the held badge or bell: big tilts it out to the side, so it stays under the words
      const far = K.n ? K.lampX(K.li(0)) : home.x + I.s * 60 * k, y0 = line - 4 * k; // the lane's far end: where staff come from
      const D = home.y + (big ? 62 : 80) * k; // below the lip; big: the ledge is thin and the foot band is close, so the head's crown stays just over it

      // ---- props, made once and reused
      const holdBadge = () => b.hold(I.n, P.held.badgeXL), holdBell = () => b.hold(I.n, P.held.bellXL);
      b.hold(O.n, P.held.walkieXL);
      holdBadge();
      const glint = ctx.add(P.star4(k, 7, 'xs'), { z: 8, o: 0, pose: { s: 0.2 } });
      const gl = S.ctl(ctx, { v: 0 });
      K.pin(glint, I.n, 34, -6, () => gl.p.v > 0);
      const notes = [0, 1, 2, 3, 4, 5].map((i) => ctx.add(P.note(k * 1.7, i % 2 ? 'fk' : 'f3'), { z: 7, o: 0 }));
      // the bubble: as wide as about half the band, over the Buddy's head; it ducks under when there is no room
      const bs = big ? 1.1 : clamp(Math.min(bd.w * 0.56, 120 * k) / (23 * k), 1.4, 3.2), bW = 23 * bs * k, bH = 19 * bs * k;
      const bL = clamp(home.x - bW / 2 + I.s * 6 * k, bd.x + 3 * k, bd.x + bd.w - bW - 3 * k);
      const bubX = bL + 3 * bs * k, bubY = Math.max(B.ceil + bH * (big ? 1.4 : 1), headY - 4 * k);
      const dodge = clamp(bubY - headY + 4 * k, 0, 34 * k); // how far the Buddy sinks so the bubble and the head never meet
      const bub = (inner) => ctx.add(P.bubble(k * bs, inner, 'o'), { x: bubX, y: bubY, z: 8, o: 0, pose: { s: 0.3 } });
      const dots = bub('dots'), check = bub('check'), clock = bub('clock');
      const bubC = { x: bL + bW / 2, y: bubY - bH * 0.6 };
      const popIn = (t, it, t0, big) => t.seq(it, t0).set({ o: 1, s: 0.2, r: 0 }).to({ s: big || 1.18 }, 170, E.out).to({ s: 1 }, 220, E.settle);
      const popOut = (t, it, t0) => t.seq(it, t0).to({ s: 1.1 }, 80, E.out).to({ s: 0.2, o: 0 }, 150, E.in);

      const base = Object.assign({}, home, POSE.neutral, { [HI]: 0, [HO]: 0, ex: 0, blush: 0, sweat: 0, sh: home.sh }, face('hopeful', g));
      const back = (q, d) => q.to(base, ms(d || 380), E.move);
      const tipI = (d) => b.tip(I.n, d);
      const ring = (x, y, c, sz) => K.fx.emit({ k: 'ring', x, y, sz: (sz || 5) * k, grow: 2.4, life: 560, c: c || C.gold, a: 0.9, fout: 400 });
      const flash = (t0, v) => t.seq(K.lamp, t0).set({ all: v || 0.6 }).to({ all: 0 }, 360, E.soft);
      let t; // the act's timeline (set per act)
      // a jump: crouch, launch, airborne pose, land squash, two settling bounces. Returns the peak time.
      const jump = (q, h, air, land, o) => {
        o = o || {};
        q.to(Object.assign({ sy: 0.76 + 0.12 * (1 - m), sx: 1.16 - 0.08 * (1 - m), y: home.y + 7 * k * m }, POSE.tuck, mid(0, 0), o.crouch), ms(o.cd || 200), E.antic)
          .to({ sy: 1.2 - 0.1 * (1 - m), sx: 0.86, y: home.y - 3 * k }, ms(80), E.out);
        const t0 = q.t, d = ms(o.ad || 300 + h / k * 3);
        q.arc(Object.assign({ y: home.y, sy: 1.04, sx: 0.98 }, air), d, h);
        q.to(Object.assign({ sy: 0.8, sx: 1.14, y: home.y + 3 * k }, land), ms(70), E.out)
          .to({ sy: 1.06, sx: 0.96, y: home.y - 2 * k * m }, ms(120), E.out).to({ sy: 0.97, sx: 1.02, y: home.y }, ms(110), E.io).to({ sy: 1, sx: 1 }, ms(140), E.settle);
        return t0 + d / 2;
      };
      const glintAt = (t0) => {
        t.seq(gl, t0).set({ v: 1 }).wait(460).set({ v: 0 });
        t.seq(glint, t0).set({ o: 1, s: 0.2, r: 0 }).to({ s: (big ? 0.5 : 1.6) * m + 0.3, r: 45 }, 160, E.out).to({ s: 0.2, r: 90, o: 0 }, 280, E.in);
        t.call(t0 + 60, () => { const p = tipI(30); K.sparks(p.x, p.y, idle ? 4 : 9, C.gold, big ? 0.05 : 0.1); });
      };
      const note = (i, t0, x, y, dir) => {
        // big: little headroom under the words, so the notes drift out sideways and stay a note's height below the ceiling
        const x1 = big ? clamp(x + dir * 60 * k, B.x0 + 8 * k, B.x1 - 8 * k) : clamp(x + dir * 30 * k, bd.x + 8 * k, bd.x + bd.w - 8 * k);
        const y1 = Math.max(B.ceil + (big ? 38 : 14) * k, y - 40 * k);
        t.seq(notes[i % notes.length], t0).set({ x, y: big ? Math.max(y, y1) : y, o: 1, s: 0.4, r: -dir * 12 }).arc({ x: x1, y: y1, s: 1.15, r: dir * 20 }, 680, (big ? 3 : 8) * k, E.out).to({ o: 0, s: 0.7 }, 240, E.in);
      };

      // ---- the story: the desk dip (from the react scene, 0-480), then Buddy springs into action: crouch, a hop, cards up, "on it!"
      if (big) {
        // the grow: the seat lip steps aside while the wide lip rises; Buddy tucks, springs to the big pose and settles. Reduced motion: a cut.
        const G0 = Math.max(600, 220), GD = 560, bh = big.home0;
        if (ctx.reduced) {
          tl.seq(b, 500).set(Object.assign({}, home, face('proud', g), { s: big.Z }));
          tl.seq(B0.set.lip, 500).set({ o: 0 });
          tl.seq(big.bigSet.lip, 500).set({ o: 1 });
          tl.seq(grw, 500).set({ v: 1 });
        } else {
          tl.seq(B0.set.lip, G0).to({ o: 0 }, 260, E.io);
          tl.seq(big.bigSet.lip, G0 + 140).to({ o: 1 }, 320, E.io);
          tl.seq(grw, G0).to({ v: 1 }, GD, E.move);
          tl.seq(b, G0).to(Object.assign({}, POSE.tuck, face('hopeful', g), { sy: 0.88, sx: 1.08, y: bh.y + 2 * B0.k }), 140, E.out)
            .to(Object.assign({}, POSE.perk, face('happy', g), { x: home.x, y: home.y, s: big.Z * 1.07, sy: 1.06, sx: 0.96 }), GD - 140, E.move)
            .to({ s: big.Z, sy: 0.92, sx: 1.05 }, 120, E.out).to({ sy: 1, sx: 1 }, 160, E.settle);
          tl.call(G0 + GD - 40, () => { K.sparks(home.x, headY, 10, C.gold, 0.12); });
          tl.seq(K.lamp, G0 + GD - 80).set({ all: 0.6 }).to({ all: 0 }, 420, E.soft);
        }
      } else {
      tl.seq(b, 540)
        .to(Object.assign({ sy: 0.8, sx: 1.12, y: home.y + 6 * k }, POSE.tuck, face('determined', { lx: g.lx, ly: 1 })), 200, E.antic)
        .arc(Object.assign({ y: home.y, sy: 1.1, sx: 0.92 }, POSE.up, { ex: 1 }, mid(0, 6), face('determined', g)), 380, Math.min(J, 22 * k))
        .to(Object.assign({ sy: 0.84, sx: 1.12, y: home.y + 2 * k }, mid(0, 2)), 70, E.out)
        .to(Object.assign({ sy: 1, sx: 1, y: home.y, ex: 0 }, POSE.neutral, face('hopeful', g)), 240, E.settle).to(base, 160, E.settle);
      tl.call(760, () => { K.sparks(home.x, headY, 8, C.gold, 0.1); });
      tl.seq(K.lamp, 920).set({ all: 0.5 }).to({ all: 0 }, 380, E.soft);
      }

      const pool = [
        { name: 'radio', calm: true, fn(tt) { // "Lane 2 needs a hand": out on the walkie, a wait, the reply comes back, a jump for joy
          t = tt;
          const ear = { [AO]: -O.s * 6, [RO]: -10, [HO]: 1 };
          const q = t.seq(b, 0).set({ [HO]: 0 })
            .to(Object.assign({ sy: 1 - 0.14 * m, sx: 1 + 0.08 * m, y: home.y + 4 * m * k, [AO]: O.s * 70, [RO]: 4 }, face('determined', { lx: O.s, ly: 1 })), ms(220), E.antic)
            .to({ [HO]: 1 }, 1)
            .to(Object.assign({ sy: 1 + 0.12 * m, sx: 1 - 0.06 * m, y: home.y - 3 * m * k, lean: O.s * 4 }, ear, mid(-O.s * 10 * m), face('determined', { lx: O.s * 0.6, ly: 0.2 })), ms(180), E.back)
            .to(Object.assign({ sy: 1, sx: 1, y: home.y }, mid(0)), ms(160), E.settle);
          // talking: bobbing, rocking, signal rings off the antenna
          t.seq(K.wv, q.t).to({ v: idle ? 0.6 : 1 }, 160).wait(ms(1100)).to({ v: 0 }, 200);
          K.rings(q.t + 100, idle ? 2 : 4);
          for (let i = 0; i < (idle ? 4 : 7); i++) q.to(Object.assign({ y: home.y + (i % 2 ? -1.5 : 2.5) * m * k, rot: (i % 2 ? 3 : -3) * m, sy: i % 2 ? 1.04 : 0.96 }, mid(I.s * (i % 2 ? 8 : -4) * m), face(i % 2 ? 'determined' : 'happy', { lx: O.s * 0.6, ly: 0.2 })), ms(140), E.io);
          // listening: sinks under the bubble and looks up at it, the middle card taps along
          q.to(Object.assign({ y: home.y + dodge, sy: 0.96, rot: 0, lean: O.s * 3 * m }, mid(I.s * 20, 4), at(bubC.x, bubC.y, 1.6, 'think')), ms(260), E.io);
          popIn(t, dots, q.t - 120);
          for (let i = 0; i < 3; i++) {
            t.seq(dots, q.t + 300 + i * 300).to({ s: 1.08 }, 110, E.io).to({ s: 1 }, 150, E.io);
            q.to(mid(I.s * 4, 6), ms(140), E.io).to(mid(I.s * 20, 4), ms(160), E.io);
          }
          q.wait(ms(160));
          // the reply: the dots pop into a big check; a double take
          const rp = q.t;
          popOut(t, dots, rp);
          popIn(t, check, rp + 80, 1.35);
          t.call(rp + 160, () => { K.sparks(bubC.x, bubC.y, idle ? 5 : 12, C.teal, 0.12); ring(bubC.x, bubC.y, C.teal, 8); });
          q.to(Object.assign({ sy: 1.08, y: home.y + dodge - 3 * k, ex: 1 }, mid(0, 2), at(bubC.x, bubC.y, 1.8, 'startled')), ms(90), E.out)
            .to(Object.assign({ sy: 0.94, y: home.y + dodge }, face('aha', { lx: 0, ly: -1.4 })), ms(180), E.io).wait(ms(300));
          popOut(t, check, q.t + ms(120));
          // a jump for joy: the cards fling wide, confetti at the top
          const wide = { [AI]: I.s * 80, [AO]: O.s * 80, [RI]: 7, [RO]: 6, ex: 0 };
          const pk = jump(q, J, Object.assign({}, wide, mid(0, 8), face('happy', { lx: 0, ly: -0.6 })), Object.assign({ [AI]: I.s * 40, [AO]: O.s * 40 }, mid(0, 0)), { crouch: { [AO]: O.s * 30 } });
          t.call(pk, () => { S.confetti(ctx, K.fx, home.x, headY - J, idle ? 8 : 22, 0, false); });
          flash(pk, 0.7);
          // turn to the guest, walkie down, a double nod
          q.to(Object.assign({ [AO]: O.s * 30, [RO]: 0, [AI]: I.s * 26 }, mid(I.s * 10 * m), face('proud', g)), ms(240), E.io);
          for (let i = 0; i < 2; i++) q.to(Object.assign({ y: home.y + 3 * k, sy: 0.95 }, face('happy', { lx: g.lx, ly: 1.3 })), ms(150), E.io).to(Object.assign({ y: home.y, sy: 1 }, face('happy', g)), ms(200), E.settle);
          q.wait(ms(240)).to({ [HO]: 0 }, 1);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'badge', calm: true, fn(tt) { // a glance both ways, a dive below the lip, a peek, then up it shoots with the staff badge
          t = tt;
          holdBadge();
          const q = t.seq(b, 0).set({ [HI]: 0 })
            .to(Object.assign({ lean: I.s * 4 * m }, at(far, y0, 1.6, 'curious')), ms(260), E.io).wait(ms(160))
            .to(Object.assign({ lean: -I.s * 4 * m }, at(xIn(-I.s * 90 * k), y0, 1.6, 'curious')), ms(260), E.io).wait(ms(160))
            .to(Object.assign({ lean: 0, sy: 0.8, sx: 1.12, y: home.y + 6 * k }, POSE.tuck, mid(0, 0), face('determined', g)), ms(200), E.antic)
            .to({ y: D, sy: 1.12, sx: 0.92, sh: 0 }, ms(220), E.in);
          t.seq(K.lamp, q.t - 100).to({ lv: 0.25 }, 200, E.soft);
          // a peek: just the eyes over the lip, a look at the guest, gone again
          q.wait(ms(240)).to(Object.assign({ y: home.y + 30 * k, sy: 1, sx: 1 }, face('curious', { lx: g.lx, ly: 0.8 })), ms(220), E.out).wait(ms(300))
            .to(face('happy', g), 1).wait(ms(160)).to({ y: D }, ms(160), E.in)
            .set({ [HI]: 1, [AI]: ia(10), [RI]: 8 }).wait(ms(260));
          // up it shoots, stretched, badge first
          const up = q.t;
          q.to(Object.assign({ y: home.y - Math.min(J, (big ? 6 : 30) * k), sy: 1.24, sx: 0.84, sh: home.sh }, mid(-I.s * 12, 6), face('proud', g)), ms(240), E.out)
            .to({ y: home.y, sy: 0.84, sx: 1.12 }, ms(170), E.in)
            .to(Object.assign({ sy: 1.08, sx: 0.95 }, mid(I.s * 8, 4)), ms(120), E.out).to(Object.assign({ sy: 1, sx: 1 }, mid(0, 2)), ms(160), E.settle);
          t.seq(K.lamp, up).to({ lv: 0.6 }, 1);
          flash(up + 200, 0.7);
          glintAt(up + 260);
          // flash it at the guest: thrust, wiggle, glint again
          q.to(Object.assign({ [AI]: ia(4), [RI]: 10, lean: I.s * 3 }, face('proud', g)), ms(160), E.back);
          for (let i = 0; i < (idle ? 2 : 4); i++) q.to({ [AI]: ia(4 + 12 * m), rot: -I.s * 3 * m }, ms(100), E.io).to({ [AI]: ia(4 - 6 * m), rot: I.s * 3 * m }, ms(100), E.io);
          q.to({ [AI]: ia(4), rot: 0 }, ms(120), E.settle);
          glintAt(q.t - 60);
          // proud chest-out bounces
          for (let i = 0; i < (idle ? 1 : 3); i++) q.to(Object.assign({ y: home.y - 3 * k * m, sy: 1.07, sx: 0.96 }, face('proud', { lx: g.lx, ly: -0.2 })), ms(140), E.out).to(Object.assign({ y: home.y, sy: 0.95, sx: 1.03 }, face('happy', g)), ms(160), E.io);
          q.to(Object.assign({ [AI]: ia(big ? 14 : 34), [RI]: 0, lean: 0, sy: 1, sx: 1 }, face('hopeful', g)), ms(220), E.io).to({ [HI]: 0 }, 1);
          back(q, 300);
          return K.end(q);
        } },
        { name: 'bell', fn(tt) { // "over here!": a big hand bell, rung on three rising hops; every ring flashes the lights and throws a note
          t = tt;
          holdBell();
          const q = t.seq(b, 0).set({ [HI]: 0 })
            .to(Object.assign({ sy: 0.84, sx: 1.1, y: home.y + 5 * k, [AI]: I.s * 44 }, face('determined', { lx: I.s, ly: 1 })), 200, E.antic)
            .to({ [HI]: 1 }, 1)
            .to(Object.assign({ sy: 1.12, sx: 0.92, y: home.y - 2 * k, [AI]: ia(10), [RI]: 8 }, face('happy', g)), 150, E.out)
            .to({ sy: 1, sx: 1, y: home.y }, 160, E.settle);
          let ni = 0;
          const ding = () => {
            const d0 = q.t, i0 = ni++;
            t.call(d0, () => { const p = tipI(30); ring(p.x, p.y, C.gold, 6); ring(p.x, p.y, C.acc, 3); });
            const p0 = K.tipAt(ia(30), 30);
            note(i0, d0, p0.x, p0.y, i0 % 2 ? -I.s * 0.6 : I.s);
            flash(d0, 0.55);
          };
          [0.4, 0.7, 1].forEach((f, h) => {
            const hop = Math.max(6 * k, J * f);
            q.to(Object.assign({ sy: 0.84, sx: 1.1, y: home.y + 5 * k, [AO]: O.s * 50 }, mid(I.s * 6, 0)), 110, E.antic)
              .arc(Object.assign({ y: home.y, sy: 1.08, sx: 0.95, [AO]: O.s * (70 + 10 * f), [RO]: 5, rot: -I.s * 4 * f }, mid(-I.s * 14, 6)), 300 + 160 * f, hop)
              .to(Object.assign({ sy: 0.82, sx: 1.14, [AO]: O.s * 22, [RO]: 0, rot: 0 }, mid(I.s * 10, 2)), 70, E.out)
              .to(Object.assign({ sy: 1, sx: 1 }, mid(0)), 140, E.settle);
            for (let s2 = 0; s2 < h + 2; s2++) {
              q.to(Object.assign({ [AI]: ia(40), rot: -I.s * 3, lean: I.s * 3 }, face('happy', { lx: g.lx, ly: -0.6 })), 90, E.out); ding();
              q.to({ [AI]: ia(-8), rot: I.s * 3, lean: -I.s * 3 }, 90, E.out);
            }
            q.to({ [AI]: ia(10), rot: 0, lean: 0 }, 120, E.settle);
          });
          q.to(Object.assign({ ex: 1, sy: 1.08 }, POSE.perk, { [AI]: ia(10) }, face('proud', g)), 160, E.back).wait(520)
            .to(Object.assign({ ex: 0, [AI]: I.s * 36, sy: 0.96 }, face('hopeful', g)), 200, E.in).to({ [HI]: 0 }, 1);
          back(q, 320);
          return K.end(q);
        } },
        { name: 'wave', fn(tt) { // up on tiptoe, a hand to the brow, peering down the lane; there they are: both cards wave them over
          t = tt;
          const q = t.seq(b, 0)
            .to(Object.assign({ sy: 0.9, y: home.y + 3 * k }, face('curious', g)), 160, E.antic)
            .to(Object.assign({ sy: 1.16, sx: 0.92, y: home.y - Math.min(J * 0.5, 14 * k), lean: I.s * 7, x: xIn(I.s * 20 * k), [AO]: -O.s * 30, [RO]: 2, [AI]: I.s * 40 }, mid(I.s * 6), at(far, y0, 1.8, 'squint')), 300, E.back);
          for (let i = 0; i < 3; i++) q.to(Object.assign({ lean: I.s * (8 + (i % 2) * 3), rot: I.s * (i % 2 ? 3 : 1) }, at(far + I.s * (i - 1) * 20 * k, y0, 1.8, 'squint')), 260, E.io);
          // spotted: a startle, a hop, a footlight runs from Buddy down the lane to show the way
          q.to(Object.assign({ ex: 1, sy: 1.22, rot: 0 }, at(far, y0, 1.8, 'startled')), 100, E.out);
          const sp = q.t;
          t.seq(K.lamp, sp).set({ ph: K.n ? K.pos(K.mi) : 0.5, w: 0.22, am: 0.55 }).to({ ph: -0.25 }, 900, E.io).to({ am: 0 }, 1);
          t.call(sp + 820, () => { K.sparks(clamp(far, bd.x + 10 * k, bd.x + bd.w - 10 * k), y0, idle ? 4 : 8, C.gold, 0.08); });
          // the wave: both cards, wide; the body sways the other way; the middle card flaps
          q.to(Object.assign({ ex: 0, sy: 1.04, sx: 0.98, y: home.y, x: home.x, lean: I.s * 2, [AI]: I.s * 56, [RI]: 6, [AO]: O.s * 40, [RO]: 4 }, mid(-I.s * 10, 6), face('happy', g)), 200, E.back);
          for (let i = 0; i < 5; i++) {
            q.to(Object.assign({ [AI]: I.s * 26, [AO]: O.s * 60, [RO]: 7, rot: I.s * 4, x: xIn(-I.s * 6 * k), sy: 0.97 }, mid(I.s * 14, 4), face('happy', { lx: g.lx * 0.6, ly: 0 })), 170, E.io)
              .to(Object.assign({ [AI]: I.s * 62, [AO]: O.s * 24, [RO]: 2, rot: -I.s * 4, x: xIn(I.s * 6 * k), sy: 1.04 }, mid(-I.s * 14, 6), face('happy', g)), 170, E.io);
          }
          // "they're coming this way": a big point down the lane, then a nod to the guest
          q.to(Object.assign({ [AI]: I.s * 66, [RI]: 10, [AO]: O.s * 30, [RO]: 0, rot: I.s * 2, lean: I.s * 6, x: xIn(I.s * 10 * k), sy: 0.94 }, mid(0, 2), at(far, y0, 1.6, 'determined')), 180, E.antic)
            .to({ sy: 1.04 }, 120, E.out).wait(380)
            .to(Object.assign({ rot: 0, lean: 0, x: home.x }, face('proud', g)), 220, E.io);
          for (let i = 0; i < 2; i++) q.to(Object.assign({ y: home.y + 3 * k, sy: 0.95 }, face('happy', { lx: g.lx, ly: 1.3 })), 150, E.io).to(Object.assign({ y: home.y, sy: 1 }, face('happy', g)), 190, E.settle);
          back(q, 380);
          return K.end(q);
        } },
        { name: 'company', fn(tt) { // keeping the guest company: a little dance on the lip, a turnaround, jazz cards, a bow
          t = tt;
          const q = t.seq(b, 0).to(Object.assign({ blush: 0.6 }, face('happy', g)), 200, E.io);
          const bt = 250;
          t.seq(K.lamp, 160).set({ ph: 0, w: 0.3, am: 0.45 }).to({ ph: 1 }, bt * 4, E.lin).to({ ph: 0 }, bt * 4, E.lin).to({ am: 0 }, 1);
          for (let i = 0; i < 8; i++) {
            const s = i % 2 ? 1 : -1;
            if (i === 4) { // the turnaround: squash flat, flip, back again
              q.to(Object.assign({ sx: 0.1, sy: 1.08, y: home.y - 4 * k }, mid(0, 6)), bt / 2, E.in).to({ sx: -1.04, sy: 0.96, y: home.y }, bt / 2, E.out)
                .to({ sx: -0.1, sy: 1.08, y: home.y - 4 * k }, bt / 2, E.in).to({ sx: 1, sy: 1, y: home.y }, bt / 2, E.out);
              note(i, q.t - bt, xIn(0), headY, s);
              continue;
            }
            q.to(Object.assign({ sy: 0.9, sx: 1.06, y: home.y + 3 * k }, mid(s * 6, 2)), bt * 0.3, E.antic)
              .arc(Object.assign({ y: home.y, sy: 1.05, sx: 0.97, rot: s * 7, lean: s * 4, x: xIn(s * 5 * k), a1: s > 0 ? -8 : -58, a3: s > 0 ? 58 : 8, r1: s > 0 ? 8 : 2, r3: s > 0 ? 2 : 8 }, mid(-s * 16, 6), face(i % 4 === 1 ? 'proud' : 'happy', g)), bt * 0.7, Math.min(J * 0.3, 10 * k));
            if (i % 3 === 0) note(i, q.t, xIn(0) + s * 20 * k, headY + 6 * k, s);
          }
          // jazz cards, then a bow
          q.to(Object.assign({ x: home.x, rot: 0, lean: 0, sy: 1.12, sx: 0.94, a1: -66, a3: 66, r1: 8, r3: 8 }, mid(0, 8), face('happy', { lx: g.lx, ly: -0.4 })), 180, E.back);
          for (let i = 0; i < 3; i++) q.to({ r1: 4, r3: 4, a1: -56, a3: 56 }, 70, E.io).to({ r1: 8, r3: 8, a1: -66, a3: 66 }, 70, E.io);
          t.call(q.t - 200, () => { K.sparks(home.x - 50 * k, headY + 8 * k, 6, C.gold, 0.08); K.sparks(home.x + 50 * k, headY + 8 * k, 6, C.teal, 0.08); });
          flash(q.t - 200, 0.6);
          q.to(Object.assign({ sy: 0.8, sx: 1.08, y: home.y + 6 * k, a1: -58, a3: 58, r1: 2, r3: 2, blush: 0.9 }, mid(0, 0), face('happy', { lx: g.lx, ly: 1.8 })), 260, E.io).wait(420)
            .to(Object.assign({ sy: 1.04, y: home.y }, POSE.neutral, face('proud', g)), 220, E.back).to({ blush: 0 }, 300);
          back(q, 300);
          return K.end(q);
        } },
        { name: 'clock', calm: true, fn(tt) { // a clock bubble, two taps; a long lean down the lane to look for staff, a teeter, a catch: nearly there
          t = tt;
          const q = t.seq(b, 0).to(Object.assign({ y: home.y + dodge, sy: 0.97 }, at(bubC.x, bubC.y, 1.6, 'think')), ms(260), E.io);
          popIn(t, clock, ms(120));
          // the middle card reaches up and taps it; the bubble jolts each time
          for (let i = 0; i < 2; i++) {
            q.to(mid(0, 9), ms(120), E.back);
            t.seq(clock, q.t).to({ r: (i ? 1 : -1) * 8, s: 1.08 }, 90, E.out).to({ r: 0, s: 1 }, 220, E.settle);
            q.to(mid(I.s * 10, 2), ms(160), E.io);
          }
          q.to(face('hopeful', g), ms(160)).wait(ms(260));
          popOut(t, clock, q.t);
          // the lean: up on tiptoe toward the lane's far end, further, too far
          const tip = Math.min(J * 0.4, 10 * k);
          q.to(Object.assign({ y: home.y - tip, sy: 1.12, sx: 0.93, lean: I.s * 8 * m, rot: I.s * 6 * m, [AO]: -O.s * 24, [AI]: I.s * 36 }, mid(I.s * 8), at(far, y0, 1.8, 'squint')), ms(320), E.io)
            .to({ rot: I.s * 14 * m, lean: I.s * 10 * m }, ms(420), E.in);
          if (!idle) {
            // windmill: the outer and inner cards spin round to get back
            q.to(Object.assign({ ex: 1, sweat: 1 }, face('startled', g)), 1);
            for (let i = 0; i < 3; i++) q.to({ [AI]: I.s * 100, [AO]: O.s * 10, rot: I.s * 18, [RI]: 6 }, 110, E.io).to({ [AI]: I.s * 20, [AO]: O.s * 100, rot: I.s * 12, [RO]: 6 }, 110, E.io);
            q.to({ rot: -I.s * 7, lean: -I.s * 4, y: home.y, sy: 0.86, sx: 1.1, [AI]: I.s * 36, [AO]: O.s * 36, [RI]: 0, [RO]: 0, ex: 0 }, 160, E.out)
              .to({ rot: I.s * 3, sy: 1.05, sx: 0.97 }, 140, E.io).to({ rot: 0, lean: 0, sy: 1, sx: 1 }, 180, E.settle);
            q.to(Object.assign({ blush: 0.8, sweat: 0 }, face('sheepish', g)), 200).wait(300);
          } else q.to({ rot: 0, lean: 0, y: home.y, sy: 1, sx: 1 }, ms(400), E.settle);
          // "nearly there": two pumps of the cards, a hopeful nod
          for (let i = 0; i < (idle ? 1 : 2); i++) q.to(Object.assign({ [AI]: I.s * 10, [AO]: O.s * 10, [RI]: 6, [RO]: 6, y: home.y - 3 * k * m, sy: 1.06 }, face('happy', g)), ms(130), E.out).to({ [AI]: I.s * 30, [AO]: O.s * 30, [RI]: 0, [RO]: 0, y: home.y, sy: 0.97 }, ms(150), E.io);
          q.to(Object.assign({ blush: 0 }, face('hopeful', g)), ms(200)).wait(ms(200));
          back(q, 360);
          return K.end(q);
        } },
      ];
      // the reduced-motion still: the badge up, a smile to the guest
      const poster = { name: 'poster', fn(tt) {
        t = tt;
        holdBadge();
        const q = t.seq(b, 0).set({ [HI]: 1 })
          .to(Object.assign({ [AI]: ia(6), [RI]: 8, y: home.y, sy: 1.02 }, mid(I.s * 4), face('proud', { lx: g.lx, ly: 0.6 })), 600, E.settle)
          .wait(2400);
        back(q, 400);
        return q.t;
      } };

      return {
        pool: idle ? pool.filter((p) => p.calm) : pool,
        extra: [poster],
        frame(tm) {
          K.frame(tm);
          if (big) { const gp = glint.p; gp.y = Math.max(gp.y, B.ceil + 8 * k * (gp.s || 1)); gp.x = clamp(gp.x, B.x0 - 40 * k, B.x1 + 40 * k); } // the glint stays under the words
        },
      };
    },
  });
})(ErrorStage);
