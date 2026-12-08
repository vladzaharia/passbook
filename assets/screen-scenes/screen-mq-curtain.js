/* Marquee rest: "Curtain". A small front traveller inside the lane: two panels bunched at the sides, a valance,
 * tie-back tassels and a pull cord on the reader side. Panels hang in front of the Buddy and behind the lamps.
 * Acts: reveal, peek, call (a curtain call with a rose), scan, tug. Moments: moments-B.md. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const REST = 1300, LEAD = 320; // LEAD: the curtain swings shut before the shared scan; it opens on the pass going out
  const OPEN = 0.14;

  S.scene('screen-mq-curtain', {
    rest: REST, still: { t: REST + 20, gag: 'scan', u: LEAD + S.mqbPeak }, gap: [900, 2200],
    build(ctx) {
      const { C, tl } = ctx, B = S.stageBase(ctx, { surface: 'mq' }), K = S.mqB(ctx, B), { b, k, home, face, L } = B, g = B.guest;
      const { I, O, AI, AO, RO } = K, side = L.side, bd = L.band;
      const dw = (bd.w / 2 - 3) / k, dh = (B.fy - bd.y - 3) / k, top = bd.y + 3;
      const guestX = side > 0 ? bd.x + 3 : bd.x + bd.w - 3, readX = side > 0 ? bd.x + bd.w - 3 : bd.x + 3;
      const dL = ctx.add(P.drapeB(k, dw, dh, false), { x: bd.x + 3, y: top, z: 6, pose: { sx: OPEN } });
      const dR = ctx.add(P.drapeB(k, dw, dh, true), { x: bd.x + bd.w - 3, y: top, z: 6, pose: { sx: OPEN } });
      const dG = side > 0 ? dL : dR, dRd = side > 0 ? dR : dL; // the guest's panel, the reader's panel
      ctx.add(P.valanceB(k, (bd.w - 6) / k), { x: bd.x + 3, y: bd.y + 1, z: 7 });
      const tY = top + dh * 0.5 * k, tas = [ctx.add(P.tasselB(k), { x: bd.x + 14, y: tY, z: 7 }), ctx.add(P.tasselB(k), { x: bd.x + bd.w - 14, y: tY, z: 7 })];
      const grip = K.tipAt(O.s * 50, -10), cTop = bd.y + 13 * k, cH = Math.max(10, (grip.y - cTop) / k - 2);
      const cord = ctx.add(P.cordB(k, cH), { x: grip.x, y: cTop, z: 7 });
      const rose = ctx.add(P.roseB(k), { z: 7, o: 0 });
      const rc = S.ctl(ctx, { m: 0 });
      K.pin(rose, I.n, 14, 0, () => rc.p.m > 0.5);
      const sw = S.ctl(ctx, { v: 0 }); // tassel swing
      const MARK = { ex: 0, ask: 0, h2: 0, a2: 0 };
      b.hold(2, P.held.tophat);
      const base = Object.assign({}, home, POSE.neutral, MARK, face('neutral', g));
      const back = (q, ms) => q.to(base, ms || 380, E.move);
      const both = (at, sx, d, e) => { t0(at, dL, sx, d, e); t0(at, dR, sx, d, e); };
      let TL = tl;
      const t0 = (at, o, sx, d, e) => TL.seq(o, at).to({ sx }, d, e || E.io);
      const swing = (at, v) => TL.seq(sw, at).to({ v: v || 1 }, 60, E.out).to({ v: 0 }, 1400, E.soft);

      // the story: the curtain is shut; it parts on the Buddy, who takes a small bow
      tl.seq(dL, 0).set({ sx: 1 }); tl.seq(dR, 0).set({ sx: 1 });
      both(200, OPEN, 560, E.out); swing(400);
      tl.seq(b, 300).to(Object.assign({}, POSE.perk, face('happy', g)), 260, E.back)
        .to(Object.assign({ sy: 0.88, y: home.y + 3 * k }, POSE.tuck, face('happy', { ly: 1.4 })), 260, E.soft).wait(120)
        .to(Object.assign({ sy: 1, y: home.y }, POSE.neutral, face('neutral', g)), 300, E.settle);

      const pool = [
        { name: 'reveal', fn(t) { // shut with a swing; bulges; a drumroll on the lamps; whoosh: a top hat and jazz hands
          TL = t;
          both(0, 1.04, 300, E.in); both(300, 1, 160, E.settle); swing(300);
          const q = t.seq(b, 0).wait(320).set({ h2: 1, a2: 0 }).to(POSE.tuck, 200);
          [[dL, 520], [dR, 760], [dL, 980]].forEach(([d, at]) => t.seq(d, at).to({ sx: 0.95 }, 70, E.out).to({ sx: 1 }, 160, E.settle));
          for (let i = 0; i < 8; i++) t.seq(K.lamp, 600 + i * 90).set({ am: 0.5, w: 0.2 }).to({ ph: i % 2 ? 0.1 : 0.9 }, 90, E.io);
          t.seq(K.lamp, 600 + 8 * 90).set({ am: 0 });
          const open = 1400;
          q.at(open - 180).to(Object.assign({ sy: 0.9, y: home.y + 2 * k }, face('determined', g)), 180, E.antic)
            .to(Object.assign({ sy: 1.08, y: home.y, a2: I.s * 8 }, POSE.up, face('proud', g)), 200, E.back);
          both(open, OPEN, 240, E.out); swing(open + 120, 1.2);
          t.seq(K.lamp, open).to({ all: 0.85 }, 100, E.out).to({ all: 0 }, 600, E.soft);
          t.call(open + 80, () => { S.confetti(ctx, K.fx, bd.x + 14, bd.y + 30 * k, 12, 1, 1); S.confetti(ctx, K.fx, bd.x + bd.w - 14, bd.y + 30 * k, 12, -1, 1); });
          for (let i = 0; i < 6; i++) q.to({ a1: POSE.up.a1 + (i % 2 ? 4 : -4), a3: POSE.up.a3 + (i % 2 ? -4 : 4) }, 60, E.io);
          q.to({ sy: 1 }, 160, E.settle).wait(260)
            .to(Object.assign({ a2: I.s * 22, rot: I.s * 3, lean: I.s * 2 }, POSE.tuck, face('happy', g)), 220, E.back).wait(260) // tips the hat
            .to({ a2: 0, rot: 0, lean: 0 }, 200, E.io).wait(200).to({ h2: 0 }, 160);
          back(q, 320);
          return K.end(q);
        } },
        { name: 'peek', calm: true, fn(t) { // shut; the seam cracks: eyes low, eyes high; the guest's panel twitches; boo
          TL = t;
          both(0, 1, 420, E.io);
          const q = t.seq(b, 0).wait(420).set(Object.assign({ sy: 0.86, y: home.y + 2 * k }, face('curious', { lx: -side * 0.8, ly: 0.2 })));
          t0(700, dL, 0.86, 200, E.out); t0(700, dR, 0.86, 200, E.out);
          q.at(700).wait(700).to(face('happy', { lx: -side * 0.8, ly: 0.2 }), 120).wait(300);
          both(1820, 1, 160, E.in);
          q.at(1980).set(Object.assign({ sy: 1.1, y: home.y - 4 * k }, face('curious', { lx: side * 0.6, ly: -0.6 })));
          t0(2200, dL, 0.86, 200, E.out); t0(2200, dR, 0.86, 200, E.out);
          q.at(2400).wait(500).to(face('sheepish', { lx: side * 0.6, ly: -0.6 }), 120).wait(200);
          both(3220, 1, 160, E.in);
          for (let i = 0; i < 3; i++) t.seq(dG, 3600 + i * 220).to({ sx: 0.95 }, 70, E.out).to({ sx: 1 }, 150, E.settle);
          q.at(3380).set(Object.assign({ sy: 0.9, y: home.y + 2 * k }, POSE.tuck, face('determined', g)));
          const boo = 4400;
          both(boo, OPEN, 220, E.out); swing(boo + 80, 1.2);
          q.at(boo).to(Object.assign({ sy: 1.08, y: home.y }, POSE.up, face('happy', g)), 200, E.back);
          for (let i = 0; i < 3; i++) q.to({ sy: 1.02, rot: i % 2 ? 2 : -2 }, 140, E.io).to({ sy: 1.07 }, 140, E.io);
          q.to({ rot: 0 }, 140).wait(300);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'call', calm: true, fn(t) { // a curtain call: two bows, a rose thrown from the house, caught; a last bow as the panels dip
          TL = t;
          both(0, 1, 360, E.io);
          both(700, OPEN, 400, E.out); swing(900);
          const bow = (q, deep) => q.to(Object.assign({ sy: deep ? 0.84 : 0.88, y: home.y + (deep ? 5 : 3) * k, rot: I.s * 3 }, POSE.tuck, face('happy', { ly: 1.6 })), 300, E.soft).wait(320)
            .to(Object.assign({ sy: 1, y: home.y, rot: 0 }, POSE.neutral, face('happy', g)), 280, E.settle);
          const q = t.seq(b, 0).wait(700);
          bow(q); q.wait(120); bow(q, 1);
          const toss = q.t, land = toss + 620, tip = K.tipAt(I.s * 30, 14);
          const from = { x: guestX + -side * -10 * k, y: B.fy - 30 * k };
          t.seq(rose, toss).set({ x: from.x, y: from.y, r: -side * 40, o: 0 }).to({ o: 1 }, 120).at(toss).arc({ x: tip.x, y: tip.y, r: I.s * 200 }, 620, 34 * k, E.io);
          t.seq(rc, land).set({ m: 1 });
          q.to(Object.assign({ [AI]: I.s * 20 }, face('curious', { lx: -side * 0.8, ly: -0.6 })), 260, E.io).wait(Math.max(0, land - toss - 360))
            .to(Object.assign({ [AI]: I.s * 30 }, face('startled', { lx: -side * 0.5, ly: -0.8 })), 100, E.out)
            .to(Object.assign({ blush: 1 }, face('sheepish', g), { blush: 1 }), 260, E.io).wait(400)
            .to(Object.assign({ [AI]: I.s * 34 }, POSE.perk, { [AI]: I.s * 34 }, face('happy', g), { blush: 1 }), 220, E.back).wait(300);
          const last = q.t;
          q.to(Object.assign({ sy: 0.84, y: home.y + 5 * k, rot: I.s * 3, [AI]: I.s * 26 }, face('happy', { ly: 1.6 }), { blush: 0.6 }), 320, E.soft).wait(360)
            .to(Object.assign({ sy: 1, y: home.y, rot: 0 }, face('happy', g)), 260, E.settle);
          both(last, 0.5, 320, E.io); both(last + 600, OPEN, 360, E.io);
          t.seq(rose, q.t).to({ o: 0 }, 200);
          q.wait(200);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'scan', calm: true, fn(t) { // shut; the curtain parts on the pass already going out to the reader
          TL = t;
          both(0, 1, LEAD, E.io);
          const q = t.seq(b, 0).wait(LEAD);
          const r = K.scan(t, q, base, {});
          both(r.hit, OPEN, 260, E.out); swing(r.hit + 100);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'tug', fn(t) { // pulls the cord hand over hand; the panels shut in steps; it slips; slam; push; shove open
          TL = t;
          const q = t.seq(b, 0).to(Object.assign({ [AO]: O.s * 50, [RO]: -10, lean: O.s * 2 }, face('determined', S.lookFrom(B, home.x, grip.x, grip.y))), 340, E.move);
          const steps = [0.4, 0.65, 0.85];
          steps.forEach((v, i) => {
            q.to({ [AO]: O.s * 64, lean: -O.s * 3, sy: 0.94 }, 160, E.in);
            t.seq(cord, q.t - 160).to({ sy: 1.1 }, 160, E.in).to({ sy: 1 }, 200, E.settle);
            both(q.t - 100, v, 260, E.out);
            q.to({ [AO]: O.s * 50, lean: O.s * 2, sy: 1 }, 200, E.io).wait(120 - i * 20);
          });
          const slip = q.t;
          q.to(Object.assign({ [AO]: O.s * 70, sy: 0.9 }, face('startled', g)), 90, E.in);
          t.seq(cord, slip).to({ sy: 1.12 }, 60, E.out).to({ sy: 1 }, 400, E.spring);
          both(slip + 40, 1, 160, E.bounce); swing(slip + 200, 1.3);
          q.set({ ex: 1 }).wait(120).set(Object.assign({ [AO]: O.s * 20, [RO]: 0, ex: 0, sy: 1 }, POSE.tuck, face('flat', g))).wait(700);
          const push = q.t;
          for (let i = 0; i < 2; i++) { both(push + i * 380, 0.9, 80, E.out); both(push + i * 380 + 80, 1, 200, E.settle); }
          q.wait(800).to(Object.assign({}, POSE.up, { sy: 1.06 }, face('proud', g)), 1, E.lin);
          both(push + 800, OPEN, 260, E.back); swing(push + 900, 1.2);
          q.wait(500).to({ sy: 1 }, 200, E.settle).wait(300);
          back(q, 360);
          return K.end(q);
        } },
      ];
      return {
        pool: K.idle ? pool.filter((p) => p.calm) : pool,
        frame(t) {
          K.frame(t);
          const v = sw.p.v;
          tas.forEach((p, i) => { p.p.r = v * 10 * Math.sin(t * 0.012 + i * 1.7); });
        },
      };
    },
  });
})(ErrorStage);
