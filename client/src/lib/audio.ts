let actx: AudioContext | null = null;

export function unlockAudio() {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    actx = actx || new Ctor();
    void actx.resume();
  } catch {
    // ignore audio errors
  }
}

export function playDing(muted: boolean) {
  if (muted || !actx) return;
  try {
    const t0 = actx.currentTime;
    const freqs = [880, 1108.7, 1318.5];
    [0, 0.16, 0.32, 0.9, 1.06, 1.22].forEach((offset, i) => {
      if (!actx) return;
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freqs[i % 3];
      gain.gain.setValueAtTime(0, t0 + offset);
      gain.gain.linearRampToValueAtTime(0.22, t0 + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + offset + 0.55);
      osc.connect(gain).connect(actx.destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.6);
    });
  } catch {
    // ignore
  }
}
