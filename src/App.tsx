import { useMemo, useState, useEffect } from 'react';
import { AudioEngine, UploadedTrackMeta } from './audio/AudioEngine';
import { PlayView } from './components/PlayView';
import { SummaryScreen } from './components/SummaryScreen';
import { TitleMenu } from './components/TitleMenu';
import {
  AudioSourceMode,
  BestRecord,
  ControlMode,
  DEMO_TRACKS,
  DemoTrackId,
  Difficulty,
  GameScreen,
  HudSnapshot,
  MatchSummary,
} from './types/game';

const STORAGE_RECORDS_KEY = 'spikebeat_best_records_v1';
const STORAGE_OFFSET_KEY = 'spikebeat_offset_ms_v1';

function loadBestRecords(): Record<string, BestRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_RECORDS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BestRecord>) : {};
  } catch {
    return {};
  }
}

function loadOffsetMs(): number {
  try {
    const raw = localStorage.getItem(STORAGE_OFFSET_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? Math.max(-200, Math.min(200, parsed)) : 0;
  } catch {
    return 0;
  }
}

export default function App() {
  const audio = useMemo(() => new AudioEngine(), []);


  const prefs=useMemo(()=>{try{return JSON.parse(localStorage.getItem('spike_prefs')||'{}')||{}}catch{return {}}},[]);
  const [screen, setScreen] = useState<GameScreen>('MENU');
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>('DEMO');
  const [demoTrackId, setDemoTrackId] = useState<DemoTrackId>(prefs.demoTrackId || 'neon');
  const [uploadedMeta, setUploadedMeta] = useState<UploadedTrackMeta | null>(
    null
  );
  const [customBpm, setCustomBpm] = useState<number>(126);
  const [offsetMs, setOffsetMs] = useState<number>(() => loadOffsetMs());
  const [difficulty, setDifficulty] = useState<Difficulty>(prefs.difficulty || 'NORMAL');
  const [controlMode, setControlMode] = useState<ControlMode>(prefs.controlMode || 'SIMPLE');
  const [musicVol, setMusicVol] = useState<number>(prefs.musicVol ?? 0.78);
  const [sfxVol, setSfxVol] = useState<number>(prefs.sfxVol ?? 0.88);
  const [bestRecords, setBestRecords] = useState<Record<string, BestRecord>>(
    () => loadBestRecords()
  );
  const [summary, setSummary] = useState<MatchSummary | null>(null);


  useEffect(()=>{
    try{localStorage.setItem('spike_prefs',JSON.stringify({musicVol,sfxVol,controlMode,difficulty,demoTrackId}))}catch{}
  },[musicVol,sfxVol,controlMode,difficulty,demoTrackId]);
  useEffect(()=>{window.scrollTo(0,0)},[screen]);
  const handleOffsetChange = (ms: number) => {
    setOffsetMs(ms);
    audio.setOffsetMs(ms);
    try {
      localStorage.setItem(STORAGE_OFFSET_KEY, String(ms));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleMusicVolChange = (v: number) => {
    setMusicVol(v);
    audio.setVolumes(v, sfxVol);
  };

  const handleSfxVolChange = (v: number) => {
    setSfxVol(v);
    audio.setVolumes(musicVol, v);
  };

  const activeTrackTitle = useMemo(() => {
    if (sourceMode === 'DEMO') {
      return (
        DEMO_TRACKS.find((t) => t.id === demoTrackId)?.title ?? 'Neon Rally'
      );
    }
    if (sourceMode === 'UPLOAD') {
      return uploadedMeta?.name ?? 'Pista personalizada';
    }
    return 'Ritmo externo';
  }, [sourceMode, demoTrackId, uploadedMeta]);

  const activeBpm = useMemo(() => {
    if (sourceMode === 'DEMO') {
      return DEMO_TRACKS.find((t) => t.id === demoTrackId)?.bpm ?? 126;
    }
    return customBpm;
  }, [sourceMode, demoTrackId, customBpm]);

  const handleStartMatch = () => {
    audio.ensureContext();
    audio.setVolumes(musicVol, sfxVol);
    audio.setOffsetMs(offsetMs);
    setScreen('PLAYING');
  };

  const handleFinishMatch = (victory: boolean, finalHud: HudSnapshot) => {
    const recordKey = `${sourceMode}:${
      sourceMode === 'DEMO' ? demoTrackId : activeTrackTitle
    }:${difficulty}`;
    const prevBest = bestRecords[recordKey];
    const isNewBest = !prevBest || finalHud.score > prevBest.score;

    if (isNewBest && finalHud.score > 0) {
      const updated = {
        ...bestRecords,
        [recordKey]: {
          score: finalHud.score,
          rank: finalHud.rank,
          accuracy: finalHud.accuracy,
        },
      };
      setBestRecords(updated);
      try {
        localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors
      }
    }

    setSummary({
      trackTitle: activeTrackTitle,
      modeLabel:
        sourceMode === 'DEMO'
          ? 'Pista Demo'
          : sourceMode === 'UPLOAD'
          ? 'Música Propia'
          : 'Modo Acompañamiento',
      difficulty,
      controlMode,
      score: finalHud.score,
      maxCombo: finalHud.maxCombo,
      accuracy: finalHud.accuracy,
      rank: finalHud.rank,
      perfectCount: finalHud.perfectCount,
      goodCount: finalHud.goodCount,
      missCount: finalHud.missCount,
      ralliesWon: finalHud.ralliesWon,
      victory,
      isNewBest: isNewBest && finalHud.score > 0,
    });
    setScreen('SUMMARY');
  };

  if (screen === 'PLAYING') {
    return (
      <PlayView
        audio={audio}
        sourceMode={sourceMode}
        demoTrackId={demoTrackId}
        trackTitle={activeTrackTitle}
        customBpm={activeBpm}
        onCustomBpmChange={setCustomBpm}
        offsetMs={offsetMs}
        onOffsetMsChange={handleOffsetChange}
        difficulty={difficulty}
        controlMode={controlMode}
        onControlModeChange={setControlMode}
        onFinishMatch={handleFinishMatch}
        onExitToMenu={() => setScreen('MENU')}
      />
    );
  }

  if (screen === 'SUMMARY' && summary) {
    return (
      <SummaryScreen
        summary={summary}
        onPlayAgain={handleStartMatch}
        onBackToMenu={() => setScreen('MENU')}
      />
    );
  }

  return (
    <TitleMenu
      audio={audio}
      sourceMode={sourceMode}
      onSourceModeChange={setSourceMode}
      demoTrackId={demoTrackId}
      onDemoTrackChange={setDemoTrackId}
      uploadedMeta={uploadedMeta}
      onUploadedMetaChange={setUploadedMeta}
      customBpm={customBpm}
      onCustomBpmChange={setCustomBpm}
      offsetMs={offsetMs}
      onOffsetMsChange={handleOffsetChange}
      difficulty={difficulty}
      onDifficultyChange={setDifficulty}
      controlMode={controlMode}
      onControlModeChange={setControlMode}
      musicVol={musicVol}
      onMusicVolChange={handleMusicVolChange}
      sfxVol={sfxVol}
      onSfxVolChange={handleSfxVolChange}
      bestRecords={bestRecords}
      onStartMatch={handleStartMatch}
    />
  );
}
