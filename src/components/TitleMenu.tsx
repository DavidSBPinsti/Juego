import React, { useEffect, useRef, useState } from 'react';
import {
  Check, CircleHelp, X, Trophy, Volleyball, Radio,
  Headphones,
  Minus,
  Music,
  Play,
  Plus,
  SlidersHorizontal,
  Upload,
  Volume2,
  Zap,
} from 'lucide-react';
import { AudioEngine, UploadedTrackMeta } from '../audio/AudioEngine';
import {
  AudioSourceMode,
  BestRecord,
  ControlMode,
  DEMO_TRACKS,
  DIFFICULTIES,
  DemoTrackId,
  Difficulty,
} from '../types/game';

interface TitleMenuProps {
  audio: AudioEngine;
  sourceMode: AudioSourceMode;
  onSourceModeChange: (mode: AudioSourceMode) => void;
  demoTrackId: DemoTrackId;
  onDemoTrackChange: (id: DemoTrackId) => void;
  uploadedMeta: UploadedTrackMeta | null;
  onUploadedMetaChange: (meta: UploadedTrackMeta | null) => void;
  customBpm: number;
  onCustomBpmChange: (bpm: number) => void;
  offsetMs: number;
  onOffsetMsChange: (ms: number) => void;
  difficulty: Difficulty;
  onDifficultyChange: (d: Difficulty) => void;
  controlMode: ControlMode;
  onControlModeChange: (m: ControlMode) => void;
  musicVol: number;
  onMusicVolChange: (v: number) => void;
  sfxVol: number;
  onSfxVolChange: (v: number) => void;
  bestRecords: Record<string, BestRecord>;
  onStartMatch: () => void;
}

export const TitleMenu: React.FC<TitleMenuProps> = ({
  audio,
  sourceMode,
  onSourceModeChange,
  demoTrackId,
  onDemoTrackChange,
  uploadedMeta,
  onUploadedMetaChange,
  customBpm,
  onCustomBpmChange,
  offsetMs,
  onOffsetMsChange,
  difficulty,
  onDifficultyChange,
  controlMode,
  onControlModeChange,
  musicVol,
  onMusicVolChange,
  sfxVol,
  onSfxVolChange,
  bestRecords,
  onStartMatch,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isDecoding, setIsDecoding] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [tapFlash, setTapFlash] = useState(false);

  const handleFile = async (file: File) => {
    if(isDecoding) return;
    setUploadError(null);
    setIsDecoding(true);
    try {
      const meta = await audio.loadUploadedFile(file);
      onUploadedMetaChange(meta);
      onCustomBpmChange(meta.detectedBpm);
      audio.resetTapTempo();
    } catch (err) {
      setUploadError(err instanceof RangeError ? err.message :
        'No se pudo decodificar el archivo. Prueba con MP3, WAV u OGG.'
      );
    } finally {
      setIsDecoding(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleTapTempo = () => {
    const est = audio.registerTap();
    setTapFlash(true);
    setTimeout(() => setTapFlash(false), 120);
    if (est !== null) {
      onCustomBpmChange(est);
    }
  };

  const tapRef = useRef(handleTapTempo);
  tapRef.current = handleTapTempo;

  useEffect(() => {
    if (sourceMode !== 'UPLOAD' && sourceMode !== 'SPOTIFY') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.code === 'KeyT') {
        e.preventDefault();
        tapRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sourceMode]);

  const canStart =
    sourceMode === 'DEMO' ||
    sourceMode === 'SPOTIFY' ||
    (sourceMode === 'UPLOAD' && uploadedMeta !== null && !isDecoding);


  const [dialog,setDialog]=useState<'help'|'settings'|null>(null);
  useEffect(()=>{
    const back=(e:KeyboardEvent)=>{if(e.key==='Escape')setDialog(null)};
    window.addEventListener('keydown',back);
    return ()=>window.removeEventListener('keydown',back);
  },[]);
  const best=bestRecords[[sourceMode,sourceMode==='DEMO'?demoTrackId:sourceMode==='UPLOAD'?uploadedMeta?.name:'Ritmo externo',difficulty].join(':')];
  return <main className="home">
    <div className="bar">
      <strong><Volleyball/> SPIKE<span>BEAT</span></strong>
      <button className="icon" aria-label="Cómo jugar" onClick={()=>setDialog('help')}><CircleHelp/></button>
      <button className="icon" aria-label="Ajustes de sonido" onClick={()=>setDialog('settings')}><SlidersHorizontal/></button>
    </div>
    <div className="setup">
      <div className="left">
        <section className="hero">
          <svg aria-hidden="true" viewBox="0 0 360 170" preserveAspectRatio="xMaxYMid slice">
            <defs>
              <linearGradient id="fire" x2="0.85" y2="0.4"><stop stopColor="#5914fa"/><stop offset="1" stopColor="#ff348e"/></linearGradient>
              <radialGradient id="skin" cx=".28" cy=".2" r=".8"><stop stopColor="#fff"/><stop offset=".68" stopColor="#bcfcff"/><stop offset="1" stopColor="#4dd8fa"/></radialGradient>
              <pattern id="dots" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#fff" opacity=".22"/></pattern>
            </defs>
            <path d="M40 172L342 -6H421L177 170Z" fill="url(#fire)"/>
            <path d="M100 178L392 -4H405L185 174Z" fill="url(#dots)"/>
            <path d="M150 177L326 57 256 128 193 174ZM60 150L296 7 125 123ZM249 170L360 101 360 114Z" fill="#161341"/>
            <path d="M105 170L308 35 196 130 220 121 150 170Z M179 83L289 5 241 47Z M269 167L374 95 364 110Z" fill="#53efff"/>
            <path d="M123 170L229 101 165 150Z M198 159L303 88 290 113Z M264 28L374 -52 368 -23Z" fill="white"/>
            <g transform="translate(287,79) rotate(19)" stroke="#0a112b" strokeWidth="3.7">
              <circle r="58" fill="#101437" transform="translate(-3 5)"/><circle r="57" fill="url(#skin)"/>
              {[0,120,240].map(a=><g key={a} transform={'rotate('+a+')'}><path d="M0 0 Q-10 -35 18 -54 Q29 -51 39 -42 Q10 -33 0 0Z" fill="#ffe761"/><path d="M0 0Q-10 -35 18 -54M-20 -7 Q-25 -37 -1 -56" fill="none"/></g>)}
            </g>
            <path d="M330 11L334 23 346 28 334 32 330 45 326 32 314 28 326 23Z M207 96L209 104 217 106 209 109 207 117 204 109 196 106 204 104Z" fill="white"/>
          </svg>
          <div className="headline">VÓLEY<br/><em>AL RITMO</em></div>
        </section>
        <div className="record"><Trophy size={16}/> {best?'Récord · '+best.score.toLocaleString('es-ES')+' pts · '+best.rank:'Recibe, coloca y remata en cada pulso.'}</div>
      </div>
      <div className="right">
        <nav className="switch">
          {(['DEMO','UPLOAD','SPOTIFY'] as const).map((id,i)=><button key={id} aria-pressed={id===sourceMode} disabled={isDecoding} onClick={()=>{audio.resetTapTempo();onSourceModeChange(id)}}>{[<Music/>,<Headphones/>,<Radio/>][i]}{['Pistas','Mi música','Externa'][i]}</button>)}
        </nav>
        <div className="tracks">
          {sourceMode==='DEMO'?DEMO_TRACKS.map((t,i)=><button className="track" key={t.id} aria-pressed={t.id===demoTrackId} onClick={()=>onDemoTrackChange(t.id)}>
            <span className={'cover c'+i}>{i===0?<Headphones/>:i===1?<Volleyball/>:<Zap/>}</span>
            <span className="grow">{t.title}<small>{t.genre} · 1:{String(t.durationSec-60).padStart(2,'0')}</small></span>
            <span className="tempo">{t.bpm} <small>BPM</small></span>
            <span className="dot">{t.id===demoTrackId&&<Check size={14} strokeWidth={4}/>}</span>
          </button>):<>
            {sourceMode==='UPLOAD'?<>
              <input ref={fileInputRef} hidden type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a" onChange={e=>{const f=e.target.files?.[0];if(f)void handleFile(f);e.target.value=''}}/>
              <button disabled={isDecoding} className={'drop '+(isDragging?'over':'')} onDragOver={e=>{e.preventDefault();setIsDragging(true)}} onDragLeave={()=>setIsDragging(false)} onDrop={handleDrop} onClick={()=>fileInputRef.current?.click()}><Upload/><span>{isDecoding?'Analizando…':uploadedMeta?.name||'Elegir audio del dispositivo'}</span><small>{uploadedMeta?'Cambiar archivo':'MP3, WAV, OGG o M4A · Según el dispositivo'}</small></button>
              <small role="status">{uploadError||'Usa música propia o autorizada. El archivo se queda en tu móvil.'}</small>
            </>:<p>Reproduce tu música en otro dispositivo. Marca varios pulsos y empieza en el siguiente. El juego solo emite los efectos.</p>}
            <div className="bpm"><Tempo bpm={customBpm} change={onCustomBpmChange}/><button className={tapFlash?'over':''} onPointerDown={handleTapTempo} onClick={e=>{if(!e.detail)handleTapTempo()}}>Marcar pulso</button></div>
          </>}
        </div>
        <h2>Dificultad</h2>
        <div className="switch options">{Object.values(DIFFICULTIES).map((d,i)=><button key={d.id} aria-pressed={difficulty===d.id} onClick={()=>onDifficultyChange(d.id)}><i className={'lvl l'+i}/>{d.label}</button>)}</div>
        <small className="hint">{DIFFICULTIES[difficulty].subtitle}</small>
        <h2>Controles</h2>
        <div className="switch options"><button aria-pressed={controlMode==='SIMPLE'} onClick={()=>onControlModeChange('SIMPLE')}>Simple · 1 botón</button><button aria-pressed={controlMode==='PRO'} onClick={()=>onControlModeChange('PRO')}>Pro · 3 botones</button></div>
        <button className="cta" disabled={!canStart} onClick={onStartMatch}><Play fill="currentColor"/>{sourceMode==='SPOTIFY'?'INICIAR EN EL PULSO':'JUGAR'}</button>
      </div>
    </div>
    {dialog&&<div className="shade" onClick={()=>setDialog(null)}><section className="panel" role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}>
      <div className="row"><h1>{dialog==='help'?'Cómo jugar':'Sonido y ritmo'}</h1><button className="icon" aria-label="Cerrar" onClick={()=>setDialog(null)}><X/></button></div>
      {dialog==='help'?<>
        <p><b>01 · Espera al saque.</b> El aro grande se cierra sobre el pequeño. Toca cuando coincidan.</p>
        <p><b>02 · Sigue el ritmo.</b> En Simple, toca la pista o el botón grande. En Pro, pulsa Recibir, Colocar y Rematar. Descansa cuando el rival devuelva el balón.</p>
        <p><b>03 · Mantén la racha.</b> Cada fallo resta energía. Un remate perfecto la recupera.</p>
        <small>En ordenador puedes usar A, S y D o J, K y L. En Simple puedes pulsar Espacio. Pulsa P para pausar.</small>
      </>:<>
        <Slider label="Música" value={Math.round(musicVol*100)} change={v=>onMusicVolChange(v/100)}/>
        <Slider label="Efectos" value={Math.round(sfxVol*100)} change={v=>onSfxVolChange(v/100)}/>
        <Slider label="Ajuste de ritmo" value={offsetMs} change={onOffsetMsChange} offset/>
        <small>Si tus toques llegan tarde, sube el ajuste. Si llegan pronto, bájalo. Para reducir el retardo prueba sin Bluetooth.</small>
      </>}
      <button className="cta" onClick={()=>setDialog(null)}>LISTO</button>
    </section></div>}
  </main>
};
export function Slider({label,value,change,offset=false}:{label:string,value:number,change:(v:number)=>void,offset?:boolean}){
  return <label><span className="row">{label}<b>{value}{offset?' ms':'%'}</b></span><input type="range" min={offset?-200:0} max={offset?200:100} step={offset?5:1} value={value} onChange={e=>change(Number(e.target.value))}/></label>
}
export function Tempo({bpm,change}:{bpm:number,change:(n:number)=>void}){
  const [draft,setDraft]=useState(String(bpm));
  useEffect(()=>setDraft(String(bpm)),[bpm]);
  const commit=(v:number)=>{const n=Math.max(60,Math.min(210,Math.round((v||bpm)*10)/10));change(n);setDraft(String(n))};
  return <div className="tempoedit"><button aria-label="Menos BPM" onClick={()=>commit(bpm-1)}><Minus/></button><label><input aria-label="BPM" inputMode="decimal" value={draft} onChange={e=>setDraft(e.target.value)} onBlur={()=>commit(Number(draft.replace(',','.')))} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>BPM</label><button aria-label="Más BPM" onClick={()=>commit(bpm+1)}><Plus/></button></div>
}