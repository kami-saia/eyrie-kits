/*
 * Shake detection for something being dragged: a few quick side-to-side reversals.
 * `new eyrie.Shake(onShake, {turns, window, distance})`, then `reset()` on pointerdown and
 * `move(x, t)` on every move. A reversal counts once the pointer has come back `distance` px
 * from the furthest point of the last swing; `turns` reversals inside `window` ms is a shake.
 * Fires at most once per gesture.
 */
(function () {
  "use strict";
  class Shake {
    constructor(onShake, o) {
      o = o || {};
      this.fn = onShake;
      this.need = o.turns || 3;
      this.win = o.window || 700;
      this.min = o.distance || 24;
      this.reset();
    }
    reset() { this.dir = 0; this.ext = null; this.turns = []; this.fired = false; }
    move(x, t) {
      if (this.fired) return;
      if (this.ext == null) { this.ext = x; return; }
      const d = x - this.ext;
      if (!this.dir) { if (Math.abs(d) >= this.min) { this.dir = Math.sign(d); this.ext = x; } return; }
      if (Math.sign(d) === this.dir) { this.ext = x; return; } // same swing: push its furthest point
      if (Math.abs(d) < this.min) return;
      this.dir = -this.dir; this.ext = x;
      this.turns.push(t);
      while (t - this.turns[0] > this.win) this.turns.shift();
      if (this.turns.length >= this.need) { this.fired = true; this.fn(); }
    }
  }
  window.eyrie.pkg().expose("Shake", Shake);
})();
