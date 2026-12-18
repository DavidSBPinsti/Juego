import React from 'react';
import { ArrowLeft, RotateCcw, Trophy } from 'lucide-react';
import { DIFFICULTIES, MatchSummary } from '../types/game';

interface SummaryScreenProps {
  summary: MatchSummary;
  onPlayAgain: () => void;
  onBackToMenu: () => void;
}

const RANK_COLORS: Record<MatchSummary['rank'], string> = {
  SS: '#FFD166',
  S: '#22D3EE',
  A: '#34D399',
  B: '#818CF8',
  C: '#FBBF24',
  D: '#FF4D6D',
};

export const SummaryScreen: React.FC<SummaryScreenProps> = ({
  summary,
  onPlayAgain,
  onBackToMenu,
}) => {
  const rankColor = RANK_COLORS[summary.rank];


  return <div className="shade"><section className="panel summary">
    <small>{summary.trackTitle} · {DIFFICULTIES[summary.difficulty].label} · {summary.controlMode==='SIMPLE'?'Simple':'Pro'}</small>
    <h1>{summary.victory?'¡Set completado!':'Fin del partido'}</h1>
    <div className="result"><strong style={{color:rankColor}}>{summary.rank}</strong><div>{summary.score.toLocaleString('es-ES')}<small>{summary.isNewBest?'¡Nuevo récord!':'Puntos'}</small></div></div>
    <div className="stats">{[['Precisión',summary.accuracy+'%'],['Mejor racha',summary.maxCombo],['Remates',summary.ralliesWon],['Perfectos',summary.perfectCount],['Buenos',summary.goodCount],['Fallos',summary.missCount]].map(([label,n])=><div key={label}>{n}<small>{label}</small></div>)}</div>
    <button className="cta" onClick={onPlayAgain}><RotateCcw/>OTRA PARTIDA</button>
    <button onClick={onBackToMenu}><ArrowLeft/>Volver al menú</button>
  </section></div>
};
