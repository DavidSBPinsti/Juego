import React, { useEffect, useRef, useState } from 'react';
import {
  Flag,
  Pause,
  Play,
  RotateCcw,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react';
import { AudioEngine } from '../audio/AudioEngine';
import { VolleyCanvasEngine } from '../game/VolleyCanvasEngine';
import {
  AudioSourceMode,
  ControlMode,
  DemoTrackId,
  Difficulty,
  HudSnapshot,
  VolleyAction,
} from '../types/game';

interface PlayViewProps {
  audio: AudioEngine;
  sourceMode: AudioSourceMode;
  demoTrackId: DemoTrackId;
  trackTitle: string;
  customBpm: number;
  onCustomBpmChange: (bpm: number) => void;
  offsetMs: number;
  onOffsetMsChange: (ms: number) => void;
  difficulty: Difficulty;
  controlMode: ControlMode;
  onControlModeChange: (m: ControlMode) => void;
  onFinishMatch: (victory: boolean, finalHud: HudSnapshot) => void;
  onExitToMenu: () => void;
}

const INITIAL_HUD: HudSnapshot = {
  waiting: true, score: 0,
  combo: 0,
  maxCombo: 0,
  multiplier: 1,
  hp: 100,
  maxHp: 100,
  rank: 'S',
  accuracy: 100,
  perfectCount: 0,
  goodCount: 0,
  missCount: 0,
  ralliesWon: 0,
  currentAction: 'BUMP',
  lastJudgement: null,
  lastJudgementDeltaMs: null,
  lastJudgementKey: 0,
  elapsedSec: 0,
  durationSec: 0,
  currentBpm: 126,
};

const RANK_COLORS: Record<HudSnapshot['rank'], string> = {
  SS: '#FFD166',
  S: '#22D3EE',
  A: '#34D399',
  B: '#818CF8',
  C: '#FBBF24',
  D: '#FF4D6D',
};

export const PlayView: React.FC<PlayViewProps> = ({
  audio,
  sourceMode,
  demoTrackId,
  trackTitle,
  customBpm,
  onCustomBpmChange,
  offsetMs,
  onOffsetMsChange,
  difficulty,
  controlMode,
  onControlModeChange,
  onFinishMatch,
  onExitToMenu,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<VolleyCanvasEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [isPaused, setIsPaused] = useState(false);

  // Keep latest callbacks accessible without restarting engine
  const onFinishRef = useRef(onFinishMatch);
  onFinishRef.current = onFinishMatch;
  const controlModeRef = useRef(controlMode);
  controlModeRef.current = controlMode;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;

  const startSession = () => {
    isPausedRef.current=false;
    setIsPaused(false);
    setHud({ ...INITIAL_HUD, currentBpm: customBpm });
    audio.start({
      mode: sourceMode,
      demoTrackId,
      bpm: customBpm,
      offsetMs,
    });
    engineRef.current?.startMatch(difficulty, controlModeRef.current);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new VolleyCanvasEngine(canvas, audio, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onMatchEnd: (victory, finalHud) => {
        audio.stop();
        onFinishRef.current(victory, finalHud);
      },
    });
    engineRef.current = engine;
    engine.resize();


    const observer = new ResizeObserver(()=>engine.resize());
    observer.observe(canvas.parentElement!);
    const hide=()=>{if(!isPausedRef.current) togglePause()};
    const visibility=()=>{if(document.hidden) hide()};
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',hide);
    window.addEventListener('spikepause',hide);
    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    // Start immediately when entering PlayView
    audio.start({
      mode: sourceMode,
      demoTrackId,
      bpm: customBpm,
      offsetMs,
    });
    engine.startMatch(difficulty, controlModeRef.current);

    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('spikepause',hide);
      window.removeEventListener('resize', handleResize);
      engine.stop();
      audio.stop();
    };
    // Intentionally mounted once per match session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync live control mode changes from pause menu
  useEffect(() => {
    engineRef.current?.setControlMode(controlMode);
  }, [controlMode]);

  // Sync live offset changes
  useEffect(() => {
    audio.setOffsetMs(offsetMs);
  }, [audio, offsetMs]);

  const togglePause = () => {
    if (isPausedRef.current) {
      isPausedRef.current=false;
      audio.ensureContext();
      audio.resume();
      engineRef.current?.resume();
      setIsPaused(false);
    } else {
      isPausedRef.current=true;
      audio.resetTapTempo();
      audio.pause();
      engineRef.current?.pause();
      setIsPaused(true);
    }
  };

  const triggerAction = (action: VolleyAction | 'ANY') => {
    if (isPausedRef.current) return;
    engineRef.current?.triggerAction(
      controlModeRef.current === 'SIMPLE' ? 'ANY' : action
    );
  };

  // Global Keyboard Listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.target instanceof HTMLInputElement && e.code!=='Escape') return;
      const code = e.code;

      if (code === 'Escape' || code === 'KeyP') {
        e.preventDefault();
        togglePause();
        return;
      }

      if (isPausedRef.current) return;

      if (code === 'KeyA' || code === 'KeyJ') {
        e.preventDefault();
        triggerAction('BUMP');
      } else if (code === 'KeyS' || code === 'KeyK') {
        e.preventDefault();
        triggerAction('SET');
      } else if (code === 'KeyD' || code === 'KeyL' || code === 'Space') {
        e.preventDefault();
        triggerAction('SPIKE');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPaused) return;
    if (e.pointerType === 'mouse') {
      if (e.button === 1) {
        e.preventDefault();
        triggerAction('SET');
      } else if (e.button === 2) {
        e.preventDefault();
        triggerAction('SPIKE');
      } else if (e.button === 0) {
        triggerAction('BUMP');
      }
    } else {
      // Touch directly on arena triggers current action in Simple mode
      if (controlMode === 'SIMPLE') {
        triggerAction('ANY');
      }
    }
  };

  const hpPct = Math.max(0, Math.min(100, Math.round((hud.hp / hud.maxHp) * 100)));
  const progressPct =
    hud.durationSec > 0
      ? Math.min(100, (hud.elapsedSec / hud.durationSec) * 100)
      : 0;

  const currentActionLabel =
    hud.currentAction === 'BUMP'
      ? 'Recibir'
      : hud.currentAction === 'SET'
      ? 'Colocar'
      : 'Rematar';


  const finish=()=>{engineRef.current?.stop();audio.stop();onFinishMatch(true,hud)};
  return <div className="game">
    <header>
      <div className="hp"><small>Energía <b>{hpPct}%</b></small><div className="meter"><div style={{width:hpPct+'%',background:hpPct>45?'var(--cyan)':'#ff5079'}}/></div></div>
      <div className="score">{hud.score.toLocaleString('es-ES')} <em>×{hud.combo}</em></div>
      <strong style={{color:RANK_COLORS[hud.rank]}}>{hud.rank}</strong>
      <button className="icon" aria-label="Pausar partido" onClick={togglePause}><Pause fill="currentColor"/></button>
    </header>
    <div className="arena" onPointerDown={handleCanvasPointerDown} onAuxClick={e=>e.preventDefault()} onContextMenu={e=>e.preventDefault()}>
      <canvas ref={canvasRef}/>
      <div className="trackinfo"><span>{trackTitle}</span> · {hud.currentBpm} BPM</div>
      <div className="stat">{hud.accuracy}% precisión <i/> ×{hud.multiplier} puntos</div>
      <div className="progress" style={{width:progressPct+'%'}}/>
    </div>
    <footer>
    {controlMode==='SIMPLE'?<button className="hit" aria-pressed={!hud.waiting} onPointerDown={e=>{e.preventDefault();triggerAction('ANY')}}>
      {hud.waiting?'Espera al saque':currentActionLabel}<small>{hud.waiting?'Prepárate':'Toca cuando se cierren los aros'}</small>
    </button>:(['BUMP','SET','SPIKE'] as const).map((a,i)=><button key={a} className={'hit a'+i} aria-pressed={!hud.waiting&&hud.currentAction===a} onPointerDown={e=>{e.preventDefault();triggerAction(a)}}>
      {['Recibir','Colocar','Rematar'][i]}<small>{['A / J','S / K','D / L'][i]}</small>
    </button>)}
    </footer>
    {isPaused&&<div className="shade"><section className="panel" role="dialog" aria-modal="true">
      <h1>Partido en pausa</h1>
      <small>{trackTitle} · {hud.currentBpm} BPM</small>
      <div className="switch options"><button aria-pressed={controlMode==='SIMPLE'} onClick={()=>onControlModeChange('SIMPLE')}>Simple</button><button aria-pressed={controlMode==='PRO'} onClick={()=>onControlModeChange('PRO')}>Pro</button></div>
      <Slider label="Ajuste de ritmo" value={offsetMs} change={onOffsetMsChange} offset/>
      {sourceMode!=='DEMO'&&<div className="bpm"><Tempo bpm={customBpm} change={n=>{audio.setBpm(n);onCustomBpmChange(n)}}/><button onPointerDown={()=>{const n=audio.registerTap();if(n)onCustomBpmChange(n)}}>Marcar pulso</button></div>}
      <button className="cta" onClick={togglePause}><Play/>CONTINUAR</button>
      {sourceMode==='SPOTIFY'&&<button onClick={finish}><Flag/>Terminar y ver resumen</button>}
      <div className="switch options"><button onClick={startSession}><RotateCcw/>Reiniciar</button><button onClick={onExitToMenu}><LogOut/>Menú</button></div>
    </section></div>}
  </div>
};
import {Slider,Tempo} from './TitleMenu';
