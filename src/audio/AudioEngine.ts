import {
  DEMO_TRACKS,
  DemoTrackId,
  HitJudgement,
} from '../types/game';

export interface UploadedTrackMeta {
  name: string;
  durationSec: number;
  detectedBpm: number;
  detectedOffsetMs: number;
}

/**
 * Pure Web Audio API Engine for SPIKEBEAT.
 * Zero setInterval / setTimeout used for rhythm:
 * All procedural scheduling is pumped inside the requestAnimationFrame loop
 * using audioContext.currentTime (or performance.now() in Spotify external mode).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Playback state
  private isPlaying = false;
  private isPaused = false;
  private mode: 'DEMO' | 'UPLOAD' | 'SPOTIFY' = 'DEMO';
  private demoTrackId: DemoTrackId = 'neon';
  private bpm = 126;
  private offsetMs = 0;
  private trackPhase = 0;
  private beatShift = 0;
  private get delaySec(){return this.offsetMs/1000+this.beatShift+(this.mode==='UPLOAD'?this.trackPhase:0);}
  private renewMusicBus(){
    if(!this.ctx||!this.analyser)return;
    this.musicGain?.disconnect();
    this.musicGain=this.ctx.createGain();
    this.musicGain.gain.value=this.musicVolume;
    this.musicGain.connect(this.analyser);
  }

  // Clock anchoring
  private anchorTime = 0; // audioCtx.currentTime (or perf/1000 in SPOTIFY)
  private pausedElapsed = 0;
  private trackDuration = 84;

  // Procedural lookahead scheduler state
  private nextStepIndex = 0;
  private nextStepTime = 0;
  private readonly scheduleAheadSec = 0.14;

  // Uploaded track buffer & source
  private uploadedBuffer: AudioBuffer | null = null;
  private uploadedSource: AudioBufferSourceNode | null = null;

  // Real-time onset detection for uploaded music
  private prevBassEnergy = 0;
  private lastOnsetTime = 0;
  private liveBassPulse = 0;

  // Tap tempo timestamps (ms via performance.now)
  private tapTimestamps: number[] = [];

  // Volumes
  private musicVolume = 0.78;
  private sfxVolume = 0.88;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqData = new Uint8Array(
        new ArrayBuffer(this.analyser.frequencyBinCount)
      );

      // Music goes through analyser -> compressor -> master -> destination
      this.musicGain.connect(this.analyser);
      this.analyser.connect(this.compressor);
      // SFX sit crisply alongside music through compressor
      this.sfxGain.connect(this.compressor);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended' || String(this.ctx.state)==='interrupted') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public setVolumes(musicVol: number, sfxVol: number): void {
    this.musicVolume = Math.max(0, Math.min(1, musicVol));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVol));
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(
        this.mode === 'SPOTIFY' ? 0 : this.musicVolume,
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(
        this.sfxVolume,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public setOffsetMs(offsetMs: number): void {
    this.offsetMs = Math.max(-200, Math.min(200, offsetMs));
  }

  public getOffsetMs(): number {
    return this.offsetMs;
  }

  public setBpm(newBpm: number): void {
    if(!Number.isFinite(newBpm))return;
    const value=Math.max(60,Math.min(210,Math.round(newBpm*10)/10));
    if(this.isPlaying && this.mode!=='DEMO'){
      const phase=this.getCurrentBeat();
      this.beatShift+=phase*(60/this.bpm-60/value);
    }
    this.bpm=value;
  }

  public getBpm(): number {
    return this.bpm;
  }

  public getClockTime(): number {
    if (this.mode === 'SPOTIFY') {
      return performance.now() / 1000;
    }
    const ctx = this.ensureContext();
    return ctx.currentTime;
  }

  public getElapsedSec(): number {
    if (!this.isPlaying) return 0;
    if (this.isPaused) return this.pausedElapsed;
    return Math.max(0, this.getClockTime() - this.anchorTime);
  }

  public getDurationSec(): number {
    if (this.mode === 'SPOTIFY') return 0;
    return this.trackDuration;
  }

  public getBeatAtTime(clockTimeSec: number): number {
    const offsetSec = this.delaySec;
    const elapsed = clockTimeSec - this.anchorTime - offsetSec;
    return elapsed * (this.bpm / 60);
  }

  public getCurrentBeat(): number {
    if (this.isPaused) {
      const offsetSec = this.delaySec;
      return (this.pausedElapsed - offsetSec) * (this.bpm / 60);
    }
    return this.getBeatAtTime(this.getClockTime());
  }

  public getSecondsPerBeat(): number {
    return 60 / this.bpm;
  }

  /**
   * Tap Tempo: computes average BPM from consecutive taps and aligns phase if needed.
   */
  public registerTap(): number | null {
    const now = performance.now();
    if (
      this.tapTimestamps.length > 0 &&
      now - this.tapTimestamps[this.tapTimestamps.length - 1] > 2000
    ) {
      this.tapTimestamps = [];
    }
    this.tapTimestamps.push(now);
    if (this.tapTimestamps.length > 7) {
      this.tapTimestamps.shift();
    }
    this.playSfxTick();

    if (this.tapTimestamps.length >= 2) {
      const intervals: number[] = [];
      for (let i = 1; i < this.tapTimestamps.length; i++) {
        intervals.push(this.tapTimestamps[i] - this.tapTimestamps[i - 1]);
      }
      const avgMs =
        intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
      const estimated = Math.max(60, Math.min(210, Math.round(60000 / avgMs)));
      this.setBpm(estimated);
      return estimated;
    }
    return null;
  }

  public resetTapTempo(): void {
    this.tapTimestamps = [];
  }

  /**
   * Decode an uploaded audio file and estimate BPM + first strong downbeat offset
   * using low-frequency energy flux & autocorrelation.
   */
  public async loadUploadedFile(file: File): Promise<UploadedTrackMeta> {
    if(file.size>80*1024*1024)throw new RangeError('Elige un archivo de hasta 80 MB para evitar que se agote la memoria.');
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    if(decoded.duration<6) throw new RangeError('Elige una canción de al menos 6 segundos.');
    this.uploadedBuffer = decoded;
    const analysis = this.analyzeAudioBufferBpm(decoded);
    this.trackPhase=analysis.offsetMs/1000;
    return {
      name: file.name.replace(/\.[^/.]+$/, ''),
      durationSec: decoded.duration,
      detectedBpm: analysis.bpm,
      detectedOffsetMs: analysis.offsetMs,
    };
  }

  public hasUploadedTrack(): boolean {
    return this.uploadedBuffer !== null;
  }

  private analyzeAudioBufferBpm(buffer: AudioBuffer): {
    bpm: number;
    offsetMs: number;
  } {
    const sampleRate = buffer.sampleRate;
    const channel = buffer.getChannelData(0);
    // Analyze up to first 60 seconds in 10ms energy frames (~100 Hz envelope)
    const maxSamples = Math.min(channel.length, sampleRate * 60);
    const hop = Math.floor(sampleRate * 0.01); // 10ms
    const framesCount = Math.floor(maxSamples / hop);

    if (framesCount < 200) {
      return { bpm: 120, offsetMs: 0 };
    }

    // Simple 1-pole lowpass + RMS envelope per 10ms window to isolate kick/bass
    const alpha = 0.06;
    let lp = 0;
    const env = new Float32Array(framesCount);
    for (let f = 0; f < framesCount; f++) {
      let sumSq = 0;
      const start = f * hop;
      for (let i = 0; i < hop; i++) {
        const s = channel[start + i];
        lp = lp + alpha * (s - lp);
        sumSq += lp * lp;
      }
      env[f] = Math.sqrt(sumSq / hop);
    }

    // Onset strength signal: positive first difference
    const onset = new Float32Array(framesCount);
    for (let f = 1; f < framesCount; f++) {
      const diff = env[f] - env[f - 1];
      onset[f] = diff > 0 ? diff : 0;
    }

    // Sum onsets at fractional periods. A 126 BPM beat spans ~47.62 frames.
    const envRate=sampleRate/hop;
    let bestBpm=120, bestScore=0, offsetMs=0;
    const bins=new Float32Array(128);
    function scan(lo:number,hi:number,step:number){
      for(let bpm=lo;bpm<=hi+.0001;bpm+=step){
        const period=60*envRate/bpm;
        const n=Math.round(period);
        bins.fill(0);
        for(let i=0;i<framesCount;i++){
          const phase=Math.round((i%period)*n/period)%n;
          bins[phase]+=onset[i];
        }
        let max=0,peak=0;
        for(let k=0;k<n;k++){
          const energy=bins[k]+.8*(bins[(k+1)%n]+bins[(k+n-1)%n])+.4*(bins[(k+2)%n]+bins[(k+n-2)%n]);
          if(energy>max){peak=k;max=energy}
        }
        const score=max*Math.sqrt(period)*(bpm>=95&&bpm<=150?1.06:1);
        if(score>bestScore){
          bestScore=score;
          bestBpm=Math.round(bpm*10)/10;
          offsetMs=Math.round((peak>n/2?peak-n:peak)*60000/(n*bestBpm));
        }
      }
    }
    scan(75,175,.5);
    scan(bestBpm-.4,bestBpm+.4,.1);
    return {bpm:bestBpm,offsetMs};
  }

  /**
   * Start playback for any of the 3 modes.
   */
  public start(options: {
    mode: 'DEMO' | 'UPLOAD' | 'SPOTIFY';
    demoTrackId?: DemoTrackId;
    bpm?: number;
    offsetMs?: number;
  }): void {
    const ctx = this.ensureContext();
    this.stop();

    this.beatShift=0;
    this.mode = options.mode;
    this.offsetMs = options.offsetMs ?? this.offsetMs;
    this.isPlaying = true;
    this.isPaused = false;
    this.pausedElapsed = 0;

    if (this.musicGain) {
      this.musicGain.gain.setValueAtTime(
        this.mode === 'SPOTIFY' ? 0 : this.musicVolume,
        ctx.currentTime
      );
    }

    if (this.mode === 'DEMO') {
      this.demoTrackId = options.demoTrackId ?? 'neon';
      const info =
        DEMO_TRACKS.find((t) => t.id === this.demoTrackId) ?? DEMO_TRACKS[1];
      this.bpm = info.bpm;
      this.trackDuration = info.durationSec;

      const startAt = ctx.currentTime + 0.06;
      this.anchorTime = startAt;
      this.nextStepIndex = 0;
      this.nextStepTime = startAt;
    } else if (this.mode === 'UPLOAD') {
      this.bpm = options.bpm ?? this.bpm;
      if (this.uploadedBuffer) {
        this.trackDuration = this.uploadedBuffer.duration;
        const startAt = ctx.currentTime + 0.06;
        this.anchorTime = startAt;
        this.startUploadedBufferAt(startAt, 0);
      } else {
        this.trackDuration = 60;
        this.anchorTime = ctx.currentTime + 0.06;
      }
    } else {
      // SPOTIFY / External Companion Mode: anchor right now on performance.now()
      this.bpm = options.bpm ?? this.bpm;
      this.trackDuration = 0; // Endless until player ends or HP reaches 0
      this.anchorTime = performance.now() / 1000;
    }
  }

  private startUploadedBufferAt(whenAudioTime: number, offsetSec: number): void {
    if (!this.ctx || !this.uploadedBuffer || !this.musicGain) return;
    this.stopUploadedSource();
    const src = this.ctx.createBufferSource();
    src.buffer = this.uploadedBuffer;
    src.connect(this.musicGain);
    src.start(whenAudioTime, Math.max(0, offsetSec));
    this.uploadedSource = src;
  }

  private stopUploadedSource(): void {
    if (this.uploadedSource) {
      try {
        this.uploadedSource.stop();
        this.uploadedSource.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.uploadedSource = null;
    }
  }

  public pause(): void {
    if (!this.isPlaying || this.isPaused) return;
    this.pausedElapsed = this.getElapsedSec();
    this.isPaused = true;
    if(this.mode==='DEMO')this.renewMusicBus();

    if (this.mode === 'UPLOAD') {
      this.stopUploadedSource();
    }
  }

  public resume(): void {
    if (!this.isPlaying || !this.isPaused) return;
    const now = this.getClockTime();
    this.anchorTime = now - this.pausedElapsed;
    this.isPaused = false;

    if (this.mode === 'DEMO') {
      const sixteenthSec = 60 / this.bpm / 4;
      this.nextStepIndex = Math.ceil(this.pausedElapsed / sixteenthSec);
      this.nextStepTime = this.anchorTime + this.nextStepIndex * sixteenthSec;
    } else if (this.mode === 'UPLOAD') {
      this.anchorTime+=.02;
      this.startUploadedBufferAt(now + 0.02, this.pausedElapsed);
    }
  }

  public stop(): void {
    if(this.mode==='DEMO'&&this.isPlaying)this.renewMusicBus();
    this.isPlaying = false;
    this.isPaused = false;
    this.pausedElapsed = 0;
    this.stopUploadedSource();
    this.liveBassPulse = 0;
    this.prevBassEnergy = 0;
  }

  /**
   * Called once every requestAnimationFrame frame!
   * Pumps procedural Web Audio lookahead scheduling (no setInterval/setTimeout)
   * and updates live AnalyserNode bass/onset reactivity.
   */
  public pump(): {
    bass: number;
    mid: number;
    high: number;
    onsetPulse: number;
    spectrum: number[];
  } {
    // 1. Procedural scheduler pump for DEMO mode
    if (this.isPlaying && !this.isPaused && this.mode === 'DEMO' && this.ctx) {
      const sixteenthSec = 60 / this.bpm / 4;
      const horizon = this.ctx.currentTime + this.scheduleAheadSec;
      while (this.nextStepTime < horizon) {
        if (this.nextStepTime - this.anchorTime <= this.trackDuration) {
          this.scheduleProceduralStep(this.nextStepIndex, this.nextStepTime);
        }
        this.nextStepIndex++;
        this.nextStepTime =
          this.anchorTime + this.nextStepIndex * sixteenthSec;
      }
    }

    // 2. Analyze audio spectrum for live reactive stadium lighting
    let bass = 0;
    let mid = 0;
    let high = 0;
    const spectrum: number[] = new Array(16).fill(0);

    if (this.mode === 'SPOTIFY') {
      // Synthetic beat-locked pulse in Spotify companion mode so arena pulses with BPM
      if (this.isPlaying && !this.isPaused) {
        const beat = this.getCurrentBeat();
        const frac = beat - Math.floor(beat);
        const kickEnv = Math.max(0, 1 - frac * 2.8);
        bass = kickEnv * 0.85;
        mid = Math.max(0, 1 - ((frac + 0.5) % 1) * 3.2) * 0.45;
        high = Math.max(0, 1 - ((beat * 2) % 1) * 4.0) * 0.35;
        for (let i = 0; i < 16; i++) {
          const bandBase = i < 5 ? bass : i < 11 ? mid : high;
          spectrum[i] = Math.min(
            1,
            bandBase * (0.7 + 0.3 * Math.sin(beat * 2 + i * 0.7))
          );
        }
        this.liveBassPulse = Math.max(this.liveBassPulse * 0.88, bass);
      }
    } else if (this.analyser && this.freqData && this.isPlaying && !this.isPaused) {
      this.analyser.getByteFrequencyData(this.freqData);
      const len = this.freqData.length; // 256 bins
      let bassSum = 0;
      for (let i = 0; i < 10; i++) bassSum += this.freqData[i];
      bass = bassSum / (10 * 255);

      let midSum = 0;
      for (let i = 10; i < 48; i++) midSum += this.freqData[i];
      mid = midSum / (38 * 255);

      let highSum = 0;
      for (let i = 48; i < 128; i++) highSum += this.freqData[i];
      high = highSum / (80 * 255);

      // Onset detection on low frequencies
      const delta = bass - this.prevBassEnergy;
      const now = performance.now();
      if (delta > 0.08 && bass > 0.38 && now - this.lastOnsetTime > 220) {
        this.lastOnsetTime = now;
        this.liveBassPulse = 1.0;
      } else {
        this.liveBassPulse *= 0.89;
      }
      this.prevBassEnergy = bass;

      // Downsample 16 visual bands
      for (let b = 0; b < 16; b++) {
        const start = Math.floor((b / 16) * (len * 0.55));
        const end = Math.max(
          start + 1,
          Math.floor(((b + 1) / 16) * (len * 0.55))
        );
        let s = 0;
        for (let k = start; k < end; k++) s += this.freqData[k];
        spectrum[b] = s / ((end - start) * 255);
      }
    } else {
      this.liveBassPulse *= 0.88;
    }

    return {
      bass,
      mid,
      high,
      onsetPulse: this.liveBassPulse,
      spectrum,
    };
  }

  // ============================================================================
  // PROCEDURAL TRACK SYNTHESIZER (3 Tracks, 16-step bar patterns)
  // ============================================================================

  private scheduleProceduralStep(stepIndex: number, time: number): void {
    const step16 = stepIndex % 16;
    const bar = Math.floor(stepIndex / 16);

    if (this.demoTrackId === 'warmup') {
      this.scheduleWarmupStep(step16, bar, time);
    } else if (this.demoTrackId === 'neon') {
      this.scheduleNeonStep(step16, bar, time);
    } else {
      this.scheduleOverdriveStep(step16, bar, time);
    }
  }

  // Track 1: Warmup (100 BPM - Lo-Fi / Chill)
  private scheduleWarmupStep(step16: number, bar: number, time: number): void {
    // Mellow kick on 0, 6, 10
    if (step16 === 0 || step16 === 6 || step16 === 10) {
      this.synthKick(time, 115, 42, 0.26, 0.65);
    }
    // Dusty snare on 4, 12
    if (step16 === 4 || step16 === 12) {
      this.synthSnare(time, 0.28, 1300, 0.14);
    }
    // Soft swing hats on even steps
    if (step16 % 2 === 0) {
      const swing = step16 % 4 === 2 ? 0.015 : 0;
      this.synthHat(time + swing, 0.09, 5500, 0.04);
    }
    // Warm Rhodes-like chord progression (4-bar loop: Fm9 -> Bb13 -> EbMaj9 -> C7alt)
    const chords = [
      [174.61, 207.65, 261.63, 311.13, 392.0],
      [233.08, 293.66, 349.23, 415.3, 466.16],
      [155.56, 196.0, 233.08, 293.66, 349.23],
      [130.81, 164.81, 196.0, 233.08, 293.66],
    ];
    const chord = chords[bar % 4];
    if (step16 === 0) {
      chord.forEach((freq) => this.synthElectricPiano(time, freq, 0.85, 0.09));
      this.synthBass(time, chord[0] * 0.5, 0.7, 'sine', 0.28);
    }
    if (step16 === 10) {
      this.synthElectricPiano(time, chord[2], 0.35, 0.07);
      this.synthElectricPiano(time, chord[4], 0.35, 0.06);
    }
    // Gentle arp note on 6, 14
    if (step16 === 6 || step16 === 14) {
      const note = chord[(step16 === 6 ? 3 : 4) % chord.length];
      this.synthElectricPiano(time, note * 2, 0.24, 0.05);
    }
  }

  // Track 2: Neon Rally (126 BPM - Synthwave / House)
  private scheduleNeonStep(step16: number, bar: number, time: number): void {
    // Punchy 4x4 house kick on every beat (0, 4, 8, 12)
    if (step16 % 4 === 0) {
      this.synthKick(time, 145, 44, 0.24, 0.85);
    }
    // Crisp clap/snare on 4 and 12
    if (step16 === 4 || step16 === 12) {
      this.synthSnare(time, 0.42, 2200, 0.16);
    }
    // Off-beat open/closed hat on 2, 6, 10, 14
    if (step16 % 4 === 2) {
      this.synthHat(time, 0.18, 7800, 0.08);
    } else if (step16 % 2 === 1) {
      this.synthHat(time, 0.06, 9500, 0.025);
    }

    // Driving Synthwave bassline (Am -> F -> C -> G)
    const roots = [55.0, 43.65, 65.41, 49.0];
    const root = roots[bar % 4];
    // Sidechain duck on kick steps
    const bassVol = step16 % 4 === 0 ? 0.14 : 0.28;
    const freq = step16 % 4 === 2 ? root * 2 : root;
    this.synthBass(time, freq, 0.11, 'sawtooth', bassVol, 520);

    // Synthwave chord stab on 0 and 6
    const synthChords = [
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
      [261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66],
    ];
    const triad = synthChords[bar % 4];
    if (step16 === 0 || (bar % 2 === 1 && step16 === 6)) {
      triad.forEach((f) => this.synthPadStab(time, f, 0.42, 0.065));
    }

    // Sparkling neon arpeggio on 16ths
    const arpScale = [triad[0] * 2, triad[1] * 2, triad[2] * 2, triad[1] * 2];
    if (step16 % 2 === 0) {
      this.synthPluck(time, arpScale[(step16 / 2) % 4], 0.12, 0.06);
    }
  }

  // Track 3: Overdrive Spike (148 BPM - Phonk / Drum & Bass)
  private scheduleOverdriveStep(
    step16: number,
    bar: number,
    time: number
  ): void {
    // Hard DnB/Phonk kick pattern
    if (step16 === 0 || step16 === 4 || step16 === 10 || (bar % 2 === 1 && step16 === 14)) {
      this.synthKick(time, 165, 38, 0.26, 0.95);
    }
    // Snappy snare on 4 & 12 (+ ghost on 15 every 2nd bar)
    if (step16 === 4 || step16 === 12) {
      this.synthSnare(time, 0.52, 2600, 0.15);
    } else if (bar % 2 === 1 && step16 === 15) {
      this.synthSnare(time, 0.2, 2800, 0.07);
    }
    // Rapid 16th hats
    this.synthHat(time, step16 % 2 === 0 ? 0.12 : 0.05, 8800, 0.035);

    // 808 Sub & Reese Bass (F#m -> D -> E -> C#m)
    const bassRoots = [46.25, 36.71, 41.2, 34.65];
    const root = bassRoots[bar % 4];
    if (step16 === 0 || step16 === 6 || step16 === 10) {
      this.synthBass(time, root, 0.26, 'sawtooth', 0.34, 680);
    }

    // Signature Phonk metallic cowbell melody
    const cowbellNotes = [
      369.99, 440.0, 493.88, 369.99, 554.37, 493.88, 440.0, 329.63,
    ];
    if (
      step16 === 0 ||
      step16 === 3 ||
      step16 === 6 ||
      step16 === 8 ||
      step16 === 11 ||
      step16 === 14
    ) {
      const idx = (bar * 3 + step16) % cowbellNotes.length;
      this.synthCowbell(time, cowbellNotes[idx], 0.13, 0.12);
    }
  }

  // ============================================================================
  // SYNTHESIS PRIMITIVES (Music)
  // ============================================================================

  private synthKick(
    time: number,
    startFreq: number,
    endFreq: number,
    dur: number,
    gainVal: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.085);

    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private synthSnare(
    time: number,
    gainVal: number,
    filterFreq: number,
    dur: number
  ): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    // Noise burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, time);
    filter.Q.value = 1.2;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(gainVal, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.musicGain);
    noise.start(time);
    noise.stop(time + dur + 0.01);

    // Body tone
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, time);
    osc.frequency.exponentialRampToValueAtTime(110, time + 0.07);
    oGain.gain.setValueAtTime(gainVal * 0.65, time);
    oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    osc.connect(oGain);
    oGain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.1);
  }

  private synthHat(
    time: number,
    gainVal: number,
    hpFreq: number,
    dur: number
  ): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(hpFreq, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    noise.start(time);
    noise.stop(time + dur + 0.01);
  }

  private synthBass(
    time: number,
    freq: number,
    dur: number,
    type: OscillatorType,
    gainVal: number,
    cutoff = 420
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff * 1.4, time);
    filter.frequency.exponentialRampToValueAtTime(cutoff * 0.5, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private synthElectricPiano(
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, time);

    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.18, time);
    g2.gain.exponentialRampToValueAtTime(0.01, time + 0.15);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(gain);
    osc2.connect(g2);
    g2.connect(gain);
    gain.connect(this.musicGain);

    osc.start(time);
    osc2.start(time);
    osc.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  private synthPadStab(
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq * 0.996, time);
    osc2.frequency.setValueAtTime(freq * 1.004, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, time);
    filter.frequency.exponentialRampToValueAtTime(650, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  private synthPluck(
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, time);
    filter.frequency.exponentialRampToValueAtTime(550, time + dur);

    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private synthCowbell(
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc1.type = 'square';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.48, time);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq * 1.8, time);
    bp.Q.value = 2.4;

    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(bp);
    osc2.connect(bp);
    bp.connect(gain);
    gain.connect(this.musicGain);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.01);
    osc2.stop(time + dur + 0.01);
  }

  // ============================================================================
  // SYNTHESIZED VOLLEYBALL SFX (Harmonious, punchy, non-clashing)
  // ============================================================================

  public playSfxBump(judgement: HitJudgement): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    // Warm leather ball thump
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = judgement === 'PERFECT' ? 210 : 175;
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(78, t + 0.09);

    gain.gain.setValueAtTime(0.45, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.13);

    if (judgement === 'PERFECT') {
      this.playSfxHarmonicPing(t, 523.25, 0.12, 0.09);
    }
  }

  public playSfxSet(judgement: HitJudgement): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    // Crystalline finger-set chime
    const f1 = judgement === 'PERFECT' ? 659.25 : 587.33;
    const f2 = judgement === 'PERFECT' ? 987.77 : 783.99;
    this.playSfxHarmonicPing(t, f1, 0.18, 0.16);
    this.playSfxHarmonicPing(t + 0.025, f2, 0.15, 0.22);

    // Subtle crisp transient
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4200, t);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.11, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(this.sfxGain);
      n.start(t);
      n.stop(t + 0.04);
    }
  }

  public playSfxSpike(judgement: HitJudgement): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    // Deep thunderous sub-punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(judgement === 'PERFECT' ? 190 : 140, t);
    sub.frequency.exponentialRampToValueAtTime(36, t + 0.22);
    subGain.gain.setValueAtTime(judgement === 'PERFECT' ? 0.72 : 0.45, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(t);
    sub.stop(t + 0.27);

    // Sharp palm-on-ball crack
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, t);
      bp.Q.value = 0.85;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(judgement === 'PERFECT' ? 0.55 : 0.3, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.12);
    }

    // Golden shimmer chord on PERFECT spike
    if (judgement === 'PERFECT') {
      this.playSfxHarmonicPing(t, 783.99, 0.15, 0.28);
      this.playSfxHarmonicPing(t + 0.02, 1046.5, 0.13, 0.32);
    }
  }

  public playSfxMiss(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(58, t + 0.16);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, t);

    gain.gain.setValueAtTime(0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  public playSfxRivalHit(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(62, t + 0.07);
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.09);
  }

  public playSfxWhistle(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const master = ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(2850, t);
    osc2.frequency.setValueAtTime(2980, t);

    lfo.frequency.setValueAtTime(36, t);
    lfoGain.gain.setValueAtTime(110, t);
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    master.gain.setValueAtTime(0.001, t);
    master.gain.linearRampToValueAtTime(0.14, t + 0.025);
    master.gain.setValueAtTime(0.14, t + 0.24);
    master.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

    osc1.connect(master);
    osc2.connect(master);
    master.connect(this.sfxGain);

    osc1.start(t);
    osc2.start(t);
    lfo.start(t);
    osc1.stop(t + 0.36);
    osc2.stop(t + 0.36);
    lfo.stop(t + 0.36);
  }

  public playSfxCheer(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(750, t);
    bp.frequency.linearRampToValueAtTime(1250, t + 0.35);
    bp.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.95);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(t);
    noise.stop(t + 1.0);
  }

  public playSfxTick(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    this.playSfxHarmonicPing(t, 1180, 0.12, 0.045);
  }

  private playSfxHarmonicPing(
    time: number,
    freq: number,
    gainVal: number,
    dur: number
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }
}
