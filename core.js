// Sleep estimation and alarm decisions. No browser APIs, so it can be tested in Node.
(function (root) {
  const EPOCH_MS = 30000;
  const MIN = 60000;
  const pct = (a, p) => {
    if (!a.length) return 0;
    const s = [...a].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  };
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

  function nextTarget(hhmm, now) {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  class Detector {
    constructor({ start, target, windowMin = 45, epochs = [], onset = null, gaps = [] }) {
      Object.assign(this, { start, target, windowMin, epochs, onset, gaps });
      this.levels = [];      // last 10 minutes of per-second loudness (dB)
      this.active = 0;
      this.seconds = 0;      // seconds with a working microphone in this epoch
      this.zeros = 0;        // seconds in a row of pure digital silence
      this.epochStart = null;
      this.floor = 0; this.floorAge = 0;
    }
    // Call about once per second: peak loudness in dB (null if no mic), peak motion in m/s^2.
    addSecond(t, db, motion = 0) {
      if (this.epochStart === null) this.epochStart = t;
      // A real room never gives a full minute of exact zeros; that means the microphone has stopped.
      this.zeros = db !== null && db <= -115 ? this.zeros + 1 : 0;
      if (db !== null && Number.isFinite(db) && !this.micDead) {
        let loud = false;
        this.levels.push(db);
        if (this.levels.length > 600) this.levels.shift();
        // Compare with the recent background, so a steady fan is ignored.
        if (this.levels.length < 30 || ++this.floorAge >= 10) { this.floor = pct(this.levels, 0.2); this.floorAge = 0; }
        // The last 15 s catch new steady noise quickly, such as rain starting.
        loud = db > Math.max(this.floor, pct(this.levels.slice(-15), 0.2)) + 8;
        this.seconds++;
        if (loud || motion > 0.15) this.active++;
      }
      if (t - this.epochStart >= EPOCH_MS) this.closeEpoch(t);
    }
    get micDead() { return this.zeros >= 60; }
    closeEpoch(t) {
      // Without a working microphone, note a gap. Motion alone would look like deep sleep.
      if (this.seconds >= 15) {
        this.epochs.push({ t, s: +(this.active / this.seconds).toFixed(3) });
        this.updateOnset();
      } else this.gaps.push(t);
      this.epochStart = t; this.active = 0; this.seconds = 0;
    }
    updateOnset() {
      if (this.onset !== null) return;
      const last = this.epochs.slice(-20);
      const t = this.epochs[this.epochs.length - 1].t;
      if (last.length === 20 && t - last[0].t < 12 * MIN && mean(last.map(e => e.s)) < 0.08 && Math.max(...last.map(e => e.s)) < 0.2) this.onset = t; // settled for 10 minutes; lying still at the start is not sleep
      else if (t - this.start >= 45 * MIN) this.onset = t; // noisy room or snoring
    }
    isLight(now) {
      if (this.onset === null) return false;
      const base = this.epochs.filter(e => e.t >= this.onset && e.t < now - 5 * MIN).map(e => e.s);
      const recent = this.epochs.filter(e => e.t >= now - 5 * MIN).map(e => e.s);
      if (base.length < 40 || recent.length < 6) return false;
      const usual = pct(base, 0.5);
      return mean(recent) > usual + 0.06 && recent.filter(s => s > usual + 0.1).length >= 2;
    }
    decide(now) {
      if (now >= this.target) return 'target';
      if (now >= this.target - this.windowMin * MIN && this.isLight(now)) return 'light';
      return null;
    }
  }
  root.SleepCore = { Detector, nextTarget, EPOCH_MS };
})(typeof globalThis !== 'undefined' ? globalThis : window);
