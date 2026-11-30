// Controlador de audio de «Escucha inmersiva»: un <audio> PRINCIPAL (grabaciones auténticas del
// recitador y voz neuronal de la traducción) más voz del dispositivo para el significado de cada
// palabra. Un único elemento principal garantiza que nada se solape y mantiene viva la sesión multimedia
// en segundo plano. Única excepción: `superponer`, que a propósito hace sonar a la vez la palabra de la
// recitación (volumen normal, en el principal) y su significado (en un segundo <audio>, de fondo a volumen bajo). Cada operación devuelve una promesa que se resuelve con
// 'ok' | 'cancelado' | 'error' | 'bloqueado' (autoplay denegado) | 'omitido'.

// 0,1 s de silencio (WAV mono 8 kHz) para desbloquear el audio dentro de un gesto.
const SILENCIO = (() => { const n = 4410, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer), t = (o, x) => { for (let i = 0; i < x.length; i++) b[o + i] = x.charCodeAt(i); };
  t(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, n * 2, true);
  let s = ''; b.forEach(x => { s += String.fromCharCode(x); }); return 'data:audio/wav;base64,' + btoa(s); })();
const dentroDe = (v, a, b) => Math.min(b, Math.max(a, v));

export function crearControlador({ elemento = new Audio(), sintesis = globalThis.speechSynthesis, lang = 'es-ES', ms = { set: (f, t) => setTimeout(f, t), clear: id => clearTimeout(id) } } = {}) {
  const el = elemento;
  el.preload = 'auto';
  let actual = null; // operación en curso: { resolver, tipo, reanudar(), pausar(), limpiar() }
  let velocidad = 1;

  const terminar = (op, r) => { if (!op || op.hecho) return; op.hecho = true; op.limpiar?.(); if (actual === op) actual = null; op.resolver(r); };

  function cargar(url) {
    return new Promise((ok, fallo) => {
      if (el.getAttribute('data-url') === url && el.readyState >= 1) return ok();
      const fin = () => { ms.clear(limite); el.removeEventListener('loadedmetadata', bien); el.removeEventListener('error', mal); };
      const bien = () => { fin(); ok(); }, mal = () => { fin(); fallo(new Error('audio')); };
      const limite = ms.set(mal, 12000); // sin metadatos en 12 s: se prueba la URL alternativa o se informa el error
      el.addEventListener('loadedmetadata', bien); el.addEventListener('error', mal);
      el.setAttribute('data-url', url); el.src = url; el.load();
    });
  }
  function posicionar(seg) {
    return new Promise(ok => {
      if (Math.abs(el.currentTime - seg) < 0.02) return ok();
      const alt = () => { el.removeEventListener('seeked', alt); ok(); };
      el.addEventListener('seeked', alt); el.currentTime = seg;
    });
  }

  // Reproduce [desdeMs, hastaMs) de una grabación. hastaMs null = hasta el final. Prueba las URL
  // alternativas del MISMO recitador si la primera falla.
  function reproducirClip({ url, urlsAlt = [], desdeMs = 0, hastaMs = null, velocidad: v, alTiempo = null, origen = null, rapido = false, fundidoMs = 0, sinPausa = false }) {
    detener();
    if (origen) el.setAttribute('data-origen', origen); else el.removeAttribute('data-origen'); // URL «lógica» (la real puede ser un blob)
    if (v) velocidad = v;
    return new Promise(resolver => {
      const op = { resolver, tipo: 'clip', hecho: false, pausado: false, temporizador: null, raf: 0 };
      actual = op;
      const urls = [url, ...urlsAlt].filter(Boolean);
      const fin = Number.isFinite(hastaMs) ? hastaMs / 1000 : null;
      const fundido = fin != null && !sinPausa ? Math.min(fundidoMs, Math.max(0, (hastaMs - desdeMs) / 3)) : 0; // en clips muy cortos el fundido no puede ocupar casi todo el clip
      const vigila = () => {
        if (op.hecho || op.pausado) return;
        if (alTiempo) alTiempo(el.currentTime * 1000);
        if (fin != null) {
          const falta = fin - el.currentTime, restante = falta * 1000 / velocidad;
          if (falta <= 0.005) { if (!sinPausa) el.pause(); if (alTiempo) alTiempo(fin * 1000); return terminar(op, 'ok'); }   // sinPausa: el audio sigue sonando hacia el paso siguiente (sin corte)
          // Fundido de salida en el corte: atenúa cualquier resto de la palabra siguiente que quede justo antes del final marcado.
          if (fundido && restante < fundido) { try { el.volume = Math.max(0, Math.min(1, restante / fundido)); } catch (e) {} }
          op.temporizador = ms.set(vigila, fundido && restante < fundido + 20 ? 12 : dentroDe(restante - (fundido ? fundido + 4 : 8), 4, 250));
        }
      };
      const bucleVisual = () => { if (op.hecho || op.pausado || !alTiempo) return; alTiempo(el.currentTime * 1000); op.raf = requestAnimationFrame(bucleVisual); };
      op.arrancarVigilancia = () => { op.pausado = false; op.iniciado = true; vigila(); if (alTiempo && typeof requestAnimationFrame === 'function') op.raf = requestAnimationFrame(bucleVisual); };
      try { el.volume = 1; } catch (e) {}
      op.limpiar = () => { try { el.volume = 1; } catch (e) {} ms.clear(op.temporizador); if (op.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(op.raf); el.removeEventListener('ended', alFinal); el.removeEventListener('error', alError); };
      const alFinal = () => { if (alTiempo) alTiempo(el.duration * 1000); terminar(op, 'ok'); };
      // Los fallos de carga los gestiona intentar() (con URL alternativas); aquí sólo los de mitad de reproducción.
      const alError = () => { if (op.iniciado && !op.hecho) terminar(op, 'error'); };
      op.pausar = () => { op.pausado = true; ms.clear(op.temporizador); el.pause(); };
      op.reanudar = () => {
        if (op.diferido) { const f = op.diferido; op.diferido = null; op.pausado = false; return f(); }
        el.playbackRate = velocidad; op.pausado = false;
        el.play().then(() => op.arrancarVigilancia()).catch(e => terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'));
      };
      el.addEventListener('ended', alFinal); el.addEventListener('error', alError);
      async function intentar(i) {
        if (op.hecho) return;
        if (i >= urls.length) return terminar(op, 'error');
        try {
          if (rapido) {
            // Voz ya descargada en memoria (blob): se fija fuente y posición inicial sin esperar a los eventos de carga y
            // búsqueda (ahorra ~100 ms por audio). Si el navegador ignorase la posición, se corrige tras empezar.
            if (el.getAttribute('data-url') !== urls[i]) { el.setAttribute('data-url', urls[i]); el.src = urls[i]; }
            el.playbackRate = velocidad; el.defaultPlaybackRate = velocidad;
            try { el.currentTime = desdeMs / 1000; } catch (e) { /* se corrige abajo */ }
          } else {
            await cargar(urls[i]); if (op.hecho) return;
            el.playbackRate = velocidad; el.defaultPlaybackRate = velocidad;
            // El audio ya está sonando justo donde toca (el paso anterior no lo detuvo): se continúa SIN buscar ni reiniciar → sin corte.
            if (!el.paused && !op.pausado && Math.abs(el.currentTime - desdeMs / 1000) < 0.4) { op.arrancarVigilancia(); return; }
            await posicionar(desdeMs / 1000); if (op.hecho) return;
          }
          if (op.pausado) { op.diferido = () => intentar(i); return; } // pausa durante la carga: arranca al reanudar
          await el.play(); if (op.hecho) return;
          if (rapido && Math.abs(el.currentTime - desdeMs / 1000) > 0.15) el.currentTime = desdeMs / 1000;
          op.arrancarVigilancia();
        } catch (e) {
          if (op.hecho) return;
          if (e?.name === 'NotAllowedError') return terminar(op, 'bloqueado');
          if (e?.name === 'AbortError') { if (op.pausado) op.diferido = () => intentar(i); return; }
          intentar(i + 1);
        }
      }
      intentar(0);
    });
  }

  // Voz de la traducción: mp3 del servidor (voz neuronal) y, si falla, voz del dispositivo.
  async function hablar({ url, texto, lang: idioma, velocidad: velocidadVoz }) {
    if (!url) return hablarLocal({ texto, lang: idioma, velocidad: velocidadVoz });
    const pre = cache.get(url);
    if (pre?.blob && pre.recorte) {
      // Voz ya descargada y analizada: se reproduce SIN el silencio que los mp3 de voz traen al principio y al final.
      const r = await reproducirClip({ url: pre.blob, desdeMs: pre.recorte.ini * 1000, hastaMs: pre.recorte.fin * 1000, velocidad: velocidadVoz || 1, origen: url, rapido: true });
      if (r === 'error' && texto) return hablarLocal({ texto, lang: idioma, velocidad: velocidadVoz });
      return r;
    }
    detener(); el.removeAttribute('data-origen');
    const r = await new Promise(resolver => {
      const op = { resolver, tipo: 'voz', hecho: false };
      actual = op;
      const alFinal = () => terminar(op, 'ok'), alError = () => terminar(op, 'error');
      op.limpiar = () => { el.removeEventListener('ended', alFinal); el.removeEventListener('error', alError); };
      op.pausar = () => { op.pausado = true; el.pause(); };
      op.reanudar = () => { op.pausado = false; el.play().catch(e => { if (e?.name !== 'AbortError') terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'); }); };
      el.addEventListener('ended', alFinal); el.addEventListener('error', alError);
      const lista = cache.get(url)?.blob; // ya descargado por precargar(): sin esperar a la red
      el.setAttribute('data-url', url); el.src = lista || url; el.defaultPlaybackRate = el.playbackRate = velocidadVoz || 1;
      el.play().catch(e => { if (e?.name === 'AbortError') return; /* pausa o cancelación */ terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'); });
    });
    if (r === 'error' && texto) return hablarLocal({ texto, lang: idioma, velocidad: velocidadVoz });
    return r;
  }

  // Voz del dispositivo (significado de cada palabra). Con vigilante: si el sistema no llega a
  // empezar (p. ej. en segundo plano en Android) se omite en vez de quedarse colgado.
  function hablarLocal({ texto, lang: idioma = lang, velocidad: velocidadVoz = 1 }) {
    detener();
    return new Promise(resolver => {
      if (!sintesis || typeof SpeechSynthesisUtterance === 'undefined' || !texto) return resolver('omitido');
      const op = { resolver, tipo: 'local', hecho: false, empezo: false };
      actual = op;
      let u = new SpeechSynthesisUtterance(String(texto).replace(/[—–]/g, ' ')); u.lang = idioma; u.rate = Math.min(2, Math.max(.5, .95 * velocidadVoz));
      const vs = sintesis.getVoices?.() || []; const v = vs.find(x => x.lang?.toLowerCase().startsWith(idioma.toLowerCase())) || vs.find(x => x.lang?.toLowerCase().startsWith(idioma.slice(0, 2).toLowerCase())); if (v) u.voice = v;
      let vigila = ms.set(() => { if (!op.empezo && !op.pausado) terminar(op, 'omitido'); }, 2500);
      let tope = ms.set(() => terminar(op, 'omitido'), 12000);
      u.onstart = () => { op.empezo = true; ms.clear(vigila); };
      u.onend = () => terminar(op, 'ok'); u.onerror = ev => terminar(op, ev?.error === 'canceled' || ev?.error === 'interrupted' ? 'cancelado' : 'omitido');
      op.limpiar = () => { ms.clear(vigila); ms.clear(tope); u.onend = u.onerror = u.onstart = null; try { sintesis.cancel(); } catch (e) {} };
      // La síntesis del sistema no se pausa de forma fiable: al pausar se cancela y se repite al reanudar.
      op.pausar = () => { op.pausado = true; ms.clear(vigila); try { sintesis.cancel(); } catch (e) {} };
      op.reanudar = () => { op.pausado = false; op.empezo = false; vigila = ms.set(() => { if (!op.empezo && !op.pausado) terminar(op, 'omitido'); }, 2500); try { sintesis.speak(u); } catch (e) { terminar(op, 'omitido'); } };
      try { sintesis.speak(u); } catch (e) { terminar(op, 'omitido'); }
    });
  }

  // Los móviles (y Safari) sólo dejan iniciar el audio dentro del gesto del usuario: si el primer sonido
  // es un fragmento que antes espera a cargar, play() llega tarde y se rechaza. Llamar a esto SÍNCRONO dentro
  // del toque «activa» el elemento (con 0,1 s de silencio, no con voz ni recitación) y los play() posteriores
  // —aunque cambien de src— se admiten.
  let desbloqueado = false;
  function desbloquear() {
    if (desbloqueado || actual) return;
    try {
      el.setAttribute('data-url', 'silencio'); el.src = SILENCIO;
      const r = el.play(); desbloqueado = true;
      r?.catch(() => { desbloqueado = false; });
      elVoz.setAttribute('data-url', 'silencio'); elVoz.src = SILENCIO; elVoz.play()?.catch?.(() => {});   // el segundo reproductor también se activa dentro del toque
    } catch (e) { /* sin audio: se informará al reproducir */ }
  }
  // Mide el silencio inicial y final de un mp3 de voz (decodificación sin contexto de audio «vivo»: no exige gesto).
  // Devuelve { ini, fin } en segundos con un pequeño margen para no comerse el ataque ni la cola de las palabras.
  let decodificador = null;
  async function medirSilencios(blob) {
    const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!Ctx) return null;
    decodificador ||= new Ctx(1, 1, 44100);
    const buf = await decodificador.decodeAudioData(await blob.arrayBuffer());
    const x = buf.getChannelData(0), sr = buf.sampleRate, umbral = 0.012;
    let a = 0, z = x.length - 1;
    while (a < x.length && Math.abs(x[a]) < umbral) a++;
    while (z > a && Math.abs(x[z]) < umbral) z--;
    if (a >= z) return null; // todo silencio o ruido bajo: no se recorta
    const ini = Math.max(0, a / sr - 0.03), fin = Math.min(buf.duration, z / sr + 0.09);
    return fin - ini > 0.08 ? { ini, fin } : null;
  }
  // Descarga por adelantado audios de voz (mp3 pequeños) a memoria; hablar() los usa al instante.
  const cache = new Map(); // url → { blob?: objectURL }
  function precargar(urls) {
    for (const url of urls) {
      if (!url || cache.has(url)) continue;
      const entrada = {}; cache.set(url, entrada);
      fetch(url).then(r => r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status)))
        .then(async b => { entrada.recorte = await medirSilencios(b).catch(() => null); entrada.blob = URL.createObjectURL(b); }).catch(() => cache.delete(url));
    }
    while (cache.size > 60) { const k = cache.keys().next().value, e = cache.get(k); if (e?.blob && el.src !== e.blob) URL.revokeObjectURL(e.blob); cache.delete(k); }
  }
  // ---- Superposición: palabra de la recitación a volumen normal + su significado de fondo (volumen bajo), A LA VEZ ----
  // La recitación sigue en el elemento principal `el` (ya cargado y colocado, así reanudarla es inmediato); las voces suenan por un segundo <audio>.
  // La promesa se resuelve cuando han terminado AMBAS cosas: el principal queda pausado, a volumen 1 y colocado en `regresarAMs` (por defecto, el fin de la palabra: ya está ahí, sin buscar),
  // de modo que el siguiente reproducirClip() continúe la recitación desde ahí sin recargar ni buscar.
  const elVoz = new Audio(); elVoz.preload = 'auto';
  let colaVoz = null;   // el final de un significado sigue sonando de fondo, ya bajo la recitación que continúa
  function armarVoz(url) {            // deja cargada la primera voz Y colocada en su inicio, para que arranque a la vez que la palabra (sin buscar al darle play)
    if (!url) return;
    if (elVoz.getAttribute('data-url') !== url) { elVoz.setAttribute('data-url', url); elVoz.src = cache.get(url)?.blob || url; try { elVoz.load(); } catch (e) {} }
    const rec = cache.get(url)?.recorte;
    if (rec) { const fijar = () => { try { if (Math.abs(elVoz.currentTime - rec.ini) > 0.02) elVoz.currentTime = rec.ini; } catch (e) {} }; if (elVoz.readyState >= 1) fijar(); else elVoz.addEventListener('loadedmetadata', fijar, { once: true }); }
  }
  function superponer({ url, urlsAlt = [], desdeMs, hastaMs, volumen = 1, volumenVoz = 0.45, voces = [], huecoMs = 0, velocidad: v, alTiempo = null, regresarAMs = hastaMs }) {
    pararCola(); detener();
    el.removeAttribute('data-origen');
    if (v) velocidad = v;
    return new Promise(resolver => {
      el.setAttribute('data-superpuesto', '1');   // marca (también útil para depurar) mientras dura la superposición
      const op = { resolver, tipo: 'superpuesto', hecho: false, pausado: false, temporizador: null, tVoz: null, raf: 0, clipListo: false, vocesListas: false, regresoListo: false, voz: null, habla: null, vozIdx: 0, dejarCola: false };
      actual = op;
      const urls = [url, ...urlsAlt].filter(Boolean), fin = hastaMs / 1000;
      const comprobar = () => { if (!op.hecho && op.clipListo && op.regresoListo && op.vocesListas) terminar(op, 'ok'); };

      // A) la palabra de la recitación, a volumen normal, hasta su fin real
      const reposicionar = () => {      // deja la recitación lista donde debe seguir (si ya está ahí, no hay búsqueda) mientras la voz sigue sonando
        const seg = regresarAMs / 1000;
        if (Math.abs(el.currentTime - seg) < 0.02) { op.regresoListo = true; return comprobar(); }
        const alt = () => { el.removeEventListener('seeked', alt); op.regresoListo = true; comprobar(); };
        op.alSeek = alt; el.addEventListener('seeked', alt); el.currentTime = seg;
      };
      // Tiempo (ms) que le queda al significado: 0 si ya terminó; Infinity si no se puede saber (voz del dispositivo) o quedan más voces después de la actual.
      const restoVozMs = () => {
        if (op.vocesListas) return 0;
        if (op.habla) return Infinity;
        const v = op.voz;
        if (!v || v.hecho) return op.vozIdx >= voces.length - 1 ? 0 : Infinity;
        if (op.vozIdx < voces.length - 1) return Infinity;
        const fin2 = v.rec ? v.rec.fin : elVoz.duration; if (!Number.isFinite(fin2)) return Infinity;
        return Math.max(0, (fin2 - elVoz.currentTime) * 1000 / (elVoz.playbackRate || 1));
      };
      const vigila = () => {
        if (op.hecho || op.pausado || op.clipListo) return;
        if (alTiempo) alTiempo(el.currentTime * 1000);
        const falta = fin - el.currentTime;
        if (falta <= 0.005) {
          if (alTiempo) alTiempo(fin * 1000); op.clipListo = true; try { el.volume = 1; } catch (e) {} ms.clear(op.temporizador);
          // La recitación NUNCA se detiene a esperar al significado: sigue sin pausa ni reinicio. Si al significado (o a los que faltan del grupo) le
          // queda por sonar, termina solo, de fondo y bajo la recitación (la «cola»), aunque dure más que la palabra.
          if (restoVozMs() > 0) { op.dejarCola = true; colaVoz = op; }
          op.regresoListo = true; op.vocesListas = true; return terminar(op, 'ok');
        }
        op.temporizador = ms.set(vigila, dentroDe(falta * 1000 / velocidad - 8, 4, 250));
      };
      const bucleVisual = () => { if (op.hecho || op.pausado || op.clipListo || !alTiempo) return; alTiempo(el.currentTime * 1000); op.raf = requestAnimationFrame(bucleVisual); };
      const arrancarVigilancia = () => { vigila(); if (alTiempo && typeof requestAnimationFrame === 'function') op.raf = requestAnimationFrame(bucleVisual); };

      // B) los significados, uno tras otro, en el segundo reproductor (o con la voz del dispositivo si no hay mp3)
      const esperar = t => new Promise(ok => { op.tEspera = ms.set(ok, t); });
      const decirUna = voz => new Promise(listo => {
        if ((op.hecho && !op.dejarCola) || op.abortarCola) return listo();
        const hablaLocal = () => {
          if (!sintesis || typeof SpeechSynthesisUtterance === 'undefined' || !voz.texto) return listo();
          const u = new SpeechSynthesisUtterance(String(voz.texto).replace(/[—–]/g, ' ')); u.lang = voz.lang || lang; u.rate = Math.min(2, Math.max(.5, .95 * (voz.velocidad || 1))); u.volume = volumenVoz;
          const vs = sintesis.getVoices?.() || [], f = vs.find(x => x.lang?.toLowerCase().startsWith(u.lang.toLowerCase())) || vs.find(x => x.lang?.toLowerCase().startsWith(u.lang.slice(0, 2).toLowerCase())); if (f) u.voice = f;
          const h = op.habla = { u, empezo: false, tim: null };
          const fin2 = () => { ms.clear(h.tim); ms.clear(h.tope); if (op.habla === h) op.habla = null; listo(); }; h.fin2 = fin2;
          u.onstart = () => { h.empezo = true; ms.clear(h.tim); }; u.onend = fin2; u.onerror = fin2;
          h.tim = ms.set(() => { if (!h.empezo && !op.pausado) fin2(); }, 2500); h.tope = ms.set(fin2, 12000);
          try { sintesis.speak(u); } catch (e) { fin2(); }
        };
        if (!voz.url) return hablaLocal();
        const pre = cache.get(voz.url), rec = pre?.recorte;       // sin el silencio inicial/final del mp3
        const v2 = { rec, hecho: false, listo }; v2.acabar = () => acabar('ok');
        op.voz = v2;
        const acabar = r => { if (v2.hecho) return; v2.hecho = true; ms.clear(op.tVoz); elVoz.removeEventListener('ended', alFinal); elVoz.removeEventListener('error', alError); try { elVoz.pause(); } catch (e) {} if (op.hecho && op.dejarCola && op.vozIdx >= voces.length - 1 && !op.habla) { if (colaVoz === op) colaVoz = null; try { elVoz.volume = 1; } catch (e) {} } if (op.voz === v2) op.voz = null; if (r === 'error') hablaLocal(); else listo(); };
        const alFinal = () => acabar('ok'), alError = () => acabar('error');
        const vigilaVoz = () => {
          if (v2.hecho || (op.hecho && !op.dejarCola) || op.pausado) return;
          if (rec && elVoz.currentTime >= rec.fin - 0.005) return acabar('ok');
          op.tVoz = ms.set(vigilaVoz, rec ? dentroDe((rec.fin - elVoz.currentTime) * 1000 / (voz.velocidad || 1) - 8, 4, 250) : 250);
        };
        v2.arrancar = () => { vigilaVoz(); };
        elVoz.addEventListener('ended', alFinal); elVoz.addEventListener('error', alError);
        if (elVoz.getAttribute('data-url') !== voz.url) { elVoz.setAttribute('data-url', voz.url); elVoz.src = pre?.blob || voz.url; }
        elVoz.defaultPlaybackRate = elVoz.playbackRate = voz.velocidad || 1; try { elVoz.volume = volumenVoz; } catch (e) {}   // significado de fondo
        if (rec && Math.abs(elVoz.currentTime - rec.ini) > 0.02) { try { elVoz.currentTime = rec.ini; } catch (e) {} }   // si ya está colocada (armarVoz), no se busca de nuevo
        elVoz.play().then(() => { if (!v2.hecho) v2.arrancar(); }).catch(e => { if (v2.hecho) return; if (e?.name === 'NotAllowedError') { acabar('error'); return; } if (e?.name === 'AbortError' && op.pausado) return; acabar('error'); });
      });
      const compuerta = async () => { while (op.pausado && !op.abortarCola && (!op.hecho || op.dejarCola)) await new Promise(ok => { op.alReanudar = ok; }); };   // en pausa no arranca ninguna voz nueva
      const decir = async () => {
        const sigue = () => !op.abortarCola && (!op.hecho || op.dejarCola);
        for (let k = 0; k < voces.length && sigue(); k++) {
          op.vozIdx = k;
          if (k && huecoMs > 0) await esperar(huecoMs);
          await compuerta(); if (!sigue()) return;
          await decirUna(voces[k]);
        }
        if (op.dejarCola) { if (colaVoz === op) colaVoz = null; try { elVoz.volume = 1; } catch (e) {} }
        op.vocesListas = true; comprobar();
      };

      op.pausar = () => {
        op.pausado = true; ms.clear(op.temporizador); ms.clear(op.tVoz);
        try { el.pause(); } catch (e) {} try { elVoz.pause(); } catch (e) {}
        if (op.habla) { try { sintesis.cancel(); } catch (e) {} }          // la síntesis del sistema no se pausa de forma fiable: se repite al reanudar
      };
      op.reanudar = () => {
        if (op.diferido) { const f = op.diferido; op.diferido = null; op.pausado = false; return f(); }   // estaba en pausa antes de arrancar
        op.pausado = false; op.alReanudar?.(); op.alReanudar = null;
        if (!op.clipListo) el.play().then(() => arrancarVigilancia()).catch(e => terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'));
        if (op.voz && !op.voz.hecho) elVoz.play().then(() => op.voz?.arrancar?.()).catch(() => {});
        if (op.habla) { try { sintesis.speak(op.habla.u); } catch (e) {} }
      };
      op.abortar = () => {      // corta la cola de voces que sigue de fondo (cambio de aleya, parada, nueva superposición)
        op.abortarCola = true; ms.clear(op.tVoz); ms.clear(op.tEspera); op.alReanudar?.(); op.alReanudar = null;
        if (op.habla) { const h = op.habla; ms.clear(h.tim); ms.clear(h.tope); h.u.onend = h.u.onerror = h.u.onstart = null; try { sintesis.cancel(); } catch (e) {} op.habla = null; h.fin2?.(); }
        if (op.voz && !op.voz.hecho) op.voz.acabar?.();
        try { elVoz.pause(); elVoz.volume = 1; } catch (e) {}
      };
      op.limpiar = () => {
        el.removeAttribute('data-superpuesto');
        try { el.volume = 1; } catch (e) {}
        ms.clear(op.temporizador); if (!op.dejarCola) { ms.clear(op.tVoz); ms.clear(op.tEspera); } if (op.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(op.raf);
        if (op.alSeek) el.removeEventListener('seeked', op.alSeek);
        if (!op.dejarCola) { try { elVoz.pause(); elVoz.volume = 1; } catch (e) {} }
        if (op.habla && !op.dejarCola) { ms.clear(op.habla.tim); ms.clear(op.habla.tope); op.habla.u.onend = op.habla.u.onerror = op.habla.u.onstart = null; try { sintesis.cancel(); } catch (e) {} op.habla = null; }
      };

      (async () => {
        try {
          let cargada = false;
          for (const u of urls) { try { await cargar(u); cargada = true; break; } catch (e) { if (op.hecho) return; } }
          if (!cargada) return terminar(op, 'error');
          if (op.hecho) return;
          el.playbackRate = velocidad; el.defaultPlaybackRate = velocidad; try { el.volume = volumen; } catch (e) {}
          // Si la recitación ya está sonando justo aquí (el tramo anterior no la detuvo), se sigue sin buscar ni reiniciar: la palabra suena sin corte.
          const sigue = !el.paused && !op.pausado && Math.abs(el.currentTime - desdeMs / 1000) < 0.4;
          if (!sigue) { await posicionar(desdeMs / 1000); if (op.hecho) return; }
          const arrancar = async () => {
            const inicio = sigue ? Promise.resolve() : el.play();                                     // la palabra (recitación) y la voz de fondo arrancan en el mismo instante
            decir();
            await inicio; if (op.hecho) return;
            arrancarVigilancia();
          };
          if (op.pausado) { op.diferido = () => arrancar().catch(e => { if (!op.hecho) terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'); }); return; }   // en pausa antes de arrancar: lo hará reanudar()
          await arrancar();
        } catch (e) { if (!op.hecho) terminar(op, e?.name === 'NotAllowedError' ? 'bloqueado' : 'error'); }
      })();
    });
  }

  // Posición (ms) dentro de la grabación si hay un clip en curso o en pausa; null si no.
  function tiempoMs() { return actual?.tipo === 'clip' ? el.currentTime * 1000 : null; }
  function pausar() { actual?.pausar?.(); if (colaVoz && colaVoz !== actual) colaVoz.pausar?.(); }
  function reanudar() { actual?.reanudar?.(); if (colaVoz && colaVoz !== actual) colaVoz.reanudar?.(); }
  // `detener` corta sólo la operación en curso (lo usan las operaciones nuevas al empezar); `cancelar` además corta el final de un significado que
  // quedó sonando de fondo bajo la recitación (lo usa el motor al saltar de aleya, parar, etc.).
  function detener() {
    const op = actual; if (!op) return;
    try { if (op.tipo === 'local') sintesis?.cancel(); else el.pause(); } catch (e) {}
    terminar(op, 'cancelado');
  }
  function pararCola() { if (colaVoz) { const c = colaVoz; colaVoz = null; c.abortar?.(); } }
  function cancelar() { pararCola(); detener(); }
  return { desbloquear, precargar, armarVoz, superponer, tiempoMs, reproducirClip, hablar, hablarLocal, pausar, reanudar, cancelar, velocidad(v) { velocidad = v; el.playbackRate = v; }, elemento: el, elementoVoz: elVoz };
}
