export type TrackMood = 'day' | 'night' | 'any';

export interface MusicTrackEntry {
  src: string;
  mood: TrackMood;
}

interface ChordProgression {
  readonly chords: readonly (readonly [number, number, number])[];
  readonly melodyPool: readonly number[];
}

const DAY_PROGRESSIONS: readonly ChordProgression[] = [
  {
    // Dmaj9 -> Bm11 -> Gmaj7 -> A6add9
    chords: [
      [146.83, 220.0, 277.18],
      [123.47, 196.0, 293.66],
      [98.0, 185.0, 246.94],
      [110.0, 164.81, 246.94],
    ],
    melodyPool: [293.66, 329.63, 369.99, 440.0, 493.88, 554.37, 587.33, 659.25],
  },
  {
    // Gmaj7 -> Aadd9 -> F#m7 -> Bm9 (warm golden-hour Lydian lift)
    chords: [
      [98.0, 185.0, 246.94],
      [110.0, 220.0, 277.18],
      [92.5, 164.81, 220.0],
      [123.47, 185.0, 293.66],
    ],
    melodyPool: [293.66, 329.63, 369.99, 415.3, 440.0, 554.37, 587.33],
  },
  {
    // Dsus2 -> Em7/D -> Gmaj7 -> Dmaj9
    chords: [
      [146.83, 220.0, 329.63],
      [164.81, 246.94, 293.66],
      [98.0, 185.0, 246.94],
      [146.83, 220.0, 277.18],
    ],
    melodyPool: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25],
  },
];

const NIGHT_PROGRESSIONS: readonly ChordProgression[] = [
  {
    // Bm9 -> Gmaj7 -> Em9 -> F#m7
    chords: [
      [123.47, 185.0, 293.66],
      [98.0, 185.0, 246.94],
      [82.41, 185.0, 246.94],
      [92.5, 164.81, 220.0],
    ],
    melodyPool: [246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 554.37],
  },
  {
    // Em9 -> C#m7b5 -> Bm7 -> A6
    chords: [
      [82.41, 185.0, 246.94],
      [138.59, 196.0, 246.94],
      [123.47, 185.0, 220.0],
      [110.0, 164.81, 277.18],
    ],
    melodyPool: [246.94, 277.18, 293.66, 329.63, 369.99, 440.0, 493.88],
  },
  {
    // Gmaj7 -> Em7 -> Bm9 -> Dmaj7/A
    chords: [
      [98.0, 185.0, 246.94],
      [82.41, 146.83, 246.94],
      [123.47, 220.0, 293.66],
      [110.0, 185.0, 277.18],
    ],
    melodyPool: [246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33],
  },
];

function resolvePublicPath(pathOrUrl: string): string {
  if (/^(?:https?:)?\/\//i.test(pathOrUrl) || pathOrUrl.startsWith('data:')) {
    return pathOrUrl;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const trimmedPath = pathOrUrl.replace(/^\/+/, '');
  return `${normalizedBase}${trimmedPath}`;
}

export class MusicSystem {
  private ctx: AudioContext | null = null;
  private musicMasterGain: GainNode | null = null;
  private synthBusGain: GainNode | null = null;
  private fileBusGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetConvolver: ConvolverNode | null = null;
  private wetFilter: BiquadFilterNode | null = null;
  private wetGain: GainNode | null = null;

  private volumeValue = 0.7;
  private mutedValue = false;
  private isDisposed = false;

  // Custom MP3 / OGG manifest pipeline
  private manifestFetched = false;
  private customTracks: MusicTrackEntry[] = [];
  private customAudioEl: HTMLAudioElement | null = null;
  private customMediaSource: MediaElementAudioSourceNode | null = null;
  private customModeActive = false;
  private customTrackPlaying = false;
  private customTrackCooldown = 1.5;
  private lastCustomTrackIndex = -1;
  private failedTrackCount = 0;

  // Procedural felt-piano & ambient pad phrase state machine
  private phase: 'pause' | 'phrase' = 'pause';
  private pauseRemainingSec = 2.0;
  private currentBankNight = false;
  private lastDayProgIndex = -1;
  private lastNightProgIndex = -1;
  private activeProgression: ChordProgression = DAY_PROGRESSIONS[0];
  private chordIndex = 0;
  private chordRemainingSec = 0;
  private noteCooldownSec = 0;
  private lastMelodyFreq = 0;

  public setVolume(volume: number): void {
    if (!Number.isFinite(volume)) {
      return;
    }
    this.volumeValue = Math.max(0, Math.min(1, volume));
    this.syncMasterGain();
  }

  public getVolume(): number {
    return this.volumeValue;
  }

  public setMuted(muted: boolean): void {
    this.mutedValue = muted;
    this.syncMasterGain();
  }

  public attachAudioContext(ctx: AudioContext, masterGain: GainNode): void {
    if (this.isDisposed || this.ctx === ctx) {
      return;
    }
    this.ctx = ctx;

    this.musicMasterGain = ctx.createGain();
    this.musicMasterGain.gain.value = this.mutedValue ? 0 : 0.58 * this.volumeValue;
    this.musicMasterGain.connect(masterGain);

    this.synthBusGain = ctx.createGain();
    this.synthBusGain.gain.value = 1.0;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.62;
    this.synthBusGain.connect(this.dryGain);
    this.dryGain.connect(this.musicMasterGain);

    this.wetConvolver = ctx.createConvolver();
    this.wetConvolver.buffer = this.createImpulseResponse(ctx, 3.4);

    this.wetFilter = ctx.createBiquadFilter();
    this.wetFilter.type = 'lowpass';
    this.wetFilter.frequency.value = 2800;
    this.wetFilter.Q.value = 0.7;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0.56;

    this.synthBusGain.connect(this.wetConvolver);
    this.wetConvolver.connect(this.wetFilter);
    this.wetFilter.connect(this.wetGain);
    this.wetGain.connect(this.musicMasterGain);

    this.fileBusGain = ctx.createGain();
    this.fileBusGain.gain.value = 0.0;
    this.fileBusGain.connect(this.musicMasterGain);

    if (!this.manifestFetched) {
      this.manifestFetched = true;
      void this.loadManifest();
    } else if (this.customTracks.length > 0) {
      this.setupCustomAudioElement(ctx);
    }
  }

  public update(
    deltaSeconds: number,
    nightFactor: number,
    stormIntensity: number,
  ): void {
    if (this.isDisposed || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (this.mutedValue || this.volumeValue <= 0.001) {
      return;
    }

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const wantsNightMood = nightFactor > 0.55 || stormIntensity > 0.45;

    // 1. Custom MP3 / OGG track mode if manifest lists valid tracks
    if (this.customModeActive && this.customAudioEl && this.customTracks.length > 0) {
      if (!this.customTrackPlaying) {
        this.customTrackCooldown -= dt;
        if (this.customTrackCooldown <= 0) {
          this.startNextCustomTrack(wantsNightMood);
        }
      }
      return;
    }

    // 2. Built-in Felt Piano & Ambient Pad Soundtrack Engine
    if (this.phase === 'pause') {
      this.pauseRemainingSec -= dt;
      if (this.pauseRemainingSec <= 0) {
        this.beginNewPhrase(wantsNightMood);
      }
      return;
    }

    // Active phrase
    this.chordRemainingSec -= dt;
    this.noteCooldownSec -= dt;

    if (this.noteCooldownSec <= 0) {
      this.playRandomMelodyNote(wantsNightMood);
      this.noteCooldownSec = 1.3 + Math.random() * 1.6;
    }

    if (this.chordRemainingSec <= 0) {
      this.chordIndex += 1;
      if (this.chordIndex >= this.activeProgression.chords.length) {
        this.phase = 'pause';
        this.pauseRemainingSec = 14.0 + Math.random() * 11.0;
        return;
      }
      this.triggerCurrentChord(wantsNightMood);
    }
  }

  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;

    if (this.customAudioEl) {
      this.customAudioEl.pause();
      this.customAudioEl.onended = null;
      this.customAudioEl.onerror = null;
      this.customAudioEl.removeAttribute('src');
      this.customAudioEl.load();
      this.customAudioEl = null;
    }

    try {
      this.customMediaSource?.disconnect();
      this.fileBusGain?.disconnect();
      this.synthBusGain?.disconnect();
      this.dryGain?.disconnect();
      this.wetConvolver?.disconnect();
      this.wetFilter?.disconnect();
      this.wetGain?.disconnect();
      this.musicMasterGain?.disconnect();
    } catch {
      // Ignore already disconnected audio nodes
    }

    this.customMediaSource = null;
    this.fileBusGain = null;
    this.synthBusGain = null;
    this.dryGain = null;
    this.wetConvolver = null;
    this.wetFilter = null;
    this.wetGain = null;
    this.musicMasterGain = null;
    this.ctx = null;
    this.customTracks = [];
  }

  private syncMasterGain(): void {
    const active = !this.mutedValue && this.volumeValue > 0.001;
    if (this.ctx && this.musicMasterGain) {
      const target = active ? 0.58 * this.volumeValue : 0;
      this.musicMasterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    }

    if (this.customAudioEl) {
      if (!active && !this.customAudioEl.paused) {
        this.customAudioEl.pause();
      } else if (
        active &&
        this.customModeActive &&
        this.customTrackPlaying &&
        this.customAudioEl.paused &&
        this.customAudioEl.src.length > 0
      ) {
        void this.customAudioEl.play().catch(() => {});
      }
    }
  }

  private async loadManifest(): Promise<void> {
    try {
      const url = resolvePublicPath('audio/manifest.json');
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok || this.isDisposed) {
        return;
      }

      const raw: unknown = await response.json();
      if (!raw || typeof raw !== 'object' || this.isDisposed) {
        return;
      }

      const tracksRaw = (raw as Record<string, unknown>).tracks;
      if (!Array.isArray(tracksRaw) || tracksRaw.length === 0) {
        return;
      }

      const parsed: MusicTrackEntry[] = [];
      for (let i = 0; i < tracksRaw.length; i += 1) {
        const entry = tracksRaw[i];
        if (typeof entry === 'string' && entry.trim().length > 0) {
          parsed.push({ src: entry.trim(), mood: 'any' });
        } else if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          if (typeof rec.src === 'string' && rec.src.trim().length > 0) {
            const rawMood = rec.mood;
            const mood: TrackMood =
              rawMood === 'day' || rawMood === 'night' ? rawMood : 'any';
            parsed.push({ src: rec.src.trim(), mood });
          }
        }
      }

      if (parsed.length === 0 || this.isDisposed) {
        return;
      }

      this.customTracks = parsed;
      this.customModeActive = true;
      this.customTrackCooldown = 0.8;
      if (this.ctx) {
        this.setupCustomAudioElement(this.ctx);
      }
    } catch {
      // Keep procedural soundtrack active if manifest cannot be fetched
    }
  }

  private setupCustomAudioElement(ctx: AudioContext): void {
    if (this.isDisposed || this.customAudioEl || !this.fileBusGain) {
      return;
    }

    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'none';

    const source = ctx.createMediaElementSource(audio);
    source.connect(this.fileBusGain);

    audio.onended = () => {
      this.customTrackPlaying = false;
      this.customTrackCooldown = 8.0 + Math.random() * 6.0;
      if (this.ctx && this.fileBusGain && this.synthBusGain) {
        const now = this.ctx.currentTime;
        this.fileBusGain.gain.setTargetAtTime(0.0, now, 0.8);
      }
    };

    audio.onerror = () => {
      this.customTrackPlaying = false;
      this.failedTrackCount += 1;
      this.customTrackCooldown = 2.0;
      if (this.failedTrackCount >= this.customTracks.length) {
        // Fall back smoothly to procedural felt-piano soundtrack
        this.customModeActive = false;
        this.pauseRemainingSec = 1.0;
        if (this.ctx && this.fileBusGain && this.synthBusGain) {
          const now = this.ctx.currentTime;
          this.fileBusGain.gain.setTargetAtTime(0.0, now, 0.5);
          this.synthBusGain.gain.setTargetAtTime(1.0, now, 0.8);
        }
      }
    };

    this.customAudioEl = audio;
    this.customMediaSource = source;
  }

  private startNextCustomTrack(wantsNightMood: boolean): void {
    if (!this.customAudioEl || !this.ctx || !this.fileBusGain || !this.synthBusGain) {
      return;
    }
    const desiredMood: TrackMood = wantsNightMood ? 'night' : 'day';
    const matchingIndices: number[] = [];

    for (let i = 0; i < this.customTracks.length; i += 1) {
      const m = this.customTracks[i].mood;
      if (m === desiredMood || m === 'any') {
        matchingIndices.push(i);
      }
    }

    const pool =
      matchingIndices.length > 0
        ? matchingIndices
        : this.customTracks.map((_, idx) => idx);

    let chosenIdx = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && chosenIdx === this.lastCustomTrackIndex) {
      const pos = pool.indexOf(chosenIdx);
      chosenIdx = pool[(pos + 1) % pool.length];
    }

    this.lastCustomTrackIndex = chosenIdx;
    const track = this.customTracks[chosenIdx];
    this.customAudioEl.src = resolvePublicPath(track.src);
    this.customTrackPlaying = true;

    const now = this.ctx.currentTime;
    this.synthBusGain.gain.setTargetAtTime(0.0, now, 0.9);
    this.fileBusGain.gain.setTargetAtTime(1.0, now, 0.9);

    void this.customAudioEl.play().catch(() => {
      this.customTrackPlaying = false;
      this.customModeActive = false;
      this.pauseRemainingSec = 1.0;
      if (this.ctx && this.fileBusGain && this.synthBusGain) {
        const t = this.ctx.currentTime;
        this.fileBusGain.gain.setTargetAtTime(0.0, t, 0.5);
        this.synthBusGain.gain.setTargetAtTime(1.0, t, 0.8);
      }
    });
  }

  private beginNewPhrase(wantsNightMood: boolean): void {
    this.currentBankNight = wantsNightMood;
    const bank = wantsNightMood ? NIGHT_PROGRESSIONS : DAY_PROGRESSIONS;
    const prevIdx = wantsNightMood ? this.lastNightProgIndex : this.lastDayProgIndex;

    let nextIdx = Math.floor(Math.random() * bank.length);
    if (bank.length > 1 && nextIdx === prevIdx) {
      nextIdx = (nextIdx + 1) % bank.length;
    }

    if (wantsNightMood) {
      this.lastNightProgIndex = nextIdx;
    } else {
      this.lastDayProgIndex = nextIdx;
    }

    this.activeProgression = bank[nextIdx];
    this.chordIndex = 0;
    this.phase = 'phrase';
    this.lastMelodyFreq = 0;
    this.triggerCurrentChord(wantsNightMood);
    this.noteCooldownSec = 0.75 + Math.random() * 0.9;
  }

  private triggerCurrentChord(wantsNightMood: boolean): void {
    if (!this.ctx || !this.synthBusGain) {
      return;
    }

    const chord = this.activeProgression.chords[this.chordIndex];
    const chordDur = 6.2 + Math.random() * 2.4;
    this.chordRemainingSec = chordDur;

    const padCutoff = wantsNightMood ? 640 : 880;
    this.triggerPadChord(chord, chordDur + 1.8, padCutoff);

    // Gentle felt-piano bass root + occasional warm fifth on chord change
    const pan = (Math.random() - 0.5) * 0.35;
    this.triggerFeltPianoNote(chord[0], 0.02, 3.6, 0.145, pan);
    if (Math.random() < 0.65) {
      this.triggerFeltPianoNote(chord[1], 0.42 + Math.random() * 0.35, 3.1, 0.095, -pan * 0.6);
    }
  }

  private playRandomMelodyNote(wantsNightMood: boolean): void {
    const pool = this.activeProgression.melodyPool;
    let freq = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && freq === this.lastMelodyFreq) {
      const idx = pool.indexOf(freq);
      freq = pool[(idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length];
    }
    this.lastMelodyFreq = freq;

    const gain = (wantsNightMood ? 0.095 : 0.115) * (0.78 + Math.random() * 0.35);
    const dur = 2.6 + Math.random() * 1.4;
    const pan = (Math.random() - 0.5) * 0.55;
    this.triggerFeltPianoNote(freq, 0.01, dur, gain, pan);

    // Occasional delicate high-register grace reply
    if (Math.random() < 0.28) {
      const replyFreq = pool[Math.floor(Math.random() * pool.length)];
      this.triggerFeltPianoNote(
        replyFreq,
        0.52 + Math.random() * 0.4,
        2.5,
        gain * 0.62,
        -pan * 0.7,
      );
    }
  }

  private triggerFeltPianoNote(
    freq: number,
    delaySec: number,
    durationSec: number,
    peakGain: number,
    pan: number,
  ): void {
    if (!this.ctx || !this.synthBusGain) {
      return;
    }

    const ctx = this.ctx;
    const start = ctx.currentTime + delaySec;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.65;
    filter.frequency.setValueAtTime(Math.min(2400, freq * 4.2), start);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(240, freq * 1.35),
      start + durationSec * 0.75,
    );

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peakGain, start + 0.022);
    env.gain.exponentialRampToValueAtTime(peakGain * 0.42, start + durationSec * 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    let outputTarget: AudioNode = this.synthBusGain;
    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.8, Math.min(0.8, pan)), start);
      panner.connect(this.synthBusGain);
      outputTarget = panner;
    }

    filter.connect(env);
    env.connect(outputTarget);

    const oscBody = ctx.createOscillator();
    oscBody.type = 'triangle';
    oscBody.frequency.setValueAtTime(freq, start);
    oscBody.detune.setValueAtTime(-2.5, start);

    const oscSub = ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.setValueAtTime(freq, start);
    oscSub.detune.setValueAtTime(2.0, start);

    const oscOvertone = ctx.createOscillator();
    oscOvertone.type = 'sine';
    oscOvertone.frequency.setValueAtTime(freq * 2.0, start);
    oscOvertone.detune.setValueAtTime(3.0, start);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.16;

    oscBody.connect(filter);
    oscSub.connect(filter);
    oscOvertone.connect(overtoneGain);
    overtoneGain.connect(filter);

    oscBody.onended = () => {
      oscBody.disconnect();
      oscSub.disconnect();
      oscOvertone.disconnect();
      overtoneGain.disconnect();
      filter.disconnect();
      env.disconnect();
      panner?.disconnect();
    };

    const stopAt = start + durationSec + 0.05;
    oscBody.start(start);
    oscSub.start(start);
    oscOvertone.start(start);
    oscBody.stop(stopAt);
    oscSub.stop(stopAt);
    oscOvertone.stop(stopAt);
  }

  private triggerPadChord(
    freqs: readonly [number, number, number],
    durationSec: number,
    cutoffHz: number,
  ): void {
    if (!this.ctx || !this.synthBusGain) {
      return;
    }

    const ctx = this.ctx;
    const start = ctx.currentTime + 0.02;
    const attackEnd = start + Math.min(3.2, durationSec * 0.36);
    const holdEnd = Math.max(attackEnd + 0.2, start + durationSec - 3.6);
    const stopAt = start + durationSec + 0.08;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, start);
    filter.Q.value = 0.55;

    const env = ctx.createGain();
    const peak = this.currentBankNight ? 0.048 : 0.055;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, attackEnd);
    env.gain.setValueAtTime(peak, holdEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    filter.connect(env);
    env.connect(this.synthBusGain);

    const oscs: OscillatorNode[] = [];
    for (let i = 0; i < freqs.length; i += 1) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], start);
      osc.detune.setValueAtTime((i - 1) * 4.5, start);
      osc.connect(filter);
      osc.start(start);
      osc.stop(stopAt);
      oscs.push(osc);
    }

    oscs[0].onended = () => {
      for (let i = 0; i < oscs.length; i += 1) {
        oscs[i].disconnect();
      }
      filter.disconnect();
      env.disconnect();
    };
  }

  private createImpulseResponse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      const damp = 0.22 + ch * 0.03;
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const env = Math.pow(1 - t, 2.75) * Math.min(1, i / (sampleRate * 0.025));
        const white = Math.random() * 2 - 1;
        lp = lp + damp * (white - lp);
        data[i] = lp * env * 0.55;
      }
    }

    return buffer;
  }
}
