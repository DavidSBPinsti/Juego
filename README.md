# Spikebeat · Vóley al ritmo

**[Jugar en el navegador](https://davidsbpinsti.github.io/Juego/)**

Abre el enlace en Chrome con internet la primera vez. Espera a ver «Listo para jugar sin conexión» debajo del menú y guarda la página en favoritos. Después puedes abrir el mismo enlace incluso en modo avión. No necesitas instalar una aplicación. Usa el mismo navegador y perfil. Si borras los datos del sitio o el navegador libera espacio, vuelve a entrar con conexión.

Vóley de ritmo en el que cada jugada combina recepción, colocación y remate. Elige entre tres pistas incluidas, usa tu música local o marca el ritmo de una canción externa.

<img src="capturas/menu.png" width="270" alt="Selección de pistas y dificultad en Android"> <img src="capturas/partida.png" width="270" alt="Partida en modo Pro con los tres controles táctiles">

## Para jugar

La web incluye las tres pistas del proyecto original. También puedes descargar [el archivo HTML](https://github.com/DavidSBPinsti/Juego/raw/refs/heads/main/descargas/Spikebeat.html) para jugar en un ordenador.

1. Elige Warmup, dificultad Suave y control Simple para empezar.
2. Espera el saque. Toca cuando el aro grande se cierre sobre el pequeño. Puedes tocar en la pista o en el botón inferior.
3. En Pro, alterna Recibir, Colocar y Rematar. Durante la devolución del rival no hay que pulsar. En ordenador funcionan A, S y D, J, K y L o los tres botones del ratón.
4. Si el sonido llega tarde, abre Ajustes y prueba con un valor de ritmo más alto. Para volver al ajuste inicial, elige 0 ms.

En **Mi música** selecciona un archivo local propio o autorizado. El juego admite los formatos que pueda decodificar el dispositivo y analiza hasta 60 segundos. El tempo estimado puede necesitar corrección, sobre todo con ritmos variables. Puedes cambiar los BPM o marcar el pulso varias veces. Se admite audio de 6 segundos o más y hasta 80 MB. Las canciones largas requieren más memoria. El juego conserva los récords y las preferencias localmente. Al cerrar la aplicación tendrás que elegir de nuevo el archivo de audio.

En **Externa** marca los pulsos de una canción que esté sonando aparte y empieza en el siguiente. Este modo es manual y solo reproduce los efectos del juego. No se conecta a Spotify ni lee las descargas protegidas de otras aplicaciones.

## Compilación

El código fuente usa React, TypeScript y esbuild. Para preparar el entorno necesitas Node.js 22, npm y las dependencias de desarrollo. Reproducir el juego compilado no requiere instalar nada de esto.

- Ejecuta `npm ci` y luego `npm run check`.
- Ejecuta `npm run build` para crear `dist/index.html`. La versión web progresiva se genera en `docs/`. GitHub Pages publica esa carpeta desde `main`. La compilación incluye las fuentes, los estilos, las licencias y el código en un solo archivo.
- Para Android en Windows usa el SDK con la plataforma 35, Build Tools 35.0.1 y un JDK compatible. Configura JAVA_HOME y ANDROID_HOME si no usas las rutas predeterminadas de Android Studio. Ejecuta `./android/build.ps1` en PowerShell desde este directorio.
- El resultado queda en `build/Spikebeat.apk`. La primera compilación crea una clave de firma de desarrollo y su contraseña en `build/local.p12` y `build/local.pass`. Guárdalas en privado para las actualizaciones. Una compilación con una clave nueva no se puede instalar como actualización de una firmada con otra clave.

## Pruebas

Ejecuta `node timing.test.cjs` después de instalar las dependencias para comprobar el detector de BPM y 4.500 toques simulados con distintas velocidades y dificultades.

## Archivos principales

- `src/audio/AudioEngine.ts` contiene la reproducción local, la estimación de tempo y las pistas aportadas en el proyecto.
- `src/game/VolleyCanvasEngine.ts` controla las trayectorias, la puntuación y los efectos.
- `src/components` contiene las pantallas táctiles y los controles.
- `android/GameActivity.java` carga el juego local en WebView y permite escoger un archivo de audio mediante Android.


