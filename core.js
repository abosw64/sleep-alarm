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
    constructor({ start, target, windowMin = 45, epochs = [], onset = null }) {
      Object.assign(this, { start, target, windowMin, epochs, onset });
      this.levels = [];      // last 10 minutes of per-second loudness (dB)
      this.active = 0;
      this.seconds = 0;
      this.epochStart = null;
      this.floor = 0; this.floorAge = 0;
    }
    // Call about once per second: peak loudness in dB (null if no mic), peak motion in m/s^2.
    addSecond(t, db, motion = 0) {
      if (this.epochStart === null) this.epochStart = t;
      let loud = false;
      if (db !== null && Number.isFinite(db)) {
        this.levels.push(db);
        if (this.levels.length > 600) this.levels.shift();
        // Compare with the recent background, so a steady fan is ignored.
        if (this.levels.length < 30 || ++this.floorAge >= 10) { this.floor = pct(this.levels, 0.2); this.floorAge = 0; }
        loud = db > this.floor + 8;
        this.seconds++;
      } else if (motion > 0) this.seconds++;
      if (loud || motion > 0.15) this.active++;
      if (t - this.epochStart >= EPOCH_MS) this.closeEpoch(t);
    }
    closeEpoch(t) {
      // Ignore epochs with too little data (interrupted microphone).
      if (this.seconds >= 15) {
        this.epochs.push({ t, s: +(this.active / this.seconds).toFixed(3) });
        this.updateOnset();
      }
      this.epochStart = t; this.active = 0; this.seconds = 0;
    }
    updateOnset() {
      if (this.onset !== null) return;
      const last = this.epochs.slice(-20);
      const t = this.epochs[this.epochs.length - 1].t;
      if (last.length === 20 && t - last[0].t < 12 * MIN && mean(last.map(e => e.s)) < 0.08) this.onset = last[0].t;
      else if (t - this.start >= 45 * MIN) this.onset = t; // noisy room or snoring
    }
    nearCycleEnd(now) {
      if (this.onset === null) return false;
      const m = ((now - this.onset) / MIN) % 90;
      return now - this.onset > 60 * MIN && (m < 15 || m > 75);
    }
    isLight(now) {
      if (this.onset === null) return false;
      const base = this.epochs.filter(e => e.t >= this.onset && e.t < now - 5 * MIN).map(e => e.s);
      const recent = this.epochs.filter(e => e.t >= now - 5 * MIN).map(e => e.s);
      if (base.length < 40 || recent.length < 6) return false;
      const usual = pct(base, 0.5);
      const k = this.nearCycleEnd(now) ? 0.7 : 1; // weak hint only
      return mean(recent) > usual + 0.06 * k && recent.filter(s => s > usual + 0.1 * k).length >= 2;
    }
    decide(now) {
      if (now >= this.target) return 'target';
      if (now >= this.target - this.windowMin * MIN && this.isLight(now)) return 'light';
      return null;
    }
  }
  root.SleepCore = { Detector, nextTarget, EPOCH_MS };
})(typeof globalThis !== 'undefined' ? globalThis : window);
