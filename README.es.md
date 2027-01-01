# osu-render

[English](README.md) · [繁體中文](README.zh-TW.md) · **Español**

Servicio autoalojado que convierte replays de osu! (`.osr`) en videos MP4 usando
[danser-go](https://github.com/Wieku/danser-go). Arrastras un replay a la página web: el servicio busca el mapa
con la API de osu!, lo descarga de un mirror, lo renderiza con danser y te entrega un MP4 de 360p, 480p, 720p o 1080p a
60 FPS. La codificación de video usa tu GPU (NVIDIA NVENC, AMD AMF o Intel Quick Sync) cuando puede y la CPU
(x264) cuando no.

<p>
  <img src="docs/screenshot-en.png" alt="Página de osu-render en escritorio: la cola a la izquierda, el mapa que se está renderizando en el centro y los ajustes a la derecha" width="600">
  <img src="docs/screenshot-mobile-es.png" alt="osu-render en un celular, en español, mientras se renderiza un replay" width="190">
</p>

> **El soporte para Windows y NVIDIA/AMD es nuevo y necesita testers.** Si tienes uno de esos equipos, la forma
> más fácil de probarlo es el [zip portable para Windows](#inicio-rápido-en-windows-zip-portable-recomendado), y
> [enviar un reporte](#reportar-resultados-para-testers) ayuda muchísimo.

## Contenido

- [Funciones](#funciones)
- [Plataformas y GPU](#plataformas-y-gpu)
- [Inicio rápido en Windows: zip portable (recomendado)](#inicio-rápido-en-windows-zip-portable-recomendado)
- [Perfiles de velocidad](#perfiles-de-velocidad)
- [Skins personalizados](#skins-personalizados)
- [Cola y tiempo de conservación](#cola-y-tiempo-de-conservación)
- [Duelos](#duelos)
- [Carpeta Songs local de osu!](#carpeta-songs-local-de-osu)
- [Plugins](#plugins)
- [Actualizar](#actualizar)
- [Reportar resultados (para testers)](#reportar-resultados-para-testers)
- [Preguntas frecuentes](#preguntas-frecuentes)
- [Instalar desde el código fuente](#instalar-desde-el-código-fuente)
  - [Requisitos](#requisitos)
  - [Aplicación OAuth de osu!](#aplicación-oauth-de-osu)
  - [Windows desde el código fuente](#windows-desde-el-código-fuente)
  - [Linux](#linux)
- [Configuración](#configuración)
- [Cómo se elige el codificador](#cómo-se-elige-el-codificador)
- [API HTTP](#api-http)
- [Notas de seguridad](#notas-de-seguridad)
- [Solución de problemas](#solución-de-problemas)
- [Desarrollo](#desarrollo)
- [Licencia y créditos](#licencia-y-créditos)

## Funciones

- Interfaz web con arrastrar y soltar, en English, 繁體中文 y Español, con las páginas **Renderizar**, **Skins** y
  **Diagnóstico**: la cola a la izquierda, el render en el centro y sus ajustes a la derecha.
- Añade muchos replays a la vez, o una carpeta con ellos. Cada uno tiene su fila: arrástrala a otro lugar, cambia sus ajustes
  mientras espera, cancélalo o vuelve a empezarlo. Un archivo que no se puede renderizar dice por qué y no detiene a los demás.
- La imagen del centro es el propio mapa: su fondo, sus objetos y el cursor de tu replay, dibujados con el skin y las
  opciones que elegiste. Debajo está la canción en barras, coloreadas hasta donde ha llegado danser, con el porcentaje y el
  tiempo restante. Al terminar, el video se reproduce en el mismo lugar y las barras son su barra de tiempo.
- Skin, resolución, velocidad, intro y oscuridad del fondo siempre a la vista, para un replay en espera o para todos; el resto
  de opciones en el panel **Todos los ajustes** con buscador, preajustes con nombre guardados en el navegador y
  **Restablecer valores**.
- Solo subes el replay. El mapa se busca por su checksum con la API de osu!, se descarga de mirrors
  configurables (si uno falla se prueba el siguiente) y se verifica contra el MD5 del replay antes de renderizar.
- **Duelo**: dos replays del mismo mapa en un solo video, lado a lado o en el mismo campo.
- 360p, 480p, 720p o 1080p a 60 FPS, video H.264 con audio AAC. En Telegram y Discord la miniatura es la pantalla de
  resultados.
- Perfiles de velocidad (**Máxima**, **Equilibrada**, **Mejor imagen**) que cambian tiempo de render por calidad de imagen.
- Opciones visuales por render: saltar la intro, volúmenes, atenuación/desenfoque/paralaje del fondo, bloom,
  escala del área de juego, tamaño/estela/efectos del cursor, colores de la skin o del mapa, elementos del HUD y
  detalles de los objetos.
- Skins personalizados: sube un `.osk` en la pestaña **Skins** (o cópialo a `data/skins`) y elígelo en cada render. La pestaña
  muestra sus círculos, slider, cursor, números y resultados, y deja jugar un patrón corto con sus propios sonidos.
- Detección automática del codificador por GPU con una prueba real de un fotograma; si falla, usa x264.
- Cola para muchos replays a la vez (SQLite): cambia el orden, ajusta los que aún esperan y repite los fallidos sin volver
  a subirlos. Un render a la vez, o más con `PARALLEL_RENDERS`; se recupera tras un cierre inesperado o reinicio.
- Protección de disco: rechaza renders si queda poco espacio; videos y replays caducan a las 24 horas
  (`VIDEO_RETENTION_HOURS`) y los mapas
  en caché se borran empezando por los menos usados.
- Usa los mapas de una carpeta `Songs` local de osu!stable antes de descargar, así que también funcionan mapas sin publicar.
- API HTTP sencilla con descargas por rangos (`Range`) y token bearer opcional.
- Reporte de diagnóstico integrado (`doctor.bat`, `npm run doctor` o la interfaz web) para reportar problemas.
- Zip portable para Windows: incluye Node.js y danser-go, no hay que instalar nada.

## Plataformas y GPU

| Plataforma | Codificador | Estado |
| --- | --- | --- |
| Linux | Intel Quick Sync (`h264_qsv`) | Verificado |
| Linux | NVIDIA NVENC (`h264_nvenc`) | Implementado, necesita testers |
| Linux | AMD AMF (`h264_amf`) | Experimental: requiere el runtime AMF propietario de AMD; la mayoría de los equipos usarán x264 |
| Windows 10 / 11 | NVIDIA NVENC (`h264_nvenc`) | Implementado, necesita testers |
| Windows 10 / 11 | AMD AMF (`h264_amf`) | Implementado, necesita testers |
| Windows 10 / 11 | Intel Quick Sync (`h264_qsv`) | Implementado, necesita testers |
| Cualquiera | CPU x264 (`libx264`) | Respaldo, siempre disponible (más lento) |
| macOS | — | No soportado |

Las variantes HEVC (`hevc_nvenc`, `hevc_amf`, `hevc_qsv`) se pueden forzar con `RENDER_ENCODER`.

## Inicio rápido en Windows: zip portable (recomendado)

El zip portable trae todo: la aplicación, un runtime de Node.js y danser-go con su FFmpeg. No necesitas instalar
Node.js, Git ni danser. Windows 10 u 11 de 64 bits.

1. **Descarga** `osu-render-<versión>-win-x64.zip` desde la
   [última release](https://github.com/956zs/osu-render/releases/latest).
2. **Descomprímelo en cualquier carpeta donde puedas escribir**, por ejemplo `C:\osu-render` o una carpeta dentro
   de `Documentos`. No lo pongas dentro de `C:\Program Files` (el servicio guarda sus datos junto a sí mismo) ni
   en una carpeta sincronizada con la nube.
   Opcional: antes de descomprimir, clic derecho en el zip → **Propiedades** → marca **Desbloquear**, así Windows
   pregunta menos después.
3. **Crea una aplicación OAuth de osu!** (una sola vez, toma un minuto):
   1. Abre <https://osu.ppy.sh/home/account/edit>, baja hasta **OAuth** y haz clic en **New OAuth Application**.
   2. Ponle cualquier nombre. En **Application Callback URL** usa `http://127.0.0.1:3030/` (nunca se llama; el
      campo también puede quedar vacío).
   3. Deja la página abierta: vas a necesitar el **Client ID** (un número) y el **Client Secret**.
4. **Haz doble clic en `start.bat`.** La primera vez pide el client ID y el client secret (al escribir el secret no se ve
   nada; pégalo y presiona Enter) y los guarda en `.env`, en la misma carpeta. El secret se queda en tu PC; no lo compartas.
5. **Tu navegador abre <http://127.0.0.1:3030/>** en cuanto el servicio está listo. Arrastra un replay `.osr` a la página.
   La página **Diagnóstico** muestra qué codificador se está usando (por ejemplo *NVIDIA NVENC*).

**Deja abierta la ventana de consola.** Esa ventana es el servicio: si la cierras, se detienen el servicio y
cualquier render en curso. La próxima vez vuelve a ejecutar `start.bat` (las preguntas iniciales solo se hacen una
vez).

> [!IMPORTANT]
> danser necesita OpenGL 3.3 del driver de tu GPU, y eso solo existe en **tu sesión de escritorio con tu usuario
> iniciado**. Ejecuta `start.bat` desde el escritorio con tu usuario normal. No funciona como servicio de Windows,
> desde una tarea programada con "Ejecutar tanto si el usuario inició sesión como si no" ni por SSH o shells
> remotas.

**SmartScreen y Defender.** Los archivos .bat y los ejecutables de danser no tienen firma de código. Si SmartScreen
muestra "Windows protegió su PC", haz clic en **Más información → Ejecutar de todas formas**. Defender puede analizar
`danser-cli.exe` y FFmpeg la primera vez, lo que puede hacer lento el primer arranque o el primer render; si pone un
archivo en cuarentena, restáuralo y agrega una exclusión para la carpeta `danser`. Descarga el zip solo desde la
página de [Releases](https://github.com/956zs/osu-render/releases) de este repositorio.

**Cambiar la configuración.** Edita `.env` en la carpeta descomprimida con el Bloc de notas (ver
[Configuración](#configuración)), cierra la ventana de consola y vuelve a ejecutar `start.bat`. Para repetir las
preguntas iniciales, borra `.env`.

**Actualizar a una versión nueva.** Desde la 0.4.0, haz clic en **Actualizar ahora** en el aviso de arriba de
la página; mira [Actualizar](#actualizar).

**Qué trae el zip** (carpeta principal `osu-render\`):

| Ruta | Qué es |
| --- | --- |
| `start.bat` | Inicia el servicio (la primera vez pide las credenciales de osu!) y abre el navegador. |
| `set-webhook.bat` | Configura en `.env` el webhook de reportes al desarrollador, mira [Reportar resultados](#reportar-resultados-para-testers). |
| `doctor.bat` | Ejecuta el diagnóstico y abre la carpeta del reporte, ver [Reportar resultados](#reportar-resultados-para-testers). |
| `runtime\node.exe` | Node.js 24 LTS (build oficial para Windows x64, con checksum verificado al armar el zip). |
| `danser\` | danser-go 0.12.1 para Windows, sin modificar, con su FFmpeg. |
| `dist\`, `public\`, `config\`, `node_modules\`, `package.json` | La aplicación (compilada, solo dependencias de producción). |
| `scripts\windows\setup.ps1` | La configuración inicial que usa `start.bat`. |
| `scripts\windows\apply-update.ps1` | Instala una actualización descargada cuando `start.bat` reinicia el servicio, mira [Actualizar](#actualizar). |
| `VERSION.json` | Las versiones de osu-render, Node.js y danser de este zip (las lee el actualizador). |
| `.env.example` | Plantilla de `.env`, con cada opción explicada. |
| `README*.md`, `LICENSE`, `THIRD_PARTY_NOTICES.txt` | Documentación, la licencia de este proyecto y las licencias del software incluido. |

`data\` (base de datos, replays, videos, caché de mapas, logs y reportes) y `.env` se crean junto a estos archivos
en la primera ejecución.

El software de terceros incluido conserva su propia licencia: Node.js (MIT y otras), danser-go (GPL-3.0) y el
FFmpeg que viene dentro de danser, además de los paquetes npm de `node_modules`. `THIRD_PARTY_NOTICES.txt`, dentro
del zip, los enumera.

## Perfiles de velocidad

La primera página tiene la opción **Velocidad**. Fija el preset y el nivel de calidad del
codificador que usa el render; por defecto es **Equilibrada**.

| Perfil | NVIDIA NVENC | AMD AMF | Intel Quick Sync | x264 (CPU) |
| --- | --- | --- | --- | --- |
| **Máxima** | `p1`, CQ 24 | `speed`, QP 22 | `veryfast`, ICQ 23 | `veryfast`, CRF 20 |
| **Equilibrada** | `p4`, CQ 22 | `balanced`, QP 20 | `faster`, ICQ 20 | `faster`, CRF 18 |
| **Mejor imagen** | `p7`, CQ 20 | `quality`, QP 18 | `slow`, ICQ 15 | `medium`, CRF 16 |

Los codificadores HEVC usan los mismos presets con el número de calidad 2 más alto. Un número más bajo da una
imagen más nítida y un archivo más grande. **Máxima** además desactiva el **bloom** en ese render, diga lo que
diga el interruptor **Bloom** de **Todos los ajustes** (el interruptor se ve gris mientras **Máxima** está
elegida).

Medido en un portátil con Intel Iris Xe (Quick Sync) con un mapa de 3:20 a 1080p: **Máxima** 50 s (4,2x tiempo
real, 296 MB), **Equilibrada** 61 s (3,4x, 391 MB), **Mejor imagen** 73 s (2,9x, 711 MB).

Las tablas están en `config/defaults.json`, en `speedProfiles` (preset y calidad por perfil y familia de
codificador, el ajuste para HEVC y los perfiles que desactivan el bloom), y se pueden cambiar en
`config/local.json`. La opción de render es `speedProfile` (`fast`, `balanced` o `quality`); cualquier otro valor
se rechaza con `INVALID_OPTIONS`.

## Skins personalizados

<img src="docs/screenshot-skins.png" alt="La página Skins: los skins instalados a la izquierda, un patrón jugado con uno de ellos y sus partes a la derecha" width="600">

Suelta un archivo `.osk` en cualquier parte de la página, o abre **Skins** y elígelo con **Subir .osk**. El skin se instala
en el servidor y se usará en tu próximo render; después sigue en la lista para otros renders. **Skins** muestra cada
skin instalado sobre su propio fondo de menú. Al elegir uno aparece un patrón corto dibujado con él y se oyen, a
bajo volumen, los sonidos del propio skin; el botón bajo el patrón los silencia. Juégalo tú con el ratón, o con Z y X. Debajo están las partes que trae: círculos, slider, cursor, números,
combo y resultados. **Usar este skin** lo pone en tus renders, igual que la lista **Skin** de la primera página.
Activa **Usar el cursor del skin** (en **Todos los ajustes**) para usar el cursor del skin en lugar del de danser. Si subes un skin con el mismo nombre, reemplaza al anterior.

También puedes agregar skins a mano: copia la carpeta del skin (la que tiene `skin.ini`) o un archivo `.osk` a
la carpeta de skins: `data\skins` en el zip portable, `data/skins` en otras instalaciones (se cambia con
`DANSER_SKINS_DIR`). Los `.osk` sueltos se descomprimen la próxima vez que la página cargue la lista de skins.
`default` es el skin integrado de danser. Los límites (200 MiB por `.osk`, tamaño ya descomprimido, cantidad de
archivos) están en `config/defaults.json`, en la sección `skins`.

## Cola y tiempo de conservación

La lista de la página **Renderizar** tiene todo lo que subiste a este servidor desde tu propia dirección (con el zip
portable, eso es solo tu PC):

- **Renderizando** y **En espera**, en el orden en que danser los toma. Arrastra una fila en espera a otro lugar, o pulsa Alt
  con las flechas arriba y abajo sobre ella; **Renderizar primero** la pone la primera. El título dice cuánto falta más o menos.
- **Sin terminar**: renders fallidos y cancelados, con el motivo. **Reintentar** empieza de nuevo con el replay que sigue en el
  servidor, sin volver a subirlo. Si no se encontró el mapa, puedes reintentarlo cuando el mapa esté en tu carpeta Songs.
- **Terminados**: **Descargar** guarda, uno tras otro, todos los videos que aún no has descargado.
- **Video borrado**: lo que queda de renders más antiguos.

La página muestra lo que danser está haciendo. Elige otra fila para ver esa; pulsa la pestaña **Renderizar** para volver a
seguir la cola. Los ajustes de la derecha valen para los replays que añadas después y para todos los que esperan. Con una fila
en espera elegida puedes cambiar **Solo este**. Un ajuste que no es igual en todos dice **Varios**. Un render que ya empezó conserva los ajustes con los que empezó.

Se hace un render a la vez, porque dos comparten la misma GPU y CPU: en un portátil con Intel Iris Xe una tanda fue solo entre
un 5 y un 15 % más rápida así. `PARALLEL_RENDERS` (de 1 a 4) en `.env` lo cambia. `MAX_QUEUE` limita cuántos renders sin
terminar acepta el servidor (200 por defecto, la mitad como máximo de un mismo cliente). Tras un cierre inesperado o un reinicio, la cola sigue donde estaba.

Cuando el mapa ya no está en el servidor, la fila muestra la portada del beatmap en osu!. **Detalles** muestra la puntuación,
los ajustes, cuánto tardó el render y cuándo se borrarán sus archivos. **Borrar video** elimina en ese momento el video, el
replay y el log.

Los videos, replays y logs de los renders terminados, fallidos y cancelados se guardan durante
`VIDEO_RETENTION_HOURS` horas (24 por defecto, de 1 a 720) y luego se borran solos. Cámbialo en `.env` y reinicia.

## Duelos

**Duelo** necesita dos replays de la misma dificultad: arrastra o elige archivos `.osr`, o usa replays que ya subiste. El
primer jugador es azul y el segundo, rojo.

- **Lado a lado** muestra cada partida completa, con su puntuación, su combo y su pantalla de resultados. La canción suena una
  vez, con los sonidos de golpe de los dos. Tarda algo más del doble que un render, porque danser reproduce el mapa una vez
  por jugador.
- **Mismo campo** muestra los dos cursores sobre el mismo mapa, con las dos puntuaciones en las esquinas. Tarda lo mismo que un
  render y no tiene pantalla de resultados.

Los dos replays deben tener la misma velocidad: uno con DT y otro sin DT no se pueden mostrar juntos. Los demás mods pueden ser
distintos; en el mismo campo, el mapa lleva entonces solo los mods que usaron los dos. Los [plugins](#plugins) no se ejecutan
en los duelos.

## Carpeta Songs local de osu!

Si osu!stable está instalado en la misma PC, los mapas que ya tienes se copian de su carpeta `Songs` en lugar de
buscarlos y descargarlos. Así también se pueden renderizar mapas sin publicar o que solo tienes tú, y no se
descarga nada.

- Windows: `%LOCALAPPDATA%\osu!\Songs` se detecta solo. Para desactivarlo, pon
  `"localSongs": { "autoDetect": false }` en `config/local.json`.
- Otras carpetas: define `OSU_SONGS_DIRS` en `.env`, varias carpetas separadas con `;` en Windows o `:` en Linux.
- Al iniciar, la carpeta se indexa en segundo plano (después solo se vuelven a leer los `.osu` nuevos o
  modificados), así que la primera vez puede tardar un minuto con una carpeta Songs grande. Mientras tanto puedes
  renderizar igual; los mapas que aún no estén indexados usan la API y los mirrors. El progreso aparece en el log
  y el estado del índice en el reporte de diagnóstico.
- El set se copia a `data/songs`; tu carpeta de osu! nunca se modifica. Las carpetas enlazadas se omiten.
- Si la copia local falla por cualquier motivo, se usa la API de osu! y los mirrors como siempre.
- osu!lazer no es compatible (guarda los archivos por hash, no en una carpeta Songs).

## Plugins

Los plugins añaden un paso después del render de danser, por ejemplo una capa dibujada en sincronía con la
repetición. Son carpetas con un `plugin.json` y un módulo JavaScript, y los instala el dueño del servidor desde la
línea de comandos (nunca desde la página web, porque un plugin se ejecuta con los permisos del servicio):

```sh
npm run plugin -- install carpeta-o-zip-del-plugin
npm run plugin -- list
npm run plugin -- remove <id>
```

Reinicia el servicio después. Los plugins instalados aparecen en **Todos los ajustes → Plugins** con sus opciones
(en gris con el motivo cuando no pueden ejecutarse aquí). Un plugin que falla nunca rompe un render: se conserva el
video de danser y el log del trabajo explica por qué. Cómo escribir plugins, la API y el modelo de confianza:
[docs/plugins.md](docs/plugins.md) (en inglés); hay un ejemplo en [examples/plugins/border](examples/plugins/border).

## Actualizar

**Zip portable, 0.4.0 o posterior: actualiza desde la página.** Cuando osu-render arranca, y cuando abres la página
(y luego cada 10 minutos, también mientras la página está abierta), le pregunta a GitHub por la versión más nueva. Si hay una, aparece arriba un aviso que
dice *Ya está disponible osu-render X*. Haz clic en **Actualizar ahora** y confirma:

1. El servicio descarga el zip nuevo desde las [Releases](https://github.com/956zs/osu-render/releases) de este
   repositorio, comprueba su checksum SHA-256 y lo descomprime en `data\update\staging\`. Si algo de esto falla,
   no se cambia nada y la página lo indica.
2. osu-render se detiene, `start.bat` instala los archivos nuevos en la misma ventana y lo vuelve a iniciar. La
   página se recarga sola y dice *Actualizado a osu-render X*.

Debajo del aviso, **Novedades** muestra las funciones nuevas, correcciones y mejoras de velocidad de esa versión
(tomadas de sus notas de la release), con un enlace a las notas completas en GitHub.

Se conservan tal cual: `.env`, la carpeta `data` (videos, skins subidos, caché de beatmaps, logs),
`config\local.json`, y de danser la carpeta `settings`, `danser.db` y la carpeta `skins`. danser solo se reemplaza
cuando la versión nueva trae otra versión de danser. Los archivos anteriores de la app se mueven a
`data\update\backup-<versión anterior>` (solo se guarda la copia más reciente). Si la instalación falla, se
restauran automáticamente y vuelve a arrancar la versión anterior; los detalles quedan en
`data\update\apply-update.log`.

La actualización se rechaza mientras haya un render en cola o en curso: espera a que termine. Solo funciona si el
servicio se inició con `start.bat`. Para desactivar la búsqueda de actualizaciones, crea `config\local.json` con
`{ "update": { "enabled": false } }`.

**Zip portable, a mano** (hace falta una vez para versiones anteriores a 0.4.0, que no tienen el botón):

1. Cierra la ventana de consola.
2. Descomprime la versión nueva en una carpeta **nueva**.
3. Copia `.env` y toda la carpeta `data` de la carpeta vieja a la nueva. Si creaste o editaste
   `danser\settings\default.json`, cópialo también.
4. Ejecuta `start.bat` desde la carpeta nueva. Cuando todo funcione, borra la carpeta vieja.

**Instalaciones desde el código fuente** (`git clone`): el aviso solo muestra una indicación, porque el servicio
no puede reemplazar su propia copia de git. Actualiza con:

```sh
git pull
npm ci
npm run build
```

y luego reinicia el servicio (`sudo systemctl restart osu-render` con la unidad de systemd, o detenlo y vuelve a
ejecutar `npm start`).

## Reportar resultados (para testers)

Funcione o no, un reporte nos dice qué GPU, driver y codificador tienes y cómo salió la prueba de cada
codificador.

### Lo más fácil: enviar los reportes al desarrollador automáticamente

Si el mantenedor te dio una **URL de webhook para reportes** (en privado, por ejemplo por mensaje directo):

1. Si todavía no lo hiciste, ejecuta `start.bat` una vez (la primera vez crea `.env` y también pregunta por esta
   URL; si la pegas ahí, puedes saltarte el paso siguiente).
2. Haz doble clic en **`set-webhook.bat`** en la carpeta de osu-render, pega la URL y presiona Enter. Lo que
   escribes no se muestra; si la URL no es válida, se rechaza y se vuelve a pedir. El resto de tu configuración en
   `.env` se conserva.
3. Cierra la ventana de `start.bat` y vuelve a ejecutar `start.bat`. Si la URL de `.env` no es válida, la ventana
   negra muestra una advertencia.

Alternativa, a mano: clic derecho en `.env` → **Abrir con** → **Bloc de notas**, busca la línea
`REPORT_WEBHOOK_URL=` cerca del final y pega la URL justo después del `=`, sin comillas ni espacios (un `.env` de
una versión anterior no tiene esa línea: agrégala al final). Guarda y reinicia. Windows oculta las extensiones de
archivo por defecto, así que asegúrate de que el archivo se llame de verdad `.env` y no `.env.txt`: el Bloc de notas
a veces agrega `.txt` al guardar, y osu-render no lee `.env.txt` (`start.bat` avisa si encuentra uno). En el
Explorador de archivos, **Vista → Mostrar → Extensiones de nombre de archivo** muestra el nombre real.

Desde entonces, cada render terminado (correcto, fallido o que excedió el tiempo; no los cancelados) envía un
reporte anonimizado al canal de Discord del mantenedor, y la pestaña **Diagnóstico** muestra el botón **Enviar al
desarrollador** para enviar uno a mano (por ejemplo, si hay un problema al arrancar). Los reportes automáticos
reutilizan la prueba de codificadores del arranque en lugar de hacer una nueva, así que nunca interrumpen un
render. El mensaje indica el codificador, la resolución, el tiempo, la velocidad media y el perfil de velocidad del render (por ejemplo
`41.0 s, 1.82x avg, fast`), además de una línea `Update:` que dice si hay una versión nueva; si un render falló por un error interno inesperado, añade una línea `Detail:` con el mensaje
de error corto. Si la URL no es válida, el servicio muestra una advertencia al arrancar (y registra `report_webhook_invalid`) y
sigue funcionando sin reportar; con una URL válida registra `report_webhook_enabled`.

No compartas la URL: cualquiera que la tenga puede publicar mensajes en ese canal.

### Otras formas de enviar un reporte

Cualquiera de estas opciones genera el mismo reporte:

- **Zip de Windows:** haz doble clic en **`doctor.bat`**. Muestra un resumen, guarda
  `data\diagnostics\doctor-<timestamp>.json` y abre esa carpeta en el Explorador. Puedes ejecutarlo con el
  servicio encendido o apagado.
- **Interfaz web:** la pestaña **Diagnóstico** tiene **Descargar reporte** (el archivo JSON), **Copiar resumen**
  (texto corto para un chat) y **Abrir issue en GitHub** (abre en otra pestaña un formulario de issue ya
  rellenado). Generar el reporte puede tardar unos segundos porque prueba todos los codificadores. La misma
  pestaña muestra el estado del renderizador (codificador, pantalla, espacio libre en disco) y, después de generar
  un reporte, el resultado de la autoprueba de cada codificador.
- **Desde el código fuente:** `npm run doctor` (resumen) o `npm run doctor -- --json` (imprime el JSON). Ambos
  guardan además el archivo en `data/diagnostics/`. `GET /api/diagnostics` también devuelve el JSON.

El doctor prueba **todos** los codificadores soportados, no solo el primero que funciona, así que un solo reporte
muestra el panorama completo de NVENC / AMF / QSV / x264. Luego abre un issue con la plantilla
[GPU / platform report](https://github.com/956zs/osu-render/issues/new?template=gpu-report.yml) (adjunta o pega el
JSON), o envíale el archivo directamente al mantenedor. Si falló un render, cuenta más o menos cuándo y qué
mostraba la página.

### Privacidad

- **Incluye:** nombre, versión y arquitectura del sistema operativo, modelo de CPU, número de núcleos, cantidad de
  RAM, nombres, fabricantes y versiones de driver de las GPUs, versiones de danser y FFmpeg y la lista de
  codificadores de FFmpeg, resultados de las pruebas de codificadores (con el final de la salida de error de
  FFmpeg), el resultado de la comprobación de arranque, un resumen de la configuración (host, puerto, codificador
  configurado, nombres de host de los mirrors, y solo *si* las credenciales OAuth, `AUTH_TOKEN` y `REPORT_WEBHOOK_URL` están definidos),
  espacio libre en disco, metadatos de los últimos 20 renders (estado, codificador, resolución, tiempos, velocidad
  media de render, código de error, para errores internos inesperados un mensaje de error corto sin rutas de
  carpetas, y un fragmento final del log de danser, que puede mencionar títulos de mapas) y un resumen del
  `danser.log` de danser (versiones, GPU usada para OpenGL).
- **No incluye:** el client ID y el secret de OAuth, `AUTH_TOKEN`, la URL del webhook, direcciones IP, nombres de jugadores ni
  archivos de replays o mapas. Tu carpeta personal se reemplaza por `~` y tu nombre de usuario por `<user>`.
- **No se envía nada automáticamente si no defines `REPORT_WEBHOOK_URL`.** En ese caso el servicio no sube nada y
  tú decides si compartes el archivo. Si la defines, el reporte descrito arriba (más un mensaje corto de resumen)
  se envía al canal de Discord de esa URL después de cada render terminado y cuando presionas **Enviar al
  desarrollador**. La URL del webhook nunca se escribe en los logs ni en los reportes. El
  botón **Abrir issue en GitHub** solo abre en tu navegador una página ya rellenada (ese texto viaja a github.com en
  la dirección de la página); no se publica nada hasta que presiones **Submit**. Los issues de GitHub son públicos,
  así que revisa el reporte antes de publicarlo.

## Preguntas frecuentes

**¿Sube algo a internet?**
No hay telemetría. El servicio solo se conecta a la API de osu! (para obtener un token y buscar el mapa por su
checksum) y a los mirrors de beatmaps (`BEATMAP_MIRRORS` más `mirrors.fallback`) (para descargar el `.osz`), y al servidor de portadas de osu!, `assets.ppy.sh`
(para la portada de un mapa de tu lista que el servidor ya no tiene; solo recibe el id del beatmapset, y se desactiva con
`{ "covers": { "enabled": false } }` en `config/local.json`). Los replays y videos se quedan en tu
equipo y se borran a las 24 horas (`VIDEO_RETENTION_HOURS`). Los reportes de diagnóstico solo salen de tu equipo si tú los compartes, o si
defines `REPORT_WEBHOOK_URL` (entonces se envía un reporte anonimizado a ese webhook de Discord después de cada
render), ver [Privacidad](#privacidad).

**¿Puedo ejecutarlo como servicio de Windows?**
No. danser necesita el driver OpenGL de una sesión de escritorio iniciada; los servicios de Windows corren en la
sesión 0, donde solo hay un OpenGL 1.1 básico, y todos los renders fallan. Para que arranque solo, usa una tarea
del Programador de tareas que se ejecute **al iniciar sesión y solo cuando el usuario haya iniciado sesión**, ver
[Windows desde el código fuente](#windows-desde-el-código-fuente) (con el zip, haz que la tarea ejecute
`start.bat`).

**¿Qué GPU se usa?**
Para codificar el video, el primer codificador que pasa la prueba de arranque, en el orden NVIDIA → AMD → Intel en
Windows (NVIDIA → Intel → AMD en Linux); si ninguno sirve, la CPU. La página **Diagnóstico**
muestra el resultado, y `RENDER_ENCODER` fuerza uno concreto, ver
[Cómo se elige el codificador](#cómo-se-elige-el-codificador). El dibujo con OpenGL de danser lo decide
Windows/el driver y en laptops puede ser otra GPU, ver [Solución de problemas](#solución-de-problemas) (laptops con
dos GPUs y `danser.log`).

**¿Pueden usarlo mis amigos en mi red local?**
Sí. En `.env` define `HOST=0.0.0.0` y un `AUTH_TOKEN` largo y aleatorio, y reinicia. Cuando Windows pregunte,
permite que Node.js use redes **privadas** en el Firewall (o agrega una regla de entrada para el puerto TCP 3030).
Tus amigos abren `http://<IP-de-tu-PC-en-la-red-local>:3030/` y escriben el token cuando la página lo pide
(después se cambia en **Diagnóstico**). Por defecto los renders van de uno en uno y cada cliente puede tener como máximo 100 trabajos sin terminar. No lo
expongas a internet sin HTTPS, ver [Notas de seguridad](#notas-de-seguridad).

## Instalar desde el código fuente

Para Linux, o para Windows si prefieres ejecutarlo desde un clon de Git en lugar del zip.

### Requisitos

- **Node.js 22.12 o superior** (se recomienda la LTS actual). En Windows usa la versión de 64 bits.
- **danser-go 0.11 o superior, se recomienda 0.12.1.** Descarga el zip para tu sistema desde las
  [releases de danser-go](https://github.com/Wieku/danser-go/releases). Ya incluye el FFmpeg que usa danser, así
  que no necesitas instalar FFmpeg aparte.
- **Una aplicación OAuth de osu!** (client ID y secret), ver [más abajo](#aplicación-oauth-de-osu).
- **Un controlador (driver) de GPU** si quieres codificación por hardware:
  - NVIDIA: un driver GeForce/Studio reciente. Con drivers viejos la prueba de NVENC falla con
    `Driver does not support the required nvenc API version`.
  - AMD: en Windows, el driver Adrenalin (incluye el runtime AMF). En Linux, AMF necesita el runtime propietario
    de AMD, que la mayoría de las distribuciones no incluye.
  - Intel: el driver de gráficos de Intel, y la GPU integrada debe estar activada. En PCs de escritorio con tarjeta
    gráfica dedicada, la iGPU suele estar desactivada en la BIOS/UEFI (busca "iGPU Multi-Monitor" o similar).
    En Linux, Quick Sync también necesita `intel-media-driver` y el runtime oneVPL para GPU (`vpl-gpu-rt`, llamado
    `libmfx-gen1` / `onevpl-intel-gpu` en algunas distribuciones).
- **Espacio en disco:** deja al menos 15 GiB libres. Por debajo de 8 GiB se rechazan renders nuevos.

### Aplicación OAuth de osu!

El servicio usa el flujo **client credentials** de la API v2 de osu!: solo lee datos públicos de mapas y nunca
inicia sesión con ninguna cuenta.

1. Abre <https://osu.ppy.sh/home/account/edit>, baja hasta **OAuth** y haz clic en **New OAuth Application**.
2. Ponle cualquier nombre. El campo **Application Callback URL** puede quedar vacío. Si el formulario lo exige,
   usa `http://127.0.0.1:3030/` (nunca se llama).
3. Copia el **Client ID** y el **Client Secret** en `.env` como `OSU_CLIENT_ID` y `OSU_CLIENT_SECRET`
   (con el zip portable, `start.bat` lo hace por ti). El secret se queda en el servidor y nunca llega al navegador.
   No lo compartas.

### Windows desde el código fuente

> [!IMPORTANT]
> Ejecuta el servicio **dentro de tu sesión de escritorio de Windows con tu usuario iniciado** (una ventana de
> terminal normal, o una tarea del Programador de tareas que solo se ejecute cuando hayas iniciado sesión).
> **No funciona** como servicio de Windows, con "Ejecutar tanto si el usuario inició sesión como si no" ni por SSH:
> eso corre en la sesión 0 o en una sesión no interactiva, donde solo existe el driver GDI Generic OpenGL 1.1, y
> danser necesita OpenGL 3.3 del driver de tu GPU.

1. Instala [Node.js LTS](https://nodejs.org/) y [Git](https://git-scm.com/) (o usa **Code → Download ZIP** en
   GitHub en lugar de `git clone`). En PowerShell:

   ```powershell
   winget install OpenJS.NodeJS.LTS
   winget install Git.Git
   ```

   Después abre una ventana nueva de PowerShell para que `node` y `npm` estén en el `PATH`.

2. Descarga `danser-0.12.1-win.zip` desde las [releases de danser-go](https://github.com/Wieku/danser-go/releases)
   y extráelo, por ejemplo en `C:\danser` (debe existir `C:\danser\danser-cli.exe`).
   SmartScreen o Defender pueden advertir sobre el exe sin firmar, ver [Solución de problemas](#solución-de-problemas).

3. Descarga el código y crea tu configuración:

   ```powershell
   git clone https://github.com/956zs/osu-render.git
   cd osu-render
   Copy-Item .env.example .env
   notepad .env
   ```

   Configura al menos:

   ```ini
   DANSER_DIR=C:/danser
   OSU_CLIENT_ID=12345
   OSU_CLIENT_SECRET=tu-secret
   ```

   Sirven barras normales (`C:/danser`) o barras invertidas simples (`C:\danser`). No uses comillas.

4. Instala, compila, revisa e inicia:

   ```powershell
   npm ci
   npm run build
   npm run doctor
   npm start
   ```

   `npm run doctor` muestra lo que encontró (danser, FFmpeg, GPUs, qué codificadores pasan la prueba) y guarda un
   reporte, ver [Reportar resultados](#reportar-resultados-para-testers).

5. Abre <http://127.0.0.1:3030/> y arrastra un replay. Deja la terminal abierta mientras el servicio esté en uso.

**Opcional: iniciar automáticamente al iniciar sesión.** El Programador de tareas puede ejecutar `npm start` al
iniciar sesión. En PowerShell, desde la carpeta del repositorio:

```powershell
$action   = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c npm start" -WorkingDirectory (Get-Location).Path
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "osu-render" -Action $action -Trigger $trigger -Settings $settings
```

Esto registra una tarea que solo se ejecuta mientras tienes la sesión iniciada, que es lo que danser necesita.
No la cambies a "Ejecutar tanto si el usuario inició sesión como si no". Para quitarla:
`Unregister-ScheduledTask -TaskName osu-render`.
Con el zip portable, ejecuta los mismos comandos desde la carpeta descomprimida con `-Argument "/c start.bat"`
(después de la primera ejecución, cuando `.env` ya existe).

### Linux

```sh
# 1. danser (el zip no trae permisos de ejecución, hay que darlos)
mkdir -p ~/danser
unzip danser-0.12.1-linux.zip -d ~/danser
chmod +x ~/danser/danser ~/danser/danser-cli ~/danser/ffmpeg/bin/ffmpeg ~/danser/ffmpeg/bin/ffprobe
# danser 0.11 usa una estructura plana: chmod +x ~/danser/danser-cli ~/danser/ffmpeg/ffmpeg ~/danser/ffmpeg/ffprobe

# 2. el servicio
git clone https://github.com/956zs/osu-render.git ~/osu-render
cd ~/osu-render
cp .env.example .env
$EDITOR .env        # DANSER_DIR=<salida de: echo ~/danser>, OSU_CLIENT_ID, OSU_CLIENT_SECRET
npm ci
npm run build
npm run doctor
npm start           # luego abre http://127.0.0.1:3030/
```

El servicio encuentra solo las bibliotecas de FFmpeg que trae danser (`ffmpeg/lib` en 0.12, `ffmpeg/` en 0.11);
no hace falta configurar `LD_LIBRARY_PATH`.

**Pantalla:** danser 0.12+ renderiza fuera de pantalla (offscreen) en Linux y no necesita display, así que
también funciona en un servidor sin monitor. danser 0.11 abre una ventana oculta y necesita `DISPLAY` o
`WAYLAND_DISPLAY` de una sesión gráfica activa.

**systemd --user:** [`systemd/osu-render.service`](systemd/osu-render.service) es una unidad de ejemplo que
espera el repositorio en `~/osu-render` y danser en `~/danser`. Ajusta las rutas (y la de `node`) y luego:

```sh
mkdir -p ~/.config/systemd/user
cp systemd/osu-render.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now osu-render.service
journalctl --user -u osu-render.service -f
```

Para que siga corriendo después de cerrar sesión, activa lingering: `loginctl enable-linger "$USER"` (sirve con
danser 0.12+; danser 0.11 necesita la sesión de escritorio de todos modos).

## Configuración

La configuración se lee de `.env` en la carpeta del servicio (la raíz del repositorio, o la carpeta descomprimida
del zip portable). Las variables que ya existen en el entorno real tienen prioridad sobre `.env`. Las rutas pueden
ser absolutas o relativas a esa carpeta. Un valor vacío cuenta como no definido. Reinicia el servicio después de
editar.

| Variable | Valor por defecto | Descripción |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Dirección donde escucha. Lee las [notas de seguridad](#notas-de-seguridad) antes de cambiarla. |
| `PORT` | `3030` | Puerto HTTP. |
| `DATA_DIR` | `./data` | Base de datos, replays, videos, mapas, logs y reportes de diagnóstico. |
| `DANSER_DIR` | `./danser` | Carpeta donde extrajiste danser. |
| `DANSER_BIN` | `<DANSER_DIR>/danser-cli` (`.exe` en Windows) | Ejecutable CLI de danser, si está en otro lugar. |
| `DANSER_BASE_SETTINGS` | `<DANSER_DIR>/settings/default.json` | Configuración de danser que se usa como base para los renders (ver abajo). |
| `DANSER_SKINS_DIR` | `<DATA_DIR>/skins` | Carpeta de skins que se pasa a danser. |
| `OSU_SONGS_DIRS` | Windows: `%LOCALAPPDATA%\osu!\Songs` si existe | Carpetas `Songs` de osu!stable que se usan antes de descargar, separadas con `;` (Windows) o `:` (Linux). Ver [Carpeta Songs local de osu!](#carpeta-songs-local-de-osu). |
| `VIDEO_RETENTION_HOURS` | `24` | Horas que se guardan los videos, replays y logs de los renders terminados, de 1 a 720. |
| `PLUGINS_DIR` | `<DATA_DIR>/plugins` | Carpeta de los [plugins](#plugins) instalados. |
| `DANSER_SETTINGS_NAME` | `service` | Nombre del archivo de configuración que escribe el servicio: `<DANSER_DIR>/settings/<name>.json`. Solo letras, dígitos, `-` y `_`. |
| `RENDER_ENCODER` | `auto` | `auto`, `h264_nvenc`, `hevc_nvenc`, `h264_amf`, `hevc_amf`, `h264_qsv`, `hevc_qsv` o `libx264`. Cualquier otro valor detiene el arranque con un error. |
| `OSU_CLIENT_ID` | vacío | Client ID de OAuth de osu!. Obligatorio. |
| `OSU_CLIENT_SECRET` | vacío | Client secret de OAuth de osu!. Obligatorio. |
| `BEATMAP_MIRRORS` | (vacío) | URLs extra de descarga de `.osz`, separadas por comas, que se prueban primero. `{id}` es el ID del beatmapset. Después siempre se prueban los mirrors integrados de `config/defaults.json` (`mirrors.fallback`: catboy.best, beatconnect.io, hinamizawa, osu.direct). Si la copia de un mirror es una versión más vieja del mapa que la del replay (pasa mucho con mapas pending recién actualizados), se prueba el siguiente. |
| `BEATMAP_MIRRORS_ONLY` | (vacío) | `true` = usar solo `BEATMAP_MIRRORS`, sin los mirrors integrados. |
| `MIRROR_PROXY` | (vacío) | Proxy `http://host:puerto` opcional que se usa solo para descargar beatmaps de los mirrors (la API de osu!, la búsqueda de actualizaciones y los webhooks van directo). Sirve cuando tu proveedor tiene una ruta congestionada hacia un mirror. `scripts/mirror-proxy.mjs` es un proxy CONNECT sin dependencias que solo deja pasar una lista de hosts de mirrors en el puerto 443; ejecútalo en una máquina con buena ruta y en una dirección privada (por ejemplo una IP de Tailscale): `MIRROR_PROXY_LISTEN=100.x.y.z:8319 node scripts/mirror-proxy.mjs`. Las conexiones a mirrors también tienen un límite de conexión de 30 s (`mirrors.connectTimeoutMs`) y hasta 3 intentos ante errores de conexión (`mirrors.attempts`). |
| `AUTH_TOKEN` | vacío | Si se define, cada petición a `/api/*` necesita `Authorization: Bearer <token>`. |
| `MAX_QUEUE` | `200` | Máximo de trabajos sin terminar. Un cliente puede tener 100 (`queue.perClient` en `config/defaults.json`). |
| `PARALLEL_RENDERS` | `1` | Cuántos renders corren a la vez (1 a 4). Con dos, cada uno tarda casi el doble; el lote completo solo gana entre un 5 y un 15 % en una Intel Iris Xe. Prueba 2 con una GPU potente. |
| `REPORT_WEBHOOK_URL` | vacío | Webhook de Discord (`https://discord.com/api/webhooks/<id>/<token>`, también `discordapp.com`, `ptb.` y `canary.`) que recibe un reporte de diagnóstico anonimizado después de cada render terminado y desde el botón **Enviar al desarrollador**. Otras URLs se rechazan con un aviso al arrancar. Es un secreto: nunca se escribe en logs ni reportes. Ver [Reportar resultados](#reportar-resultados-para-testers). |

**Configuración base de danser.** El servicio copia `DANSER_BASE_SETTINGS`, sobrescribe lo necesario (carpetas,
60 FPS, codificador, salida) y guarda el resultado en `<DANSER_DIR>/settings/<DANSER_SETTINGS_NAME>.json`. Si el
archivo base no existe, se usan los valores por defecto de danser. Si quieres un archivo base para ajustarlo
(skin, cursor, etc.), ejecuta una vez `danser-cli -noupdatecheck` en la carpeta de danser: crea
`settings/default.json`, muestra `No beatmap specified, closing...` y se cierra.

Los parámetros ajustables que no son secretos están en [`config/defaults.json`](config/defaults.json): el orden
automático de codificadores por plataforma, el tamaño y el tiempo límite de la prueba, los tamaños del
diagnóstico, el enlace para issues, y del webhook de reportes el tiempo límite, el máximo de espera tras un 429, la
separación entre mensajes y el tamaño del final del log (`reportWebhook`), y la búsqueda de actualizaciones
(`update`: activarla o no, repositorio de GitHub, intervalo, límites de tamaño de descarga y hosts de descarga
permitidos), cuánto duran los enlaces firmados de vista previa del video (`preview.ttlSeconds`, 3600 por
defecto), los límites de tamaño de lo que dibuja la página (`scene`), las portadas de los mapas (`covers`: activarlas o no,
direcciones, tiempo límite, tamaño máximo y espera antes de volver a pedirlas), el tamaño máximo de los sonidos de skin que
reproduce la página (`skins.maxSoundBytes`), los [perfiles de velocidad](#perfiles-de-velocidad) (`speedProfiles`) y el vigilante de bloqueos
(`render.stallTimeoutMs`, 120000 por defecto: si danser no imprime nada durante ese tiempo, el render se detiene
con `RENDER_STALLED`). Para cambiarlos, crea `config/local.json` solo con las claves que quieras
sobrescribir; se combina sobre los valores por defecto y git lo ignora. Ejemplo:

```json
{ "encoders": { "autoOrder": { "win32": ["h264_qsv", "libx264"] } } }
```

## Cómo se elige el codificador

danser solo comprueba que el nombre del codificador exista en FFmpeg; si la GPU o el driver no pueden usarlo de
verdad, el render falla a la mitad. Por eso, al arrancar, el servicio **codifica un fotograma negro de 240×144**
con el FFmpeg de danser para cada candidato y se queda con el primero que funciona:

| `RENDER_ENCODER` | Candidatos, en orden |
| --- | --- |
| `auto` en Windows | `h264_nvenc` → `h264_amf` → `h264_qsv` → `libx264` |
| `auto` en Linux | `h264_nvenc` → `h264_qsv` → `h264_amf` → `libx264` |
| un codificador concreto | ese codificador → `libx264` |

Si termina usando `libx264`, los renders siguen funcionando, pero `/health` indica `"status": "degraded"` con
`"reason": "hardware_encoder_unavailable"` (modo auto) o `"encoder_unavailable"` (falló el codificador que
forzaste). Mientras esté degradado, la comprobación se repite de vez en cuando (en peticiones a `/health` y en
renders nuevos), así que una GPU que esté disponible más tarde se detecta sin reiniciar.

## API HTTP

Si `AUTH_TOKEN` está definido, agrega `-H "Authorization: Bearer $AUTH_TOKEN"` a cada llamada a `/api/*`.

| Método y ruta | Descripción |
| --- | --- |
| `POST /api/renders` | Subida multipart: `replay` (el `.osr`, máx. 5 MiB) y `options` opcional (texto JSON). Devuelve `{ "id", "status" }`. |
| `POST /api/battles` | Subida multipart: `replay` y `rival`, cada uno un `.osr` o el id de uno de tus renders, y `options` opcional (texto JSON; `battleView` es `split` o `shared`). Devuelve `{ "id", "status" }`. Errores `BATTLE_SAME_REPLAY`, `BATTLE_OTHER_MAP` y `BATTLE_OTHER_SPEED` (400). |
| `GET /api/renders/:id` | `own` (si el render es tuyo: solo entonces puedes cancelarlo o cambiarlo), estado del trabajo, progreso, posición en la cola, `player`, `playedAt`, en un duelo `rival` (`player`, `mods`), mapa (`id`, `beatmapsetId`, `checksum`, `title`, `artist`, `version`), formato de salida, `startedAt`, `renderMs` y error. Durante el render, `speed` (un número como `1.42`) y `eta` (texto tal como lo imprime danser); al terminar, `avgSpeed` (velocidad media del render, por ejemplo `1.82`) y `previewUrl` (un enlace firmado al video, ver abajo). |
| `GET /api/renders/:id/video` | El MP4 terminado, con el nombre `Artist - Title [Version].mp4`. Soporta HTTP `Range`. También acepta el `previewUrl` firmado (`?exp=<segundos unix>&sig=<hex>`) en lugar del header Bearer, para que un elemento `<video>` pueda reproducirlo. Los enlaces firmados caducan tras `preview.ttlSeconds` (1 hora por defecto) y dejan de funcionar cuando el servicio se reinicia (la clave es aleatoria en cada arranque); un enlace inválido o caducado devuelve `UNAUTHORIZED` (403). |
| `DELETE /api/renders/:id` | Cancela un trabajo tuyo. |
| `PATCH /api/renders/:id` | JSON `{ "options": { … } }`: otros ajustes para tu propio render mientras espera; los que no envías se quedan como están. Error `RENDER_ACTIVE` (409) si ya empezó. |
| `POST /api/renders/:id/again` | Renderiza otra vez el mismo replay como trabajo nuevo: `{ "id", "status" }`. El JSON `{ "options": { … } }` es opcional; sin él se usan los ajustes anteriores. Un trabajo fallido o cancelado deja su sitio en la lista al nuevo. Error `REPLAY_GONE` (410) si el replay se borró. |
| `PATCH /api/queue` | JSON `{ "options": { … } }`: los mismos ajustes para todos tus renders en espera. Los que no envías se quedan como están. Devuelve `{ "changed" }`. |
| `DELETE /api/queue` | Cancela todos tus renders en espera. Devuelve `{ "cancelled" }`. |
| `PUT /api/queue` | JSON `{ "order": ["<id>", …] }`: el orden de tus propios renders en espera. |
| `GET /api/renders/:id/scene` | Los datos con los que la página dibuja un render: objetos, colores de combo y si hay fondo, `play` (puntuación, precisión, combo máximo y cursor del replay, o `null` si el replay ya no está) y `timeline` (dónde empieza el video en la canción). Error `SCENE_UNAVAILABLE` (404) si el servidor ya no tiene el mapa. |
| `GET /api/renders/:id/background` | La imagen de fondo de ese mapa, o `SCENE_UNAVAILABLE` (404). |
| `GET /api/renders/:id/thumb` | Lo que una lista muestra de ese mapa: su fondo, o su portada en osu!, o `NOT_FOUND` (404). |
| `GET /api/renders/:id/cover/:size` | La portada del beatmapset en osu!, guardada en el servidor tras la primera petición. `:size` es `band` (ancha) o `page` (grande). `NOT_FOUND` (404) si no hay o si `covers.enabled` está desactivado. |
| `GET /api/renders?limit=N` | Tus renders (solo de la misma dirección de cliente, primero los que no han terminado, 20 por defecto, máximo 200): `{ "renders": [{ "id", "status", "fileName", "createdAt", "completedAt", "expiresAt", "beatmap": { "id", "beatmapsetId", "title", "artist", "version" }, "player", "mods", "resolution", "encoder", "renderMs", "avgSpeed", "speed", "eta", "estimateMs", "options", "queuePosition", "videoAvailable", "filesDeleted", "error", "previewUrl", "videoBytes" }] }`. `fileName` es el nombre del replay subido. `estimateMs` es lo que tardará el render según los anteriores con la misma resolución y velocidad, o según el que está en curso, o `null`. |
| `DELETE /api/renders/:id/files` | Borra ya el video, el replay y el log de tu propio render terminado; la entrada se queda en la lista. Error `RENDER_ACTIVE` (409) si todavía está en curso. Un video borrado devuelve `RENDER_EXPIRED` (410). |
| `GET /api/skins` | Skins instalados: `{ "skins": [{ "name" }] }`, con el `default` integrado primero. |
| `GET /api/skins/:name` | Cómo se ve un skin instalado: `{ "colors", "sliderBorder", "sliderTrack", "overlap", "comboOverlap", "elements", "sounds" }`; `elements` da cada imagen que trae el skin y su densidad (1, o 2 para `@2x`), y `sounds` los sonidos que trae. |
| `GET /api/skins/:name/:element` | Una de esas imágenes, por ejemplo `hitcircle`. |
| `GET /api/skins/:name/sounds/:sound` | Uno de esos sonidos: `hit`, `finish` o `break`. |
| `POST /api/skins` | Subida multipart: `skin` (un `.osk`). Lo instala y devuelve `{ "name" }`, o el error `SKIN_INVALID` (422) / `SKIN_TOO_LARGE` (413). |
| `GET /api/diagnostics` | Reporte de diagnóstico (el mismo JSON que `npm run doctor`). |
| `GET /api/update` | Estado de actualización: `{ "current", "latest", "available", "portable", "enabled", "notesUrl", "notes", "checkedAt" }`, más `error` si falló la última consulta a GitHub. `notes` son hasta 12 líneas de texto de las secciones New, Fixes y Speed de las notas de la última release. Consulta GitHub como mucho cada `update.checkIntervalMs`. |
| `POST /api/update/apply` | Solo el zip portable iniciado con `start.bat`: descarga, verifica y prepara la versión más nueva, responde `{ "applying": true, "version" }` y luego reinicia con `start.bat` para instalarla. Errores: `UPDATE_NOT_PORTABLE` (409), `UPDATE_BUSY` (409, hay un render sin terminar o ya se está actualizando), `UPDATE_FAILED` (502, no se cambió nada). |
| `POST /api/diagnostics/send` | Envía el reporte de diagnóstico a `REPORT_WEBHOOK_URL`. Devuelve `{ "sent": true }`, o el error `REPORT_WEBHOOK_DISABLED` (409, no configurado) / `REPORT_SEND_FAILED` (502). |
| `GET /health` | Estado del servicio (sin autenticación): `status`, `renderer`, `display`, `encoder`, `encoderKind`, `platform`, `queue`, `freeDiskBytes`, `reason`, `reportWebhook`, `bloomOffProfiles` (perfiles de velocidad que desactivan el bloom), `parallelRenders`. |

```sh
curl -F replay=@my-play.osr -F 'options={"resolution":"720p","skipIntro":true}' http://127.0.0.1:3030/api/renders
curl http://127.0.0.1:3030/api/renders/<id>
curl -o my-play.mp4 http://127.0.0.1:3030/api/renders/<id>/video
```

Estados del trabajo: `uploaded` → `resolving` → `downloading` → `queued` → `rendering` → `finalizing` →
`completed`, o `failed` / `cancelled`. Límites: solo replays de osu!standard, mapas de hasta 15 minutos,
30 minutos por render, 120 subidas por minuto y 100 trabajos sin terminar por cliente (`queue` en `config/defaults.json`).

## Notas de seguridad

- Por defecto el servicio escucha en `127.0.0.1`, así que solo los programas de tu propio equipo pueden conectarse. Sin
  token, solo acepta subidas, borrados y otras acciones desde su propia página y desde programas, no desde otros sitios web.
  Además solo responde a `localhost`, direcciones IP y nombres locales (`mi-pc`, `mi-pc.local`); para abrirlo con un nombre
  de dominio hace falta `AUTH_TOKEN`.
- **Define `AUTH_TOKEN` antes de exponerlo** (`HOST=0.0.0.0`, reenvío de puertos o un reverse proxy). El token
  protege `/api/*`; la página web tiene un campo para ingresarlo. Usa HTTPS (con un reverse proxy) si el token
  pasa por una red en la que no confías. Los enlaces `previewUrl` firmados y de corta duración son la única forma
  de acceder a una ruta `/api` sin el token.
- Se confía en todos los que tienen el token. La lista de renders y los límites van por dirección de cliente. Con un reverse
  proxy en el mismo equipo, esa es la dirección que el proxy agrega a `X-Forwarded-For`; quienes entran por un
  proxy en otro equipo cuentan como un solo cliente.
- La página se sirve con una Content-Security-Policy estricta: scripts, estilos y peticiones solo del mismo origen,
  sin scripts ni estilos en línea, y no se puede incrustar en otras páginas (`frame-ancestors 'none'`).
- El navegador no puede pasar argumentos arbitrarios a danser o FFmpeg ni rutas de archivos. Las opciones de
  render se validan contra una lista permitida y se convierten en un conjunto fijo de parámetros y parches de
  configuración de danser.
- Los `.osz` descargados se extraen con precaución: límites de cantidad de entradas y tamaño total, sin rutas
  absolutas, `..`, symlinks u otros archivos especiales, sin nombres reservados de Windows (`CON`, `NUL`,
  `COM1`…) ni duplicados que solo difieren en mayúsculas, y el `.osu` debe coincidir con el MD5 del mapa del
  replay.
- El secret de OAuth, `AUTH_TOKEN` y `REPORT_WEBHOOK_URL` se quedan en `.env` (ignorado por git) y nunca se envían
  al navegador ni aparecen en los reportes de diagnóstico ni en los logs. Los reportes solo van a Discord si
  defines `REPORT_WEBHOOK_URL`, y solo a `discord.com` / `discordapp.com`.

## Solución de problemas

**`/health` aparece como degraded.** El campo `reason` (que también se muestra arriba en la
página) indica por qué:

| Motivo | Significado / qué hacer |
| --- | --- |
| `renderer_unavailable` | No se encontró danser-cli. Revisa `DANSER_DIR` / `DANSER_BIN`; en Linux ejecuta `chmod +x`. Con el zip, comprueba que exista `danser\danser-cli.exe` (Defender pudo ponerlo en cuarentena). |
| `display_unavailable` | Linux con danser 0.11 y sin `DISPLAY` / `WAYLAND_DISPLAY`. Inícialo desde tu sesión de escritorio o usa danser 0.12+. |
| `hardware_encoder_unavailable` | Ningún codificador de GPU pasó la prueba; se renderiza con la CPU (más lento). Ver abajo. |
| `encoder_unavailable` | Falló el codificador definido en `RENDER_ENCODER` (se usa x264 si funciona), o no funciona ningún codificador. |
| `storage_low` | Quedan menos de 8 GiB libres en `DATA_DIR`. |

**Un codificador de GPU falla la prueba.** Ejecuta `doctor.bat` / `npm run doctor` y mira `encoderProbes[].error`
en el reporte:

- NVIDIA: `Driver does not support the required nvenc API version` o `No capable devices found` significa que el
  driver es demasiado viejo o que la GPU NVIDIA no está activa (laptops: conecta el cargador y revisa que la GPU no
  esté desactivada). Actualiza el driver.
- AMD: errores de `amfrt64.dll` o de AMF significan que falta el driver Adrenalin o está desactualizado.
- Intel: los errores de sesión QSV / MFX suelen indicar que la iGPU está desactivada en la BIOS/UEFI o que el
  driver está desactualizado. En Linux instala `intel-media-driver` y `vpl-gpu-rt`.

**Laptop con dos GPUs (NVIDIA Optimus / gráficos conmutables de AMD).** El OpenGL de danser puede ejecutarse en
la GPU integrada. Abre **Configuración → Sistema → Pantalla → Gráficos** en Windows, agrega `danser-cli.exe` (en
el zip, dentro de la carpeta `danser`), elige **Opciones → Alto rendimiento** y guarda. La configuración por
programa del Panel de control de NVIDIA también sirve.

**Revisa qué usó danser realmente.** danser escribe `danser.log` en su propia carpeta en cada ejecución. Incluye
la `danser-go version`, el fabricante/renderizador/versión de OpenGL que se usó de verdad (así ves qué GPU dibujó
los fotogramas) y la ruta y los argumentos de FFmpeg. Los logs de cada render se guardan en `data/logs/`.

**`RENDER_TIMEOUT`.** Un render tardó más de 30 minutos y se detuvo. Suele pasar con el respaldo por CPU en un
equipo lento; prueba 720p, arregla el codificador de GPU o revisa el log del render en `data/logs/`.

**`RENDER_STALLED`.** danser no imprimió nada (ni progreso ni otra salida) durante 2 minutos, así que el render se
detuvo. Una opción de codificador incorrecta puede dejar a danser colgado así. Revisa el log del render en
`data/logs/`, prueba otro perfil de velocidad y envía un reporte. Si danser solo necesita más tiempo para cargar
un mapa o storyboard enorme, sube `render.stallTimeoutMs` en `config/local.json`.

**`start.bat` o `doctor.bat` dice "osu-render files are missing".** El zip se abrió desde la vista de zip del
Explorador o no se extrajo completo. Haz clic derecho en el zip → **Extraer todo** y ejecuta el `.bat` desde la
carpeta extraída.

**`start.bat` dice que el puerto ya está en uso.** Lo más probable es que osu-render ya esté abierto en otra ventana,
así que abre la página y termina. Si la página muestra otra cosa, define otro `PORT` en `.env`.

**`start.bat` dice "osu-render stopped with an error".** Lee el texto que aparece arriba de esa línea, luego
ejecuta `doctor.bat` y envía el reporte. No lo descomprimas en `C:\Program Files` (la carpeta debe permitir
escritura).

**SmartScreen / Defender de Windows bloquea danser.** Los ejecutables de danser no están firmados. Descarga danser
solo desde sus [releases de GitHub](https://github.com/Wieku/danser-go/releases) (o usa el zip de las releases de
este proyecto). Antes de extraer, puedes hacer clic derecho en el zip → **Propiedades** → marcar **Desbloquear**.
Si aun así aparece SmartScreen, elige **Más información → Ejecutar de todas formas**. Si Defender pone un archivo
en cuarentena, restáuralo y agrega una exclusión para la carpeta de danser.

**PowerShell dice que "la ejecución de scripts está deshabilitada en este sistema" al usar `npm`.** Ejecuta
`npm.cmd` en lugar de `npm`, o permite scripts locales una vez: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

**`npm ci` intenta compilar `better-sqlite3`.** Usa Node.js 22 o 24 de 64 bits (hay binarios precompilados para
esas versiones); otras versiones necesitan Visual Studio Build Tools.

**Puerto en uso (`EADDRINUSE`).** Otro programa (o una segunda copia del servicio) usa el puerto 3030. Define otro
`PORT` en `.env` o busca el proceso: `Get-NetTCPConnection -LocalPort 3030` (Windows) /
`ss -ltnp 'sport = :3030'` (Linux).

**En Windows los renders fallan solo cuando se inicia en segundo plano.** El servicio tiene que correr en tu sesión
de escritorio, ver "¿Puedo ejecutarlo como servicio de Windows?" en [Preguntas frecuentes](#preguntas-frecuentes).

## Desarrollo

```sh
npm ci
npm run dev     # ejecuta el TypeScript directamente con tsx
npm test        # compila y luego ejecuta las pruebas de node:test
```

La CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) ejecuta las pruebas en Ubuntu y Windows (Node 24,
y Node 22 en Ubuntu) y un job de humo que descarga danser 0.12.1 en ambos sistemas y comprueba que
`npm run doctor` encuentre danser y FFmpeg y que la prueba de x264 pase. Los runners de CI no tienen GPU, así que
los codificadores por hardware solo se prueban cuando alguien ejecuta el doctor en un equipo real.

Las releases son automáticas: **sube la versión en `package.json`, haz push a main y la release se publica
sola.** (`npm version 0.5.0 --no-git-tag-version` actualiza `package.json` y `package-lock.json` a la vez.) En cada
push a main, `.github/workflows/release.yml` comprueba si existe el tag `v<versión>`. Si no existe, arma el zip
portable para Windows a partir de los archivos de `packaging/` en un runner de Windows, hace una prueba de humo con la
copia descomprimida (incluida una actualización desde la app conservando y reemplazando danser, una restauración tras
un fallo y el reinicio de `start.bat` con el código de salida 75), y luego crea el tag y la release de GitHub con el
zip y su checksum SHA-256. Los push que no cambian la versión no publican nada. Hacer push de un tag `v*` a mano
también funciona; la release se crea una sola vez.

Las notas de la release se generan a partir de los mensajes de commit, así que **usa conventional commits**. La
release lista los commits desde el tag anterior (`scripts/release-changelog.mjs`, sin merges): `feat:` va en *New*,
`fix:` en *Fixes* y `perf:` en *Speed*; `docs:`, `chore:`, `test:`, `refactor:` y cualquier otro tipo se omiten. El
scope pasa al final: `feat(ui): add x` queda como "Add x (ui)". Estas tres secciones son también lo que el aviso de
actualización de la app muestra en *Novedades*. Para ver las notas antes: `node scripts/release-changelog.mjs v0.5.3 HEAD`.

## Licencia y créditos

[MIT](LICENSE) © 2026 956zs.

- El renderizado lo hace [danser-go](https://github.com/Wieku/danser-go), de Wieku (GPL-3.0). No forma parte de
  este repositorio; el zip portable para Windows incluye una copia sin modificar.
- El zip portable también incluye [Node.js](https://nodejs.org/). Ver `THIRD_PARTY_NOTICES.txt` dentro del zip.
- La página usa [Mona Sans](https://github.com/github/mona-sans) de GitHub (SIL Open Font License, ver
  `public/mona-sans-OFL.txt`).
- osu! es una marca comercial de ppy Pty Ltd. Este proyecto no está afiliado ni respaldado por ppy.
