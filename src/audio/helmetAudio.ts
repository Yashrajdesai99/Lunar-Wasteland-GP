/**
 * Lunar Helmet-Radio Audio Engine.
 * The Moon has no atmosphere: every sound arrives muffled inside the pressurized
 * helmet or over crackling comms radio static.
 * - Dual engine profiles:
 *   - 'v8': Cross-plane blown V8 growl + soft-clip waveshaper + dual-harmonic supercharger whine
 *   - 'rotary': 13B twin-rotor Wankel harmonic buzz (~1.46x higher pitch), bridge-port brap-brap
 *     low-RPM pulse & bandpassed AM-modulated turbo flutter (stututu blow-off surge!)
 * - Pressurized nitro ignition whoosh (swept noise + deep sub-bass kick)
 * - Low-frequency helmet vacuum hull resonance (subtly shifts eerie darker while airborne)
 * - Speed, terrain & damage-stage metal rattling (loose sheet armor clatter)
 * - Multi-crackle exhaust pops on lift-off, boost cut & upshifts
 * - Proximity rival radio static + squelch click bursts
 * - Eerie near-silence while airborne in lunar vacuum
 * - Deep chassis landing thud + suspension bottom-out clang + dust spray hiss
 * - Tribal war drums (skin-slap transient + alternating low/high toms) + power-fifth chug
 */

export type EngineAudioProfile = 'v8' | 'rotary';

export interface HelmetAudioInput {
  dt: number;
  active: boolean;
  racing: boolean;
  paused: boolean;
  speedKmh: number;
  throttle: number;
  boosting: boolean;
  airborne: boolean;
  offTrack: boolean;
  closestRivalDist: number;
  revengeNearby?: boolean;
  damageStage?: number;
  gearNum: number;
  engineRpm?: number;
  finalLap: boolean;
  engineProfile?: EngineAudioProfile;
}

export interface HelmetAudioTargets {
  engineGain: number;
  engineCutoffHz: number;
  superchargerGain: number;
  superchargerFreqHz: number;
  staticGain: number;
  rattleRateHz: number;
  rattleGain: number;
  drumBpm: number;
  drumGainScale: number;
}

/** Pure envelope calculation mirrored in unit tests for vacuum silence, rattle & comms static. */
export function computeHelmetAudioTargets(params: HelmetAudioInput): HelmetAudioTargets {
  if (params.paused) {
    return {
      engineGain: 0,
      engineCutoffHz: 110,
      superchargerGain: 0,
      superchargerFreqHz: 240,
      staticGain: 0,
      rattleRateHz: 0,
      rattleGain: 0,
      drumBpm: 78,
      drumGainScale: 0,
    };
  }

  const isRotary = params.engineProfile === 'rotary';
  const speedNorm = Math.min(1.45, Math.max(0, params.speedKmh) / 390);
  const rpmNorm = params.racing
    ? typeof params.engineRpm === 'number' && Number.isFinite(params.engineRpm)
      ? Math.max(0.14, Math.min(1.38, params.engineRpm * 1.04 + (params.boosting ? 0.24 : 0) + (params.speedKmh >= 380 ? 0.08 : 0)))
      : Math.min(1.38, 0.18 + ((speedNorm * 2.4) % 0.65) + params.throttle * 0.35 + (params.boosting ? 0.3 : 0))
    : 0.16;

  // Dramatic lunar vacuum silence while airborne on The Jump!
  if (params.airborne) {
    return {
      engineGain: 0.014,
      engineCutoffHz: isRotary ? 108 : 92,
      superchargerGain: 0.002,
      superchargerFreqHz: (isRotary ? 305 : 210) + rpmNorm * (isRotary ? 440 : 320),
      staticGain: 0.006,
      rattleRateHz: 0,
      rattleGain: 0,
      drumBpm: params.finalLap ? 138 : 116,
      drumGainScale: 0.08,
    };
  }

  const dmg = Math.max(0, Math.min(3, params.damageStage ?? 0));
  const prox = params.racing ? Math.max(0, 1 - params.closestRivalDist / 26) : 0;
  const revengeBoost = params.revengeNearby && params.racing ? 0.045 : 0;
  const offTrackHiss = params.racing && params.offTrack ? 0.036 : 0;

  // Loose panels & bolts rattle louder with speed, off-track corrugation, and damage stages!
  const speedMove = Math.max(0, Math.min(1, (params.speedKmh - 14) / 140));
  const rattleDrive =
    params.racing && params.active
      ? speedMove * (0.28 + (params.offTrack ? 0.52 : 0) + dmg * 0.34)
      : 0;

  const isSupersonic = params.racing && params.speedKmh >= 380;
  const baseCut = params.boosting ? 840 : isSupersonic ? 790 : params.racing ? 390 + params.throttle * 210 : 220;
  const scPitchBase = isRotary ? 395 : 275;
  const scPitchSpan = isRotary ? 1280 : 880;

  return {
    engineGain: !params.active ? 0.075 : params.racing ? 0.24 + params.throttle * 0.15 + (params.boosting || isSupersonic ? 0.045 : 0) : 0.13,
    engineCutoffHz: isRotary ? baseCut * 1.28 : baseCut,
    superchargerGain: params.racing
      ? (isRotary ? 0.028 : 0.024) + params.throttle * 0.062 + (params.boosting ? 0.088 : 0) + (isSupersonic ? 0.032 : 0)
      : 0.008,
    superchargerFreqHz: scPitchBase + rpmNorm * scPitchSpan + (params.boosting ? (isRotary ? 410 : 300) : 0) + (isSupersonic ? 180 : 0),
    staticGain: Math.min(0.18, prox * prox * 0.095 + revengeBoost + offTrackHiss),
    rattleRateHz: rattleDrive * 15.0,
    rattleGain: Math.min(0.24, rattleDrive * 0.13),
    drumBpm: params.finalLap ? 138 : params.racing ? 116 : 78,
    drumGainScale: params.racing ? (params.finalLap ? 1.15 : 1.0) : 0.42,
  };
}

function makeSoftClipCurve(amount = 4.2): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

export class HelmetAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private helmetFormant: BiquadFilterNode | null = null;
  private engineShaper: WaveShaperNode | null = null;
  private brapGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private v8Osc1: OscillatorNode | null = null;
  private v8Osc2: OscillatorNode | null = null;
  private v8Osc3: OscillatorNode | null = null;
  private gritGain: GainNode | null = null;
  private scOsc: OscillatorNode | null = null;
  private scHarmonic: OscillatorNode | null = null;
  private scGain: GainNode | null = null;
  private hullOsc: OscillatorNode | null = null;
  private hullFilter: BiquadFilterNode | null = null;
  private hullGain: GainNode | null = null;
  private staticSrc: AudioBufferSourceNode | null = null;
  private staticGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private initialized = false;
  private unlocking = false;
  private disposed = false;
  private activeProfile: EngineAudioProfile = 'v8';
  private drumTimer = 0;
  private drumStep = 0;
  private rattleTimer = 0;
  private lastThrottle = 0;
  private lastGear = 1;
  private lastBoosting = false;
  private lastCloseRival = false;
  private popCooldown = 0;
  private flutterCooldown = 0;
  private whooshCooldown = 0;

  public unlock(): void {
    if (this.disposed) return;
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    if (this.unlocking) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    if (
      typeof navigator !== 'undefined' &&
      'userActivation' in navigator &&
      !(navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive
    ) {
      return;
    }
    this.unlocking = true;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        this.unlocking = false;
        return;
      }
      // Create & resume AudioContext immediately inside the user gesture;
      // defer heavy buffer synthesis & node graph wiring across micro-slices so Start click stays responsive!
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      void this.finishAsyncAudioSetup(this.ctx);
    } catch {
      this.unlocking = false;
    }
  }

  private async finishAsyncAudioSetup(ctx: AudioContext): Promise<void> {
    const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      await yieldTick();
      if (this.disposed || this.ctx !== ctx) return;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.44;
      this.masterGain.connect(ctx.destination);

      // Slice white-noise buffer generation (~1.6s) into ~16k-sample chunks
      const len = Math.floor(ctx.sampleRate * 1.6);
      this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      const chunk = 16384;
      for (let start = 0; start < len; start += chunk) {
        const end = Math.min(len, start + chunk);
        for (let i = start; i < end; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        if (end < len) {
          await yieldTick();
          if (this.disposed || this.ctx !== ctx) return;
        }
      }

      await yieldTick();
      if (this.disposed || this.ctx !== ctx || !this.masterGain) return;

      // Helmet-radio chain: oscillators -> brap/pulse mod -> waveshaper -> lowpass -> helmet formant -> gain
      this.brapGain = ctx.createGain();
      this.brapGain.gain.value = 1.0;

      this.engineShaper = ctx.createWaveShaper();
      this.engineShaper.curve = makeSoftClipCurve(3.8);
      this.engineShaper.oversample = '2x';

      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 340;
      this.engineFilter.Q.value = 2.6;

      this.helmetFormant = ctx.createBiquadFilter();
      this.helmetFormant.type = 'peaking';
      this.helmetFormant.frequency.value = 460;
      this.helmetFormant.Q.value = 1.9;
      this.helmetFormant.gain.value = 4.5;

      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0.0;

      this.brapGain.connect(this.engineShaper);
      this.engineShaper.connect(this.engineFilter);
      this.engineFilter.connect(this.helmetFormant);
      this.helmetFormant.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);

      await yieldTick();
      if (this.disposed || this.ctx !== ctx || !this.brapGain || !this.engineFilter || !this.masterGain || !this.noiseBuffer) return;

      // Primary engine oscillators (dynamically switched between V8 & 13B twin-rotor Wankel profiles)
      this.v8Osc1 = ctx.createOscillator();
      this.v8Osc1.type = 'sawtooth';
      this.v8Osc1.frequency.value = 52;
      this.v8Osc1.connect(this.brapGain);
      this.v8Osc1.start();

      this.v8Osc2 = ctx.createOscillator();
      this.v8Osc2.type = 'triangle';
      this.v8Osc2.frequency.value = 26;
      this.v8Osc2.connect(this.brapGain);
      this.v8Osc2.start();

      this.v8Osc3 = ctx.createOscillator();
      this.v8Osc3.type = 'square';
      this.v8Osc3.frequency.value = 78;
      this.gritGain = ctx.createGain();
      this.gritGain.gain.value = 0.16;
      this.v8Osc3.connect(this.gritGain);
      this.gritGain.connect(this.brapGain);
      this.v8Osc3.start();

      // Dual-harmonic supercharger / turbo spool whine
      this.scOsc = ctx.createOscillator();
      this.scOsc.type = 'sine';
      this.scOsc.frequency.value = 290;
      this.scHarmonic = ctx.createOscillator();
      this.scHarmonic.type = 'triangle';
      this.scHarmonic.frequency.value = 580;
      const scHarmGain = ctx.createGain();
      scHarmGain.gain.value = 0.24;
      this.scGain = ctx.createGain();
      this.scGain.gain.value = 0.0;
      this.scOsc.connect(this.scGain);
      this.scHarmonic.connect(scHarmGain);
      scHarmGain.connect(this.scGain);
      this.scGain.connect(this.engineFilter);
      this.scOsc.start();
      this.scHarmonic.start();

      // Subtle low-frequency helmet vacuum hull resonance hum
      this.hullOsc = ctx.createOscillator();
      this.hullOsc.type = 'sine';
      this.hullOsc.frequency.value = 44;
      this.hullFilter = ctx.createBiquadFilter();
      this.hullFilter.type = 'lowpass';
      this.hullFilter.frequency.value = 95;
      this.hullGain = ctx.createGain();
      this.hullGain.gain.value = 0.0;
      this.hullOsc.connect(this.hullFilter);
      this.hullFilter.connect(this.hullGain);
      this.hullGain.connect(this.masterGain);
      this.hullOsc.start();

      // Bandpassed radio static carrier loop
      this.staticSrc = ctx.createBufferSource();
      this.staticSrc.buffer = this.noiseBuffer;
      this.staticSrc.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1950;
      bp.Q.value = 1.6;
      this.staticGain = ctx.createGain();
      this.staticGain.gain.value = 0.0;
      this.staticSrc.connect(bp);
      bp.connect(this.staticGain);
      this.staticGain.connect(this.masterGain);
      this.staticSrc.start();

      this.activeProfile = 'v8';
      this.initialized = true;
    } catch {
      // Ignore Web Audio init restrictions
    } finally {
      this.unlocking = false;
    }
  }

  private applyEngineProfileNodes(profile: EngineAudioProfile): void {
    if (
      this.activeProfile === profile ||
      !this.v8Osc1 ||
      !this.v8Osc2 ||
      !this.v8Osc3 ||
      !this.gritGain ||
      !this.helmetFormant ||
      !this.engineFilter ||
      !this.ctx
    ) {
      return;
    }
    this.activeProfile = profile;
    const now = this.ctx.currentTime;
    if (profile === 'rotary') {
      // 13B twin-rotor harmonic buzz: twin detuned saws + nasal apex-seal upper triangle
      this.v8Osc1.type = 'sawtooth';
      this.v8Osc2.type = 'sawtooth';
      this.v8Osc3.type = 'triangle';
      this.gritGain.gain.setTargetAtTime(0.28, now, 0.04);
      this.helmetFormant.frequency.setTargetAtTime(740, now, 0.06);
      this.helmetFormant.Q.setTargetAtTime(2.3, now, 0.06);
      this.engineFilter.Q.setTargetAtTime(3.1, now, 0.06);
    } else {
      // Cross-plane blown V8 rumble
      this.v8Osc1.type = 'sawtooth';
      this.v8Osc2.type = 'triangle';
      this.v8Osc3.type = 'square';
      this.gritGain.gain.setTargetAtTime(0.16, now, 0.04);
      this.helmetFormant.frequency.setTargetAtTime(460, now, 0.06);
      this.helmetFormant.Q.setTargetAtTime(1.9, now, 0.06);
      this.engineFilter.Q.setTargetAtTime(2.6, now, 0.06);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.44, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(params: HelmetAudioInput): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.engineFilter ||
      !this.engineGain ||
      !this.brapGain ||
      !this.v8Osc1 ||
      !this.v8Osc2 ||
      !this.v8Osc3 ||
      !this.scOsc ||
      !this.scHarmonic ||
      !this.scGain ||
      !this.hullOsc ||
      !this.hullGain ||
      !this.staticGain
    ) {
      return;
    }

    const profile: EngineAudioProfile = params.engineProfile === 'rotary' ? 'rotary' : 'v8';
    this.applyEngineProfileNodes(profile);
    const isRotary = profile === 'rotary';

    const now = this.ctx.currentTime;
    const targets = computeHelmetAudioTargets(params);

    if (params.paused) {
      this.engineGain.gain.setTargetAtTime(0.0, now, 0.08);
      this.staticGain.gain.setTargetAtTime(0.0, now, 0.08);
      this.scGain.gain.setTargetAtTime(0.0, now, 0.06);
      this.hullGain.gain.setTargetAtTime(0.0, now, 0.08);
      return;
    }

    // RPM & harmonic sweep (13B twin-rotor screams ~1.46x higher than cross-plane V8 across all 7 gears!)
    const speedNorm = Math.min(1.45, params.speedKmh / 390);
    const rpmNorm = params.racing
      ? typeof params.engineRpm === 'number' && Number.isFinite(params.engineRpm)
        ? Math.max(0.14, Math.min(1.38, params.engineRpm * 1.04 + (params.boosting ? 0.24 : 0) + (params.speedKmh >= 380 ? 0.08 : 0)))
        : Math.min(1.38, 0.18 + ((speedNorm * 2.4) % 0.65) + params.throttle * 0.35 + (params.boosting ? 0.3 : 0))
      : 0.16 + Math.sin(now * (isRotary ? 9.8 : 6.8)) * 0.028 + Math.sin(now * 14.3) * 0.012;

    if (isRotary) {
      const baseFreq = 62 + rpmNorm * 124 + (params.boosting ? 34 : 0);
      this.v8Osc1.frequency.setTargetAtTime(baseFreq, now, 0.038);
      this.v8Osc2.frequency.setTargetAtTime(baseFreq * 2.004, now, 0.038);
      this.v8Osc3.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.042);

      // Authentic bridge-port idle "brap-brap" chop fading seamlessly into smooth scream under throttle
      const idleAmt =
        !params.racing || params.speedKmh < 24
          ? 1.0
          : Math.max(0, 1 - params.throttle * 1.4) * Math.max(0, 1 - params.speedKmh / 68);
      if (idleAmt > 0.02 && !params.airborne) {
        const brapWave = 0.5 + 0.5 * Math.sin(now * 58.0) * (0.65 + 0.35 * Math.sin(now * 11.5));
        this.brapGain.gain.setTargetAtTime(1.0 - idleAmt * 0.44 * brapWave, now, 0.018);
      } else {
        this.brapGain.gain.setTargetAtTime(1.0, now, 0.04);
      }
    } else {
      const baseFreq = 42 + rpmNorm * 84 + (params.boosting ? 20 : 0);
      this.v8Osc1.frequency.setTargetAtTime(baseFreq, now, 0.045);
      this.v8Osc2.frequency.setTargetAtTime(baseFreq * 0.503, now, 0.045);
      this.v8Osc3.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.05);
      this.brapGain.gain.setTargetAtTime(1.0, now, 0.05);
    }

    this.scOsc.frequency.setTargetAtTime(targets.superchargerFreqHz, now, 0.05);
    this.scHarmonic.frequency.setTargetAtTime(targets.superchargerFreqHz * (isRotary ? 2.5 : 2.01), now, 0.05);
    this.scGain.gain.setTargetAtTime(targets.superchargerGain, now, params.airborne ? 0.09 : 0.055);

    this.engineFilter.frequency.setTargetAtTime(targets.engineCutoffHz, now, params.airborne ? 0.11 : 0.072);
    this.engineGain.gain.setTargetAtTime(targets.engineGain, now, params.airborne ? 0.1 : 0.065);

    // Subtle pressurized helmet vacuum hull resonance (drops eerily deeper while airborne!)
    const hullFreq = params.airborne ? 34 : 42 + speedNorm * 16 + (params.boosting ? 8 : 0);
    const hullAmp = !params.active ? 0.012 : params.airborne ? 0.032 : params.racing ? 0.024 + speedNorm * 0.026 : 0.016;
    this.hullOsc.frequency.setTargetAtTime(hullFreq, now, 0.12);
    this.hullGain.gain.setTargetAtTime(this.muted ? 0 : hullAmp, now, 0.12);

    // Cooldowns
    if (this.popCooldown > 0) this.popCooldown = Math.max(0, this.popCooldown - params.dt);
    if (this.flutterCooldown > 0) this.flutterCooldown = Math.max(0, this.flutterCooldown - params.dt);
    if (this.whooshCooldown > 0) this.whooshCooldown = Math.max(0, this.whooshCooldown - params.dt);

    // Nitro ignition whoosh on boost engage
    if (params.racing && params.boosting && !this.lastBoosting && this.whooshCooldown <= 0 && !this.muted) {
      this.playNitroWhoosh(isRotary);
      this.whooshCooldown = 0.45;
    }

    // Lift-off, boost cut & upshift exhaust pops + signature 13B turbo flutter ("stututu")
    if (params.racing && !params.airborne) {
      const liftOff = this.lastThrottle > 0.68 && params.throttle < 0.22 && params.speedKmh > 52;
      const boostCut = this.lastBoosting && !params.boosting && params.speedKmh > 70;
      const upshift = params.gearNum > this.lastGear;

      if (this.flutterCooldown <= 0 && !this.muted && (boostCut || (isRotary && (liftOff || upshift)))) {
        this.playTurboFlutter(boostCut ? 1.0 : liftOff ? 0.85 : 0.62);
        this.flutterCooldown = upshift ? 0.34 : 0.48;
      }

      if (this.popCooldown <= 0 && (liftOff || boostCut || upshift)) {
        this.playExhaustPop(liftOff || boostCut ? 2 : 1);
        this.popCooldown = 0.28;
      }
    }
    this.lastThrottle = params.throttle;
    this.lastGear = params.gearNum;
    this.lastBoosting = params.boosting;

    // Proximity radio static & squelch click when a rival enters comms range
    const rivalClose = params.racing && !params.airborne && params.closestRivalDist < 24;
    if (rivalClose && !this.lastCloseRival && !this.muted) {
      this.playRadioSquelch(Boolean(params.revengeNearby));
    }
    this.lastCloseRival = rivalClose;
    this.staticGain.gain.setTargetAtTime(targets.staticGain, now, 0.085);

    // Loose sheet-metal rattling driven by speed, off-track roughness & damage stage
    if (targets.rattleRateHz > 0.4 && !this.muted) {
      this.rattleTimer -= params.dt;
      if (this.rattleTimer <= 0) {
        this.rattleTimer = (0.55 + Math.random() * 0.9) / Math.max(0.5, targets.rattleRateHz);
        this.playMetalRattle(targets.rattleGain * (0.65 + Math.random() * 0.7));
      }
    }

    // Tribal war-drum percussion (fades into faint echo while airborne in vacuum!)
    const stepDur = 60 / targets.drumBpm / 2;
    this.drumTimer += params.dt;
    if (this.drumTimer >= stepDur) {
      this.drumTimer -= stepDur;
      const pattern = params.finalLap
        ? [1, 0.48, 0.88, 0.56, 1, 0.36, 0.92, 0.74]
        : [1, 0, 0.58, 0, 0.88, 0, 0.44, 0.62];
      const hit = pattern[this.drumStep % pattern.length];
      if (hit > 0 && !this.muted && targets.drumGainScale > 0.02) {
        const isDownbeat = this.drumStep === 0 || this.drumStep === 4;
        const isHighTom = this.drumStep === 2 || this.drumStep === 6 || this.drumStep === 7;
        this.playWarDrum(hit * 0.21 * targets.drumGainScale, isDownbeat, isHighTom);
        if (isDownbeat && params.racing && !params.airborne) {
          this.playGuitarChug(params.finalLap ? 0.095 : 0.048, params.finalLap ? 73.4 : 65.4);
        }
      }
      this.drumStep = (this.drumStep + 1) % 8;
    }
  }

  private playTurboFlutter(intensity = 0.85): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.8;
    bp.frequency.setValueAtTime(2950, now);
    bp.frequency.exponentialRampToValueAtTime(1480, now + 0.36);

    // Classic ~14 Hz "stu-tu-tu-tu" compressor surge burst via pure envelope scheduling (zero extra oscs)
    const g = this.ctx.createGain();
    const peak = 0.145 * Math.min(1.2, intensity);
    g.gain.setValueAtTime(0.001, now);
    const pulses = 5;
    const period = 0.068;
    for (let i = 0; i < pulses; i++) {
      const t0 = now + i * period;
      const amp = peak * Math.pow(0.72, i);
      g.gain.linearRampToValueAtTime(amp, t0 + 0.014);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, amp * 0.14), t0 + period * 0.92);
    }
    const end = now + pulses * period + 0.02;
    g.gain.linearRampToValueAtTime(0.0001, end);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(end + 0.01);
  }

  private playNitroWhoosh(isRotary: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Rising-then-settling pressurized plasma ignition noise sweep
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.9;
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(isRotary ? 2250 : 1750, now + 0.14);
    bp.frequency.exponentialRampToValueAtTime(620, now + 0.46);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.5);

    // Sub-bass ignition punch felt inside helmet chest plate
    const kick = this.ctx.createOscillator();
    kick.type = 'triangle';
    kick.frequency.setValueAtTime(92, now);
    kick.frequency.exponentialRampToValueAtTime(34, now + 0.2);
    const kg = this.ctx.createGain();
    kg.gain.setValueAtTime(0.28, now);
    kg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    kick.connect(kg);
    kg.connect(this.masterGain);
    kick.start(now);
    kick.stop(now + 0.24);
  }

  private playMetalRattle(gainVal: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const freqs = [1420, 1890, 2360, 2940];
    const base = freqs[Math.floor(Math.random() * freqs.length)] * (0.94 + Math.random() * 0.14);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.76, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainVal, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.058);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(gainVal * 0.48, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.036);
  }

  private playRadioSquelch(urgent: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = urgent ? 2450 : 1800;
    bp.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(urgent ? 0.14 : 0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.08);
  }

  private playGuitarChug(gainVal: number, rootFreq: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.value = rootFreq;
    osc2.frequency.value = rootFreq * 1.498;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(640, now);
    flt.frequency.exponentialRampToValueAtTime(280, now + 0.18);
    flt.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainVal, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc1.connect(flt);
    osc2.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.24);
    osc2.stop(now + 0.24);
  }

  private playWarDrum(gainVal: number, isAccent: boolean, isHighTom: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const startF = isAccent ? 104 : isHighTom ? 132 : 78;
    const endF = isAccent ? 32 : isHighTom ? 64 : 36;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + 0.17);
    g.gain.setValueAtTime(gainVal, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);

    if (this.noiseBuffer) {
      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isHighTom ? 920 : 420;
      bp.Q.value = 1.4;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(gainVal * 0.42, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      slap.connect(bp);
      bp.connect(sg);
      sg.connect(this.masterGain);
      slap.start(now);
      slap.stop(now + 0.06);
    }
  }

  public playGearShiftClack(gearNum: number, isPerfect = false, isDownshift = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Sequential dogbox mechanical latch clack
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isDownshift ? 1150 : 1450 + Math.min(7, gearNum) * 110;
    bp.Q.value = 2.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isPerfect ? 0.26 : 0.18, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.075);

    // 2. Pneumatic actuator chest-thunk (up-shift engagement punch)
    const thunk = this.ctx.createOscillator();
    thunk.type = 'triangle';
    thunk.frequency.setValueAtTime(isDownshift ? 185 : 142 + Math.min(7, gearNum) * 8, now);
    thunk.frequency.exponentialRampToValueAtTime(isDownshift ? 92 : 48, now + 0.085);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(isPerfect ? 0.28 : 0.17, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    thunk.connect(tg);
    tg.connect(this.masterGain);
    thunk.start(now);
    thunk.stop(now + 0.105);

    // 3. Harmonic confirmation chime when player nails a manual PERFECT SHIFT
    if (isPerfect) {
      const zing = this.ctx.createOscillator();
      zing.type = 'triangle';
      zing.frequency.setValueAtTime(660, now + 0.015);
      zing.frequency.exponentialRampToValueAtTime(1180, now + 0.12);
      const zg = this.ctx.createGain();
      zg.gain.setValueAtTime(0.001, now + 0.015);
      zg.gain.linearRampToValueAtTime(0.14, now + 0.03);
      zg.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      zing.connect(zg);
      zg.connect(this.masterGain);
      zing.start(now + 0.015);
      zing.stop(now + 0.2);
    }
  }

  public playSonicBoom(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Iconic N-wave supersonic double-crack transient + trailing shock thunder
    for (let pulse = 0; pulse < 2; pulse++) {
      const t0 = now + pulse * 0.068;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.Q.value = pulse === 0 ? 1.1 : 0.85;
      lp.frequency.setValueAtTime(pulse === 0 ? 2200 : 880, t0);
      lp.frequency.exponentialRampToValueAtTime(pulse === 0 ? 240 : 110, t0 + (pulse === 0 ? 0.18 : 0.48));
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(pulse === 0 ? 0.42 : 0.34, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + (pulse === 0 ? 0.22 : 0.56));
      src.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      src.start(t0);
      src.stop(t0 + 0.6);
    }

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(148, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.46);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.46, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.54);
  }

  public playDriftTierChime(tier: 1 | 2): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const f0 = tier === 2 ? 784 : 523.25;
    const f1 = tier === 2 ? 1174.66 : 659.25;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + 0.085);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(tier === 2 ? 0.15 : 0.10, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + (tier === 2 ? 0.22 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playExhaustPop(burstCount = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const count = Math.max(1, Math.min(3, burstCount));
    for (let i = 0; i < count; i++) {
      const start = this.ctx.currentTime + i * (0.065 + Math.random() * 0.045);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 540 + (i === 0 ? 120 : -60);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24 - i * 0.05, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.088);
      src.connect(flt);
      flt.connect(g);
      g.connect(this.masterGain);
      src.start(start);
      src.stop(start + 0.095);
    }
  }

  public playLandingThud(impactStrength = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const s = Math.min(1.5, Math.max(0.4, impactStrength));

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + 0.36);
    g.gain.setValueAtTime(0.6 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.44);

    const clang = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clang.type = 'square';
    clang.frequency.setValueAtTime(195, now);
    clang.frequency.exponentialRampToValueAtTime(56, now + 0.14);
    const cf = this.ctx.createBiquadFilter();
    cf.type = 'lowpass';
    cf.frequency.value = 620;
    cg.gain.setValueAtTime(0.22 * s, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    clang.connect(cf);
    cf.connect(cg);
    cg.connect(this.masterGain);
    clang.start(now);
    clang.stop(now + 0.18);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 680;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22 * s, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(flt);
    flt.connect(ng);
    ng.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.32);

    this.playMetalRattle(0.14 * s);
  }

  public playImpactCrunch(strength = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const s = Math.min(1.5, Math.max(0.35, strength));

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(920, now);
    flt.frequency.exponentialRampToValueAtTime(240, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.38 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.22);

    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);
    og.gain.setValueAtTime(0.22 * s, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playCountdownBeep(isGo: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'sawtooth' : 'square';
    osc.frequency.value = isGo ? 880 : 440;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = isGo ? 1100 : 800;
    g.gain.setValueAtTime(isGo ? 0.28 : 0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.42 : 0.16));
    osc.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.45 : 0.18));
  }

  public playCheckpointBeep(isLap: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isLap ? 660 : 520, now);
    if (isLap) {
      osc.frequency.setValueAtTime(880, now + 0.09);
    }
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isLap ? 0.34 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isLap ? 0.36 : 0.16));
  }

  public dispose(): void {
    const safeStop = (node: OscillatorNode | AudioBufferSourceNode | null) => {
      if (!node) return;
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped node
      }
    };
    safeStop(this.v8Osc1);
    safeStop(this.v8Osc2);
    safeStop(this.v8Osc3);
    safeStop(this.scOsc);
    safeStop(this.scHarmonic);
    safeStop(this.hullOsc);
    safeStop(this.staticSrc);

    this.v8Osc1 = null;
    this.v8Osc2 = null;
    this.v8Osc3 = null;
    this.scOsc = null;
    this.scHarmonic = null;
    this.hullOsc = null;
    this.staticSrc = null;
    this.brapGain = null;
    this.gritGain = null;
    this.hullFilter = null;
    this.hullGain = null;
    this.engineShaper = null;
    this.engineFilter = null;
    this.helmetFormant = null;
    this.engineGain = null;
    this.scGain = null;
    this.staticGain = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.initialized = false;
    this.unlocking = false;
    this.disposed = true;

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
