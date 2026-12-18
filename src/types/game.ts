export type GameScreen = 'MENU' | 'PLAYING' | 'PAUSED' | 'SUMMARY';

export type AudioSourceMode = 'DEMO' | 'UPLOAD' | 'SPOTIFY';

export type DemoTrackId = 'warmup' | 'neon' | 'overdrive';

export type Difficulty = 'CHILL' | 'NORMAL' | 'INSANE';

export type ControlMode = 'SIMPLE' | 'PRO';

export type VolleyAction = 'BUMP' | 'SET' | 'SPIKE';

export type HitJudgement = 'PERFECT' | 'GOOD' | 'MISS';

export type ArcadeRank = 'D' | 'C' | 'B' | 'A' | 'S' | 'SS';

export interface DemoTrackInfo {
  id: DemoTrackId;
  title: string;
  genre: string;
  bpm: number;
  durationSec: number;
  accentColor: string;
  description: string;
}

export const DEMO_TRACKS: DemoTrackInfo[] = [
  {
    id: 'warmup',
    title: 'Warmup',
    genre: 'Lo-Fi / Chill',
    bpm: 100,
    durationSec: 76,
    accentColor: '#38BDF8',
    description: 'Acordes cálidos y pulso relajado para entrar en ritmo.',
  },
  {
    id: 'neon',
    title: 'Neon Rally',
    genre: 'Synthwave / House',
    bpm: 126,
    durationSec: 84,
    accentColor: '#22D3EE',
    description: 'Bombo 4x4 firme, bajo retro y energía de estadio nocturno.',
  },
  {
    id: 'overdrive',
    title: 'Overdrive Spike',
    genre: 'Phonk / Drum & Bass',
    bpm: 148,
    durationSec: 88,
    accentColor: '#FF3E7F',
    description: 'Velocidad extrema, subgraves pesados y remates frenéticos.',
  },
];

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  subtitle: string;
  beatStep: number; // 2 = every 2 beats, 1 = every beat, 0.5/syncopated handled in scheduler
  perfectWindowMs: number;
  goodWindowMs: number;
  missHpCost: number;
  perfectHealHp: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
  CHILL: {
    id: 'CHILL',
    label: 'Suave',
    subtitle: 'Un toque cada dos pulsos',
    beatStep: 2,
    perfectWindowMs: 85,
    goodWindowMs: 165,
    missHpCost: 14,
    perfectHealHp: 10,
  },
  NORMAL: {
    id: 'NORMAL',
    label: 'Normal',
    subtitle: 'Un toque en cada pulso',
    beatStep: 1,
    perfectWindowMs: 65,
    goodWindowMs: 135,
    missHpCost: 20,
    perfectHealHp: 8,
  },
  INSANE: {
    id: 'INSANE',
    label: 'Extremo',
    subtitle: 'Contratiempos y remates rápidos',
    beatStep: 1,
    perfectWindowMs: 52,
    goodWindowMs: 112,
    missHpCost: 26,
    perfectHealHp: 6,
  },
};

export interface HudSnapshot {
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  hp: number;
  maxHp: number;
  rank: ArcadeRank;
  accuracy: number;
  perfectCount: number;
  goodCount: number;
  missCount: number;
  ralliesWon: number;
  waiting: boolean;
  currentAction: VolleyAction;
  lastJudgement: HitJudgement | null;
  lastJudgementDeltaMs: number | null;
  lastJudgementKey: number;
  elapsedSec: number;
  durationSec: number; // 0 if endless (Spotify mode)
  currentBpm: number;
}

export interface MatchSummary {
  trackTitle: string;
  modeLabel: string;
  difficulty: Difficulty;
  controlMode: ControlMode;
  score: number;
  maxCombo: number;
  accuracy: number;
  rank: ArcadeRank;
  perfectCount: number;
  goodCount: number;
  missCount: number;
  ralliesWon: number;
  victory: boolean;
  isNewBest: boolean;
}

export interface BestRecord {
  score: number;
  rank: ArcadeRank;
  accuracy: number;
}
