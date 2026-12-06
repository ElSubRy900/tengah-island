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
  {
    // Em9 -> A13sus4 -> F#m9 -> Bm7
    chords: [
      [164.81, 246.94, 293.66],
      [110.0, 196.0, 246.94],
      [92.5, 164.81, 277.18],
      [123.47, 185.0, 220.0],
    ],
    melodyPool: [293.66, 329.63, 369.99, 440.0, 493.88, 554.37, 659.25],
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
  {
    // F#m11 -> Gmaj7 -> Em9 -> Asus2
    chords: [
      [92.5, 164.81, 246.94],
      [98.0, 185.0, 246.94],
      [82.41, 146.83, 246.94],
      [110.0, 164.81, 246.94],
    ],
    melodyPool: [246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 554.37],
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

const AUDIO_LOOKAHEAD_SEC = 0.065;
const MAX_ACTIVE_VOICES = 8;

export class MusicSystem {
  private ctx: AudioContext | null = null;
  private musicMasterGain: GainNode | null = null;
  private musicCompressor: DynamicsCompressorNode | null = null;
  private synthBusGain: GainNode | null = null;
  private fileBusGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetConvolver: ConvolverNode | null = null;
  private wetFilter: BiquadFilterNode | null = null;
  private wetGain: GainNode | null = null;

  // Continuous ambient pad/drone foundation (zero silence between phrases)
  private padFilter: BiquadFilterNode | null = null;
  private padBreathGain: GainNode | null = null;
  private padGain: GainNode | null = null;
  private padVoiceGains: GainNode[] = [];
  private padOscs: OscillatorNode[] = [];
  private padLfo: OscillatorNode | null = null;
  private padLfoFilterGain: GainNode | null = null;
  private padLfoAmpGain: GainNode | null = null;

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
  private customTrackRetrySec = 0;
  private lastCustomTrackIndex = -1;
  private failedTrackCount = 0;

  // Continuous felt-piano & ambient harmonic progression state machine (Web Audio clock scheduled)
  private synthStarted = false;
  private schedulerRunning = false;
  private lastWantsNightMood = false;
  private lastDayProgIndex = -1;
  private lastNightProgIndex = -1;
  private activeProgression: ChordProgression = DAY_PROGRESSIONS[0];
  private chordIndex = 0;
  private nextChordAudioTime = 0;
  private nextNoteAudioTime = 0;
  private lastMelodyFreq = 0;
  private activeVoices = 0;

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

  public start(): void {
    if (this.isDisposed || !this.ctx) {
      return;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.customModeActive || this.schedulerRunning) {
      return;
    }
    this.schedulerRunning = true;
    if (!this.synthStarted) {
      this.synthStarted = true;
      this.beginNextProgression(
        this.lastWantsNightMood,
        this.ctx.currentTime + AUDIO_LOOKAHEAD_SEC,
      );
    }
  }

  public resume(): void {
    if (this.isDisposed || !this.ctx) {
      return;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.synthStarted) {
      this.start();
      return;
    }
    const now = this.ctx.currentTime;
    if (now > this.nextChordAudioTime + 1.0) {
      this.nextChordAudioTime = now + AUDIO_LOOKAHEAD_SEC;
      this.nextNoteAudioTime = now + 0.65;
    }
  }

  public attachAudioContext(ctx: AudioContext, masterGain: GainNode): void {
    if (this.isDisposed || this.ctx === ctx) {
      return;
    }
    this.ctx = ctx;
    this.activeVoices = 0;
    this.schedulerRunning = false;

    this.musicCompressor = ctx.createDynamicsCompressor();
    this.musicCompressor.threshold.value = -8;
    this.musicCompressor.knee.value = 12;
    this.musicCompressor.ratio.value = 10;
    this.musicCompressor.attack.value = 0.003;
    this.musicCompressor.release.value = 0.25;

    this.musicMasterGain = ctx.createGain();
    this.musicMasterGain.gain.value = this.mutedValue ? 0 : 0.5 * this.volumeValue;
    this.musicMasterGain.connect(this.musicCompressor);
    this.musicCompressor.connect(masterGain);

    this.synthBusGain = ctx.createGain();
    this.synthBusGain.gain.value = 1.0;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.72;
    this.synthBusGain.connect(this.dryGain);
    this.dryGain.connect(this.musicMasterGain);

    this.wetConvolver = ctx.createConvolver();
    this.wetConvolver.normalize = true;
    this.wetConvolver.buffer = this.createImpulseResponse(ctx, 2.6);

    this.wetFilter = ctx.createBiquadFilter();
    this.wetFilter.type = 'lowpass';
    this.wetFilter.frequency.value = 2400;
    this.wetFilter.Q.value = 0.7;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0.13;

    this.synthBusGain.connect(this.wetConvolver);
    this.wetConvolver.connect(this.wetFilter);
    this.wetFilter.connect(this.wetGain);
    this.wetGain.connect(this.musicMasterGain);

    this.setupContinuousPadBed(ctx);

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

    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const wantsNightMood = nightFactor > 0.55 || stormIntensity > 0.45;
    this.lastWantsNightMood = wantsNightMood;

    if (this.mutedValue || this.volumeValue <= 0.001) {
      return;
    }

    // 1. Custom MP3 / OGG track mode if manifest lists valid tracks (gapless chaining / looping)
    if (this.customModeActive && this.customAudioEl && this.customTracks.length > 0) {
      if (!this.customTrackPlaying) {
        this.customTrackRetrySec -= dt;
        if (this.customTrackRetrySec <= 0) {
          this.startNextCustomTrack(wantsNightMood);
        }
      }
      return;
    }

    // 2. Continuous Felt Piano, Acoustic Pluck & Ambient Pad Soundtrack Engine (single-instance lookahead)
    const now = this.ctx.currentTime;
    if (!this.synthStarted) {
      this.synthStarted = true;
      this.schedulerRunning = true;
      this.beginNextProgression(wantsNightMood, now + AUDIO_LOOKAHEAD_SEC);
      return;
    }
    this.schedulerRunning = true;

    // Resync smoothly after tab pause or Sleep transition without catch-up bursts
    if (now > this.nextChordAudioTime + 1.5) {
      this.nextChordAudioTime = now + AUDIO_LOOKAHEAD_SEC;
      this.nextNoteAudioTime = now + 0.65;
    }
    if (now > this.nextNoteAudioTime + 1.5) {
      this.nextNoteAudioTime = now + 0.65;
    }

    if (now + AUDIO_LOOKAHEAD_SEC >= this.nextNoteAudioTime) {
      const noteAt = Math.max(now + AUDIO_LOOKAHEAD_SEC, this.nextNoteAudioTime);
      this.playRandomMelodyNote(wantsNightMood, noteAt);
      this.nextNoteAudioTime = noteAt + 1.35 + Math.random() * 1.45;
    }

    if (now + AUDIO_LOOKAHEAD_SEC >= this.nextChordAudioTime) {
      const chordAt = Math.max(now + AUDIO_LOOKAHEAD_SEC, this.nextChordAudioTime);
      this.chordIndex += 1;
      if (this.chordIndex >= this.activeProgression.chords.length) {
        this.beginNextProgression(wantsNightMood, chordAt);
        return;
      }
      this.triggerCurrentChord(wantsNightMood, chordAt);
    }
  }

  public dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.schedulerRunning = false;
    this.synthStarted = false;
    this.activeVoices = 0;

    if (this.customAudioEl) {
      this.customAudioEl.pause();
      this.customAudioEl.onended = null;
      this.customAudioEl.onerror = null;
      this.customAudioEl.removeAttribute('src');
      this.customAudioEl.load();
      this.customAudioEl = null;
    }

    try {
      for (let i = 0; i < this.padOscs.length; i += 1) {
        this.padOscs[i].stop();
        this.padOscs[i].disconnect();
      }
      for (let i = 0; i < this.padVoiceGains.length; i += 1) {
        this.padVoiceGains[i].disconnect();
      }
      this.padLfo?.stop();
      this.padLfo?.disconnect();
      this.padLfoFilterGain?.disconnect();
      this.padLfoAmpGain?.disconnect();
      this.padFilter?.disconnect();
      this.padBreathGain?.disconnect();
      this.padGain?.disconnect();

      this.customMediaSource?.disconnect();
      this.fileBusGain?.disconnect();
      this.synthBusGain?.disconnect();
      this.dryGain?.disconnect();
      this.wetConvolver?.disconnect();
      this.wetFilter?.disconnect();
      this.wetGain?.disconnect();
      this.musicMasterGain?.disconnect();
      this.musicCompressor?.disconnect();
    } catch {
      // Ignore already disconnected audio nodes
    }

    this.padOscs = [];
    this.padVoiceGains = [];
    this.padLfo = null;
    this.padLfoFilterGain = null;
    this.padLfoAmpGain = null;
    this.padFilter = null;
    this.padBreathGain = null;
    this.padGain = null;

    this.customMediaSource = null;
    this.fileBusGain = null;
    this.synthBusGain = null;
    this.dryGain = null;
    this.wetConvolver = null;
    this.wetFilter = null;
    this.wetGain = null;
    this.musicMasterGain = null;
    this.musicCompressor = null;
    this.ctx = null;
    this.customTracks = [];
  }

  private setupContinuousPadBed(ctx: AudioContext): void {
    if (!this.synthBusGain || this.padFilter) {
      return;
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 720;
    filter.Q.value = 0.55;

    const breathGain = ctx.createGain();
    breathGain.gain.value = 1.0;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;

    filter.connect(breathGain);
    breathGain.connect(gain);
    gain.connect(this.synthBusGain);

    const initialFreqs = DAY_PROGRESSIONS[0].chords[0];
    const voiceWeights = [0.42, 0.34, 0.26];
    const detunes = [-3.5, 2.5, 6.0];

    for (let i = 0; i < initialFreqs.length; i += 1) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = initialFreqs[i];
      osc.detune.value = detunes[i];

      const vGain = ctx.createGain();
      vGain.gain.value = voiceWeights[i];

      osc.connect(vGain);
      vGain.connect(filter);
      osc.start();

      this.padOscs.push(osc);
      this.padVoiceGains.push(vGain);
    }

    // Gentle 0.065 Hz breathing LFO for warm undulating coastal drone texture
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.065;

    const lfoFilterGain = ctx.createGain();
    lfoFilterGain.gain.value = 110;

    const lfoAmpGain = ctx.createGain();
    lfoAmpGain.gain.value = 0.1;

    lfo.connect(lfoFilterGain);
    lfoFilterGain.connect(filter.frequency);
    lfo.connect(lfoAmpGain);
    lfoAmpGain.connect(breathGain.gain);
    lfo.start();

    this.padFilter = filter;
    this.padBreathGain = breathGain;
    this.padGain = gain;
    this.padLfo = lfo;
    this.padLfoFilterGain = lfoFilterGain;
    this.padLfoAmpGain = lfoAmpGain;
  }

  private syncMasterGain(): void {
    const active = !this.mutedValue && this.volumeValue > 0.001;
    if (this.ctx && this.musicMasterGain) {
      const target = active ? 0.5 * this.volumeValue : 0;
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
      this.customTrackRetrySec = 0;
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
      if (
        !this.isDisposed &&
        this.customModeActive &&
        !this.mutedValue &&
        this.volumeValue > 0.001
      ) {
        // Zero-gap immediate chaining to the next custom track
        this.startNextCustomTrack(this.lastWantsNightMood);
      }
    };

    audio.onerror = () => {
      this.customTrackPlaying = false;
      this.failedTrackCount += 1;
      this.customTrackRetrySec = 0.6;
      if (this.failedTrackCount >= this.customTracks.length) {
        // Fall back smoothly to continuous procedural soundtrack
        this.customModeActive = false;
        this.synthStarted = true;
        this.schedulerRunning = true;
        if (this.ctx && this.fileBusGain && this.synthBusGain) {
          const now = this.ctx.currentTime;
          this.fileBusGain.gain.setTargetAtTime(0.0, now, 0.4);
          this.synthBusGain.gain.setTargetAtTime(1.0, now, 0.6);
          this.beginNextProgression(this.lastWantsNightMood, now + AUDIO_LOOKAHEAD_SEC);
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
    this.customAudioEl.loop = this.customTracks.length === 1;
    this.customAudioEl.src = resolvePublicPath(track.src);
    this.customTrackPlaying = true;

    const now = this.ctx.currentTime;
    this.synthBusGain.gain.setTargetAtTime(0.0, now, 0.9);
    this.fileBusGain.gain.setTargetAtTime(1.0, now, 0.9);

    void this.customAudioEl.play().catch(() => {
      this.customTrackPlaying = false;
      this.customModeActive = false;
      this.synthStarted = true;
      this.schedulerRunning = true;
      if (this.ctx && this.fileBusGain && this.synthBusGain) {
        const t = this.ctx.currentTime;
        this.fileBusGain.gain.setTargetAtTime(0.0, t, 0.4);
        this.synthBusGain.gain.setTargetAtTime(1.0, t, 0.6);
        this.beginNextProgression(wantsNightMood, t + AUDIO_LOOKAHEAD_SEC);
      }
    });
  }

  private beginNextProgression(wantsNightMood: boolean, scheduleTime: number): void {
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
    this.lastMelodyFreq = 0;
    this.triggerCurrentChord(wantsNightMood, scheduleTime);
    this.nextNoteAudioTime = scheduleTime + 0.75 + Math.random() * 0.85;
  }

  private triggerCurrentChord(wantsNightMood: boolean, scheduleTime: number): void {
    if (!this.ctx || !this.synthBusGain) {
      return;
    }

    const chord = this.activeProgression.chords[this.chordIndex];
    const chordDur = 6.2 + Math.random() * 2.2;
    this.nextChordAudioTime = scheduleTime + chordDur;

    // Glide continuous pad/drone voices seamlessly into the new chord
    const glideAt = Math.max(this.ctx.currentTime, scheduleTime - 0.01);
    for (let i = 0; i < this.padOscs.length && i < chord.length; i += 1) {
      this.padOscs[i].frequency.setTargetAtTime(chord[i], glideAt, 0.95);
    }
    if (this.padFilter) {
      this.padFilter.frequency.setTargetAtTime(wantsNightMood ? 500 : 720, glideAt, 1.3);
    }
    if (this.padGain) {
      this.padGain.gain.setTargetAtTime(wantsNightMood ? 0.036 : 0.042, glideAt, 1.2);
    }

    // Soft overlapping harmonic bloom layer across chord boundary
    const padCutoff = wantsNightMood ? 620 : 840;
    this.triggerPadBloom(chord, scheduleTime, chordDur + 2.0, padCutoff, wantsNightMood);

    // Warm felt-piano root + gentle fifth harmonic motion
    const pan = (Math.random() - 0.5) * 0.35;
    this.triggerFeltPianoNote(chord[0], scheduleTime + 0.02, 3.8, 0.095, pan);
    if (Math.random() < 0.72) {
      this.triggerFeltPianoNote(
        chord[1],
        scheduleTime + 0.4 + Math.random() * 0.35,
        3.2,
        0.068,
        -pan * 0.6,
      );
    }
  }

  private playRandomMelodyNote(wantsNightMood: boolean, scheduleTime: number): void {
    const pool = this.activeProgression.melodyPool;
    let freq = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && freq === this.lastMelodyFreq) {
      const idx = pool.indexOf(freq);
      freq = pool[(idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length];
    }
    this.lastMelodyFreq = freq;

    const gain = (wantsNightMood ? 0.072 : 0.088) * (0.78 + Math.random() * 0.32);
    const dur = 2.6 + Math.random() * 1.4;
    const pan = (Math.random() - 0.5) * 0.55;

    if (Math.random() < 0.32) {
      this.triggerAcousticPluck(freq, scheduleTime, dur * 0.85, gain * 0.8, pan);
    } else {
      this.triggerFeltPianoNote(freq, scheduleTime, dur, gain, pan);
    }

    // Occasional delicate high-register grace reply
    if (Math.random() < 0.34) {
      const replyFreq = pool[Math.floor(Math.random() * pool.length)];
      this.triggerFeltPianoNote(
        replyFreq,
        scheduleTime + 0.5 + Math.random() * 0.38,
        2.5,
        gain * 0.58,
        -pan * 0.7,
      );
    }
  }

  private triggerFeltPianoNote(
    freq: number,
    scheduleTime: number,
    durationSec: number,
    peakGain: number,
    pan: number,
  ): void {
    if (!this.ctx || !this.synthBusGain || this.activeVoices >= MAX_ACTIVE_VOICES) {
      return;
    }

    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime + AUDIO_LOOKAHEAD_SEC, scheduleTime);
    const fadeEnd = start + durationSec;
    const stopAt = fadeEnd + 0.06;
    this.activeVoices += 1;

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
    env.gain.linearRampToValueAtTime(peakGain, start + 0.024);
    env.gain.exponentialRampToValueAtTime(peakGain * 0.42, start + durationSec * 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);
    env.gain.setValueAtTime(0.0001, stopAt);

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

    let released = false;
    oscBody.onended = () => {
      if (!released) {
        released = true;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
      oscBody.disconnect();
      oscSub.disconnect();
      oscOvertone.disconnect();
      overtoneGain.disconnect();
      filter.disconnect();
      env.disconnect();
      panner?.disconnect();
    };

    oscBody.start(start);
    oscSub.start(start);
    oscOvertone.start(start);
    oscBody.stop(stopAt);
    oscSub.stop(stopAt);
    oscOvertone.stop(stopAt);
  }

  private triggerAcousticPluck(
    freq: number,
    scheduleTime: number,
    durationSec: number,
    peakGain: number,
    pan: number,
  ): void {
    if (!this.ctx || !this.synthBusGain || this.activeVoices >= MAX_ACTIVE_VOICES) {
      return;
    }

    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime + AUDIO_LOOKAHEAD_SEC, scheduleTime);
    const fadeEnd = start + durationSec;
    const stopAt = fadeEnd + 0.06;
    this.activeVoices += 1;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(Math.min(3000, freq * 4.8), start);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(280, freq * 1.2),
      start + durationSec * 0.58,
    );

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peakGain, start + 0.012);
    env.gain.exponentialRampToValueAtTime(peakGain * 0.35, start + durationSec * 0.28);
    env.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);
    env.gain.setValueAtTime(0.0001, stopAt);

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

    const oscMain = ctx.createOscillator();
    oscMain.type = 'triangle';
    oscMain.frequency.setValueAtTime(freq, start);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = 'sine';
    oscHarm.frequency.setValueAtTime(freq * 2.0, start);

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.22;

    oscMain.connect(filter);
    oscHarm.connect(harmGain);
    harmGain.connect(filter);

    let released = false;
    oscMain.onended = () => {
      if (!released) {
        released = true;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
      oscMain.disconnect();
      oscHarm.disconnect();
      harmGain.disconnect();
      filter.disconnect();
      env.disconnect();
      panner?.disconnect();
    };

    oscMain.start(start);
    oscHarm.start(start);
    oscMain.stop(stopAt);
    oscHarm.stop(stopAt);
  }

  private triggerPadBloom(
    freqs: readonly [number, number, number],
    scheduleTime: number,
    durationSec: number,
    cutoffHz: number,
    wantsNightMood: boolean,
  ): void {
    if (!this.ctx || !this.synthBusGain || this.activeVoices >= MAX_ACTIVE_VOICES) {
      return;
    }

    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime + AUDIO_LOOKAHEAD_SEC, scheduleTime);
    const attackEnd = start + Math.min(3.4, durationSec * 0.36);
    const holdEnd = Math.max(attackEnd + 0.2, start + durationSec - 3.6);
    const fadeEnd = start + durationSec;
    const stopAt = fadeEnd + 0.08;
    this.activeVoices += 1;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, start);
    filter.Q.value = 0.55;

    const env = ctx.createGain();
    const peak = wantsNightMood ? 0.022 : 0.026;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, attackEnd);
    env.gain.setValueAtTime(peak, holdEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);
    env.gain.setValueAtTime(0.0001, stopAt);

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

    let released = false;
    oscs[0].onended = () => {
      if (!released) {
        released = true;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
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
    const targetRms = 0.08;

    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      const damp = 0.2 + ch * 0.03;
      let sumSq = 0;
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const env = Math.pow(1 - t, 2.9) * Math.min(1, i / (sampleRate * 0.03));
        const white = Math.random() * 2 - 1;
        lp = lp + damp * (white - lp);
        const sample = lp * env;
        data[i] = sample;
        sumSq += sample * sample;
      }

      const rms = Math.sqrt(sumSq / length);
      const scale = rms > 1e-6 ? targetRms / rms : 1.0;
      for (let i = 0; i < length; i += 1) {
        const scaled = data[i] * scale;
        data[i] = Math.max(-0.85, Math.min(0.85, scaled));
      }
    }

    return buffer;
  }
}
