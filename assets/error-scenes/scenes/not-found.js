/* 404 not-found: "Looking for it". There is nothing on this page but the Buddy, searching it from the edges: it pops up
 * somewhere, looks, comes up short, ducks, and tries another edge. Forever, and never the same edge twice running. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, clamp, rel, gaze } = S;
  const sin = Math.sin, cos = Math.cos, RAD = Math.PI / 180;

  // ---- beats (ms from mount), durations, pauses: tune here
  const T = { first: 120, rest: 2720 }; // the first pop-up is the story: in sight by 300 ms, gone by rest
  const D = { pop: 380, zip: 220, glance: 200, hold: 320, sigh: 440 };
  const GAP = [600, 1500]; // pause between pop-ups
  const PEEK = { tips: 12, fin: 17, eyes: 41, face: 47, full: 57, corner: 82 }; // how much of the Buddy clears an edge, in its units
  const STRIP = [300, 1300, 2300, 4300, 6400, 8600, 11000, 13500, 16500, 20000, 24000]; // review frames: the story, then into the loop
  const CAP = 24;

  S.scene('not-found', {
    rest: T.rest, still: { t: T.rest + 20, gag: 'still', u: 600 }, gap: GAP, strip: STRIP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, u = L.u, W = L.W, H = L.H, card = L.card;
      // The stage: the free area's edges. Wide: top, bottom, right, and the card's own edges on the left. Phone: top, left, right, and the card's top edge.
      const Z = L.wide ? { x0: L.free.x, x1: W, y0: 0, y1: H } : { x0: 0, x1: W, y0: 0, y1: card.y };
      const zcx = (Z.x0 + Z.x1) / 2, zcy = (Z.y0 + Z.y1) / 2, mx = 0.62 * u, my = 0.6 * u;
      const face = (m, more) => Object.assign({}, M[m], more);
      const pick = (a) => a[Math.floor(rng() * a.length)];
      const span = (a, b) => a + rng() * (b - a);
      const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

      const grid = Math.round(20 * k);
      ctx.bg(`background-image:radial-gradient(circle,color-mix(in srgb,var(--l) 26%,transparent) 1px,transparent 1.6px);background-size:${grid}px ${grid}px`);
      const fx = ctx.fx(4, CAP);
      const b = ctx.buddy({ z: 5, pose: { o: 0, legs: 0, attn: 0.3 } });
      b.hold(2, P.held.lens); // the one prop, and only on some pop-ups

      // ---- places to look from. A spot is a point on an edge, the way the Buddy's head points there, and which side of the stage it is.
      const spot = (ex, ey, rot, side, behind) => ({ ex, ey, rot, side, behind: !!behind, ux: sin(rot * RAD), uy: -cos(rot * RAD), tx: cos(rot * RAD), ty: sin(rot * RAD) });
      const at = (sp, ext, slide) => { const d = k * (ext - PEEK.full), s = (slide || 0) * k; return { x: sp.ex + sp.ux * d + sp.tx * s, y: sp.ey + sp.uy * d + sp.ty * s, rot: sp.rot }; };
      const inX = () => span(Z.x0 + mx, Z.x1 - mx), inY = () => span(Z.y0 + my, Z.y1 - my);
      const cardRight = (y) => spot(card.x + card.w, y == null ? span(card.y + 0.28 * card.h, card.y + 0.72 * card.h) : y, 90, 'C', true);
      const cardTop = (x) => spot(x == null ? (L.wide ? card.x + span(0.3, 0.7) * card.w : inX()) : x, card.y, 0, 'C', true);
      const OPT = { // sides: T, B, L, R, and C for the card. A corner is on two.
        top: [{ side: 'T', mk: (x) => spot(x == null ? inX() : x, Z.y0, 180, 'T') }],
        bottom: [L.wide ? { side: 'B', mk: (x) => spot(x == null ? inX() : x, H, 0, 'B') } : { side: 'C', mk: cardTop }],
        right: [{ side: 'R', mk: (y) => spot(W, y == null ? inY() : y, -90, 'R') }],
        left: [L.wide ? { side: 'C', mk: cardRight } : { side: 'L', mk: (y) => spot(0, y == null ? inY() : y, 90, 'L') }],
        card: L.wide ? [{ side: 'C', mk: cardRight }].concat(card.y > 62 * k ? [{ side: 'C', mk: cardTop }] : []) : [{ side: 'C', mk: cardTop }],
        corner: L.wide ? [{ side: 'TR', mk: () => spot(W, 0, -135, 'TR') }, { side: 'BR', mk: () => spot(W, H, -45, 'BR') }] : [{ side: 'TL', mk: () => spot(0, 0, 135, 'TL') }, { side: 'TR', mk: () => spot(W, 0, -135, 'TR') }],
      };
      const ANY = ['top', 'bottom', 'left', 'right'];
      const clash = (a, c) => { for (let i = 0; i < a.length; i++) if (c.indexOf(a[i]) >= 0) return true; return false; };
      const open = (kinds, avoid) => { const ok = []; kinds.forEach((kd) => OPT[kd].forEach((o) => { if (!clash(o.side, avoid)) ok.push(o); })); return ok; };
      const choose = (kinds, avoid) => { const ok = open(kinds, avoid); return pick(ok.length ? ok : OPT[kinds[0]]).mk(); };
      const eyes = (pos, tx, ty, amt) => gaze(pos.x + sin(pos.rot * RAD) * 28 * k, pos.y - cos(pos.rot * RAD) * 28 * k, tx, ty, pos.rot, amt == null ? 2 : amt);

      // ---- dust where it breaks an edge (not behind the card: there is no edge to break)
      const puff = (x, y, vx, vy) => fx.emit({ k: 'puff', x, y, vx: 0.05 * vx, vy: 0.05 * vy, sz: 4.5 * k, grow: 1.9, c: C.muted, a: 0.28, life: 440, fout: 360 });
      const dust = (sp, slide) => {
        if (sp.behind) return;
        const s = (slide || 0) * k, x = sp.ex + sp.tx * s, y = sp.ey + sp.ty * s;
        puff(x - sp.tx * 16 * k, y - sp.ty * 16 * k, -sp.tx + sp.ux * 0.5, -sp.ty + sp.uy * 0.5);
        puff(x + sp.tx * 16 * k, y + sp.ty * 16 * k, sp.tx + sp.ux * 0.5, sp.ty + sp.uy * 0.5);
      };

      // ---- acting phrases the pop-ups share: three ways in, four ways out, the looks between
      const CLEAN = { o: 1, s: 1, clip: 0, ask: 0, ex: 0, sweat: 0, h1: 0, h2: 0, h3: 0, legs: 0, sh: 0, l1: 0, l2: 0, attn: 0.3 };
      const hide = (sp, mood, more) => Object.assign({}, CLEAN, POSE.neutral, face(mood), at(sp, -8), more);
      const enter = (q, sp, ext, mood, more, how) => {
        q.set(hide(sp, mood, more));
        if (how === 'creep') q.to(at(sp, Math.min(ext, PEEK.eyes) - 5), 620, E.soft).wait(200).to(at(sp, ext), 300, E.back); // eyes over the edge, then the rest
        else if (how === 'tips') q.to(at(sp, PEEK.tips), 240, E.out).to({ a2: rel(-9) }, 150, E.io).to({ a2: rel(18) }, 210, E.io).to({ a2: rel(-9) }, 150, E.io).wait(90).to(at(sp, ext), D.pop, E.back); // the passes feel about first
        else q.set({ sx: 0.93, sy: 1.1 }).call(() => dust(sp)).to(Object.assign(at(sp, ext), { sx: 1, sy: 1 }), D.pop, E.back);
        return q;
      };
      const leave = (q, sp, ext, slide, how) => {
        slide = slide || 0;
        how = how || pick(['zip', 'zip', 'sink', 'slide']);
        if (how === 'sink') q.to(Object.assign({ ask: 0, lean: 0 }, face('sad')), 200, E.io).to(Object.assign(at(sp, Math.min(ext, PEEK.eyes), slide), { sx: 1.03, sy: 0.95 }), 480, E.heavy).to({ lx: 0, ly: -1.8 }, 180, E.io).wait(240).to(at(sp, -10, slide), 400, E.qi); // gives up; the eyes go last
        else if (how === 'slide') { // embarrassed: it edges away along the edge, still looking at you
          const d = pick([-1, 1]);
          q.to(Object.assign({ ask: 0, lean: 0, attn: 0.8 }, face('sheepish', { lx: -1.2 * d, ly: 0.3 })), 200, E.io).wait(280)
            .to(Object.assign(at(sp, Math.min(ext, PEEK.eyes + 2), slide + d * 22), { lean: -4 * d }), 560, E.io).to(Object.assign(at(sp, -10, slide + d * 58), { lean: -8 * d }), 420, E.qi);
        } else if (how === 'yank') { // something has it by the leg
          q.to(Object.assign({ ex: 1, ask: 0, lean: 0 }, face('startled')), 90, E.out).to(Object.assign(at(sp, ext + 4, slide), { sx: 0.96, sy: 1.06 }), 100, E.out).wait(170)
            .call(() => dust(sp, slide)).to(Object.assign(at(sp, -14, slide), { sx: 0.9, sy: 1.14, r1: 7, r2: 10, r3: 7 }), 180, E.qi);
        } else q.to({ lx: 0, ly: 1.8, ask: 0, lean: 0 }, 110, E.io).to(Object.assign(at(sp, ext + 5, slide), { sx: 0.95, sy: 1.07 }), 120, E.out).call(() => dust(sp, slide)).to(Object.assign(at(sp, -10, slide), { sx: 1, sy: 1 }), D.zip, E.qi); // zip
        return q.set({ o: 0, ex: 0, lean: 0, sweat: 0 });
      };
      const glance = (q, lx, ly, hold, lean) => q.to({ lx, ly, lean: lean || 0 }, D.glance, E.io).wait(hold == null ? D.hold : hold);
      const comeUpShort = (q) => q.to(Object.assign({ ask: 0, lean: 0 }, face('sad')), 200, E.io).to({ sx: 1.03, sy: 0.95 }, D.sigh, E.io);

      // ---- the story is the first pop-up: up, left, right, nothing, down
      const sp0 = L.wide ? OPT.bottom[0].mk(zcx + 0.12 * u) : cardTop(zcx);
      let last = sp0.side; // the side it was last seen at
      tl.seq(b, 0).set(hide(sp0, 'curious', { sx: 0.93, sy: 1.1 }))
        .at(T.first).call(() => dust(sp0)).to(Object.assign(at(sp0, PEEK.face + 4), { sx: 1, sy: 1 }), 340, E.back)
        .to({ lx: -2.3, ly: -0.3, lean: 3 }, 130, E.out).wait(330)
        .to({ lx: 2.3, lean: -3 }, 180, E.io).wait(380)
        .to(Object.assign({ lean: 0, ask: 1 }, face('curious', { lx: 0, ly: -1.6 })), 200, E.io).wait(420) // not up there either
        .to(Object.assign({ ask: 0 }, face('flat', { lx: 0, ly: 1.4 })), 160, E.io)
        .to(Object.assign(at(sp0, PEEK.face + 9), { sx: 0.95, sy: 1.07 }), 120, E.out).call(() => dust(sp0)).to(Object.assign(at(sp0, -10), { sx: 1, sy: 1 }), D.zip, E.qi).set({ o: 0 });

      // ---- the pop-ups. Each gets a spot on a side it was not just at, starts and ends out of sight, and returns the side it ended on if that changed.
      const POPS = [
        { name: 'rise', from: ANY, fn(g, sp) { // slowly, eyes first; a long look each way; sinks, eyes last
          const q = g.seq(b, 0);
          enter(q, sp, PEEK.eyes, 'curious', { a1: -10, a3: 10 }, 'creep');
          glance(q, -2.2, -0.3, 400, 3); glance(q, 2.2, -0.3, 440, -3); glance(q, 0, -1.4, 200);
          comeUpShort(q);
          leave(q, sp, PEEK.eyes, 0, 'sink');
        } },
        { name: 'pop', from: ANY, fn(g, sp) { // up fast, two snap looks, gone
          const q = g.seq(b, 0);
          enter(q, sp, PEEK.face, 'curious', {}, 'pop');
          q.to({ lx: -2.3, ly: 0 }, 110, E.out).wait(230).to({ lx: 2.3 }, 130, E.io).wait(260).to(face('flat', { lx: 0, ly: 0 }), 160, E.io).wait(200);
          leave(q, sp, PEEK.face, 0, 'zip');
        } },
        { name: 'bat', from: ['top'], fn(g, sp) { // hangs in upside down and swings to see further
          const ext = PEEK.face + 3, q = g.seq(b, 0);
          enter(q, sp, ext, 'curious', { r1: 5, r2: 8, r3: 5 }, 'pop');
          q.to({ lx: 2.2, ly: 0.4 }, 140, E.io).to({ rot: 190 }, 460, E.io).wait(140)
            .to({ lx: -2.2 }, 150, E.io).to({ rot: 171 }, 620, E.io).wait(160)
            .to({ lx: 0, ly: -2 }, 150, E.io).to({ rot: 183 }, 420, E.io).to({ rot: 180 }, 240, E.settle).wait(120)
            .to(Object.assign({ ask: 1 }, face('flat', { lx: 0, ly: -1.6 })), 180, E.io).wait(440)
            .to(Object.assign({ ask: 0 }, at(sp, ext + 5)), 130, E.out).to(Object.assign(at(sp, PEEK.fin), { r1: 9, r2: 12, r3: 9 }), 300, E.in).wait(160).to(at(sp, -12), 200, E.qi).set({ o: 0 }); // hauls itself back up, passes last
        } },
        { name: 'lean', from: ['left', 'right'], fn(g, sp) { // sideways out of a side: cranes up the page, hangs down it
          const ext = PEEK.full - 7, d = sp.rot > 0 ? 1 : -1, q = g.seq(b, 0);
          enter(q, sp, PEEK.eyes, 'curious', {}, 'creep');
          q.to({ lx: -2.2 * d, ly: -0.8 }, 160, E.io).ov(Object.assign(at(sp, ext), { rot: sp.rot - 12 * d, a1: -26, a3: 26 }), 420, E.back).wait(400)
            .to({ lx: 2.2 * d, ly: -0.4 }, 170, E.io).to({ rot: sp.rot + 13 * d }, 560, E.io).wait(440)
            .to(Object.assign({ rot: sp.rot }, face('flat', { lx: 0, ly: -1.2 })), 300, E.io).to({ ask: 1 }, 120, E.out).wait(400);
          leave(q, sp, ext, 0, pick(['sink', 'zip']));
        } },
        { name: 'grip', from: ['bottom', 'left', 'right', 'card'], fn(g, sp) { // two hands on the edge, a chin-up, and the arms give out
          const q = g.seq(b, 0);
          q.set(hide(sp, 'determined', { a1: -34, a3: 34, r1: -24, r3: -24, r2: -34 })).set(at(sp, 18))
            .wait(140).to({ r1: 3 }, 200, E.back).wait(180).to({ r3: 3 }, 200, E.back).wait(260) // one hand, then the other
            .to(at(sp, 14), 180, E.io) // sags: the wind-up
            .ov(Object.assign(at(sp, 45), { a1: -70, a3: 70, r1: -1, r3: -1, sweat: 1 }, face('wince')), 480, E.back) // heaves its chin over
            .to(face('curious', { lx: -2.2, ly: -0.3 }), 180, E.io).wait(340).to({ lx: 2.2 }, D.glance, E.io).wait(360)
            .to(face('worried', { lx: 0, ly: 0.6 }), 160, E.io)
            .to(at(sp, 43), 90, E.io).to(at(sp, 45), 90, E.io).to(at(sp, 42), 90, E.io).to(at(sp, 44), 90, E.io) // trembles
            .to(Object.assign({ r3: -24, ex: 1 }, face('startled', { lx: 0, ly: 0.6 })), 110, E.in) // one hand slips
            .to(Object.assign(at(sp, 37), { rot: sp.rot + 9 }), 200, E.out)
            .to({ a3: 28, r3: 2 }, 130, E.out).to({ a3: 52, r3: -6 }, 120, E.io).to({ a3: 26, r3: 3 }, 120, E.out) // grabs at the air
            .to({ r1: -24, ex: 0 }, 100, E.in).to(Object.assign(at(sp, -16), { rot: sp.rot + 16 }), 260, E.qi).set({ o: 0, sweat: 0 });
        } },
        { name: 'periscope', from: ['bottom', 'top'], fn(g, sp) { // one pass slides along the edge like a fin, then the eyes come up
          const dw = sp.ex > zcx ? -1 : 1, ld = dw * sp.tx, run = (Math.abs(clamp(sp.ex + dw * 84 * k, Z.x0 + mx, Z.x1 - mx) - sp.ex) / k) * ld, q = g.seq(b, 0);
          q.set(hide(sp, 'determined', { a1: -6, a3: 6, r1: -24, r3: -24, r2: 5 })).to(at(sp, PEEK.fin), 340, E.back)
            .to({ a2: -24 * ld }, 220, E.io).wait(100).to({ a2: 26 * ld }, 360, E.soft).wait(120).to({ a2: -8 * ld }, 160, E.io) // scans, then winds up
            .par({ a2: 16 * ld }, 280, E.out).par({ a2: -6 * ld }, 300, E.io, 540).to(at(sp, PEEK.fin, run), 840, E.io).to({ a2: 0 }, 240, E.settle)
            .to(Object.assign(at(sp, PEEK.eyes, run), { a1: -18, a3: 18, r1: 0, r2: 0, r3: 0 }, face('curious')), 360, E.back);
          glance(q, -2.2, -0.4, 260, 3); glance(q, 2.2, -0.4, 300, -3);
          q.to(Object.assign({ lean: 0 }, face('flat', { lx: 0, ly: 0 })), 180, E.io).wait(220);
          leave(q, sp, PEEK.eyes, run, pick(['sink', 'zip']));
        } },
        { name: 'lens', from: ANY, fn(g, sp) { // the magnifying glass: a slow sweep and a false alarm
          const ext = PEEK.face + 2, d = pick([-1, 1]), q = g.seq(b, 0);
          enter(q, sp, ext, 'determined', { h2: 1, r2: -44 }, 'pop');
          q.to({ lx: -1.8 * d, ly: -0.8 }, 140, E.io).to({ r2: 3, a2: -32 * d }, 380, E.back).to(face('squint', { lx: -1.8 * d, ly: -0.8 }), 160, E.io).wait(200)
            .par({ a2: 30 * d }, 980, E.soft, 120).to({ lx: 1.6 * d }, 900, E.soft).wait(220) // the sweep; the eyes go first
            .to(Object.assign(at(sp, ext + 5), face('aha', { lx: 1.9 * d, ly: -0.9 }), { ex: 1 }), 150, E.back).wait(300) // something?
            .to(Object.assign({ a2: 38 * d, r2: 8, ex: 0 }, face('squint', { lx: 2 * d, ly: -0.9 })), 260, E.io).wait(500) // closer
            .to(Object.assign(at(sp, ext), face('flat', { lx: d, ly: -0.4 })), 240, E.io).wait(200) // a speck
            .to({ a2: 0, r2: -44 }, 320, E.in).to({ lx: 0, ly: 0 }, 140, E.io);
          leave(q, sp, ext, 0, pick(['sink', 'zip']));
        } },
        { name: 'ask-you', from: ANY, fn(g, sp) { // looks about, then straight at you: you have not seen it either?
          const ext = PEEK.full - 2, q = g.seq(b, 0);
          enter(q, sp, ext, 'curious', {}, 'pop');
          glance(q, -2.2, -0.2, 260, 3); glance(q, 2.2, -0.2, 300, -3);
          q.to(Object.assign({ lean: 0, attn: 1 }, face('neutral', { lx: 0, ly: 0.2 })), 220, E.io).wait(260)
            .to({ ask: 1 }, 120, E.out).ov(Object.assign({}, POSE.shrug, face('sad', { lx: 0, ly: 0.2 })), 260, E.back).wait(700)
            .ov(Object.assign({ ask: 0 }, POSE.neutral), 240, E.io);
          leave(q, sp, ext, 0, 'slide');
        } },
        { name: 'card', from: ['card'], fn(g, sp) { // out from behind the card: reads it, and it says the same
          const ext = PEEK.full - 3, pos = at(sp, ext), ty = card.y + 0.34 * card.h, q = g.seq(b, 0);
          const l0 = eyes(pos, card.x + 0.22 * card.w, ty, 2.3), l1 = eyes(pos, card.x + 0.78 * card.w, ty + 0.1 * card.h, 2.3);
          enter(q, sp, PEEK.eyes, 'curious', {}, 'creep');
          glance(q, -2, -0.4, 200, 3); glance(q, 2, -0.4, 220, -3);
          q.to(Object.assign({ lean: 0 }, l0), 180, E.io).ov(Object.assign({}, pos, { fan: 5 }), 360, E.back).wait(260) // up for a proper look down at the card
            .to(l1, 620, E.soft).wait(160).to(l0, 200, E.io).to(l1, 520, E.soft).wait(200) // reads it, twice
            .to(Object.assign({ fan: 0, attn: 1 }, face('flat', { lx: 0, ly: 0.2 })), 220, E.io).wait(240) // then at you
            .to({ ask: 1 }, 120, E.out).ov({ a1: -42, a3: 42, r2: -6 }, 220, E.back).wait(560).to({ ask: 0 }, 120, E.io);
          leave(q, sp, ext, 0, 'sink');
        } },
        { name: 'double-take', from: ANY, fn(g, sp) { // nothing, starts back down, and: wait. No
          const d = pick([-1, 1]), top = PEEK.full - 4, q = g.seq(b, 0);
          enter(q, sp, PEEK.face, 'curious', {}, 'pop');
          glance(q, 2.2 * d, -0.2, 300, -3 * d);
          q.to(Object.assign({ lean: 0 }, face('flat', { lx: 0, ly: 1.2 })), 160, E.io).to(at(sp, 24), 280, E.in)
            .to(Object.assign(at(sp, top), face('startled', { lx: -2.4 * d, ly: -0.3 }), { ex: 1, sx: 0.95, sy: 1.08 }), 170, E.back).to({ sx: 1, sy: 1 }, 240, E.settle).wait(240)
            .to(Object.assign(at(sp, top, -8 * d), face('squint', { lx: -2.4 * d, ly: -0.3 }), { ex: 0, lean: 6 * d }), 300, E.io).wait(500) // leans toward it and peers
            .to(Object.assign({ lean: 0 }, at(sp, PEEK.face), face('flat', { lx: -d, ly: 0 })), 280, E.io).wait(280);
          leave(q, sp, PEEK.face, 0, 'zip');
        } },
        { name: 'corner', from: ['corner'], fn(g, sp) { // round a corner: along one edge, along the other
          const q = g.seq(b, 0);
          q.set(hide(sp, 'curious', { a1: -24, a3: 24 })).to(at(sp, 52), 620, E.soft).wait(160);
          glance(q, -2.2, 0.5, 280); glance(q, 2.2, 0.5, 300);
          q.to({ lx: 0, ly: -1.2 }, 150, E.io).ov(Object.assign(at(sp, PEEK.corner), { a1: -44, a3: 44 }), 380, E.back).wait(300) // further in
            .to(Object.assign({ ask: 1 }, face('flat', { lx: 0, ly: -1.2 })), 180, E.io).wait(460)
            .to({ ask: 0, ly: 1.6 }, 120, E.io).to(Object.assign(at(sp, PEEK.corner + 5), { sx: 0.95, sy: 1.07 }), 120, E.out).to(Object.assign(at(sp, -10), { sx: 1, sy: 1, a1: -18, a3: 18 }), 280, E.qi).set({ o: 0 });
        } },
        { name: 'near-miss', from: ANY, fn(g, sp) { // there! Dives through the page, comes up on that edge, and it was nothing
          const sp2 = choose(ANY, sp.side), pos = at(sp, PEEK.face), there = eyes(pos, sp2.ex, sp2.ey, 2.3), q = g.seq(b, 0);
          const aim = clamp(norm(Math.atan2(sp2.ex - pos.x, -(sp2.ey - pos.y)) / RAD - sp.rot), -64, 64);
          enter(q, sp, PEEK.face, 'curious', {}, 'pop');
          glance(q, -there.lx, -0.2, 240);
          q.to(there, 150, E.io).wait(200)
            .to(Object.assign(at(sp, PEEK.face + 5), face('aha', there), { ex: 1 }), 150, E.back).wait(200)
            .to({ a2: aim, r2: 8 }, 240, E.back).to({ r2: 3 }, 110, E.io).to({ r2: 9 }, 110, E.out).wait(260) // points at it
            .to(Object.assign({ ex: 0, a2: 0, r2: 0 }, face('determined', { lx: 0, ly: 1.6 })), 140, E.io)
            .to(Object.assign(at(sp, PEEK.face + 9), { sx: 0.95, sy: 1.07 }), 110, E.out).call(() => dust(sp)).to(Object.assign(at(sp, -12), { sx: 1, sy: 1 }), 200, E.qi).set({ o: 0 })
            .wait(560).set(hide(sp2, 'hopeful', { sx: 0.93, sy: 1.1 })).call(() => dust(sp2)).to(Object.assign(at(sp2, PEEK.face + 3), { sx: 1, sy: 1 }), 300, E.back);
          glance(q, -2.3, -0.2, 220); glance(q, 2.3, -0.2, 240); glance(q, 0, -1.6, 200);
          q.to(Object.assign({ ask: 1 }, face('flat', { lx: 0, ly: 0 })), 200, E.io).wait(420);
          comeUpShort(q);
          leave(q, sp2, PEEK.face + 3, 0, 'sink');
          return sp2.side;
        } },
        { name: 'chase', from: ['top', 'bottom'], fn(g, sp) { // sees it, runs off along the edge and round the corner, and comes out of the side with nothing
          const dw = L.wide ? 1 : pick([-1, 1]), ld = dw * sp.tx, off = (dw > 0 ? W - sp.ex : sp.ex) / k + 62, q = g.seq(b, 0);
          const y2 = sp.ey < zcy ? Z.y0 + my + span(0, 0.3) * u : Z.y1 - my - span(0, 0.3) * u, sp2 = dw > 0 ? spot(W, y2, -90, 'R') : spot(0, y2, 90, 'L');
          enter(q, sp, PEEK.eyes + 2, 'curious', {}, 'pop');
          glance(q, -2.2 * ld, -0.2, 240, 3 * ld);
          q.to({ lx: 2.4 * ld, ly: -0.2, lean: 0 }, 150, E.io).wait(180)
            .to(Object.assign(at(sp, PEEK.face + 4), face('aha', { lx: 2.4 * ld, ly: -0.2 }), { ex: 1 }), 150, E.back).wait(340)
            .to(Object.assign(at(sp, PEEK.eyes, -7 * ld), face('determined', { lx: 2.4 * ld, ly: 0 }), { ex: 0, lean: 5 * ld }), 200, E.io) // winds up
            .call(() => dust(sp, -7 * ld)).to(Object.assign(at(sp, PEEK.eyes - 3, ld * off), { lean: -9 * ld }), 560, E.in).set({ o: 0, lean: 0 })
            .wait(440).set(hide(sp2, 'determined', { sx: 0.93, sy: 1.1 })).call(() => dust(sp2)).to(Object.assign(at(sp2, PEEK.face), { sx: 1, sy: 1 }), 300, E.back);
          glance(q, -2.3, -0.2, 220); glance(q, 2.3, -0.2, 260);
          q.to(Object.assign({ ask: 1, sweat: 1 }, face('worried', { lx: 0, ly: -1 })), 180, E.io)
            .to({ sx: 1.04, sy: 0.95 }, 220, E.io).to({ sx: 1, sy: 1.02 }, 220, E.io).to({ sx: 1.04, sy: 0.95 }, 220, E.io).to({ sx: 1, sy: 1 }, 220, E.io); // out of breath, and nothing
          leave(q, sp2, PEEK.face, 0, 'sink');
          return sp2.side;
        } },
        { name: 'three', from: ANY, fn(g, sp) { // three quick looks from three edges
          const sp2 = choose(ANY, sp.side), sp3 = choose(ANY, sp2.side), q = g.seq(b, 0);
          [sp, sp2, sp3].forEach((s, i) => {
            const d = i % 2 ? 1 : -1;
            q.set(hide(s, 'curious', { lx: -2.2 * d, ly: 0, sx: 0.94, sy: 1.08 })).call(() => dust(s)).to(Object.assign(at(s, PEEK.eyes + 2), { sx: 1, sy: 1 }), 200, E.back).to({ lx: 2.2 * d }, 170, E.io).wait(i < 2 ? 190 : 320);
            if (i < 2) q.to({ ly: 1.6 }, 70, E.io).to(at(s, -10), 160, E.qi).set({ o: 0 }).wait(230);
            else { q.to(Object.assign(at(s, PEEK.face), face('flat', { lx: 0, ly: 0 })), 220, E.io).to({ sx: 1.03, sy: 0.95 }, D.sigh, E.io); leave(q, s, PEEK.face, 0, 'sink'); }
          });
          return sp3.side;
        } },
        { name: 'patrol', from: ['bottom', 'top'], fn(g, sp) { // walks the edge, head and shoulders showing; stops to look up the page
          const dw = sp.ex > zcx ? -1 : 1, ld = dw * sp.tx, run = (Math.abs(clamp(sp.ex + dw * 140 * k, Z.x0 + mx, Z.x1 - mx) - sp.ex) / k) * ld, n = 6, q = g.seq(b, 0);
          const walk = (i0, i1) => { for (let i = i0; i <= i1; i++) q.to(Object.assign(at(sp, i % 2 ? PEEK.eyes + 5 : PEEK.eyes - 1, (run * i) / n), { lean: -3 * ld }), 200, E.io); };
          enter(q, sp, PEEK.eyes, 'determined', { lx: 2 * ld, ly: -0.3 }, 'pop');
          walk(1, 3);
          q.to(Object.assign({ lean: 0 }, face('curious', { lx: 0, ly: -2 })), 180, E.io).wait(420).to({ lx: -2.2 * ld, ly: -0.2 }, D.glance, E.io).wait(300) // up the page, then back the way it came
            .to(face('determined', { lx: 2 * ld, ly: -0.3 }), 160, E.io);
          walk(4, 6);
          q.to(Object.assign(at(sp, PEEK.face, run), { lean: 0 }, face('curious', { lx: 2.2 * ld, ly: -0.4 })), 260, E.back).wait(340)
            .to(Object.assign({ ask: 1 }, face('flat', { lx: 0, ly: 0 })), 180, E.io).wait(400);
          leave(q, sp, PEEK.face, run, pick(['sink', 'zip']));
        } },
        { name: 'hop', from: ['bottom'], fn(g, sp) { // jumps for a better view: higher each time, and the third one hangs in the air
          const air = PEEK.full + 34, q = g.seq(b, 0);
          q.set(hide(sp, 'determined', { ly: -1.6, a1: -10, a3: 10 }))
            .call(() => dust(sp)).to(at(sp, 30), 190, E.qo).to(at(sp, -8), 190, E.qi).wait(220)
            .set({ lx: -2 }).call(() => dust(sp)).to(at(sp, PEEK.face + 2), 240, E.qo).to(at(sp, -8), 240, E.qi).wait(260)
            .set(Object.assign({ legs: 1, l1: 14, l2: -14 }, face('curious', { lx: 2, ly: -0.6 }), POSE.up)).call(() => dust(sp))
            .to(at(sp, air), 330, E.qo)
            .to(Object.assign(at(sp, air + 4), { lx: -2.2, l1: -16, l2: 16 }), 300, E.io).to(Object.assign(at(sp, air + 2), { lx: 2.2, l1: 14, l2: -14 }), 300, E.io) // hangs there: left, right
            .to(Object.assign({ ask: 1, l1: 0, l2: 0 }, face('flat', { lx: 0, ly: 0.4 })), 160, E.io).wait(260) // nothing; and nothing underfoot
            .to(Object.assign({ ask: 0, ex: 1 }, face('startled', { lx: 0, ly: 2 })), 110, E.out).wait(200)
            .to(Object.assign(at(sp, -24), { sx: 0.93, sy: 1.1, a1: -40, a3: 40, r1: 8, r2: 10, r3: 8 }), 330, E.qi).set({ o: 0, ex: 0 }).call(() => dust(sp));
        } },
      ];

      // ---- the loop: a shuffled bag, taking the first pop-up that has an edge other than the last one
      let bag = [], was = '';
      const can = (q) => open(q.from, last).length > 0;
      const next = () => {
        if (!bag.length) {
          bag = POPS.slice();
          for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)), x = bag[i]; bag[i] = bag[j]; bag[j] = x; }
        }
        const i = bag.findIndex((q) => q.name !== was && can(q));
        const q = i < 0 ? pick(POPS.filter((p) => p.name !== was && can(p))) : bag.splice(i, 1)[0];
        was = q.name;
        return q;
      };
      // real: the rig is playing it. The rig also calls a gag only to measure it, and that must not move the bag or the last edge.
      const run = (q, g, real) => { const sp = choose(q.from, real ? last : ''), end = q.fn(g, sp) || sp.side; if (real) last = end; };

      // ---- taps. On the Buddy: it startles and ducks (every third time it comes back for a wary look). On empty page: it pops up at the nearest edge to look there.
      const bolt = (q, p, hold) => { // from wherever it is, out of sight along its own axis
        const a = p.rot * RAD, ux = sin(a), uy = -cos(a);
        return q.set(Object.assign({}, p, face('startled'), { ex: 1, ask: 0, attn: 0 })).to({ x: p.x + ux * 8 * k, y: p.y + uy * 8 * k, sx: 0.93, sy: 1.1 }, 100, E.out).wait(hold)
          .to({ x: p.x - ux * 150 * k, y: p.y - uy * 150 * k }, 230, E.qi).set({ o: 0, ex: 0 });
      };
      const wary = (q, p) => { // back to the same place, slowly, to see who that was
        const a = p.rot * RAD, ux = sin(a), uy = -cos(a);
        return q.wait(700).set(Object.assign({ o: 1, sx: 1, sy: 1, attn: 1, sweat: 1 }, face('squint', { lx: 0, ly: 0 }), { x: p.x - ux * 70 * k, y: p.y - uy * 70 * k }))
          .to({ x: p.x - ux * 8 * k, y: p.y - uy * 8 * k }, 760, E.soft).wait(900).to({ x: p.x - ux * 90 * k, y: p.y - uy * 90 * k }, 420, E.qi).set({ o: 0, sweat: 0 });
      };
      const nearest = (x, y) => {
        const cx = clamp(x, mx, W - mx), yy = (lo, hi) => clamp(y, lo + my, hi - my);
        const c = L.wide
          ? [OPT.top[0].mk(cx), OPT.bottom[0].mk(cx), OPT.right[0].mk(yy(0, H))].concat(x > card.x + card.w ? [cardRight(clamp(y, card.y + 0.2 * card.h, card.y + 0.8 * card.h))] : [])
          : [OPT.top[0].mk(cx), cardTop(cx), OPT.left[0].mk(yy(0, card.y)), OPT.right[0].mk(yy(0, card.y))];
        return c.sort((p, q) => Math.hypot(x - p.ex, y - p.ey) - Math.hypot(x - q.ex, y - q.ey))[0];
      };
      const lookHere = (g, x, y, p, real) => { // the lens, held out at the place you tapped
        const sp = nearest(x, y), ext = PEEK.face + 3, pos = at(sp, ext), ey = eyes(pos, x, y, 2.3), q = g.seq(b, 0);
        const aim = clamp(norm(Math.atan2(x - (pos.x + sp.ux * 2 * k), -(y - (pos.y + sp.uy * 2 * k))) / RAD - sp.rot), -66, 66);
        if (p) bolt(q, p, 60).wait(140);
        q.set(hide(sp, 'curious', Object.assign({ h2: 1, r2: -44, sx: 0.93, sy: 1.1 }, ey))).call(() => dust(sp)).to(Object.assign({}, pos, { sx: 1, sy: 1 }), 300, E.back)
          .to({ r2: 4, a2: aim }, 340, E.back).to(face('squint', ey), 160, E.io).wait(340)
          .to({ a2: aim - 9 }, 260, E.io).to({ a2: aim + 9 }, 380, E.io).to({ a2: aim }, 240, E.io).wait(200) // looks it over
          .to(Object.assign({ attn: 1 }, face('flat', { lx: 0, ly: 0 })), 200, E.io) // then at you: nothing there
          .to({ a2: 0, r2: -44 }, 300, E.in).to({ ask: 1 }, 120, E.out).ov({ a1: -50, a3: 50, r1: -3, r3: -3 }, 240, E.back).wait(600).to({ ask: 0 }, 120, E.io);
        leave(q, sp, ext, 0, 'zip');
        if (real) last = sp.side;
      };
      const hitB = (x, y) => { const c = b.at(48, 46); return b.p.o > 0.5 && Math.hypot(x - c.x, y - c.y) < 48 * b.k; };
      P.taps(ctx, [{ at: () => ({ x: W / 2, y: H / 2 }), r: W + H, fn: (x, y) => {
        if (hitB(x, y)) return; // the rig hands that one to poke()
        const p = b.p.o > 0.5 ? Object.assign({}, b.p) : null;
        ctx.play({ name: 'look-here', fn: (g) => lookHere(g, x, y, p, true) });
      } }]);

      // ---- for review and for the still: the tap gags from a made-up tap, and one composed frame of the search
      const spS = L.wide ? OPT.bottom[0].mk(zcx + 0.08 * u) : cardTop(zcx + 0.06 * u);
      const still = (g) => { g.seq(b, 0).set(hide(spS, 'curious')).set(Object.assign(at(spS, PEEK.full - 5), { h2: 1, a2: -34, r2: 5, a1: -34, a3: 24, ask: 1, lx: -2, ly: -1, lean: 3 })).wait(4000).set({ o: 0 }); };
      const startle = (g) => {
        const sp = choose(ANY, ''), p = Object.assign({}, b.base, CLEAN, POSE.neutral, face('curious'), at(sp, PEEK.face)), q = g.seq(b, 0);
        q.set(hide(sp, 'curious', { sx: 0.93, sy: 1.1 })).to(Object.assign(at(sp, PEEK.face), { sx: 1, sy: 1 }), 300, E.back).wait(360);
        wary(bolt(q, p, 280), p);
      };

      return {
        pool: [{ name: 'search', fn: (g, r) => { run(r === rng ? next() : POPS[0], g, r === rng); } }],
        extra: POPS.map((q) => ({ name: q.name, fn: (g, r) => { run(q, g, r === rng); } })).concat([
          { name: 'look-here', fn: (g) => lookHere(g, zcx + (L.wide ? 0.5 : 0.2) * u, zcy - 0.2 * u, null, false) },
          { name: 'startle', fn: startle },
          { name: 'still', fn: still },
        ]),
        poke(n) {
          const p = Object.assign({}, b.p); // the pose at the tap; by the time the gag is built the rig has put the Buddy back to rest
          return { name: 'startle', fn: (g) => { const q = bolt(g.seq(b, 0), p, 280); if (n % 3 === 0) wary(q, p); } };
        },
      };
    },
  });
})(ErrorStage);
