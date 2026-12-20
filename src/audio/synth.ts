/**
 * Procedural Web Audio synthesizer for Chroma Pour.
 * Zero external audio assets — crisp glass pings, bubbling liquid pours,
 * golden cork pops, crystal chime arpeggios, and optional ambient alchemy BGM.
 *
 * Strictly subordinated to YouTube Playables `isAudioEnabled` and host pause state.
 */

export class AlchemyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private hostAudioEnabled = true;
  private hostPaused = false;
  private userPaused = false;
  private bgmRequested = false;

  private bgmTimer: number | null = null;
  private bgmStep = 0;

  constructor(initialHostAudioEnabled: boolean) {
    this.hostAudioEnabled = initialHostAudioEnabled;
  }

  public get isHostAudioEnabled(): boolean {
    return this.hostAudioEnabled;
  }

  public get isBgmActive(): boolean {
    return this.hostAudioEnabled && this.bgmRequested;
  }

  public get isBgmRequested(): boolean {
    return this.bgmRequested;
  }

  private get canEmitAudio(): boolean {
    return this.hostAudioEnabled && !this.hostPaused;
  }

  private ensureContext(): AudioContext | null {
    if (!this.canEmitAudio) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        this.ctx = new AudioCtor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.canEmitAudio ? 0.65 : 0;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended' && this.canEmitAudio) {
      void this.ctx.resume().catch(() => {
        // Autoplay restriction before user gesture; safe to ignore
      });
    }

    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      data[i] = last * 2.4;
    }
    return buffer;
  }

  public unlock(): void {
    if (!this.canEmitAudio) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    this.syncBgmLoop();
  }

  public setHostAudioEnabled(enabled: boolean): void {
    this.hostAudioEnabled = Boolean(enabled);
    this.applyOutputState();
  }

  public setHostPaused(paused: boolean): void {
    this.hostPaused = Boolean(paused);
    this.applyOutputState();
  }

  public setUserPaused(paused: boolean): void {
    this.userPaused = Boolean(paused);
    this.syncBgmLoop();
  }

  public toggleBgm(): boolean {
    // Subordination rule: when host audio is muted, BGM toggle MUST NOT override mute
    if (!this.hostAudioEnabled) {
      this.bgmRequested = false;
      this.stopBgmLoop();
      return false;
    }
    this.bgmRequested = !this.bgmRequested;
    if (this.bgmRequested) {
      this.unlock();
    }
    this.syncBgmLoop();
    return this.isBgmActive;
  }

  private applyOutputState(): void {
    if (!this.canEmitAudio) {
      this.stopBgmLoop();
      if (this.masterGain && this.ctx) {
        try {
          this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
          this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
        } catch {
          // Safe fallback
        }
      }
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
      return;
    }

    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.setValueAtTime(0.65, this.ctx.currentTime);
      } catch {
        // Safe fallback
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.syncBgmLoop();
  }

  private syncBgmLoop(): void {
    const shouldRun = this.canEmitAudio && this.bgmRequested && !this.userPaused;
    if (!shouldRun) {
      this.stopBgmLoop();
      return;
    }
    if (this.bgmTimer !== null) return;

    this.playAmbientNote();
    this.bgmTimer = window.setInterval(() => {
      this.playAmbientNote();
    }, 1150);
  }

  private stopBgmLoop(): void {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private playAmbientNote(): void {
    if (!this.canEmitAudio || !this.bgmRequested || this.userPaused) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    // Luminous twilight Lydian pentatonic chime sequence
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    const pattern = [0, 3, 5, 2, 4, 7, 5, 3];
    const freq = scale[pattern[this.bgmStep % pattern.length]];
    this.bgmStep += 1;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    harm.type = 'triangle';
    harm.frequency.setValueAtTime(freq * 1.5, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.22;

    osc.connect(filter);
    harm.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    harm.start(now);
    osc.stop(now + 1.5);
    harm.stop(now + 1.5);
  }

  public playSelect(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(988, now + 0.065);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(1480, now);
    osc2.frequency.exponentialRampToValueAtTime(1976, now + 0.065);

    const g2 = ctx.createGain();
    g2.gain.value = 0.25;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(gain);
    osc2.connect(g2);
    g2.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.12);
    osc2.stop(now + 0.12);
  }

  public playDeselect(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.075);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playInvalid(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Soft dull glass clink — zero harshness
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(148, now + 0.1);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(460, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playPour(segments: number, targetFinalFill: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const dur = 0.24 + Math.min(3, Math.max(1, segments)) * 0.09;

    // 1. Filtered liquid stream whoosh
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3.2;
      const startFreq = 460 + targetFinalFill * 60;
      const endFreq = 860 + targetFinalFill * 130;
      bp.frequency.setValueAtTime(startFreq, now);
      bp.frequency.exponentialRampToValueAtTime(endFreq, now + dur);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.045);
      nGain.gain.setValueAtTime(0.16, now + Math.max(0.06, dur - 0.06));
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.04);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + dur + 0.05);
    }

    // 2. Bubbling water droplet blips rising with fill height
    const blips = 3 + segments * 2;
    for (let i = 0; i < blips; i += 1) {
      const t = now + 0.03 + (i / blips) * (dur - 0.04);
      const progress = i / Math.max(1, blips - 1);
      const basePitch = 340 + (targetFinalFill - segments + segments * progress) * 95 + (i % 2) * 35;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(basePitch, t);
      osc.frequency.exponentialRampToValueAtTime(basePitch * 1.48, t + 0.045);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.065);
    }
  }

  public playBottleComplete(streak: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Golden cork pop
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(240, now);
    popOsc.frequency.exponentialRampToValueAtTime(640, now + 0.055);
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.24, now + 0.01);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    popOsc.connect(popGain);
    popGain.connect(this.masterGain);
    popOsc.start(now);
    popOsc.stop(now + 0.09);

    // Rising crystalline chime triad transposed by streak
    const semitoneShift = Math.min(7, Math.max(0, streak - 1));
    const transpose = Math.pow(2, semitoneShift / 12);
    const notes = [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((f, idx) => {
      const t = now + 0.04 + idx * 0.055;
      const osc = ctx.createOscillator();
      const shimmer = ctx.createOscillator();
      const gain = ctx.createGain();
      const sGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(f * transpose, t);
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(f * transpose * 2, t);
      sGain.gain.value = 0.22;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.15, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);

      osc.connect(gain);
      shimmer.connect(sGain);
      sGain.connect(gain);
      gain.connect(this.masterGain!);

      osc.start(t);
      shimmer.start(t);
      osc.stop(t + 0.38);
      shimmer.stop(t + 0.38);
    });
  }

  public playLevelClear(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const fanfare = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5];
    fanfare.forEach((freq, idx) => {
      const t = now + idx * 0.07;
      const osc = ctx.createOscillator();
      const harm = ctx.createOscillator();
      const gain = ctx.createGain();
      const hGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      harm.type = 'triangle';
      harm.frequency.setValueAtTime(freq * 1.5, t);
      hGain.gain.value = 0.2;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.17, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);

      osc.connect(gain);
      harm.connect(hGain);
      hGain.connect(gain);
      gain.connect(this.masterGain!);

      osc.start(t);
      harm.start(t);
      osc.stop(t + 0.58);
      harm.stop(t + 0.58);
    });
  }

  public playBooster(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const notes = [440, 587.33, 880];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.04;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.13, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);

      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  }
}
