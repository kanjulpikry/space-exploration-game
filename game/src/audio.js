// Sound, synthesised on the spot with the Web Audio API: no files, no network. Nothing plays until
// the first key press or click (browsers require a gesture), and M toggles it all off and on.

export function createAudio() {
  let ctx = null;
  let master = null;
  let thrustGain = null;
  let muted = false;

  function unlock() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return;
    }
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      ctx = new AudioCtor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.32;
      master.connect(ctx.destination);
      // engine rumble: looping noise through a low-pass filter, faded in while thrusting
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      thrustGain = ctx.createGain();
      thrustGain.gain.value = 0;
      noise.connect(filter);
      filter.connect(thrustGain);
      thrustGain.connect(master);
      noise.start();
    } catch {
      ctx = null;
    }
  }

  function tone(freq, duration, type, volume, slideTo, delay) {
    if (!ctx || muted) return;
    const start = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume || 0.3, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  let level = 0;
  return {
    unlock,
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.32;
      return muted;
    },
    setThrust(on, braking) {
      if (!ctx || !thrustGain) return;
      const want = on ? 0.5 : braking ? 0.22 : 0;
      if (want === level) return;
      level = want;
      thrustGain.gain.setTargetAtTime(want, ctx.currentTime, 0.06);
    },
    scan() {
      tone(520, 0.9, 'sine', 0.12, 980);
    },
    ping() {
      tone(880, 0.6, 'sine', 0.18, 440);
      tone(1320, 0.25, 'triangle', 0.06);
    },
    discover() {
      tone(660, 0.18, 'triangle', 0.22);
      tone(880, 0.18, 'triangle', 0.22, null, 0.09);
      tone(1320, 0.4, 'triangle', 0.2, null, 0.18);
    },
    fuel() {
      tone(330, 0.3, 'sine', 0.2, 660);
    },
    signal() {
      tone(440, 0.15, 'square', 0.08);
      tone(440, 0.15, 'square', 0.08, null, 0.22);
      tone(660, 0.5, 'square', 0.08, null, 0.44);
    },
    deliver() {
      tone(523, 0.2, 'triangle', 0.22);
      tone(659, 0.2, 'triangle', 0.22, null, 0.1);
      tone(784, 0.2, 'triangle', 0.22, null, 0.2);
      tone(1046, 0.5, 'triangle', 0.22, null, 0.3);
    },
    dock() {
      tone(200, 0.25, 'sine', 0.25, 120);
    },
    deny() {
      tone(180, 0.18, 'square', 0.08, 140);
    },
    warn() {
      tone(740, 0.14, 'sawtooth', 0.07);
      tone(554, 0.22, 'sawtooth', 0.07, null, 0.16);
    },
    win() {
      [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.5, 'triangle', 0.2, null, i * 0.12));
    },
    lose() {
      tone(330, 0.9, 'sawtooth', 0.12, 80);
    },
  };
}
