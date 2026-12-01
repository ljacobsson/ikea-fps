// Synthesized store ambience: crowd murmur, footsteps, and the occasional PA chime.
export class Ambience {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  start() {
    if (this.ctx) return this.ctx.resume();
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // Brown noise.
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = last * 3.5;
    }
    this.noise = noise;

    // HVAC rumble.
    const hum = this.loop(noise, 0.5);
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 180;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.22;
    hum.connect(humFilter).connect(humGain).connect(this.master);

    // Murmur of voices: band-passed noise with a few slow, independent swells.
    for (let i = 0; i < 3; i++) {
      const src = this.loop(noise, 1.8 + i * 0.35);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 380 + i * 220;
      bp.Q.value = 1.2;
      const gain = ctx.createGain();
      gain.gain.value = 0.07;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13 + i * 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.05;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      src.connect(bp).connect(gain).connect(this.master);
    }

    const scheduleChime = () => {
      this.chimeTimer = setTimeout(() => {
        this.chime();
        scheduleChime();
      }, 45000 + Math.random() * 60000);
    };
    setTimeout(() => this.chime(), 4000);
    scheduleChime();
    return Promise.resolve();
  }

  loop(buffer, rate) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    src.start(0, Math.random() * buffer.duration);
    return src;
  }

  chime() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.05;
    [659.25, 523.25, 392.0].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      const t = t0 + i * 0.42;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + 1.7);
    });
  }

  step(running) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 2.5 + Math.random();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900 + Math.random() * 300;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(running ? 0.35 : 0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 3);
    src.stop(t + 0.1);
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }

  stop() {
    clearTimeout(this.chimeTimer);
    this.ctx?.close();
    this.ctx = null;
  }
}
