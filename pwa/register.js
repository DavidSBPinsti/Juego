(()=>{
  const status=document.createElement('div');
  status.id='offline';
  status.role='status';
  status.textContent='Preparando el juego sin conexión…';
  document.body.appendChild(status);
  function failed(){status.textContent='No se pudo guardar el juego. Vuelve a abrirlo con conexión.'}
  if(!('serviceWorker' in navigator)){failed();return}
  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(registration=>{
    function monitor(){
      const worker=registration.installing;
      if(worker) worker.addEventListener('statechange',()=>{if(worker.state==='redundant'&&!registration.active)failed()});
    }
    monitor();
    registration.addEventListener('updatefound',monitor);
    return navigator.serviceWorker.ready;
  }).then(()=>{
    status.textContent='✓ Listo para jugar sin conexión';
    status.classList.add('ready');
  }).catch(failed);
})();
