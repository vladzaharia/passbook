/* Marquee rest: "Usher". Bow tie on, torch in the inner hand: the Buddy shows the house in.
 * Acts: scan (the torch lights the way to the reader), punch (a stub that will not stay put), dark (the torch dies),
 * count (counting the house), bow. Everything plays in place; every act ends back on the mark. Moments: moments-B.md. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const REST = 1300, LEAD = 1200; // LEAD: the scan act's torch sweep before the shared scan

  S.scene('screen-mq-usher', {
    rest: REST, still: { t: REST + 20, gag: 'scan', u: LEAD + S.mqbPeak }, gap: [900, 2200],
    build(ctx) {
      const { C, tl, rng } = ctx, I0 = S.inner(ctx.L), B = S.stageBase(ctx, { surface: 'mq', home: { ['a' + I0.n]: I0.s * 26, ['h' + I0.n]: 1, hat: 1 } }), K = S.mqB(ctx, B), { b, k, home, face, line } = B, g = B.guest;
      const { I, O, AI, AO, HI, HO } = K;
      b.wear(P.held.bowtie).hold(I.n, P.held.torch).hold(O.n, P.held.punch).hold(2, P.held.stub);
      const glow = ctx.add(P.glow(k, 9, 'g3', 0.6), { z: 4, o: 0 });
      const stub = ctx.add(P.stubB(k), { z: 6, o: 0 });
      const sc = S.ctl(ctx, { m: 0 }); // the stub rides: 1 the middle card, 2 the inner card, else free
      K.pin(stub, 2, 17, 0, () => sc.p.m > 0.5 && sc.p.m < 1.5);
      K.pin(stub, I.n, 17, 0, () => sc.p.m >= 1.5);
      const torch = { [AI]: I.s * 26, [HI]: 1, hat: 1 };
      const MARK = { ex: 0, ask: 0 };
      const base = Object.assign({}, home, POSE.neutral, torch, MARK, face('neutral', g));
      const back = (q, ms) => q.to(base, ms || 380, E.move);
      const tipTorch = () => b.tip(I.n, 13);

      // the story: the torch flicks on, a small bow to the house, back up on the mark
      tl.seq(b, 0).set({ hat: 1, [HI]: 1 }).to(Object.assign({}, torch, face('happy', g)), 300, E.back).wait(200)
        .to(Object.assign({ sy: 0.9, y: home.y + 3 * k }, POSE.tuck, torch, face('happy', { ly: 1.2 })), 240, E.soft).wait(160)
        .to(Object.assign({ sy: 1, y: home.y }, POSE.neutral, torch, face('neutral', g)), 320, E.settle);
      tl.seq(glow, 120).to({ o: 1 }, 260);
      tl.call(160, () => { const p = tipTorch(); K.sparks(p.x, p.y, 5, C.gold, 0.06); });

      const pool = [
        { name: 'scan', calm: true, fn(t) { // the torch sweeps from the guest to the reader, then the pass goes out to it
          const rp = K.readerPt;
          const q = t.seq(b, 0).to(Object.assign({ [AI]: I.s * 36, lean: I.s * 3 }, face('curious', g)), 260, E.antic)
            .to(Object.assign({ [AI]: -I.s * 14, lean: O.s * 3 }, face('curious', S.lookFrom(B, home.x, rp.x, rp.y))), 700, E.io)
            .to({ [AI]: I.s * 26, lean: 0 }, 240, E.io);
          K.scan(t, q, base, torch);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'punch', fn(t) { // clack, clack; the stub is flicked up, spins, lands on the middle card, wobbles, slides off, is caught and shown
          const s0 = K.tipAt(0, 17), s1 = K.tipAt(I.s * 22, 17);
          const q = t.seq(b, 0).to(Object.assign({ [AI]: I.s * 8, [HI]: 0, [HO]: 1, h2: 1, [AO]: O.s * 34, sy: 0.95 }, face('squint', { lx: O.s * 0.3, ly: -1.4 })), 240, E.move).wait(100);
          for (let i = 0; i < 2; i++) {
            q.to({ [AO]: O.s * 12, a2: I.s * 3, sy: 0.93 }, 90, E.in).call(() => {
              const p = b.tip(2, 14);
              for (let j = 0; j < 4; j++) K.fx.emit({ k: 'dot', x: p.x + (j - 1.5) * 2 * k, y: p.y, vx: (j - 1.5) * 0.025, vy: -0.06, g: 0.0013, life: 1100, sz: 1.3 * k, c: C.gold, fl: line, fout: 300 });
            }).to({ [AO]: O.s * 34, a2: 0, sy: 1 }, 180, E.settle).wait(100);
          }
          q.to(Object.assign({ [HO]: 0, [AO]: O.s * 18 }, face('happy', { ly: -1.2 })), 140, E.io)
            .to({ a2: O.s * -4, sy: 0.9, y: home.y + 2 * k }, 160, E.antic); // wind up the flick
          const fl = q.t;
          q.to({ a2: O.s * 8, sy: 1.08, y: home.y, h2: 0 }, 80, E.out).to(Object.assign({ a2: 0, sy: 1 }, face('curious', { ly: -1.8 })), 200, E.settle)
            .to(face('curious', { ly: -0.6 }), 280, E.io);
          const land = fl + 560;
          t.seq(stub, fl + 60).set({ x: s0.x, y: s0.y, r: 0, o: 1 }).arc({ x: s0.x + O.s * 4 * k, y: s0.y, r: O.s * 540 }, 500, 40, E.lin);
          t.seq(sc, land).set({ m: 1 });
          q.at(land).to(Object.assign({ sy: 0.93 }, face('squint', { ly: -1.7 })), 80, E.out);
          for (let i = 0; i < 4; i++) q.to({ rot: (i % 2 ? -1 : 1) * 5, a2: (i % 2 ? 1 : -1) * 7, sy: 1, lean: (i % 2 ? -1 : 1) * 2 }, 160, E.io);
          const slip = q.t;
          q.to(Object.assign({ rot: I.s * 4, a2: I.s * 10, [AI]: I.s * 22 }, face('startled', { lx: I.s * 0.8, ly: -1.2 })), 180, E.back);
          t.seq(sc, slip).set({ m: 0 });
          t.seq(stub, slip).set({ x: s0.x, y: s0.y, r: 0 }).arc({ x: s1.x, y: s1.y, r: I.s * 210 }, 300, 12 * k, E.io);
          t.seq(sc, slip + 300).set({ m: 2 });
          q.at(slip + 300).to(Object.assign({ rot: 0, a2: 0, sy: 0.93 }, face('aha', g)), 90, E.out)
            .to(Object.assign({ sy: 1, [AI]: I.s * 26, lean: I.s * 4 }, POSE.perk, { [AI]: I.s * 26 }, face('proud', g)), 260, E.back)
            .call(() => { const p = b.tip(I.n, 17); K.sparks(p.x, p.y, 6, C.gold, 0.07); }).wait(620);
          q.to({ [HI]: 1, lean: 0 }, 200, E.io);
          t.seq(stub, q.t - 200).to({ o: 0 }, 160);
          back(q, 320);
          return K.end(q);
        } },
        { name: 'dark', fn(t) { // the torch sputters out, the lamps sink; shake it, peer into it, bonk; the light comes back
          t.seq(glow, 0).to({ o: 0.3 }, 60).to({ o: 0.9 }, 60).to({ o: 0.15 }, 80).to({ o: 0.75 }, 60).to({ o: 0 }, 140);
          t.seq(K.lamp, 160).to({ lv: 0.14 }, 360, E.soft);
          const q = t.seq(b, 0).wait(300).to(Object.assign({ ex: 1, sy: 1.08, y: home.y - 3 * k }, face('startled', { lx: I.s * 0.4, ly: -1.2 })), 120, E.out)
            .to({ sy: 1, y: home.y }, 160, E.settle);
          for (let i = 0; i < 6; i++) q.to({ [AI]: I.s * (i % 2 ? 34 : 14), rot: (i % 2 ? 1 : -1) * 2, ex: i > 2 ? 0 : 1 }, 70, E.io);
          q.call(() => { const p = tipTorch(); K.fx.emit({ k: 'puff', x: p.x, y: p.y, vy: -0.03, life: 600, sz: 2 * k, c: C.line, a: 0.2, fout: 400 }); })
            .to(Object.assign({ [AI]: I.s * 4, rot: 0, lean: I.s * 2, ex: 0 }, face('worried', { lx: I.s * 0.3, ly: -1.6 })), 260, E.move)
            .to(face('squint', { lx: I.s * 0.3, ly: -1.8 }), 120).wait(420)
            .to(Object.assign({ [AI]: I.s * 32, lean: I.s * 4 }, face('determined', { ly: -1 })), 180, E.antic)
            .to({ [AI]: O.s * 8, lean: 0 }, 100, E.in);
          const bonk = q.t;
          q.to(Object.assign({ sy: 0.8, sx: 1.12, y: home.y + 3 * k }, face('wince', { ly: 0.4 })), 80, E.out)
            .to({ sy: 1, sx: 1, y: home.y, [AI]: I.s * 26 }, 320, E.settle).wait(520)
            .to(face('sheepish', g), 200).wait(520)
            .to(Object.assign({}, POSE.perk, torch, face('proud', g)), 260, E.back).wait(420);
          t.seq(K.dz, bonk).to({ v: 1 }, 80).wait(700).to({ v: 0 }, 300);
          t.seq(glow, bonk + 60).to({ o: 1 }, 80, E.out);
          t.seq(K.lamp, bonk + 60).to({ lv: 0.55, all: 0.7 }, 100, E.out).to({ all: 0 }, 420, E.soft);
          t.call(bonk + 60, () => { const p = tipTorch(); K.sparks(p.x, p.y, 10, C.gold, 0.1); });
          back(q, 320);
          return K.end(q);
        } },
        { name: 'count', calm: true, fn(t) { // counts the house with the torch, loses count, recounts fast: got it
          const q = t.seq(b, 0).to(face('curious', g), 240);
          const num = (i, sz) => q.call(() => { const p = b.tip(I.n, 22); K.glyph(p.x, p.y - 6 * k, String(i + 1), C.gold, sz); });
          for (let i = 0; i < 3; i++) { q.to({ [AI]: I.s * (14 + i * 10), sy: 0.95, lean: I.s * 2 }, 160, E.io); num(i, 10); q.to({ sy: 1 }, 200, E.settle).wait(160); }
          q.to(Object.assign({ ask: 1, rot: I.s * 3, [AI]: I.s * 20 }, face('think', { lx: O.s * 0.5, ly: -1 })), 220, E.io).wait(520).to({ ask: 0, rot: 0 }, 140);
          for (let i = 0; i < 3; i++) { q.to({ [AI]: I.s * (14 + i * 10), sy: 0.95 }, 80, E.io); num(i, 7); q.to({ sy: 1 }, 100, E.out); }
          q.to(Object.assign({ ex: 1 }, face('aha', g)), 140, E.out);
          if (!K.idle) q.to({ sy: 0.9, sx: 1.06 }, 100, E.antic).arc({ y: home.y, sy: 1.06, sx: 0.96, ex: 0 }, 300, 12 * k).to({ sy: 0.92, sx: 1.06 }, 70, E.out).to({ sy: 1, sx: 1 }, 200, E.settle);
          else q.wait(300).to({ ex: 0 }, 160);
          q.to(Object.assign({}, POSE.perk, torch, face('proud', g)), 220, E.back).wait(400);
          back(q, 340);
          return K.end(q);
        } },
        { name: 'bow', calm: true, fn(t) { // a torch flourish, a deep welcome bow, bow tie first, and up again
          const q = t.seq(b, 0).to(Object.assign({ [AI]: I.s * 36, lean: I.s * 2 }, face('happy', g)), 240, E.back)
            .to(Object.assign({ sy: 0.84, y: home.y + 5 * k, rot: I.s * 5, [AI]: I.s * 10, [AO]: O.s * 32, lean: I.s * 3 }, face('happy', { lx: I.s * 0.2, ly: 1.6 })), 380, E.soft)
            .wait(K.idle ? 800 : 600)
            .to(Object.assign({ sy: 1.06, y: home.y, rot: 0, lean: 0 }, POSE.perk, torch, face('proud', g)), 260, E.back).wait(500);
          back(q, 340);
          return K.end(q);
        } },
      ];
      return {
        pool: K.idle ? pool.filter((p) => p.calm) : pool,
        frame(t) {
          K.frame(t);
          if (b.p[HI] > 0.5 && glow.p.o > 0.01) { const p = tipTorch(); glow.p.x = p.x; glow.p.y = p.y; glow.p.o *= 0.88 + 0.12 * Math.sin(t * 0.021) * Math.sin(t * 0.0071 + 1.3); } else glow.p.o = 0;
        },
      };
    },
  });
})(ErrorStage);
