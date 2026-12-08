/* Marquee reactions: an acted cue that reads in 1.5 s and ends on its pose, then a rotating loop while the screen stays.
 * Machinery: S.reactD in rig/rig-ext-d.js (desk goes to S.reactScene). */
(function (S) {
  'use strict';
  S.scene('screen-mq-react', {
    rest: S.REACT_D, still: S.REACT_D + 20, gap: [600, 1400],
    build: (ctx) => S.reactD(ctx, { surface: 'mq', flourish: { welcome: ['confetti', 'chase', 'spin'], goodbye: ['tophat', 'fade', 'wave2'] } }),
  });
})(ErrorStage);
