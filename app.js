(() => {
  const { Detector, nextTarget } = SleepCore;
  const $ = id => document.getElementById(id);
  const fmt = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const app = window.app = { det: null, ringing: false, snoozeUntil: null, reason: null, micOk: false };
  let ctx, stream, analyser, buf, lock, timer, chime, peak = null, motion = 0, lastSec = 0, savedCount = 0, micRetry = 0;

  const session = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} };
  const show = id => ['setup', 'night', 'ring'].forEach(s => { $(s).hidden = s !== id; });

  async function keepAwake() {
    try {
      if (!lock || lock.released) lock = await navigator.wakeLock.request('screen');
      return true;
    } catch { return false; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (app.det || app.ringing)) { keepAwake(); ctx?.resume(); }
  });

  function onMotion(e) {
    const a = e.acceleration;
    if (a && a.x !== null) motion = Math.max(motion, Math.hypot(a.x, a.y, a.z));
  }
  function closeMic() {
    stream?.getTracks().forEach(t => t.stop());
    stream = analyser = null; app.micOk = false;
  }
  async function openMic() {
    closeMic();
    session('play-and-record');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const src = ctx.createMediaStreamSource(stream), hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 100;
    analyser = ctx.createAnalyser(); analyser.fftSize = 8192;
    buf = new Float32Array(analyser.fftSize);
    src.connect(hp).connect(analyser);
    app.micOk = true;
  }
  const micLive = () => {
    const t = stream?.getAudioTracks()[0];
    return !!(analyser && t && t.readyState === 'live' && !t.muted && ctx.state === 'running');
  };

  async function begin(saved) {
    $('msg').textContent = '';
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
    try { // must be asked for directly from the tap
      if (window.DeviceMotionEvent?.requestPermission) await DeviceMotionEvent.requestPermission();
    } catch {}
    try { await openMic(); } catch (e) {
      closeMic();
      $('msg').textContent = 'Microphone access is needed. Allow it for this site in Safari, then try again. (' + e.name + ')';
      return;
    }
    if (!await keepAwake()) {
      closeMic();
      $('msg').textContent = "The screen can't be kept on. Turn off Low Power Mode and try again.";
      return;
    }
    const now = Date.now();
    app.det = new Detector(saved || { start: now, target: nextTarget($('time').value, now), windowMin: +$('win').value });
    save('settings', { time: $('time').value, win: $('win').value });
    window.addEventListener('devicemotion', onMotion);
    peak = null; motion = 0; lastSec = now; savedCount = 0;
    persist(); show('night'); run();
  }
  const persist = () => {
    const { start, target, windowMin, epochs, onset } = app.det;
    save('session', { start, target, windowMin, epochs, onset });
  };
  const run = () => { clearInterval(timer); timer = setInterval(tick, 150); tick(); };

  function tick() {
    const now = Date.now();
    if (app.snoozeUntil) {
      if (now >= app.snoozeUntil) { app.snoozeUntil = null; ring(app.reason); }
      else paint(now, 'Snoozing until ' + fmt(app.snoozeUntil));
      return;
    }
    if (!app.det || app.ringing) return;
    if (micLive()) {
      analyser.getFloatTimeDomainData(buf);
      let s = 0; for (const v of buf) s += v * v;
      peak = Math.max(peak ?? -120, 10 * Math.log10(s / buf.length + 1e-12));
    }
    if (now - lastSec >= 1000) {
      app.micOk = micLive();
      app.det.addSecond(now, peak, motion);
      peak = null; motion = 0; lastSec = now;
      if (!app.micOk && now - micRetry > 30000) { micRetry = now; ctx.resume(); openMic().catch(() => {}); }
      if (app.det.epochs.length !== savedCount) { savedCount = app.det.epochs.length; persist(); }
      paint(now, 'Alarm by ' + fmt(app.det.target) + (app.micOk ? '' : ' · microphone interrupted'));
    }
    const why = app.det.decide(now);
    if (why) ring(why);
  }
  function paint(now, text) {
    $('clock').textContent = fmt(now); $('state').textContent = text;
    const m = Math.floor(now / 60000); // drift slowly to avoid screen burn-in
    $('face').style.transform = `translate(${(m % 9 - 4) * 5}px,${(m % 13 - 6) * 9}px)`;
  }

  function startSound(rampSec) {
    stopSound();
    session('playback'); // full speaker volume, not affected by silent mode
    ctx.resume();
    const out = ctx.createGain(); out.connect(ctx.destination);
    out.gain.setValueAtTime(0.08, ctx.currentTime);
    out.gain.linearRampToValueAtTime(0.9, ctx.currentTime + rampSec);
    const beat = () => {
      if (ctx.state !== 'running') { ctx.resume(); return; }
      [659, 784, 988, 1319].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.05 + i * 0.22;
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.7, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
        o.connect(g).connect(out); o.start(t); o.stop(t + 0.65);
      });
    };
    beat();
    chime = { id: setInterval(beat, 1500), out };
  }
  function stopSound() {
    if (!chime) return;
    clearInterval(chime.id); chime.out.disconnect(); chime = null;
  }
  function ring(why) {
    app.ringing = true; app.reason = why; app.rangAt ||= Date.now();
    closeMic();
    startSound(why === 'light' ? 45 : 10);
    $('ringTime').textContent = fmt(Date.now());
    $('why').textContent = why === 'light' ? 'You seemed to be sleeping lightly.' : 'This is your latest wake time.';
    show('ring');
  }
  function finish() {
    clearInterval(timer); stopSound(); closeMic();
    window.removeEventListener('devicemotion', onMotion);
    lock?.release().catch(() => {}); lock = null;
    const { start, target, onset, epochs } = app.det;
    save('nights', [...load('nights', []), { start, target, onset, wokeAt: app.rangAt || null, reason: app.reason || 'cancelled', epochs }].slice(-14));
    localStorage.removeItem('session');
    Object.assign(app, { det: null, ringing: false, snoozeUntil: null, reason: null, rangAt: null });
    refresh(); show('setup');
  }
  function hold(btn, fn) {
    let t; const label = btn.textContent;
    const end = () => { clearTimeout(t); btn.textContent = label; };
    btn.addEventListener('pointerdown', () => { btn.textContent = 'Keep holding…'; t = setTimeout(() => { end(); fn(); }, 1200); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(e => btn.addEventListener(e, end));
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }
  function refresh() {
    const s = load('session', null), n = load('nights', []), l = n[n.length - 1];
    $('resume').hidden = !(s && s.target > Date.now());
    $('export').hidden = !n.length;
    $('last').textContent = l ? `Last night: started ${fmt(l.start)}, ` + (l.onset ? `asleep around ${fmt(l.onset)} (estimate), ` : '') +
      (l.wokeAt ? `alarm at ${fmt(l.wokeAt)} (${l.reason === 'light' ? 'light sleep' : 'latest time'}).` : 'ended by you.') : '';
  }

  $('start').onclick = () => begin();
  $('resume').onclick = () => begin(load('session', null));
  $('testBtn').onclick = () => {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    startSound(3); setTimeout(() => { if (!app.ringing) stopSound(); }, 6000);
  };
  $('snooze').onclick = () => { stopSound(); app.ringing = false; app.snoozeUntil = Date.now() + 5 * 60000; show('night'); };
  $('export').onclick = () => {
    const rows = ['night_start,time,activity'];
    load('nights', []).forEach(n => n.epochs.forEach(e => rows.push([new Date(n.start).toISOString(), new Date(e.t).toISOString(), e.s].join())));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = 'sleep-alarm.csv'; a.click();
  };
  hold($('stop'), finish); hold($('cancel'), finish);
  const st = load('settings', null); if (st) { $('time').value = st.time; $('win').value = st.win; }
  refresh();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
