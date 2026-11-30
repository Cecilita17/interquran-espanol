# Escucha inmersiva

Pantalla independiente (`/escucha.html`) para aprender el árabe coránico escuchando: una aleya por pantalla,
con la traducción natural arriba, las palabras árabes (RTL) con transliteración y significado debajo, y una
barra flotante de reproducción. **No sustituye ni modifica el lector interlineal** (`index.html`): sólo se
añadieron dos enlaces de entrada (portada y cabecera del lector) y un `<script>` final con un `onclick`.

## Arquitectura

| Archivo | Papel |
|---|---|
| `escucha.html`, `escucha/escucha.css` | Estructura y estilos (glassmorphism, móvil primero, PWA). |
| `escucha/app.js` | Interfaz: preferencias, hojas de configuración, resaltado, Media Session, progreso. |
| `escucha/motor.js` | **Máquina de estados** (`inactivo → cargando → reproduciendo ⇄ pausado → terminado/error`) y construcción del plan de pasos por aleya. Sin DOM: se prueba con un controlador simulado. |
| `escucha/audio.js` | Controlador de audio: **un `Audio` principal** (se «desbloquea» dentro del toque del usuario, como exigen los móviles) y un segundo reproductor sólo para la superposición de «recitación con mis palabras» (`superponer`); clips con marcas reales, voz de la traducción y voz del dispositivo. Cada operación se resuelve con `ok / cancelado / error / bloqueado / omitido`. |
| `escucha/segmentos.js` | Validación estricta de las marcas de tiempo de Quran.com y cálculo de la palabra activa. Nunca inventa tiempos. |
| `escucha/datos.js` | Carga de datos reutilizando las fuentes existentes. |
| `escucha/fondos.js` | Fondos SVG de temática islámica + imagen propia (IndexedDB, sólo en el dispositivo). |
| `data/suras.json` | Índice (carpeta, nombre, significado, nº de aleyas) generado por `tools/generar-indice-suras.mjs`. |

### Fuentes de datos (nada se duplica)

Carga **bajo demanda** (importa en suras largas como Al-Baqara): para abrir una aleya sólo se pide el bloque de glosas que la contiene, la página de 50 aleyas de la recitación que la contiene y esa aleya traducida; lo siguiente (bloque/página contiguos y la sura traducida completa) se adelanta en segundo plano.


* Palabras (árabe con tashkīl, transliteración, significado): `data/<sura>/` — las mismas glosas del lector (estado *propuesta*).
* Traducción natural: Al Quran Cloud `es.cortes` / `es.garcia`, igual que el lector.
* Audio y marcas por palabra: Quran.com, recitaciones 7 (Mishary Rashid Alafasy) y 10 (Saud Al-Shuraim), como el lector.
* Voz de la traducción: `/api/tts` (voces neuronales); si falla, voz del dispositivo.
* Significado de cada palabra: `/api/tts-glosa?s&a&w&v` — la misma voz neuronal española de la traducción, con el texto tomado por el servidor del glosario publicado (origen fijo). Se precarga igual que el resto y, al ser audio normal, también suena con la pantalla apagada. Si se elige «Voz del dispositivo» (o falla), se usa `speechSynthesis`.
* Voz árabe de cada palabra: `/api/tts-ar?s&a&w&v` — el servidor obtiene la palabra (`text_imlaei`) de Quran.com por sura/aleya/posición y sólo admite las dos voces árabes de la lista, así que no es un TTS de texto libre. Si falla, voz árabe del dispositivo.
* Significado de cada palabra: voz del dispositivo (el servidor sólo sintetiza traducciones de aleyas completas; no se abrió un TTS de texto libre).

### Modos

1. **Traducción + recitación**: traducción hablada → recitación completa.
2. **Palabra por palabra**: para cada palabra, primero su significado en español (voz) y después la palabra en árabe con **voz neuronal de Microsoft** (`/api/tts-ar`). En Configuración se puede cambiar a «fragmento de la recitación» (clip real con marcas de tiempo; ver más abajo).
3. **Combinada** (con la opción «sólo las palabras guardadas», el bloque palabra por palabra reproduce únicamente las palabras guardadas en amarillo de esa aleya; sin ninguna, pasa directo a la recitación): traducción completa → palabra por palabra (significado, luego árabe) → recitación completa.
4. **Recitación con mis palabras**: traducción y luego la recitación auténtica, que avanza con normalidad hasta el **inicio** de cada palabra guardada (amarillo). Ahí la palabra —fragmento real de la grabación, con sus marcas de tiempo— suena **a volumen normal (es la recitación), a la vez que su significado en español de fondo, a volumen reducido (45 %)**; cuando terminan ambos (si uno dura más, se espera al otro) la recitación **sigue con lo que viene después de la palabra**: la palabra no se repite ni hay pausas añadidas. **Sin cortes:** el audio principal no se detiene al llegar a la palabra ni al salir de ella (no hay pausa, fundido ni reinicio): la superposición lo recoge sonando; si al acabar la palabra el significado ya terminó —o le quedan ≤ 350 ms (`TOLERANCIA_COLA_SIGNIFICADO_MS`), que acaban de fondo bajo la recitación— la recitación sigue sin parar; sólo si el significado dura bastante más se pausa y se espera a que termine (y entonces el reinicio del audio puede notarse). El segundo reproductor se deja armado y colocado en el inicio de la voz para que arranque a la vez que la palabra. Ej.: con «al-ʿālamīn» guardada, recita «al-ḥamdu lillāhi rabbi», superpone «al-ʿālamīn» (recitada, a volumen normal) y «los mundos» (de fondo), y la recitación continúa. Las palabras guardadas **seguidas** forman un grupo (una sola superposición, con sus significados uno tras otro). Sin palabras guardadas, o sin segmentación fiable en esa aleya, se recita completa y se avisa. Si se marca o desmarca una palabra con la escucha en pausa, el plan se rehace **sin reiniciar la aleya** (`motor.replanificar`): la recitación sigue desde el mismo instante y el panel no se repinta; si está sonando, lo nuevo vale desde la siguiente pasada.
5. **Sólo recitación** con resaltado sincronizado.

«Repeticiones por palabra» repite el par (significado + árabe). «Repeticiones por aleya» repite la recitación
completa (en el modo 2, el recorrido palabra por palabra). **Cada modo guarda su propio ritmo** (repeticiones, pausas y velocidades en `prefs.ritmo[modo]`): ajustar uno no cambia los demás. Por defecto, los modos clásicos (traducción + recitación, sólo recitación) usan 0,7 s entre audios y los de palabra por palabra 0,15 s. Las pausas son configurables por separado: entre bloques (traducción → palabras → recitación; 0,15 s por defecto) y entre palabras del palabra por palabra (0,15 s). El significado hablado y la palabra árabe tienen su propia velocidad (1,2× por defecto) sin afectar a la recitación. Los mp3 de voz traen silencio propio al principio y al final: al precargarlos se **mide** ese silencio (decodificación sin contexto de audio vivo) y se reproducen **recortados** (con un margen de 30 ms al inicio y 90 ms al final), sin tocar jamás la recitación auténtica. Las voces de la traducción, del significado y de cada palabra se **precargan** (los próximos 8 audios) para que el ritmo no dependa de la red.

## Sincronización: reglas

* El resaltado y los clips se calculan **sólo** con los segmentos `[palabraDesde, palabraHasta, msInicio, msFin]` de
  Quran.com del **mismo recitador y aleya** cuyo audio se reproduce.
* Una aleya es «fiable» para palabra por palabra sólo si hay exactamente un segmento por palabra, en orden, sin
  solapes ni tiempos inválidos (`segmentos.js`). Si no, se **desactiva palabra por palabra en esa aleya** y se informa; se
  reproduce la recitación completa auténtica (con resaltado por rangos si las marcas cubren todo en orden).
* Cada palabra suelta (o cada corte de la recitación en una palabra guardada) termina en su **fin real** marcado por Quran.com. Sólo se añade una
  cola de hasta `COLA_MS` (250 ms) cuando hay una pausa de verdad detrás —y nunca en los 60 ms previos a la palabra siguiente— o si es la última
  de la aleya: entre palabras recitadas seguidas el sonido de la siguiente empieza un poco antes de su marca y se colaría. Además, todo corte en mitad del
  audio lleva un **fundido de salida de 70 ms** para atenuar cualquier resto.
* La **recitación completa** de la aleya sólo se oye en grabaciones auténticas; nunca TTS. Por pedido expreso, la palabra árabe suelta del palabra por palabra usa por defecto una voz neuronal árabe (`ar-SA-HamedNeural` / `ar-SA-ZariyahNeural`): es una pronunciación didáctica del árabe estándar, **no sigue el tajwīd**, y por eso sólo se usa para palabras aisladas. Con esa voz el palabra por palabra funciona en todas las aleyas (no depende de marcas de tiempo).

Cobertura medida con `node tools/verificar-segmentos.mjs` (noviembre de 2026): Alafasy 6.187/6.236 aleyas fiables
(99,2 %); Shuraym 6.180/6.236 (99,1 %). El resto cae en el comportamiento descrito arriba.

## Preferencias y progreso

`localStorage`: `qescucha-prefs` y `qescucha-progreso` (aleyas escuchadas por sura). Lo que esta pantalla comparte a propósito con el lector
tradicional, **en los mismos claves y formatos**, para que ambos modos se vean entre sí:

* **Última aleya usada:** `qpositions` (`{sura: índice base 0}`) y `qposition` (`{chapter, i}`). Se escriben cada vez que se muestra una aleya; al
  abrir una sura desde el selector, o la pantalla sin parámetros, se retoma donde se quedó en cualquiera de los dos modos.
* **Leídas:** una aleya escuchada hasta el final (terminó su plan) se añade a `qread` (`{sura: [índices base 0]}`).
* **Palabras guardadas:** tocar una palabra la guarda (en amarillo) en `qwords`, igual que el lector.

Fuera de eso no escribe nada del lector (sólo lee `qvoice` y `qtrans` como valores iniciales). El fondo propio va a IndexedDB (`qescucha`).

## Segundo plano y Android

* La superposición baja el volumen del significado con `HTMLMediaElement.volume`; **iOS/Safari no permite cambiarlo** (siempre 1), por lo que allí el significado suena al volumen normal.

* Se usa Media Session (metadatos, `play`, `pause`, `previoustrack`, `nexttrack`, `seekbackward/forward` → aleya anterior/siguiente, `stop`)
  y un único `Audio`, que es lo que permite a Chrome mantener la sesión con la pantalla apagada.
* **Limitación:** `speechSynthesis` (significado de cada palabra) suele no sonar con la página oculta o la pantalla bloqueada
  en Android. Por eso, con la página oculta se omiten esos pasos (y hay un vigilante de 2,5 s que evita bloqueos). La
  traducción (mp3), los clips y la recitación sí son audio normal.
* Los navegadores exigen un gesto del usuario para iniciar el audio: si lo bloquean, el motor pasa a «pausado» y avisa.
* **No verificado en un dispositivo Android real** (ver abajo): conviene probarlo con la pantalla apagada y con otra app en primer plano.

## Pruebas

```
node --test tools/probar-tts-glosa.mjs # /api/tts-glosa (incluye lectura del glosario real)
node --test tools/probar-tts-ar.mjs     # /api/tts-ar (parámetros, voces permitidas, el texto lo fija el servidor)
node --test tools/probar-motor.mjs      # máquina de estados, plan por modo, validación de marcas (sin red ni navegador)
node tools/probar-escucha.mjs           # Chromium: RTL, sincronía contra el reloj del audio, repeticiones, pausas, persistencia,
                                        # Media Session, aislamiento del lector, pantallas pequeñas (red simulada)
node tools/probar-lector.mjs            # lector tradicional (regresión)
NODE_USE_ENV_PROXY=1 node tools/verificar-segmentos.mjs   # fiabilidad de las marcas reales (requiere api.quran.com)
```
