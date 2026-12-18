import {build} from 'esbuild';
import {readFileSync as read, writeFileSync, mkdirSync} from 'node:fs';
const files = await build({entryPoints:['src/main.tsx'],bundle:true,write:false,outdir:'dist',minify:true,jsx:'automatic',target:'chrome95',loader:{'.woff':'dataurl','.woff2':'dataurl'},legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'}});
const data=ext=>files.outputFiles.find(f=>f.path.endsWith(ext)).text;
const licenses=['@fontsource/anton','@fontsource-variable/space-grotesk','lucide-react','react','react-dom','scheduler'].map(dep=>read('node_modules/'+dep+'/LICENSE','utf8')).join('\n');
const html=read('index.html','utf8').replace('/*ESTILOS*/',()=>data('.css')).replace('/*JUEGO*/',()=>data('.js').replace(/<\/script/gi,'<\\/script'));
mkdirSync('dist',{recursive:true});
writeFileSync('dist/index.html',html+'\n<!--'+licenses.replaceAll('--','–')+'-->');

import {createHash} from 'node:crypto';
import {copyFileSync} from 'node:fs';
const links='<link rel="manifest" href="./manifest.webmanifest"><link rel="icon" type="image/png" href="./icon-192.png"><link rel="apple-touch-icon" href="./icon-192.png">';
const offline='#offline{margin:0 auto 15px;text-align:center;padding:0 12px;font-size:12px;color:#ffdf53}#offline.ready{color:#8fdbde}body:has(.game,.summary) #offline{display:none}';
const site=read('dist/index.html','utf8')
  .replace("connect-src 'none';","connect-src 'self'; worker-src 'self'; manifest-src 'self';")
  .replace("img-src data:;", "img-src data: 'self';")
  .replace('</head>',links+'<style>'+offline+'</style></head>')
  .replace('</body>',()=>'<script>'+read('pwa/register.js','utf8')+'</script></body>');
const cacheHash=createHash('sha256').update(site);
mkdirSync('docs',{recursive:true});
for(const f of ['manifest.webmanifest','icon-192.png','icon-512.png','maskable-512.png']){
  copyFileSync('pwa/'+f,'docs/'+f); cacheHash.update(read('pwa/'+f));
}
const worker=read('pwa/sw.js','utf8');
writeFileSync('docs/index.html',site);
writeFileSync('docs/sw.js',worker.replace('__VERSION__',cacheHash.update(worker).digest('hex').slice(0,16)));
writeFileSync('docs/.nojekyll','');
