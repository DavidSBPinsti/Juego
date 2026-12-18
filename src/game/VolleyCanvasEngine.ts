import { AudioEngine } from '../audio/AudioEngine';
import {
  ArcadeRank,
  ControlMode,
  DIFFICULTIES,
  Difficulty,
  HitJudgement,
  HudSnapshot,
  VolleyAction,
} from '../types/game';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface TrailPoint {
  x: number;
  y: number;
  alpha: number;
  color: string;
  radius: number;
}

interface FloatingCallout {
  text: string;
  subtext: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

type RallyStage = 'COUNTIN' | 'TO_BUMP' | 'TO_SET' | 'TO_SPIKE' | 'RIVAL_RETURN';

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onMatchEnd: (victory: boolean, finalHud: HudSnapshot) => void;
}

/**
 * Independent 60fps Canvas & Rhythm Game Engine.
 * Decoupled from React state: reads time directly from AudioEngine.getClockTime().
 */
export class VolleyCanvasEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audio: AudioEngine;
  private callbacks: EngineCallbacks;

  private rafId: number | null = null;
  private running = false;
  private paused = false;

  // Match config
  private difficulty: Difficulty = 'NORMAL';
  private controlMode: ControlMode = 'SIMPLE';

  // Game stats
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hp = 100;
  private readonly maxHp = 100;
  private perfectCount = 0;
  private goodCount = 0;
  private missCount = 0;
  private ralliesWon = 0;
  private lastJudgement: HitJudgement | null = null;
  private lastJudgementDeltaMs: number | null = null;
  private lastJudgementKey = 0;

  // Beat-locked rally state machine
  private rallyStage: RallyStage = 'COUNTIN';
  private rallyIndex = 0;
  private startBeat = 0;
  private targetBeat = 2;
  private isSyncopatedSpike = false;

  // Ball trajectory endpoints (normalized 0..1 court space)
  private ballFromX = 0.78;
  private ballFromY = 0.52;
  private ballToX = 0.24;
  private ballToY = 0.58;
  private ballArcHeight = 0.28;
  private ballX = 0.78;
  private ballY = 0.52;
  private ballCharge = 0; // 0..2 (boosted by SET & PERFECT)
  private ballSpin = 0;

  // Visual juice state
  private hitstopUntilPerf = 0;
  private shakeIntensity = 0;
  private netFlex = 0;
  private netFlexVel = 0;
  private playerPose: 'IDLE' | 'BUMP' | 'SET' | 'SPIKE' = 'IDLE';
  private playerPoseTimer = 0;
  private rivalPose: 'IDLE' | 'DIG' | 'RETURN' = 'IDLE';
  private rivalPoseTimer = 0;
  private flashAlpha = 0;
  private flashColor = '#FFD166';
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private trail: TrailPoint[] = [];
  private callouts: FloatingCallout[] = [];
  private lastFramePerf = 0;
  private lastHudPushPerf = 0;

  constructor(
    canvas: HTMLCanvasElement,
    audio: AudioEngine,
    callbacks: EngineCallbacks
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('No se pudo inicializar el contexto 2D del canvas');
    }
    this.ctx = context;
    this.audio = audio;
    this.callbacks = callbacks;
  }

  public startMatch(difficulty: Difficulty, controlMode: ControlMode): void {
    this.stop();
    this.difficulty = difficulty;
    this.controlMode = controlMode;

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hp = this.maxHp;
    this.perfectCount = 0;
    this.goodCount = 0;
    this.missCount = 0;
    this.ralliesWon = 0;
    this.lastJudgement = null;
    this.lastJudgementDeltaMs = null;
    this.lastJudgementKey = 0;

    this.rallyStage = 'COUNTIN';
    this.rallyIndex = 0;
    this.startBeat = 0;
    this.targetBeat = 4 - DIFFICULTIES[difficulty].beatStep;
    this.isSyncopatedSpike = false;

    this.ballFromX = 0.78;
    this.ballFromY = 0.56;
    this.ballToX = 0.78;
    this.ballToY = 0.56;
    this.ballArcHeight = 0.08;
    this.ballX = 0.78;
    this.ballY = 0.56;
    this.ballCharge = 0;

    this.particles = [];
    this.shockwaves = [];
    this.trail = [];
    this.callouts = [];
    this.hitstopUntilPerf = 0;
    this.shakeIntensity = 0;
    this.netFlex = 0;
    this.netFlexVel = 0;
    this.playerPose = 'IDLE';
    this.rivalPose = 'IDLE';

    this.running = true;
    this.paused = false;
    this.lastFramePerf = performance.now();
    this.audio.playSfxWhistle();
    this.pushHud(true);
    this.loop();
  }

  public setControlMode(mode: ControlMode): void {
    this.controlMode = mode;
  }

  public pause(): void {
    this.paused = true;
    if(this.rafId!==null) cancelAnimationFrame(this.rafId);
    this.rafId=null;
  }

  public resume(): void {
    if(!this.paused || !this.running) return;
    this.rafId=requestAnimationFrame(this.loop);
    this.paused = false;
    this.lastFramePerf = performance.now();
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.65);
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
    }
  }

  /**
   * Handles player input (Keyboard, Mouse, or Touch).
   * Evaluated strictly against audioContext / performance clock!
   */
  public triggerAction(actionInput: VolleyAction | 'ANY'): void {
    if (!this.running || this.paused) return;
    if (
      this.rallyStage !== 'TO_BUMP' &&
      this.rallyStage !== 'TO_SET' &&
      this.rallyStage !== 'TO_SPIKE'
    ) {
      return;
    }

    const expected = this.getExpectedAction();
    const currentBeat = this.audio.getCurrentBeat();
    const secPerBeat = this.audio.getSecondsPerBeat();
    const deltaBeats = currentBeat - this.targetBeat;
    const deltaMs = deltaBeats * secPerBeat * 1000;
    const absMs = Math.abs(deltaMs);

    const diffCfg = DIFFICULTIES[this.difficulty];

    // Ignore accidental taps way too early (> 320ms before beat)
    if (deltaMs < -Math.min(260, 460 * secPerBeat * (this.targetBeat - this.startBeat))) {
      return;
    }

    // Wrong key check in PRO mode
    if (
      this.controlMode === 'PRO' &&
      actionInput !== 'ANY' &&
      actionInput !== expected
    ) {
      this.registerHit('MISS', deltaMs, expected, '¡TECLA ERRÓNEA!');
      this.advanceAfterPlayerAction(expected, 'MISS');
      return;
    }

    if (absMs <= diffCfg.perfectWindowMs) {
      this.registerHit('PERFECT', deltaMs, expected);
      this.advanceAfterPlayerAction(expected, 'PERFECT');
    } else if (absMs <= this.goodWindow()) {
      this.registerHit('GOOD', deltaMs, expected);
      this.advanceAfterPlayerAction(expected, 'GOOD');
    } else {
      // Pressed too early inside [-320, -goodWindow]
      this.registerHit('MISS', deltaMs, expected, 'MUY PRONTO');
      this.advanceAfterPlayerAction(expected, 'MISS');
    }
  }

  private goodWindow(): number {
    const quick = this.difficulty==='INSANE' && this.rallyIndex%2===1 &&
       (this.rallyStage==='TO_SET'||this.rallyStage==='TO_SPIKE');
    return Math.min(DIFFICULTIES[this.difficulty].goodWindowMs, (quick?230:460)*this.audio.getSecondsPerBeat());
  }

  private getExpectedAction(): VolleyAction {
    if (this.rallyStage === 'TO_BUMP') return 'BUMP';
    if (this.rallyStage === 'TO_SET') return 'SET';
    return this.rallyStage==='TO_SPIKE'?'SPIKE':'BUMP';
  }

  private registerHit(
    judgement: HitJudgement,
    deltaMs: number,
    action: VolleyAction,
    customLabel?: string
  ): void {
    const diffCfg = DIFFICULTIES[this.difficulty];
    this.lastJudgement = judgement;
    this.lastJudgementDeltaMs = Math.round(deltaMs);
    this.lastJudgementKey++;

    if (judgement === 'PERFECT') {
      this.perfectCount++;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      const mult = this.getMultiplier();
      const basePts = action === 'SPIKE' ? 450 : action === 'SET' ? 300 : 250;
      this.score += basePts * mult;

      if (action === 'SPIKE') {
        this.ralliesWon++;
        this.hp = Math.min(this.maxHp, this.hp + diffCfg.perfectHealHp);
      }
      if (this.combo > 0 && this.combo % 12 === 0) {
        this.audio.playSfxCheer();
      }
    } else if (judgement === 'GOOD') {
      this.goodCount++;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      const mult = this.getMultiplier();
      const basePts = action === 'SPIKE' ? 220 : action === 'SET' ? 160 : 140;
      this.score += basePts * mult;
      if (action === 'SPIKE') {
        this.ralliesWon++;
      }
    } else {
      this.missCount++;
      this.combo = 0;
      this.hp = Math.max(0, this.hp - diffCfg.missHpCost);
    }

    // Play SFX
    if (judgement === 'MISS') {
      this.audio.playSfxMiss();
    } else if (action === 'BUMP') {
      this.audio.playSfxBump(judgement);
    } else if (action === 'SET') {
      this.audio.playSfxSet(judgement);
    } else {
      this.audio.playSfxSpike(judgement);
    }

    // Spawn feedback callout & particles
    const label =
      customLabel ??
      (judgement === 'PERFECT'
        ? action === 'SPIKE'
          ? '¡REMATE PERFECTO!'
          : 'PERFECTO'
        : judgement === 'GOOD'
        ? 'BIEN'
        : 'FUERA DE RITMO');

    const color =
      judgement === 'PERFECT'
        ? '#FFD166'
        : judgement === 'GOOD'
        ? '#22D3EE'
        : '#FF4D6D';

    const sub =
      Math.abs(deltaMs) < 999
        ? `${deltaMs >= 0 ? '+' : ''}${Math.round(deltaMs)} ms`
        : '';

    this.callouts.length = 0;
    this.callouts.push({
      text: label,
      subtext: sub,
      x: 0.5,
      y: 0.84,
      life: 0.72,
      maxLife: 0.72,
      color,
    });

    const count =
      judgement === 'PERFECT' ? (action === 'SPIKE' ? 36 : 18) : 10;
    this.spawnBurst(this.ballToX, this.ballToY, color, count);
    this.shockwaves.push({
      x: this.ballToX,
      y: this.ballToY,
      radius: 0.015,
      maxRadius: judgement === 'PERFECT' && action === 'SPIKE' ? 0.24 : 0.12,
      life: 0.36,
      maxLife: 0.36,
      color,
    });

    if (this.hp <= 0) {
      this.pushHud(true);
      this.running = false;
      this.callbacks.onMatchEnd(false, this.buildHudSnapshot());
    } else {
      this.pushHud(true);
    }
  }

  private advanceAfterPlayerAction(
    action: VolleyAction,
    judgement: HitJudgement
  ): void {
    if (!this.running) return;
    const step = DIFFICULTIES[this.difficulty].beatStep;

    if (action === 'BUMP') {
      this.playerPose = 'BUMP';
      this.playerPoseTimer = 0.26;
      this.ballCharge = judgement === 'PERFECT' ? 0.7 : judgement === 'GOOD' ? 0.4 : 0.1;

      this.rallyStage = 'TO_SET';
      this.startBeat = this.targetBeat;
      this.targetBeat = this.startBeat + step;
      this.ballFromX = this.ballToX;
      this.ballFromY = this.ballToY;
      this.ballToX = 0.36;
      this.ballToY = 0.36;
      this.ballArcHeight = 0.22;
    } else if (action === 'SET') {
      this.playerPose = 'SET';
      this.playerPoseTimer = 0.28;
      this.ballCharge =
        judgement === 'PERFECT'
          ? 2.0
          : judgement === 'GOOD'
          ? 1.35
          : 0.4;

      this.rallyStage = 'TO_SPIKE';
      this.startBeat = this.targetBeat;
      // Insane alternates syncopated quick-set spikes!
      this.isSyncopatedSpike =
        this.difficulty === 'INSANE' && this.rallyIndex % 2 === 1;
      const spikeDelta = this.isSyncopatedSpike ? 0.5 : step;
      this.targetBeat = this.startBeat + spikeDelta;

      this.ballFromX = this.ballToX;
      this.ballFromY = this.ballToY;
      this.ballToX = 0.43;
      this.ballToY = 0.27;
      this.ballArcHeight = this.isSyncopatedSpike ? 0.11 : 0.18;
    } else {
      // SPIKE!
      this.playerPose = 'SPIKE';
      this.playerPoseTimer = 0.36;

      if (judgement === 'PERFECT') {
        this.hitstopUntilPerf = performance.now() + 54;
        this.shakeIntensity = 0.022;
        this.flashAlpha = 0.28;
        this.flashColor = '#FFD166';
        this.netFlexVel = 0.26;
      } else if (judgement === 'GOOD') {
        this.shakeIntensity = 0.01;
        this.netFlexVel = 0.14;
      } else {
        this.netFlexVel = 0.05;
      }

      this.rallyStage = 'RIVAL_RETURN';
      this.startBeat = this.targetBeat;
      // Lock rival return firmly onto a clean musical beat
      this.targetBeat =
        this.difficulty === 'CHILL'
          ? this.startBeat + 2
          : Math.ceil(this.startBeat + 0.65);

      this.ballFromX = this.ballToX;
      this.ballFromY = this.ballToY;
      this.ballToX = judgement === 'PERFECT' ? 0.84 : 0.77;
      this.ballToY = 0.62;
      this.ballArcHeight = judgement === 'PERFECT' ? 0.04 : 0.16;
    }
    this.pushHud(true);
  }

  private getMultiplier(): number {
    if (this.combo >= 30) return 8;
    if (this.combo >= 20) return 4;
    if (this.combo >= 10) return 3;
    if (this.combo >= 5) return 2;
    return 1;
  }

  private getAccuracy(): number {
    const total = this.perfectCount + this.goodCount + this.missCount;
    if (total === 0) return 100;
    const weighted = this.perfectCount + this.goodCount * 0.62;
    return Math.round((weighted / total) * 100);
  }

  private getRank(): ArcadeRank {
    const total = this.perfectCount + this.goodCount + this.missCount;
    if (total === 0) return 'S';
    const acc = this.getAccuracy();
    if (acc >= 96 && this.missCount === 0) return 'SS';
    if (acc >= 90) return 'S';
    if (acc >= 80) return 'A';
    if (acc >= 68) return 'B';
    if (acc >= 52) return 'C';
    return 'D';
  }

  private buildHudSnapshot(): HudSnapshot {
    return {
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.getMultiplier(),
      hp: this.hp,
      maxHp: this.maxHp,
      rank: this.getRank(),
      accuracy: this.getAccuracy(),
      perfectCount: this.perfectCount,
      goodCount: this.goodCount,
      missCount: this.missCount,
      ralliesWon: this.ralliesWon,
      currentAction: this.getExpectedAction(),
      waiting: this.rallyStage==='COUNTIN'||this.rallyStage==='RIVAL_RETURN',
      lastJudgement: this.lastJudgement,
      lastJudgementDeltaMs: this.lastJudgementDeltaMs,
      lastJudgementKey: this.lastJudgementKey,
      elapsedSec: this.audio.getElapsedSec(),
      durationSec: this.audio.getDurationSec(),
      currentBpm: this.audio.getBpm(),
    };
  }

  private pushHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudPushPerf < 130) return;
    this.lastHudPushPerf = now;
    this.callbacks.onHudUpdate(this.buildHudSnapshot());
  }

  private spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 0.14 + Math.random() * 0.45;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.08,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        size: 2.2 + Math.random() * 3.8,
        color,
      });
    }
  }

  // ============================================================================
  // MAIN 60FPS RAF LOOP
  // ============================================================================

  private loop = (): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    const nowPerf = performance.now();
    const rawDt = Math.min(0.05, (nowPerf - this.lastFramePerf) / 1000);
    this.lastFramePerf = nowPerf;

    // Pump Web Audio scheduler & spectrum analyzer every frame
    const audioReactive = this.audio.pump();

    if (this.paused) {
      this.render(audioReactive, 0);
      return;
    }

    // Check song completion (for DEMO & UPLOAD tracks with fixed duration)
    const duration = this.audio.getDurationSec();
    const elapsed = this.audio.getElapsedSec();
    if (duration > 0 && elapsed >= duration) {
      this.audio.playSfxWhistle();
      this.audio.playSfxCheer();
      this.running = false;
      this.pushHud(true);
      this.callbacks.onMatchEnd(true, this.buildHudSnapshot());
      return;
    }

    // Hitstop micro-freeze for impact juice
    const inHitstop = nowPerf < this.hitstopUntilPerf;
    const dt = inHitstop ? rawDt * 0.08 : rawDt;

    this.updateGameplay(dt);
    this.render(audioReactive, dt);
    this.pushHud(false);
  };

  private updateGameplay(dt: number): void {
    const currentBeat = this.audio.getCurrentBeat();
    const secPerBeat = this.audio.getSecondsPerBeat();
    const diffCfg = DIFFICULTIES[this.difficulty];
    const step = diffCfg.beatStep;

    // Stage transitions driven strictly by beat clock
    if (this.rallyStage === 'COUNTIN') {
      if (currentBeat >= this.targetBeat) {
        this.audio.playSfxRivalHit();
        this.rivalPose = 'RETURN';
        this.rivalPoseTimer = 0.25;
        this.rallyStage = 'TO_BUMP';
        this.pushHud(true);
        this.startBeat = this.targetBeat;
        this.targetBeat = this.startBeat + step;
        this.ballFromX = 0.78;
        this.ballFromY = 0.56;
        this.ballToX = 0.24;
        this.ballToY = 0.58;
        this.ballArcHeight = 0.28;
        this.ballCharge = 0;
      }
    } else if (this.rallyStage === 'RIVAL_RETURN') {
      if (currentBeat >= this.targetBeat) {
        this.audio.playSfxRivalHit();
        this.rivalPose = 'RETURN';
        this.rivalPoseTimer = 0.28;
        this.netFlexVel -= 0.08;
        this.spawnBurst(this.ballToX, this.ballToY, '#FF3E7F', 12);

        this.rallyIndex++;
        this.rallyStage = 'TO_BUMP';
        this.pushHud(true);
        this.startBeat = this.targetBeat;
        this.targetBeat = this.startBeat + step;
        this.ballFromX = 0.78;
        this.ballFromY = 0.56;
        this.ballToX = 0.24;
        this.ballToY = 0.58;
        this.ballArcHeight = 0.27;
        this.ballCharge = 0;
      }
    } else {
      // Check timeout miss past Good window
      const lateBeats = currentBeat - this.targetBeat;
      const lateMs = lateBeats * secPerBeat * 1000;
      if (lateMs > this.goodWindow()) {
        const expected = this.getExpectedAction();
        this.registerHit('MISS', lateMs, expected, '¡TARDE!');
        this.advanceAfterPlayerAction(expected, 'MISS');
      }
    }

    // Compute smooth ball trajectory in normalized court coordinates
    if (this.rallyStage === 'COUNTIN') {
      const bob = Math.sin(currentBeat * Math.PI * 2) * 0.015;
      this.ballX = 0.78;
      this.ballY = 0.56 + bob;
    } else if (this.rallyStage === 'RIVAL_RETURN') {
      // First half: spike flies down to rival court; second half: rival pops up slightly
      const span = Math.max(0.25, this.targetBeat - this.startBeat);
      const t = Math.max(0, Math.min(1, (currentBeat - this.startBeat) / span));
      if (t < 0.45) {
        const subT = t / 0.45;
        this.ballX = this.lerp(this.ballFromX, this.ballToX, subT);
        const arc = Math.sin(subT * Math.PI) * this.ballArcHeight;
        this.ballY = this.lerp(this.ballFromY, this.ballToY, subT) - arc;
      } else {
        const subT = (t - 0.45) / 0.55;
        // Rival digs and bounces ready to strike
        const bounce = Math.sin(subT * Math.PI) * 0.14;
        this.ballX = this.lerp(this.ballToX, 0.78, subT);
        this.ballY = this.lerp(this.ballToY, 0.56, subT) - bounce;
        if (subT < 0.25) {
          this.rivalPose = 'DIG';
          this.rivalPoseTimer = 0.15;
        }
      }
    } else {
      const span = Math.max(0.25, this.targetBeat - this.startBeat);
      const t = Math.max(0, Math.min(1.12, (currentBeat - this.startBeat) / span));
      this.ballX = this.lerp(this.ballFromX, this.ballToX, Math.min(1, t));
      const arc = Math.sin(Math.min(1, t) * Math.PI) * this.ballArcHeight;
      this.ballY = this.lerp(this.ballFromY, this.ballToY, Math.min(1, t)) - arc;
    }

    this.ballSpin += dt * (4 + this.ballCharge * 4);

    // Trail emission
    const trailColor =
      this.ballCharge >= 1.8
        ? '#FFD166'
        : this.ballCharge >= 1.0
        ? '#22D3EE'
        : this.rallyStage === 'TO_BUMP'
        ? '#FF3E7F'
        : '#38BDF8';
    this.trail.push({
      x: this.ballX,
      y: this.ballY,
      alpha: 0.75,
      color: trailColor,
      radius: 0.016 + this.ballCharge * 0.004,
    });
    if (this.trail.length > 22) this.trail.shift();
    for (const tp of this.trail) {
      tp.alpha *= Math.pow(0.05, dt);
    }

    // Damped spring net physics
    const springK = 160;
    const damping = 10;
    const accel = -springK * this.netFlex - damping * this.netFlexVel;
    this.netFlexVel += accel * dt;
    this.netFlex += this.netFlexVel * dt;

    // Timers & decay
    this.shakeIntensity *= Math.pow(0.001, dt);
    this.flashAlpha *= Math.pow(0.005, dt);
    if (this.playerPoseTimer > 0) {
      this.playerPoseTimer -= dt;
      if (this.playerPoseTimer <= 0) this.playerPose = 'IDLE';
    }
    if (this.rivalPoseTimer > 0) {
      this.rivalPoseTimer -= dt;
      if (this.rivalPoseTimer <= 0) this.rivalPose = 'IDLE';
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 0.65 * dt; // subtle gravity
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      const prog = 1 - Math.max(0, sw.life) / sw.maxLife;
      sw.radius = sw.maxRadius * (1 - Math.pow(1 - prog, 3));
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }

    // Callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.y -= 0.06 * dt;
      c.life -= dt;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }

  private lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
  }

  // ============================================================================
  // 60FPS NEO-ARCADE RENDERER
  // ============================================================================

  private render(
    audio: {
      bass: number;
      mid: number;
      high: number;
      onsetPulse: number;
      spectrum: number[];
    },
    _dt: number
  ): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const beat = this.audio.getCurrentBeat();
    const beatFrac = ((beat % 1) + 1) % 1;
    const beatPulse = Math.max(0, 1 - beatFrac * 2.5);
    const energy = Math.max(audio.bass, audio.onsetPulse * 0.85, beatPulse * 0.55);

    ctx.save();

    // Screen shake transform
    if (this.shakeIntensity > 0.0004) {
      const sx = (Math.random() - 0.5) * this.shakeIntensity * w;
      const sy = (Math.random() - 0.5) * this.shakeIntensity * h;
      ctx.translate(sx, sy);
    }

    // 1. Deep Midnight Arena Background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#050713');
    bgGrad.addColorStop(0.55, '#0B1028');
    bgGrad.addColorStop(1, '#120D2D');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Reactive Stadium Spotlights
    this.drawSpotlights(ctx, w, h, energy, beat);

    // 3. Horizon Spectrum Bars (subtle architectural arena backdrop)
    this.drawHorizonSpectrum(ctx, w, h, audio.spectrum, energy);

    // Luces del público a ambos lados de la red.
    ctx.save();
    for(let i=0;i<122;i++){
      const tx=((i*43)%127)/127;
      const ty=.506+.09*((i*17)%47)/47;
      ctx.fillStyle=tx<.5?'#5decff':'#ff699f';
      ctx.globalAlpha=(.16+.38*energy)*(.68+.32*Math.sin(i*17+beat*2));
      const size=Math.max(1,Math.min(w,h)*.004);
      ctx.fillRect(tx*w,ty*h,size*1.6,size);
    }
    ctx.restore();
    // 4. Perspective Neon Volleyball Court
    this.drawPerspectiveCourt(ctx, w, h, energy);

    // 5. Net (with physical vibration flex)
    this.drawNet(ctx, w, h, energy);

    // 6. Players (Player Left & Rival Right)
    this.drawPlayer(ctx, w, h, beat, energy);
    this.drawRival(ctx, w, h, beat, energy);

    // 7. Ball Trail & Ball
    this.drawBallAndTrail(ctx, w, h);

    // 8. Shockwaves & Particles
    this.drawEffects(ctx, w, h);

    // 9. ROBOBEAT-style Integrated Converging Rhythm Indicator
    this.drawRobobeatIndicator(ctx, w, h, beat);

    // 10. Floating Judgement Callouts
    this.drawCallouts(ctx, w, h);

    // 11. Impact Screen Flash
    if (this.flashAlpha > 0.01) {
      ctx.fillStyle = this.flashColor;
      ctx.globalAlpha = this.flashAlpha;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawSpotlights(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    energy: number,
    beat: number
  ): void {
    ctx.save();
    const sway = Math.sin(beat * 0.4) * w * 0.05;
    const beamAlpha = 0.05 + energy * 0.09;

    // Left Cyan Beam
    const g1 = ctx.createLinearGradient(w * 0.18, 0, w * 0.35 + sway, h * 0.78);
    g1.addColorStop(0, `rgba(34, 211, 238, ${beamAlpha * 1.4})`);
    g1.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = g1;
    ctx.beginPath();
    ctx.moveTo(w * 0.14, 0);
    ctx.lineTo(w * 0.22, 0);
    ctx.lineTo(w * 0.46 + sway, h * 0.78);
    ctx.lineTo(w * 0.22 + sway, h * 0.78);
    ctx.closePath();
    ctx.fill();

    // Right Coral-Magenta Beam
    const g2 = ctx.createLinearGradient(w * 0.82, 0, w * 0.65 - sway, h * 0.78);
    g2.addColorStop(0, `rgba(255, 62, 127, ${beamAlpha * 1.3})`);
    g2.addColorStop(1, 'rgba(255, 62, 127, 0)');
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.moveTo(w * 0.78, 0);
    ctx.lineTo(w * 0.86, 0);
    ctx.lineTo(w * 0.78 - sway, h * 0.78);
    ctx.lineTo(w * 0.54 - sway, h * 0.78);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawHorizonSpectrum(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    spectrum: number[],
    energy: number
  ): void {
    ctx.save();
    const horizonY = h * 0.61;
    const barCount = spectrum.length;
    const totalW = w * 0.78;
    const startX = (w - totalW) * 0.5;
    const step = totalW / barCount;
    const barW = step * 0.58;

    for (let i = 0; i < barCount; i++) {
      const val = spectrum[i] || 0;
      const barH = Math.max(4, val * h * 0.18);
      const x = startX + i * step + (step - barW) * 0.5;
      const isLeft = i < barCount / 2;
      ctx.fillStyle = isLeft
        ? `rgba(34, 211, 238, ${0.1 + val * 0.28 + energy * 0.08})`
        : `rgba(255, 62, 127, ${0.1 + val * 0.28 + energy * 0.08})`;
      ctx.fillRect(x, horizonY - barH, barW, barH);
    }
    ctx.restore();
  }

  private drawPerspectiveCourt(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    energy: number
  ): void {
    ctx.save();
    const topY = h * 0.61;
    const botY = h * 0.88;
    const topLeft = w * 0.16;
    const topRight = w * 0.84;
    const botLeft = w * 0.03;
    const botRight = w * 0.97;

    // Court surface fill
    const courtGrad = ctx.createLinearGradient(0, topY, 0, botY);
    courtGrad.addColorStop(0, '#0D1333');
    courtGrad.addColorStop(1, '#141B47');
    ctx.fillStyle = courtGrad;
    ctx.beginPath();
    ctx.moveTo(topLeft, topY);
    ctx.lineTo(topRight, topY);
    ctx.lineTo(botRight, botY);
    ctx.lineTo(botLeft, botY);
    ctx.closePath();
    ctx.fill();

    // Subtle interior perspective grid lines
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.12 + energy * 0.18})`;
    ctx.lineWidth = Math.max(1, w * 0.0012);

    // Horizontal depth lines
    const rows = 4;
    for (let r = 1; r < rows; r++) {
      const t = r / rows;
      const y = this.lerp(topY, botY, t * t * 0.35 + t * 0.65);
      const lx = this.lerp(topLeft, botLeft, (y - topY) / (botY - topY));
      const rx = this.lerp(topRight, botRight, (y - topY) / (botY - topY));
      ctx.beginPath();
      ctx.moveTo(lx, y);
      ctx.lineTo(rx, y);
      ctx.stroke();
    }

    // Vertical court lanes
    const cols = 8;
    for (let c = 1; c < cols; c++) {
      const t = c / cols;
      const tx = this.lerp(topLeft, topRight, t);
      const bx = this.lerp(botLeft, botRight, t);
      ctx.beginPath();
      ctx.moveTo(tx, topY);
      ctx.lineTo(bx, botY);
      ctx.stroke();
    }

    // Bright outer court neon boundary + attack lines
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.55 + energy * 0.45})`;
    ctx.lineWidth = Math.max(2, w * 0.0024);
    ctx.shadowColor = '#22D3EE';
    ctx.shadowBlur = 10 + energy * 14;
    ctx.beginPath();
    ctx.moveTo(topLeft, topY);
    ctx.lineTo(topRight, topY);
    ctx.lineTo(botRight, botY);
    ctx.lineTo(botLeft, botY);
    ctx.closePath();
    ctx.stroke();

    // Attack lines (3m lines)
    ctx.strokeStyle = `rgba(255, 209, 102, ${0.35 + energy * 0.35})`;
    ctx.shadowColor = '#FFD166';
    for (const frac of [0.35, 0.65]) {
      ctx.beginPath();
      ctx.moveTo(this.lerp(topLeft, topRight, frac), topY);
      ctx.lineTo(this.lerp(botLeft, botRight, frac), botY);
      ctx.stroke();
    }

    // Center line under net
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.4 + energy * 0.4})`;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, topY);
    ctx.lineTo(w * 0.5, botY);
    ctx.stroke();

    ctx.restore();
  }

  private drawNet(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    energy: number
  ): void {
    ctx.save();
    const netX = w * 0.5;
    const width=Math.min(w,h)*.045;
    ctx.fillStyle='#24264fa0';ctx.fillRect(netX-width/2,h*.4,width,h*.29);
    for(let i=0;i<=4;i++)ctx.fillRect(netX-width/2+width*i/4,h*.4,1,h*.29);
    const netTop = h * 0.40;
    const netBot = h * 0.72;
    const netBaseTop = h * 0.69;
    const flexPx = this.netFlex * w * 0.045;

    // Net shadow on floor
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(netX - 6, h * 0.71, 12, h * 0.04);

    // Net mesh curves
    ctx.strokeStyle = `rgba(148, 163, 184, ${0.38 + energy * 0.25})`;
    ctx.lineWidth = Math.max(1, w * 0.0011);
    const meshRows = 7;
    for (let r = 0; r <= meshRows; r++) {
      const t = r / meshRows;
      const y = this.lerp(netTop, netBaseTop, t);
      const curve = flexPx * Math.sin(t * Math.PI);
      ctx.beginPath();
      ctx.moveTo(netX - width/2, y);
      ctx.quadraticCurveTo(netX + curve, y, netX + width/2, y);
      ctx.stroke();
    }

    // Glowing top tape
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(3, w * 0.0035);
    ctx.shadowColor = '#22D3EE';
    ctx.shadowBlur = 12 + energy * 12;
    ctx.beginPath();
    ctx.moveTo(netX-width/2, netTop);ctx.lineTo(netX+width/2,netTop);
    ctx.quadraticCurveTo(netX + flexPx * 1.2, (netTop + netBaseTop) * 0.5, netX+width/2, netBaseTop);
    ctx.stroke();

    // Net post
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(4, w * 0.005);
    ctx.beginPath();
    ctx.moveTo(netX-width/2, netTop - 8);
    ctx.lineTo(netX-width/2, netBot);
    ctx.stroke();

    // Post neon cap
    ctx.fillStyle = '#22D3EE';
    ctx.beginPath();
    ctx.arc(netX-width/2, netTop - 8, Math.max(4, w * 0.0045), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    beat: number,
    energy: number
  ): void {
    const phase=Math.min(1,Math.max(0,(beat-this.startBeat)/(this.targetBeat-this.startBeat)));
    const ease=phase*phase*(3-2*phase);
    const scale=Math.min(w,h)*.159;
    const floor=.725*h-.38*scale;
    // Targets follow the hand positions even on tall screens.
    const positions = [[.24*w-.46*scale, .58*h+.25*scale],
      [.36*w-.2*scale,.36*h+.88*scale],[.43*w-.44*scale,.27*h+.82*scale]];
    const index=this.rallyStage==='TO_SET'?1:this.rallyStage==='TO_SPIKE'?2:this.rallyStage==='RIVAL_RETURN'?3:0;
    const a=positions[Math.max(0,index-1)], b=positions[index%3];
    const px=this.lerp(a[0],b[0],ease);
    const py=this.rallyStage==='COUNTIN'?floor:index===0?this.lerp(floor,b[1],ease):index===3?this.lerp(a[1],floor,Math.min(1,ease*2)):this.lerp(a[1],b[1],ease*ease);
    const pose=phase>.66&&index<3?(['BUMP','SET','SPIKE'] as const)[index%3]:this.playerPose;
    this.drawStylizedAthlete(ctx, {
      x: px,
      y: py,
      scale,
      facing: 1,
      primaryColor: '#22D3EE',
      accentColor: '#FFD166',
      pose,
      energy,
      groundY: 0.72 * h,
    });
  }

  private drawRival(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    beat: number,
    energy: number
  ): void {
    const bob = Math.abs(Math.sin((beat + 0.5) * Math.PI)) * -0.012;
    const jump = this.rivalPose === 'RETURN' ? -0.05 : this.rivalPose === 'DIG' ? 0.03 : 0;
    const rx = 0.77 * w;
    const ry = (0.68 + bob + jump) * h;
    const scale = Math.min(w, h) * 0.14;

    this.drawStylizedAthlete(ctx, {
      x: rx,
      y: ry,
      scale,
      facing: -1,
      primaryColor: '#FF3E7F',
      accentColor: '#F472B6',
      pose: this.rivalPose === 'RETURN' ? 'SPIKE' : this.rivalPose === 'DIG' ? 'BUMP' : 'IDLE',
      energy,
      groundY: 0.72 * h,
    });
  }

  private drawStylizedAthlete(
    ctx: CanvasRenderingContext2D,
    opts: {
      x: number;
      y: number;
      scale: number;
      facing: 1 | -1;
      primaryColor: string;
      accentColor: string;
      pose: 'IDLE' | 'BUMP' | 'SET' | 'SPIKE';
      energy: number;
      groundY: number;
    }
  ): void {
    const { x, y, scale, facing, primaryColor, accentColor, pose, energy, groundY } =
      opts;
    ctx.save();

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(x, groundY, scale * 0.42, scale * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(x, y);
    ctx.scale(facing, 1);

    // Subtle neon aura on beat
    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 10 + energy * 14;

    // Legs
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = Math.max(4, scale * 0.12);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (pose === 'BUMP') {
      ctx.moveTo(-scale * 0.14, 0);
      ctx.lineTo(-scale * 0.3, scale * 0.36);
      ctx.moveTo(scale * 0.12, 0);
      ctx.lineTo(scale * 0.28, scale * 0.36);
    } else if (pose === 'SPIKE') {
      ctx.moveTo(-scale * 0.1, 0);
      ctx.lineTo(-scale * 0.22, scale * 0.34);
      ctx.moveTo(scale * 0.1, 0);
      ctx.lineTo(scale * 0.04, scale * 0.38);
    } else {
      ctx.moveTo(-scale * 0.11, 0);
      ctx.lineTo(-scale * 0.18, scale * 0.38);
      ctx.moveTo(scale * 0.11, 0);
      ctx.lineTo(scale * 0.18, scale * 0.38);
    }
    ctx.stroke();

    // Torso / Jersey
    ctx.fillStyle = '#111836';
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(2, scale * 0.05);
    ctx.beginPath();
    const lean = pose === 'BUMP' ? 0.18 : pose === 'SPIKE' ? -0.14 : 0.04;
    ctx.moveTo(-scale * 0.18, 0);
    ctx.lineTo(-scale * 0.14 + lean * scale, -scale * 0.52);
    ctx.lineTo(scale * 0.18 + lean * scale, -scale * 0.52);
    ctx.lineTo(scale * 0.14, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Head + Cyber Visor
    const headX = lean * scale + scale * 0.03;
    const headY = -scale * 0.72;
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(headX, headY, scale * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing Visor strip
    ctx.fillStyle = accentColor;
    ctx.fillRect(headX, headY - scale * 0.05, scale * 0.16, scale * 0.075);

    // Arms according to pose
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(4, scale * 0.1);
    ctx.beginPath();
    if (pose === 'BUMP') {
      ctx.moveTo(scale * 0.1, -scale * 0.42);
      ctx.lineTo(scale * 0.46, -scale * 0.25);
    } else if (pose === 'SET') {
      ctx.moveTo(scale * 0.04, -scale * 0.45);
      ctx.lineTo(scale * 0.2, -scale * 0.88);
    } else if (pose === 'SPIKE') {
      ctx.moveTo(scale * 0.06, -scale * 0.46);
      ctx.lineTo(scale * 0.44, -scale * 0.82);
    } else {
      ctx.moveTo(scale * 0.08, -scale * 0.42);
      ctx.lineTo(scale * 0.28, -scale * 0.22);
    }
    ctx.stroke();

    ctx.restore();
  }

  private drawBallAndTrail(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number
  ): void {
    ctx.save();
    const minDim = Math.min(w, h);

    // Trail
    for (let i = 0; i < this.trail.length; i++) {
      const tp = this.trail[i];
      if (tp.alpha <= 0.02) continue;
      ctx.fillStyle = tp.color;
      ctx.globalAlpha = tp.alpha * 0.45;
      ctx.beginPath();
      ctx.arc(tp.x * w, tp.y * h, tp.radius * minDim * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Ball position
    const bx = this.ballX * w;
    const by = this.ballY * h;
    const r = minDim * 0.032;

    // Outer charge aura
    if (this.ballCharge > 0.3) {
      const auraColor = this.ballCharge >= 1.8 ? '#FFD166' : '#22D3EE';
      ctx.shadowColor = auraColor;
      ctx.shadowBlur = 14 + this.ballCharge * 10;
      ctx.strokeStyle = auraColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(bx, by, r * (1.28 + 0.1 * Math.sin(this.ballSpin * 2)), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Main ball body
    const grad = ctx.createRadialGradient(
      bx - r * 0.3,
      by - r * 0.3,
      r * 0.1,
      bx,
      by,
      r
    );
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(
      0.55,
      this.ballCharge >= 1.8 ? '#FFD166' : '#38BDF8'
    );
    grad.addColorStop(1, '#1E1B4B');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();

    // Rotating volleyball seam lines
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(this.ballSpin);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.lineWidth = Math.max(1.5, r * 0.1);
    for(let i=0;i<3;i++){
      ctx.rotate(2*Math.PI/3);
      ctx.beginPath();
      ctx.moveTo(0,0);ctx.quadraticCurveTo(-.22*r,-.5*r,.32*r,-.94*r);
      ctx.moveTo(-.38*r,-.17*r);ctx.quadraticCurveTo(-.53*r,-.58*r,-.06*r,-.97*r);ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  private drawEffects(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number
  ): void {
    ctx.save();
    const minDim = Math.min(w, h);

    // Shockwaves
    for (const sw of this.shockwaves) {
      const alpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 3 * alpha + 1;
      ctx.beginPath();
      ctx.arc(sw.x * w, sw.y * h, sw.radius * minDim, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Sparks
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * ROBOBEAT-style Integrated Beat Indicator:
   * Converges directly around the upcoming hit target zone on the player's side!
   * Includes:
   *  1) Inner target ring
   *  2) Shrinking concentric timing ring closing at delta = 0
   *  3) Twin symmetrical lateral brackets converging onto the reticle edges
   *  4) Crisp Spanish action cue & key hint directly beneath the reticle
   */
  private drawRobobeatIndicator(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    currentBeat: number
  ): void {
    const minDim = Math.min(w, h);

    if (this.rallyStage === 'COUNTIN') {
      // Count-in indicator centered above player
      const beatsLeft = Math.max(0, this.targetBeat - currentBeat);
      const cx = w * 0.5;
      const cy = h * 0.235;
      const countNum = Math.min(Math.round(this.targetBeat), Math.ceil(beatsLeft));
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(minDim * 0.085)}px "Space Grotesk Variable", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#22D3EE';
      ctx.shadowBlur = 18;
      ctx.fillText(countNum > 0 ? `${countNum}` : '¡YA!', cx, cy);
      ctx.font = `600 ${Math.round(minDim * 0.038)}px "Space Grotesk Variable", sans-serif`;
      ctx.fillStyle = '#d1d8ff';
      ctx.shadowBlur = 0;
      ctx.fillText('Prepárate para recibir al ritmo', cx, cy + minDim * 0.075);
      ctx.restore();
      return;
    }

    if (
      this.rallyStage !== 'TO_BUMP' &&
      this.rallyStage !== 'TO_SET' &&
      this.rallyStage !== 'TO_SPIKE'
    ) {
      return;
    }

    const span = Math.max(0.25, this.targetBeat - this.startBeat);
    const remaining = this.targetBeat - currentBeat; // 1 -> 0 at hit
    const progress = 1 - Math.max(-0.25, Math.min(1.2, remaining / span));

    const cx = this.ballToX * w;
    const cy = this.ballToY * h;
    const targetR = minDim * 0.049;

    const action = this.getExpectedAction();
    const color =
      action === 'SPIKE'
        ? '#FFD166'
        : action === 'SET'
        ? '#818CF8'
        : '#22D3EE';

    ctx.save();

    // 1. Target Center Ring
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.5, minDim * 0.0045);
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(cx, cy, targetR, 0, Math.PI * 2);
    ctx.stroke();

    // 2. Shrinking Approach Ring (converges smoothly onto targetR at remaining === 0)
    const approachRatio = Math.max(0, remaining / span);
    const approachR = targetR + approachRatio * minDim * 0.14;
    if (approachRatio > -0.15) {
      ctx.globalAlpha = Math.min(1, 0.25 + progress * 0.8);
      ctx.lineWidth = Math.max(2, minDim * 0.0035);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(targetR * 0.82, approachR), 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. ROBOBEAT Symmetrical Lateral Converging Bars
    const maxOffset = minDim * 0.165;
    const barGap = targetR * 1.08 + Math.max(0, approachRatio) * maxOffset;
    const barHeight = targetR * 1.55;
    const barWidth = Math.max(4, minDim * 0.0075);

    ctx.globalAlpha = 0.92;
    ctx.fillStyle = color;

    // Left bracket bar
    ctx.fillRect(cx - barGap - barWidth, cy - barHeight * 0.5, barWidth, barHeight);
    // Right bracket bar
    ctx.fillRect(cx + barGap, cy - barHeight * 0.5, barWidth, barHeight);

    // Horizontal guide rail connecting brackets subtly
    ctx.globalAlpha = 0.22;
    ctx.fillRect(cx - barGap, cy - 1, barGap * 2, 2);
    ctx.globalAlpha = 1;

    // Sweet-spot flash when within Perfect window
    const secPerBeat = this.audio.getSecondsPerBeat();
    const absMs = Math.abs(remaining * secPerBeat * 1000);
    if (absMs <= DIFFICULTIES[this.difficulty].perfectWindowMs) {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(cx, cy, targetR * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 4. Crisp Action Cue Label below reticle
    const actionName =
      action === 'BUMP'
        ? 'RECIBIR'
        : action === 'SET'
        ? 'COLOCAR'
        : this.isSyncopatedSpike
        ? 'REMATE RÁPIDO'
        : 'REMATAR';

    const keyHint = matchMedia('(pointer:coarse)').matches ? '' :
      this.controlMode === 'SIMPLE'
        ? 'ESPACIO / CLIC'
        : action === 'BUMP'
        ? 'A · J · CLIC IZQ'
        : action === 'SET'
        ? 'S · K · CLIC CEN'
        : 'D · L · ESPACIO · CLIC DER';

    ctx.shadowBlur = 0;
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(minDim * 0.039)}px "Space Grotesk Variable", sans-serif`;
    ctx.fillStyle = color;
    const ly=cy + targetR + minDim * 0.051;
    ctx.lineJoin='round';
    ctx.lineWidth=minDim*.012;
    ctx.strokeStyle='#090d25';
    ctx.strokeText(actionName, cx,ly);
    ctx.fillText(actionName,cx,ly);

    ctx.font = `600 ${Math.round(minDim * 0.017)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(keyHint, cx, cy + targetR + minDim * 0.078);

    ctx.restore();
  }

  private drawCallouts(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number
  ): void {
    ctx.save();
    const minDim = Math.min(w, h);
    ctx.textAlign = 'center';

    for (const c of this.callouts) {
      const alpha = Math.min(1, (c.life / c.maxLife) * 1.4);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.color;
      ctx.shadowColor = c.color;
      ctx.shadowBlur = 10;
      ctx.font = `800 ${Math.round(minDim * 0.045)}px "Space Grotesk Variable", sans-serif`;
      ctx.lineWidth=minDim*.011;
      ctx.strokeStyle='#090d25';
      ctx.strokeText(c.text, c.x*w,c.y*h);
      ctx.fillText(c.text, c.x * w, c.y * h);

      if (c.subtext) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#E2E8F0';
        ctx.font = `600 ${Math.round(minDim * 0.029)}px "JetBrains Mono", monospace`;
        ctx.fillText(c.subtext, c.x * w, c.y * h + minDim * 0.04);
      }
    }
    ctx.restore();
  }
}
