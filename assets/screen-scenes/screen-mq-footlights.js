/* Marquee rest: "Footlights". The lip's lamps are the show: the Buddy conducts them, tap-dances light along them,
 * chases them to the reader, fixes the one that dies, polishes one, breathes with them. Moments: moments-B.md. */
(function (S) {
  'use strict';
  const { EASE: E, POSE, props: P } = S;
  const REST = 1300, LEAD = 1780; // LEAD: the scan act's three lamp chases (700 + 500 + 340 + 3 x 80) before the shared scan

  S.scene('screen-mq-footlights', {
    rest: REST, still: { t: REST + 20, gag: 'scan', u: LEAD + S.mqbPeak }, gap: [900, 2200],
    build(ctx) {
      const { C, tl } = ctx, B = S.stageBase(ctx, { surface: 'mq' }), K = S.mqB(ctx, B), { b, k, home, face, L } = B, g = B.guest;
      const { I, O, AI, AO, RO, HO } = K, side = L.side, lampY = L.floor + 3 * k;
      b.hold(2, P.held.baton).hold(O.n, P.held.rag);
      const MARK = { ex: 0, ask: 0, h2: 0, a2: 0 };
      const base = Object.assign({}, home, POSE.neutral, MARK, face('neutral', g));
      const back = (q, ms) => q.to(base, ms || 380, E.move);
      const toward = (i, amt) => ({ lx: Math.max(-1.2, Math.min(1.2, ((K.lampX(i) - home.x) / (40 * k)) * (amt || 1))), ly: 1.4 }); // eyes down to lamp i
      const lampSparks = (i, nS) => K.sparks(K.lampX(i), lampY, nS || 8, C.gold, 0.08);
      const aimAt = (i) => Math.max(-30, Math.min(30, ((K.lampX(i) - home.x) / (60 * k)) * 30)); // the baton toward lamp i

      // the story: the lamps come up from the guest's end while the Buddy lifts its arms to them
      tl.seq(K.lamp, 0).set({ lv: 0.1, cnt: 0, hi: 0.55 }).to({ cnt: Math.max(1, K.n) }, 700, E.io).set({ cnt: -1, lv: 0.55, hi: 1 });
      tl.seq(b, 0).to(Object.assign({}, POSE.up, face('happy', { lx: -side * 0.6, ly: 1 })), 400, E.back)
        .to(face('happy', { lx: side * 0.6, ly: 1 }), 400, E.io).wait(100)
        .to(Object.assign({}, POSE.neutral, face('neutral', g)), 360, E.settle);

      const pool = [
        { name: 'conduct', fn(t) { // baton up, two taps, each downbeat lights a lamp; one stays dark; stomp; finale
          const dark = K.li(0.75), order = Array.from({ length: K.n }, (_, j) => K.li(K.n < 2 ? 0 : j / (K.n - 1)));
          t.seq(K.lamp, 0).to({ lv: 0.12 }, 320, E.soft).set({ oi: dark, out: 1, hi: 0.95 });
          const q = t.seq(b, 0).to(Object.assign({ h2: 1, a2: 0, sy: 1.04 }, POSE.tuck, face('determined', { ly: -0.4 })), 300, E.back).wait(200);
          for (let i = 0; i < 2; i++) q.to({ a2: O.s * 6, sy: 1 }, 90, E.in).call(() => { const p = b.tip(2, 2); K.fx.emit({ k: 'ring', x: p.x, y: p.y, sz: 2.4 * k, grow: 1.6, life: 360, c: C.gold, a: 0.8, fout: 260 }); }).to({ a2: 0 }, 220, E.settle);
          q.wait(120);
          t.seq(K.lamp, q.t).set({ cnt: 0 });
          order.forEach((li, j) => {
            const a = aimAt(li);
            q.to(Object.assign({ a2: a - 8 * Math.sign(a || 1), sy: 1.03 }, face('determined', toward(li, 0.8))), 90, E.in)
              .to({ a2: a, sy: 0.96 }, 70, E.out);
            t.seq(K.lamp, q.t - 70).to({ cnt: j + 1 }, 110, E.out);
            q.to({ sy: 1 }, 110, E.settle);
          });
          // the dark one
          q.to(Object.assign({ a2: aimAt(dark) }, face('flat', toward(dark))), 160, E.io).wait(500)
            .to(Object.assign({ a2: aimAt(dark) * 1.1, ask: 1, rot: O.s * 2 }, face('think', toward(dark))), 200, E.io).wait(380)
            .to(Object.assign({ ask: 0, sy: 1.1, rot: 0 }, face('determined', toward(dark))), 160, E.antic);
          const stomp = q.t;
          q.to({ sy: 0.82, sx: 1.1, y: home.y + 2 * k }, 70, E.in).to({ sy: 1, sx: 1, y: home.y }, 260, E.settle);
          t.seq(K.lamp, stomp + 60).to({ out: 0 }, 60, E.out).set({ oi: -1 });
          t.call(stomp + 60, () => { lampSparks(dark, 10); const p = b.at(48, 72); K.fx.emit({ k: 'puff', x: p.x, y: p.y, life: 500, sz: 4 * k, c: C.line, a: 0.25, fout: 300 }); });
          // finale
          q.wait(140).to(Object.assign({}, POSE.up, { a2: 0, sy: 1.06 }, face('proud', g)), 240, E.back);
          const fin = q.t;
          t.seq(K.lamp, fin - 120).to({ all: 0.8 }, 120, E.out).to({ all: 0.1 }, 600, E.soft);
          q.wait(700).to(Object.assign({ sy: 0.86, y: home.y + 4 * k, rot: I.s * 4, a2: I.s * 20 }, POSE.tuck, face('happy', { ly: 1.6 })), 320, E.soft).wait(420)
            .to(Object.assign({ sy: 1, y: home.y, rot: 0, h2: 0 }, POSE.neutral, face('happy', g)), 300, E.settle);
          t.seq(K.lamp, q.t - 300).to({ lv: 0.55, all: 0 }, 300, E.soft).set({ cnt: -1, hi: 1 });
          back(q, 300);
          return K.end(q);
        } },
        { name: 'tap', fn(t) { // a tap dance: each stomp sends a pulse of light out along the lip; a spin; jazz hands
          const mp = K.pos(K.mi), ds = [260, 230, 200, 170, 150, 130];
          const q = t.seq(b, 0).to(Object.assign({ [AO]: O.s * 22, [AI]: I.s * 22 }, face('happy', { ly: 1 })), 220, E.back);
          ds.forEach((d, i) => {
            const l = i % 2 ? 1 : -1;
            q.to({ lean: l * 4, rot: l * 2, sy: 1.04, y: home.y - 2 * k }, d * 0.45, E.out).to({ sy: 0.9, sx: 1.05, y: home.y }, d * 0.2, E.in);
            const at = q.t;
            t.seq(K.lamp, at).set({ ph: mp, am: 0.6, w: 0.22 }).to({ ph: l * side > 0 ? 1.2 : -0.2 }, 300, E.lin).set({ am: 0 });
            t.call(at, () => { const p = b.at(48 + l * 14, 74); K.fx.emit({ k: 'puff', x: p.x, y: p.y, vx: l * 0.02, life: 420, sz: 2 * k, c: C.line, a: 0.14, fout: 260 }); });
            q.to({ sy: 1, sx: 1 }, d * 0.35, E.settle);
          });
          q.to(Object.assign({ lean: 0, rot: 0, sx: 0.12 }, face('happy', { lx: -side, ly: 0 })), 110, E.in).to(face('happy', { lx: side }), 0)
            .to({ sx: 1 }, 140, E.out);
          q.to(Object.assign({ sy: 1.06 }, POSE.up, face('proud', g)), 180, E.back);
          const jazz = q.t;
          for (let i = 0; i < 6; i++) q.to({ a1: POSE.up.a1 + (i % 2 ? 4 : -4), a3: POSE.up.a3 + (i % 2 ? -4 : 4) }, 60, E.io);
          t.seq(K.lamp, jazz).to({ all: 0.85 }, 100, E.out).wait(300).to({ all: 0 }, 500, E.soft);
          q.wait(300);
          back(q, 360);
          return K.end(q);
        } },
        { name: 'scan', calm: true, fn(t) { // three lamp chases, each faster, the eyes riding them, then the pass out where they land
          let at = 0;
          const q = t.seq(b, 0);
          [700, 500, 340].forEach((d, i) => {
            t.seq(K.lamp, at).set({ ph: -0.2, am: 0.65, w: 0.24 }).to({ ph: 1.2 }, d, E.io).set({ am: 0 });
            q.at(at).to(face(i ? 'happy' : 'curious', { lx: -side * 0.9, ly: 1.2 }), 60).to(Object.assign({ lean: O.s * 2 }, face(i ? 'happy' : 'curious', { lx: side * 0.9, ly: 1.2 })), d - 60, E.io);
            at += d + 80;
          });
          q.at(at); // = LEAD
          K.scan(t, q, base, {}, { lampsBeckon: true });
          back(q, 360);
          return K.end(q);
        } },
        { name: 'fix', fn(t) { // the lamp in front flickers and dies; a tap, a shake; wind up; STOMP; it jumps in fright
          const m = K.mi;
          t.seq(K.lamp, 0).set({ oi: m, fk: 1 }).wait(800).to({ out: 1, fk: 0 }, 80);
          const q = t.seq(b, 0).wait(200).to(face('curious', toward(m)), 200).wait(600)
            .to(Object.assign({ ask: 1 }, face('worried', toward(m))), 160);
          for (let i = 0; i < 2; i++) q.to({ sy: 0.95, y: home.y + 1 * k }, 80, E.in).to({ sy: 1, y: home.y }, 160, E.settle).wait(120);
          q.to({ ask: 0 }, 100);
          for (let i = 0; i < 4; i++) q.to({ rot: i % 2 ? -3 : 3, lean: i % 2 ? -2 : 2 }, 80, E.io);
          q.to(Object.assign({ rot: 0, lean: 0 }, face('flat', toward(m))), 120).wait(360)
            .to(Object.assign({ sy: 1.12 }, POSE.up, face('determined', toward(m))), 320, E.antic).wait(140);
          const stomp = q.t;
          q.to(Object.assign({ sy: 0.8, sx: 1.12, y: home.y + 2 * k }, POSE.tuck), 70, E.in);
          t.seq(K.lamp, stomp + 60).to({ out: 0, all: 1 }, 60, E.out).set({ oi: -1 }).to({ all: 0 }, 500, E.soft);
          t.call(stomp + 60, () => { for (let i = 0; i < K.n; i++) lampSparks(i, 4); lampSparks(m, 8); });
          q.to(Object.assign({ sy: 1.06, sx: 0.96, ex: 1 }, face('startled', g)), 90, E.out)
            .arc({ y: home.y, sy: 1.08, sx: 0.95 }, 340, 14 * k, E.io).to({ sy: 0.9, sx: 1.06 }, 70, E.out)
            .to({ sy: 1, sx: 1, ex: 0 }, 220, E.settle).wait(200)
            .to(Object.assign({}, POSE.perk, face('proud', g)), 240, E.back).wait(480);
          back(q, 340);
          return K.end(q);
        } },
        { name: 'polish', calm: true, fn(t) { // polishes the reader lamp till it shines too bright: a card for a visor, two nods
          const r = K.ri;
          const q = t.seq(b, 0).to(Object.assign({ [HO]: 1, [AO]: O.s * 100, [RO]: -10, lean: O.s * 4, sy: 0.92, y: home.y + 1 * k }, face('determined', toward(r))), 380, E.move);
          t.seq(K.lamp, 0).set({ si: r });
          for (let i = 0; i < 4; i++) {
            q.to({ [AO]: O.s * 96, lean: O.s * 3 }, 160, E.io).to({ [AO]: O.s * 108, lean: O.s * 5 }, 160, E.io);
            t.seq(K.lamp, q.t - 320).to({ sh: (i + 1) * 0.2 }, 320, E.io);
          }
          t.seq(K.lamp, q.t).to({ sh: 1 }, 160, E.out);
          t.call(q.t + 60, () => { const p = { x: K.lampX(r), y: lampY }; K.sparks(p.x, p.y, 5, C.gold, 0.05); });
          q.to(Object.assign({ [AO]: O.s * 30, [RO]: 0, [HO]: 0, lean: I.s * 3, sy: 1, y: home.y, [AI]: -I.s * 8 }, face('squint', toward(r, 0.6))), 300, E.move).wait(380);
          for (let i = 0; i < 2; i++) q.to({ sy: 0.96, y: home.y + 1 * k }, 140, E.io).to({ sy: 1, y: home.y }, 180, E.settle);
          q.to(face('happy', g), 200).wait(300);
          t.seq(K.lamp, q.t).to({ sh: 0 }, 500, E.soft).set({ si: -1 });
          back(q, 360);
          return K.end(q);
        } },
        { name: 'pulse', calm: true, fn(t) { // the row breathes and the Buddy sways with it
          const q = t.seq(b, 0).to(face('happy', { ly: 1 }), 200);
          const lp = t.seq(K.lamp, 0);
          for (let i = 0; i < 3; i++) {
            lp.to({ lv: 0.9 }, 600, E.io).to({ lv: 0.25 }, 600, E.io);
            q.to({ rot: 3, lean: 2, sy: 1.03 }, 600, E.io).to({ rot: -3, lean: -2, sy: 0.98 }, 600, E.io);
          }
          lp.to({ lv: 0.55 }, 400, E.io);
          q.to(Object.assign({ rot: 0, lean: 0, sy: 1 }, face('happy', g)), 400, E.io);
          back(q, 300);
          return K.end(q);
        } },
      ];
      return { pool: K.idle ? pool.filter((p) => p.calm) : pool, frame(t) { K.frame(t); } };
    },
  });
})(ErrorStage);
