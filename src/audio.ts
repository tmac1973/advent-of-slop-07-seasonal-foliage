// Subtle procedural Web Audio zen soundscape (zero external audio files):
// - Soft water droplets pitched to a Japanese Yo pentatonic scale
// - Gentle filtered wind breeze & distant furin wind-chimes
// - Soft papery brush rustle & warm bamboo/koto pluck when seeds land

import { clamp } from './math';

// Japanese Yo / pentatonic frequencies (D4, E4, G4, A4, B4, D5, E5, G5, A5)
const PENTATONIC = [293.66, 329.63, 392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0];

export class ZenAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private echoIn: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientGain: GainNode | null = null;

  enabled = true;
  private initialized = false;
  private lastDropTime = 0;
  private lastChimeTime = 0;

  /** Initialize AudioContext safely on first user gesture. */
  unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended' && this.enabled) {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.55 : 0;

      // Warm lowpass so everything feels cushioned, acoustic, and unhurried
      const warmth = ctx.createBiquadFilter();
      warmth.type = 'lowpass';
      warmth.frequency.value = 3400;
      warmth.Q.value = 0.5;

      master.connect(warmth);
      warmth.connect(ctx.destination);
      this.masterGain = master;

      // Subtle stereo-ish dual delay echo for pond-clearing acoustic space
      const echoIn = ctx.createGain();
      echoIn.gain.value = 0.24;
      const delayA = ctx.createDelay(1.0);
      delayA.delayTime.value = 0.29;
      const delayB = ctx.createDelay(1.0);
      delayB.delayTime.value = 0.43;
      const fb = ctx.createGain();
      fb.gain.value = 0.28;
      const echoLP = ctx.createBiquadFilter();
      echoLP.type = 'lowpass';
      echoLP.frequency.value = 1800;

      echoIn.connect(delayA);
      delayA.connect(echoLP);
      echoLP.connect(master);
      echoLP.connect(delayB);
      delayB.connect(fb);
      fb.connect(delayA);
      delayB.connect(master);
      this.echoIn = echoIn;

      // Generate soft pink-ish noise buffer (2.5 seconds) for wind & brush-on-paper foley
      const sampleRate = ctx.sampleRate;
      const len = Math.floor(sampleRate * 2.5);
      const buf = ctx.createBuffer(1, len, sampleRate);
      const ch = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        ch[i] = clamp((b0 + b1 + b2 + white * 0.015) * 1.4, -1, 1);
      }
      this.noiseBuffer = buf;

      // Barely audible hushed forest clearing air bed
      const airSrc = ctx.createBufferSource();
      airSrc.buffer = buf;
      airSrc.loop = true;
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 310;
      airFilter.Q.value = 0.8;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.018;
      airSrc.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(master);
      airSrc.start();
      this.ambientGain = airGain;

      this.initialized = true;
      this.lastChimeTime = ctx.currentTime;
    } catch {
      // Audio unavailable in headless/restricted environment
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(on ? 0.55 : 0, now, 0.12);
  }

  /** Calm water droplet + whisper-soft pentatonic overtone when pointer or leaf kisses the pond. */
  playRipple(intensity: number, xNorm = 0.5, isPointer = false): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.echoIn) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const minGap = isPointer ? 0.075 : 0.19;
    if (now - this.lastDropTime < minGap) return;
    this.lastDropTime = now;

    const vol = clamp(intensity, 0.08, 1) * (isPointer ? 0.14 : 0.085);
    const noteIdx = Math.min(
      PENTATONIC.length - 1,
      Math.max(0, Math.floor(xNorm * (PENTATONIC.length - 1) + (Math.random() - 0.5) * 2)),
    );
    const baseFreq = PENTATONIC[noteIdx]!;

    // 1) Classic gentle water droplet pitch rise
    const dropOsc = this.ctx.createOscillator();
    dropOsc.type = 'sine';
    const dropFreq = baseFreq * (isPointer ? 1.0 : 1.5);
    dropOsc.frequency.setValueAtTime(dropFreq * 0.86, now);
    dropOsc.frequency.exponentialRampToValueAtTime(dropFreq * 1.16, now + 0.065);

    const dropGain = this.ctx.createGain();
    dropGain.gain.setValueAtTime(0.0001, now);
    dropGain.gain.linearRampToValueAtTime(vol, now + 0.008);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    // Optional subtle stereo panning matching horizontal position on pond
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = clamp((xNorm - 0.5) * 1.2, -0.7, 0.7);
      dropOsc.connect(dropGain);
      dropGain.connect(pan);
      pan.connect(this.masterGain);
      pan.connect(this.echoIn);
    } else {
      dropOsc.connect(dropGain);
      dropGain.connect(this.masterGain);
      dropGain.connect(this.echoIn);
    }

    dropOsc.start(now);
    dropOsc.stop(now + 0.28);

    // 2) Occasional delicate resonant water-bell shimmer for stronger touches
    if (intensity > 0.42 && Math.random() < (isPointer ? 0.65 : 0.35)) {
      const bell = this.ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(baseFreq, now);
      const bellGain = this.ctx.createGain();
      bellGain.gain.setValueAtTime(0.0001, now);
      bellGain.gain.linearRampToValueAtTime(vol * 0.42, now + 0.015);
      bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
      bell.connect(bellGain);
      bellGain.connect(this.echoIn);
      bell.start(now);
      bell.stop(now + 1.4);
    }
  }

  /** Soft paper-brush rustle & warm low bamboo/koto pluck when a seed settles into the bank. */
  playSeedPlant(xNorm = 0.5): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.echoIn) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;

    // Gentle warm low pluck
    const pluck = this.ctx.createOscillator();
    pluck.type = 'triangle';
    const note = PENTATONIC[Math.floor(Math.random() * 5)]! * 0.5;
    pluck.frequency.setValueAtTime(note, now);
    pluck.frequency.exponentialRampToValueAtTime(note * 0.992, now + 0.45);

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(900, now);
    filt.frequency.exponentialRampToValueAtTime(240, now + 0.5);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

    pluck.connect(filt);
    filt.connect(gain);
    gain.connect(this.masterGain);
    gain.connect(this.echoIn);
    pluck.start(now);
    pluck.stop(now + 0.6);

    // Subtle paper/soil brush whisper
    if (this.noiseBuffer) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1100 + xNorm * 400;
      bp.Q.value = 1.6;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.032, now + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      nSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      nSrc.start(now, Math.random() * 1.2, 0.26);
    }
  }

  /** Soft sweeping breeze + distant delicate wind-chime pings when Wind is summoned. */
  playWind(hasTrees: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.echoIn || !this.noiseBuffer) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.9;
    bp.frequency.setValueAtTime(210, now);
    bp.frequency.exponentialRampToValueAtTime(hasTrees ? 560 : 420, now + 1.4);
    bp.frequency.exponentialRampToValueAtTime(190, now + 4.4);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 4.6);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 4.7);

    // 2 delicate distant furin glass/brass chimes carried on the breeze
    const chimeCount = 2 + (Math.random() < 0.45 ? 1 : 0);
    for (let i = 0; i < chimeCount; i++) {
      const t = now + 0.45 + i * (0.48 + Math.random() * 0.35);
      const freq = PENTATONIC[4 + Math.floor(Math.random() * 5)]! * 2;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.0001, t);
      cg.gain.linearRampToValueAtTime(0.026, t + 0.015);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);

      osc.connect(cg);
      cg.connect(this.echoIn);
      osc.start(t);
      osc.stop(t + 1.85);
    }
  }

  /** Occasional peaceful distant wind-chime note during quiet meditation. */
  tickAmbient(windStrength: number): void {
    if (!this.enabled || !this.ctx || !this.echoIn || this.ctx.state !== 'running') return;
    if (this.ambientGain) {
      this.ambientGain.gain.setTargetAtTime(0.016 + windStrength * 0.028, this.ctx.currentTime, 0.25);
    }
    const now = this.ctx.currentTime;
    if (now - this.lastChimeTime > 17 + Math.random() * 9) {
      this.lastChimeTime = now;
      const freq = PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)]! * 2;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.0001, now);
      cg.gain.linearRampToValueAtTime(0.018, now + 0.02);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
      osc.connect(cg);
      cg.connect(this.echoIn);
      osc.start(now);
      osc.stop(now + 2.3);
    }
  }
}
