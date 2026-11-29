// Controlador de audio de «Escucha inmersiva»: UN solo <audio> (grabaciones auténticas del
// recitador y voz neuronal de la traducción) más voz del dispositivo para el significado de cada
// palabra. Un único elemento garantiza que nada se solape y mantiene viva la sesión multimedia
// en segundo plano. Cada operación devuelve una promesa que se resuelve con
// 'ok' | 'cancelado' | 'error' | 'bloqueado' (autoplay denegado) | 'omitido'.

// 0,1 s de silencio (WAV mono 8 kHz) para desbloquear el audio dentro de un gesto.
const SILENCIO = (() => { const n = 800, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer), t = (o, x) => { for (let i = 0; i < x.length; i++) b[o + i] = x.charCodeAt(i); };
  t(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, n * 2, true);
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
  function reproducirClip({ url, urlsAlt = [], desdeMs = 0, hastaMs = null, velocidad: v, alTiempo = null, origen = null, rapido = false, fundidoMs = 0 }) {
    cancelar();
    if (origen) el.setAttribute('data-origen', origen); else el.removeAttribute('data-origen'); // URL «lógica» (la real puede ser un blob)
    if (v) velocidad = v;
    return new Promise(resolver => {
      const op = { resolver, tipo: 'clip', hecho: false, pausado: false, temporizador: null, raf: 0 };
      actual = op;
      const urls = [url, ...urlsAlt].filter(Boolean);
      const fin = Number.isFinite(hastaMs) ? hastaMs / 1000 : null;
      const fundido = fin != null ? Math.min(fundidoMs, Math.max(0, (hastaMs - desdeMs) / 3)) : 0; // en clips muy cortos el fundido no puede ocupar casi todo el clip
      const vigila = () => {
        if (op.hecho || op.pausado) return;
        if (alTiempo) alTiempo(el.currentTime * 1000);
        if (fin != null) {
          const falta = fin - el.currentTime, restante = falta * 1000 / velocidad;
          if (falta <= 0.005) { el.pause(); if (alTiempo) alTiempo(fin * 1000); return terminar(op, 'ok'); }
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
    cancelar(); el.removeAttribute('data-origen');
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
    cancelar();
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
  // Posición (ms) dentro de la grabación si hay un clip en curso o en pausa; null si no.
  function tiempoMs() { return actual?.tipo === 'clip' ? el.currentTime * 1000 : null; }
  function pausar() { actual?.pausar?.(); }
  function reanudar() { actual?.reanudar?.(); }
  function cancelar() {
    const op = actual; if (!op) return;
    try { if (op.tipo === 'local') sintesis?.cancel(); else el.pause(); } catch (e) {}
    terminar(op, 'cancelado');
  }
  return { desbloquear, precargar, tiempoMs, reproducirClip, hablar, hablarLocal, pausar, reanudar, cancelar, velocidad(v) { velocidad = v; el.playbackRate = v; }, elemento: el };
}
