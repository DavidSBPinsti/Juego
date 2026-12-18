const {buildSync}=require('esbuild');
const assert=require('node:assert/strict');
const out=buildSync({entryPoints:['src/audio/AudioEngine.ts','src/game/VolleyCanvasEngine.ts'],platform:'node',bundle:true,outdir:'./build/check',format:'cjs',outExtension:{'.js':'.cjs'}});
const {AudioEngine}=require('./build/check/audio/AudioEngine.cjs');
const {VolleyCanvasEngine}=require('./build/check/game/VolleyCanvasEngine.cjs');
for(const bpm of [100,120,126,135.5,148]){
 const sampleRate=16000, length=sampleRate*60;
 const signal=new Float32Array(length);
 for(let t=.127;t<60;t+=60/bpm)signal.fill(1,Math.floor(t*sampleRate),Math.floor(t*sampleRate)+180);
 const a=new AudioEngine();
 const data=a.analyzeAudioBufferBpm({sampleRate,length,getChannelData:()=>signal});
 console.log('Prueba',bpm,data);assert.ok(Math.abs(data.bpm-bpm)<.16);assert.ok(Math.abs(data.offsetMs-127)<20);
}
global.requestAnimationFrame=()=>1; global.cancelAnimationFrame=()=>{};
for(const difficulty of ['NORMAL','CHILL','INSANE']) for(const bpm of [60,100,126,148,210]){
 let beat=0; const audio=new Proxy({getCurrentBeat:()=>beat,getSecondsPerBeat:()=>60/bpm,getBpm:()=>bpm},{get:(o,k)=>o[k]||(()=>0)});
 const engine=new VolleyCanvasEngine({getContext:()=>({})},audio,{onHudUpdate:()=>{},onMatchEnd:()=>{throw new Error('Partido prematuro')}});
 engine.loop=()=>{};engine.startMatch(difficulty,'PRO');
 for(let i=0;i<100;i++){
   beat=engine.targetBeat;engine.updateGameplay(.016);
   for(const action of ['BUMP','SET','SPIKE']){
     beat=engine.targetBeat;engine.updateGameplay(.016);
     assert.equal(engine.ballX,engine.ballToX); assert.ok(Math.abs(engine.ballY-engine.ballToY)<.00001);
     engine.triggerAction(action);
   }
 }
 assert.equal(engine.perfectCount,300);
 assert.equal(engine.missCount,0);
}
console.log("4500 toques verificados");


