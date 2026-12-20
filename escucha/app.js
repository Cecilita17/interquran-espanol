// Escucha inmersiva: motor y preferencias propios, datos personales compartidos con el lector.
import { crearMotor, MODOS, PREFS_MOTOR } from './motor.js';
import { crearControlador } from './audio.js';
import { cargarIndice, datosAleya, RECITADORES, VOCES, VOCES_AR } from './datos.js';
import { FONDOS, FONDO_PROPIO, guardarFondoPropio, leerFondoPropio, prepararImagen } from './fondos.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- Preferencias y progreso (independientes del lector) -------------------------------------
const CLAVE_PREFS = 'qescucha-prefs', CLAVE_PROGRESO = 'qescucha-progreso';
const leer = (k, d) => { try { return { ...d, ...(JSON.parse(localStorage.getItem(k)) || {}) }; } catch (e) { return { ...d }; } };
const escribir = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* almacenamiento no disponible: se sigue sin guardar */ } };
const valorLector = (k, ok, d) => { try { const v = localStorage.getItem(k); return ok(v) ? v : d; } catch (e) { return d; } }; // sólo LEE la voz/traducción que el lector ya usa, como valor inicial

const PREFS_BASE = {
  modo: MODOS.COMBINADA, recitador: 'alafasy', autoavance: true,
  translit: true, glosas: true, traduccion: true, resaltado: true, fondoOn: true,
  fuentePalabra: 'voz', vozArabe: VOCES_AR[0], soloGuardadas: false,
  fondo: 'mihrab', dim: 45, blur: 0,
  voz: valorLector('qvoice', v => v && VOCES.includes(v), 'es-ES-ElviraNeural'),
  edicion: valorLector('qtrans', v => v === 'es.garcia', 'es.cortes') === 'es.garcia' ? 'garcia' : 'cortes'
};
// Ritmo (repeticiones, pausas y velocidades) PROPIO de cada modo: lo que se ajuste en uno no cambia los demás.
const RITMO_COMUN = { repPalabra: 1, repAleya: 1, pausaPalabraMs: 150, velocidadPalabras: 1.2, velocidadTraduccion: 1, velocidad: 1 };
const RITMO_BASE = {
  [MODOS.TRADUCCION_RECITACION]: { ...RITMO_COMUN, pausaMs: 700 },   // clásico: traducción → pausa cómoda → recitación
  [MODOS.RECITACION]: { ...RITMO_COMUN, pausaMs: 700 },
  [MODOS.PALABRA]: { ...RITMO_COMUN, pausaMs: 150 },
  [MODOS.COMBINADA]: { ...RITMO_COMUN, pausaMs: 150 },
  [MODOS.GUARDADAS]: { ...RITMO_COMUN, pausaMs: 500 }                 // pausa tras la traducción; pausaPalabraMs = silencio alrededor del significado
};
const RITMO_CLAVES = Object.keys(RITMO_COMUN).concat('pausaMs');
const fusionarRitmo = guardado => Object.fromEntries(Object.entries(RITMO_BASE).map(([m, base]) => [m, { ...base, ...((guardado && guardado[m]) || {}) }]));
let prefs = leer(CLAVE_PREFS, PREFS_BASE);
// Migración (versión 3): antes el ritmo era único y compartido por los cuatro modos. Lo que la persona había ajustado
// se conserva en los modos palabra por palabra y combinada (para los que se ajustó); los modos clásicos recuperan su ritmo cómodo.
const VERSION_PREFS = 3;
if (prefs.version !== VERSION_PREFS) {
  const viejo = Object.fromEntries(RITMO_CLAVES.filter(k => typeof prefs[k] === 'number').map(k => [k, prefs[k]]));
  if (viejo.pausaMs === 600 || viejo.pausaMs === 400) viejo.pausaMs = RITMO_BASE[MODOS.PALABRA].pausaMs;   // valores por defecto de versiones anteriores
  prefs.ritmo = fusionarRitmo(prefs.ritmo);
  for (const m of [MODOS.PALABRA, MODOS.COMBINADA]) Object.assign(prefs.ritmo[m], viejo);
  for (const m of [MODOS.TRADUCCION_RECITACION, MODOS.RECITACION]) for (const k of ['repAleya', 'repPalabra', 'velocidad']) if (k in viejo) prefs.ritmo[m][k] = viejo[k];
  for (const k of RITMO_CLAVES) delete prefs[k];
  prefs.version = VERSION_PREFS; try { localStorage.getItem(CLAVE_PREFS) !== null && localStorage.setItem(CLAVE_PREFS, JSON.stringify(prefs)); } catch (e) {}
}
prefs.ritmo = fusionarRitmo(prefs.ritmo);
const ritmoActual = () => prefs.ritmo[prefs.modo] || prefs.ritmo[MODOS.COMBINADA];
let progreso = leer(CLAVE_PROGRESO, { ultima: null, oidas: {} });
const guardarPrefs = () => escribir(CLAVE_PREFS, prefs);
const guardarProgreso = () => escribir(CLAVE_PROGRESO, progreso);

const MODOS_INFO = [
  [MODOS.TRADUCCION_RECITACION, 'Traducción + recitación', 'Primero la traducción en español y después la recitación completa.'],
  [MODOS.PALABRA, 'Palabra por palabra', 'Cada palabra: primero su significado en español y luego la palabra en árabe.'],
  [MODOS.COMBINADA, 'Combinada', 'Traducción, palabra por palabra y recitación completa.'],
  [MODOS.GUARDADAS, 'Recitación con mis palabras', 'Traducción y recitación; mientras suena la palabra guardada en amarillo (o grupo de palabras seguidas), su significado en español se oye de fondo, y la recitación continúa.'],
  [MODOS.RECITACION, 'Sólo recitación', 'La recitación con las palabras resaltadas en sincronía.']
];

// ---- Estado de la pantalla ---------------------------------------------------------------------
let indice = null, sura = 1, slug = '', motor = null, avisoPlan = [], avisoTimer = 0, datosActual = null;
const controlador = crearControlador();
// La voz del dispositivo no suena de forma fiable con la pantalla bloqueada: si la página está oculta se omite el significado.
const ctl = {
  ...controlador,
  hablarLocal: o => document.hidden ? Promise.resolve('omitido') : controlador.hablarLocal(o)
};

// Última aleya usada: se COMPARTE con el lector tradicional (mismas claves y formato: `qpositions` {sura: índice base 0} y
// `qposition` {chapter, i}). Lo que se escucha aquí es lo que el lector abre después, y viceversa.
const leerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
function guardarPosicionCompartida(suraN, i) {
  try {
    const p = leerJSON('qpositions', {}) || {}; p[suraN] = i;
    localStorage.setItem('qpositions', JSON.stringify(p)); localStorage.setItem('qposition', JSON.stringify({ chapter: suraN, i }));
  } catch (e) { /* almacenamiento no disponible */ }
}
// Aleya (base 1) en la que quedó una sura en cualquiera de los dos modos; 1 si nunca se abrió.
function aleyaGuardada(suraN) {
  const i = Number((leerJSON('qpositions', {}) || {})[suraN]);
  return Number.isInteger(i) && i >= 0 && indice && i < indice[suraN].aleyas ? i + 1 : 1;
}
function parametros() {
  const p = new URLSearchParams(location.search);
  const s = Math.floor(Number(p.get('s'))), a = Math.floor(Number(p.get('a')));
  if (s >= 1 && s <= 114) return { s, a: a >= 1 ? a : 1 };
  const g = leerJSON('qposition', null);                        // la última de cualquiera de los dos modos
  if (g && g.chapter >= 1 && g.chapter <= 114 && Number.isInteger(g.i) && g.i >= 0) return { s: g.chapter, a: g.i + 1 };
  const u = progreso.ultima; if (u && u.s >= 1 && u.s <= 114) return { s: u.s, a: u.a || 1 };
  return { s: 1, a: 1 };
}

// Una aleya escuchada hasta el final cuenta también como LEÍDA en el lector tradicional: se añade a su registro `qread`
// ({sura: [índices base 0]}, el mismo formato del lector). Es lo único del lector que esta pantalla escribe.
function marcarLeidaEnLector(suraN, i) {
  try {
    const r = JSON.parse(localStorage.getItem('qread') || '{}') || {}, a = Array.isArray(r[suraN]) ? r[suraN] : [];
    if (a.includes(i)) return;
    a.push(i); r[suraN] = a; localStorage.setItem('qread', JSON.stringify(r));
  } catch (e) { /* almacenamiento no disponible */ }
}

// ---- Palabras guardadas ----------------------------------------------------------------------------------------------
// Tocar una palabra la guarda (se ve en amarillo) igual que en el lector: MISMO registro `qwords` y mismo formato
// { 'sura:aleya:posición': {…palabra, glosa y contexto de la aleya…} }, así las palabras guardadas se comparten entre ambos modos.
const palabrasGuardadas = () => { try { return JSON.parse(localStorage.getItem('qwords') || '{}') || {}; } catch (e) { return {}; } };
const claveGuardada = (suraN, aleyaN, pos) => `${suraN}:${aleyaN}:${pos}`;
const posicionesGuardadas = (suraN, aleyaN) => Object.keys(palabrasGuardadas()).filter(k => k.startsWith(`${suraN}:${aleyaN}:`)).map(k => Number(k.split(':')[2]) - 1).filter(i => i >= 0);
function alternarPalabraGuardada(i) {
  const d = datosActual, w = d?.palabras?.[i]; if (!w) return null;
  const todas = palabrasGuardadas(), k = claveGuardada(sura, d.aleya, i + 1);
  if (todas[k]) delete todas[k];
  else todas[k] = {
    sura, suraNombre: indice[sura].nombre, aleya: d.aleya, pos: i + 1, ar: w.ar, tr: w.tr || '', es: w.es || '',
    aleyaAr: d.palabras.map(x => x.ar).join(' '), aleyaEs: d.traduccion || '', traduccion: prefs.edicion === 'garcia' ? 'es.garcia' : 'es.cortes',
    palabras: d.palabras.map(x => ({ ar: x.ar, tr: x.tr || '', es: x.es || '' })), fecha: new Date().toISOString()
  };
  try { localStorage.setItem('qwords', JSON.stringify(todas)); } catch (e) { return null; }
  return !!todas[k];
}
function tocarPalabra(el) {
  const i = Number(el.dataset.i), guardada = alternarPalabraGuardada(i);
  if (guardada === null) return mostrarAviso('No se pudo guardar la palabra en este dispositivo.', true);
  el.classList.toggle('guardada', guardada); el.setAttribute('aria-pressed', String(guardada));
  mostrarAviso(guardada ? 'Palabra guardada' : 'Palabra quitada de las guardadas', true);
  // Con «sólo guardadas» / «recitación con mis palabras» el plan depende de lo guardado: en pausa se rehace conservando el punto exacto; sonando, se aplica en la próxima pasada.
  if ((prefs.soloGuardadas && prefs.modo === MODOS.COMBINADA) || prefs.modo === MODOS.GUARDADAS) motor?.replanificar({ guardadas: posicionesGuardadas(sura, datosActual.aleya) });   // sin reiniciar: sigue donde estabas
}
$('palabras').addEventListener('click', e => { const el = e.target.closest('.pal'); if (el && !getSelection().toString()) tocarPalabra(el); });
$('palabras').addEventListener('keydown', e => { const el = e.target.closest('.pal'); if (el && (e.key === 'Enter' || e.code === 'Space')) { e.preventDefault(); e.stopPropagation(); tocarPalabra(el); } });

// ---- Fondo -------------------------------------------------------------------------------------
let urlFondoPropio = null;
async function aplicarFondo() {
  document.body.classList.toggle('sin-fondo', !prefs.fondoOn);
  const img = $('fondoImg');
  let css = FONDOS.find(f => f.id === prefs.fondo)?.css() || FONDOS[0].css();
  if (prefs.fondo === FONDO_PROPIO) {
    if (!urlFondoPropio) { const b = await leerFondoPropio(); if (b) urlFondoPropio = URL.createObjectURL(b); }
    css = urlFondoPropio ? `url("${urlFondoPropio}")` : FONDOS[0].css();
  }
  img.style.backgroundImage = css;
  img.style.filter = prefs.blur ? `blur(${prefs.blur}px)` : 'none';
  $('fondoVelo').style.opacity = prefs.fondoOn ? prefs.dim / 100 : 0;
}

// ---- Interfaz de la aleya ----------------------------------------------------------------------
function mostrarAviso(texto, temporal = false) {
  const el = $('aviso'); clearTimeout(avisoTimer);
  const poner = t => { el.textContent = t; el.hidden = !t; };
  poner(texto);
  if (temporal) avisoTimer = setTimeout(() => poner(avisoPlan.join(' ')), 5000);
}
function pintarAleya(d) {
  datosActual = d;
  const guardadas = palabrasGuardadas();
  $('palabras').innerHTML = d.palabras.map((w, i) => `<div class="pal${guardadas[claveGuardada(sura, d.aleya, i + 1)] ? ' guardada' : ''}" data-i="${i}" role="button" tabindex="0" aria-pressed="${!!guardadas[claveGuardada(sura, d.aleya, i + 1)]}" title="Toca para guardar la palabra"><span class="ar" lang="ar" dir="rtl">${esc(w.ar)}</span><span class="tr">${esc(w.tr || '')}</span><span class="es">${esc(w.es && w.es !== '—' ? w.es : '')}</span></div>`).join('');
  $('palabras').insertAdjacentHTML('beforeend',numeroAleya(d.aleya));
  $('traduccion').textContent = d.traduccion || (prefs.traduccion ? 'Traducción no disponible.' : '');
  $('panelPalabras').scrollTop = 0;
  pintarSubtitulo();
  pintarDatosPersonales();
}
function pintarSubtitulo(paso) {
  const n = indice[sura];
  $('tituloSura').textContent = `${n.nombre} · ${n.es}`;
  const modo = (MODOS_INFO.find(m => m[0] === prefs.modo)?.[1] || '') + (prefs.modo === MODOS.COMBINADA && prefs.soloGuardadas ? ' · guardadas' : '');
  $('subtitulo').textContent = `${sura}:${(motor?.aleya ?? 0) + 1} · ${paso || modo}`;
}
function etiquetaPaso(p, de, n) {
  switch (p.tipo) {
    case 'traduccion': return 'Traducción';
    case 'palabra': case 'palabraVoz': return `Palabra ${p.i + 1}/${n}`;
    case 'tramo': return 'Recitación';
    case 'significado': return `Significado ${p.i + 1}/${n}`;
    case 'recitacion': return p.de > 1 ? `Recitación ${p.rep}/${p.de}` : 'Recitación';
    default: return 'Pausa';
  }
}
function resaltar(rango) {
  document.querySelectorAll('.pal.activa').forEach(e => e.classList.remove('activa'));
  if (!rango || !prefs.resaltado) return;
  let primero = null;
  for (let i = rango.desde; i < rango.hasta; i++) { const e = $('palabras').children[i]; if (e) { e.classList.add('activa'); primero ??= e; } }
  if (primero) asegurarVisible(primero);
}
// Desplazamiento automático si la palabra activa queda fuera (o pegada al borde) del área visible.
function asegurarVisible(el) {
  const c = $('panelPalabras'), r = el.getBoundingClientRect(), v = c.getBoundingClientRect(), m = 14;
  if (r.top >= v.top + m && r.bottom <= v.bottom - m) return;
  const delta = (r.top - v.top) - (v.height - r.height) / 2;
  // Animado sólo en saltos cortos: en saltos largos (o con movimiento reducido) se coloca de inmediato para que la palabra nunca quede fuera.
  const suave = Math.abs(delta) < v.height * .8 && !matchMedia('(prefers-reduced-motion:reduce)').matches;
  c.scrollTo({ top: c.scrollTop + delta, behavior: suave ? 'smooth' : 'auto' });
}
function pintarPrefsVisibles() {
  document.body.classList.toggle('sin-trad', !prefs.traduccion);
  document.body.classList.toggle('sin-resaltado', !prefs.resaltado);
  $('palabras').classList.toggle('sin-tr', !prefs.translit);
  $('palabras').classList.toggle('sin-es', !prefs.glosas);
  $('repetirN').textContent = ritmoActual().repAleya + '×';
}

// ---- Motor ---------------------------------------------------------------------------------------
function motorPrefs() { const { modo, autoavance, traduccion, glosas, fuentePalabra, soloGuardadas } = prefs; return { ...ritmoActual(), modo, autoavance, traduccion, glosas, fuentePalabra, soloGuardadas }; }

function alEvento(ev) {
  switch (ev.tipo) {
    case 'estado': {
      const sonando = ev.estado === 'reproduciendo';
      $('play').classList.toggle('sonando', sonando);
      $('play').setAttribute('aria-label', sonando ? 'Pausar' : 'Reproducir');
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = sonando ? 'playing' : (ev.estado === 'pausado' ? 'paused' : 'none');
      if (ev.estado === 'cargando') $('subtitulo').textContent = `${sura}:${motor.aleya + 1} · Cargando…`;
      if (ev.estado === 'terminado') pintarSubtitulo('Terminado');
      break;
    }
    case 'aleya': {
      pintarAleya(ev.datos); avisoPlan = ev.avisos; mostrarAviso(avisoPlan.join(' '));
      progreso.ultima = { s: sura, a: ev.aleya + 1 }; guardarProgreso();
      guardarPosicionCompartida(sura, ev.aleya);
      try { history.replaceState(null, '', `?s=${sura}&a=${ev.aleya + 1}`); } catch (e) {}
      $('modoLectura').href = $('volver').href = `/?s=${sura}&a=${ev.aleya + 1}`;
      actualizarSesionMultimedia(); $('progreso').firstElementChild.style.width = '0';
      break;
    }
    case 'plan': avisoPlan = ev.avisos; break;   // plan rehecho sin reiniciar la aleya: el aviso nuevo se muestra al terminar el mensaje breve de «Palabra guardada»
    case 'paso':
      pintarSubtitulo(etiquetaPaso(ev.paso, ev.de, datosActual?.nPalabras || 0));
      $('progreso').firstElementChild.style.width = (100 * ev.indice / Math.max(1, ev.de)) + '%';
      break;
    case 'palabra': resaltar(ev.palabra); break;
    case 'escuchada': {
      const a = progreso.oidas[sura] || (progreso.oidas[sura] = []);
      if (!a.includes(ev.aleya)) { a.push(ev.aleya); guardarProgreso(); }
      marcarLeidaEnLector(sura, ev.aleya);
      $('progreso').firstElementChild.style.width = '100%';
      break;
    }
    case 'fin': mostrarAviso(ev.finSura ? 'Fin de la sura.' : 'Aleya terminada.', true); break;
    case 'aviso': mostrarAviso(ev.texto, true); break;
  }
}

function crearMotorSura(n) {
  motor?.detener();
  sura = n; slug = indice[n].slug;
  motor = crearMotor({
    controlador: ctl, total: indice[n].aleyas, prefs: motorPrefs(), alEvento,
    // `guardadas`: posiciones (base 0) de las palabras guardadas en amarillo de esa aleya, para la opción «sólo guardadas».
    obtenerAleya: async i => { const d = await datosAleya({ sura: n, indice: i, slug, prefs }); return d && { ...d, guardadas: posicionesGuardadas(n, i + 1) }; }
  });
}
async function abrirSura(n, aleya = 1, reproducir = false) {
  crearMotorSura(n);
  // Respuesta inmediata: el título y el número de aleya aparecen ya, mientras llegan los datos.
  $('tituloSura').textContent = `${indice[n].nombre} · ${indice[n].es}`; $('subtitulo').textContent = `${n}:${aleya} · Cargando…`;
  datosActual = null; pintarDatosPersonales();
  $('palabras').innerHTML = ''; $('traduccion').textContent = '';
  const i = Math.max(0, Math.min(aleya - 1, indice[n].aleyas - 1));
  await (reproducir ? motor.reproducir(i) : motor.cargar(i));
}

// ---- Media Session (controles del sistema, pantalla de bloqueo, auriculares) -------------------------------
function actualizarSesionMultimedia() {
  if (!('mediaSession' in navigator) || !motor || !indice) return;
  const rec = RECITADORES.find(r => r.id === prefs.recitador)?.nombre || '';
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${indice[sura].nombre} · aleya ${motor.aleya + 1}`, artist: rec, album: 'InterQuran Español · Escucha inmersiva',
      artwork: [{ src: '/icons/marca-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/marca-512.png', sizes: '512x512', type: 'image/png' }]
    });
  } catch (e) {}
}
function registrarSesionMultimedia() {
  if (!('mediaSession' in navigator)) return;
  const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { /* acción no soportada */ } };
  h('play', () => { if ($('hojaNota').open) return; if (motor?.estado !== 'reproduciendo') controlador.desbloquear(); motor?.alternar(); }); h('pause', () => motor?.pausar());
  h('previoustrack', () => motor?.anterior()); h('nexttrack', () => motor?.siguiente());
  h('seekbackward', () => motor?.anterior()); h('seekforward', () => motor?.siguiente());
  h('stop', () => motor?.pausar());
}

// ---- Controles -----------------------------------------------------------------------------------------
// Todo inicio de reproducción nace de un gesto: se activa el audio dentro de él (ver controlador.desbloquear).
const alternarGesto = () => { if (motor?.estado !== 'reproduciendo') controlador.desbloquear(); motor?.alternar(); };
$('play').onclick = alternarGesto;
$('anterior').onclick = () => motor?.anterior();
$('siguiente').onclick = () => motor?.siguiente();
$('repetir').onclick = () => { const ciclo = [1, 2, 3, 5, 10]; aplicarRitmo({ repAleya: ciclo[(ciclo.indexOf(ritmoActual().repAleya) + 1) % ciclo.length] }); };
$('suraBtn').onclick = () => abrirHoja('selector');
$('modoBtn').onclick = () => { const i = MODOS_INFO.findIndex(m => m[0] === prefs.modo); aplicar({ modo: MODOS_INFO[(i + 1) % MODOS_INFO.length][0] }); mostrarAviso(MODOS_INFO.find(m => m[0] === prefs.modo)[1], true); };
$('ajustesBtn').onclick = () => abrirHoja('ajustes');
document.addEventListener('keydown', e => {
  if ($('hojaNota').open || e.target.closest('input,select,textarea')) return;
  if (e.code === 'Space') { if (e.target.closest('button,a')) return; e.preventDefault(); alternarGesto(); } else if (e.key === 'ArrowRight') motor?.siguiente(); else if (e.key === 'ArrowLeft') motor?.anterior(); else if (e.key === 'Escape') cerrarHojas();
});

// La hoja fija su referencia al abrirse, aunque cambie el estado del reproductor.
const hojaNota = $('hojaNota'), textoNota = $('textoNotaInmersiva');
let notaAleya, notaClave, notaPendiente = false, relojNota;
function pintarDatosPersonales() {
  const disponible = !!datosActual;
  const key = disponible ? `${sura}:${datosActual.aleya}` : '';
  $('referenciaAleya').textContent = key;
  $('favoritaInmersiva').disabled = $('notaInmersiva').disabled = !disponible;
  datosPersonales.pintarFavorita($('favoritaInmersiva'), disponible && datosPersonales.favoritas().includes(key));
  const tiene = disponible && datosPersonales.tieneNota(key);
  $('notaInmersiva').classList.toggle('active', tiene);
  $('notaInmersiva').setAttribute('aria-label', tiene ? 'Editar nota de la aleya' : 'Notas de la aleya');
}
datosPersonales.alCambiar(pintarDatosPersonales);
$('favoritaInmersiva').onclick = () => {
  if (!datosActual) return;
  try { datosPersonales.alternarFavorita(`${sura}:${datosActual.aleya}`); }
  catch (e) { mostrarAviso('No se pudo guardar el favorito.', true); }
};
function guardarNotaPendiente() {
  clearTimeout(relojNota);
  if (!notaPendiente) return true;
  try {
    datosPersonales.guardarNota(notaClave, textoNota.value);
    notaPendiente = false;
    $('estadoNota').textContent = 'Guardada en este dispositivo.';
    return true;
  } catch (e) {
    $('estadoNota').textContent = 'No se pudo guardar la nota.';
    return false;
  }
}
function elegirNota(clave) {
  if (!guardarNotaPendiente()) return;
  notaClave = clave;
  $('tituloNota').textContent = clave.includes(':') ? 'Nota de la aleya '+clave : 'Notas de '+indice[+clave].nombre;
  $('notaDeAleya').setAttribute('aria-pressed', String(clave === notaAleya));
  $('notaDeSura').setAttribute('aria-pressed', String(clave !== notaAleya));
  textoNota.value = datosPersonales.notas()[clave]?.t || '';
  $('estadoNota').textContent = 'Guardado automático en este dispositivo.';
}
$('notaInmersiva').onclick = () => {
  if (!datosActual) return;
  motor.pausar();
  notaAleya = `${sura}:${datosActual.aleya}`;
  elegirNota(notaAleya);
  hojaNota.showModal();
  textoNota.focus();
};
textoNota.oninput = () => {
  notaPendiente = true;
  clearTimeout(relojNota);
  relojNota = setTimeout(guardarNotaPendiente, 250);
};
$('notaDeAleya').onclick = () => elegirNota(notaAleya);
$('notaDeSura').onclick = () => elegirNota(notaAleya.split(':')[0]);
$('cerrarNota').onclick = () => { if (guardarNotaPendiente()) hojaNota.close(); };
hojaNota.addEventListener('cancel', e => { if (!guardarNotaPendiente()) e.preventDefault(); });
addEventListener('pagehide', () => { guardarNotaPendiente(); motor?.pausar(); });
function volverALectura(e) {
  if (!motor) return;
  e.preventDefault();
  const i = motor.aleya;
  guardarPosicionCompartida(sura, i);
  motor.detener();
  location.href = `/?s=${sura}&a=${i + 1}`;
}
$('modoLectura').onclick = $('volver').onclick = volverALectura;

function abrirHoja(id) { cerrarHojas(); $(id).hidden = false; if (id === 'selector') { $('buscar').value = ''; filtrarSuras(); $('aleyaIr').max = indice[sura].aleyas; $('aleyaIr').value = (motor?.aleya ?? 0) + 1; } if (id === 'ajustes') pintarAjustes(); $(id).querySelector('button,input')?.focus?.(); }
function cerrarHojas() { document.querySelectorAll('.hoja').forEach(h => h.hidden = true); }
document.querySelectorAll('.hoja').forEach(h => h.addEventListener('click', e => { if (e.target === h || e.target.closest('[data-cerrar]')) cerrarHojas(); }));

// Aplica un cambio de preferencias: guarda, repinta y avisa al motor (que reinicia la aleya sólo si cambia el plan).
function aplicar(cambio) {
  const antes = prefs; prefs = { ...prefs, ...cambio }; guardarPrefs();
  pintarPrefsVisibles(); aplicarFondo(); if (!$('ajustes').hidden) pintarAjustes();
  motor?.actualizarPrefs(motorPrefs());
  if (cambio.recitador || cambio.edicion || cambio.voz || cambio.vozArabe) { if (cambio.recitador) actualizarSesionMultimedia(); motor?.recargarDatos(); }
  if (cambio.glosas !== undefined || cambio.traduccion !== undefined || cambio.modo || cambio.soloGuardadas !== undefined) pintarSubtitulo();
  if (cambio.traduccion === false) $('traduccion').textContent = '';
  else if (cambio.traduccion === true && datosActual) $('traduccion').textContent = datosActual.traduccion || 'Traducción no disponible.';
}

// Cambia SÓLO el ritmo del modo actual.
function aplicarRitmo(cambio) { aplicar({ ritmo: { ...prefs.ritmo, [prefs.modo]: { ...ritmoActual(), ...cambio } } }); }

// ---- Hoja de configuración -----------------------------------------------------------------------------------------
function pintarAjustes() {
  $('modos').innerHTML = MODOS_INFO.map(([id, n, d]) => `<button class="modo" role="radio" aria-checked="${prefs.modo === id}" data-modo="${id}"><b>${n}</b><small>${d}</small></button>`).join('');
  $('recitadores').innerHTML = RECITADORES.map(r => `<button class="chip" role="radio" aria-checked="${prefs.recitador === r.id}" data-rec="${r.id}">${esc(r.nombre)}</button>`).join('');
  const r = ritmoActual();
  $('ritmoModo').textContent = MODOS_INFO.find(m => m[0] === prefs.modo)?.[1] || '';
  document.querySelectorAll('#ajustes [data-modos]').forEach(el => { el.hidden = !el.dataset.modos.split(' ').includes(prefs.modo); });
  $('pausaTxt').textContent = { [MODOS.TRADUCCION_RECITACION]: 'Pausa entre la traducción y la recitación', [MODOS.GUARDADAS]: 'Pausa entre la traducción y la recitación', [MODOS.RECITACION]: 'Pausa entre repeticiones' }[prefs.modo] || 'Pausa entre bloques (traducción, palabras, recitación)';
  $('pausaPalTxt').textContent = prefs.modo === MODOS.GUARDADAS ? 'Silencio alrededor del significado' : 'Pausa entre palabras';
  $('velPalTxt').textContent = prefs.modo === MODOS.GUARDADAS ? 'Velocidad del significado' : 'Velocidad del significado y de la palabra árabe';
  $('repPalabraV').textContent = r.repPalabra; $('repAleyaV').textContent = r.repAleya;
  const seg = ms => (ms / 1000).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' s', x = v => Number(v).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + '×';
  $('pausa').value = r.pausaMs; $('pausaV').textContent = seg(r.pausaMs);
  $('pausaPal').value = r.pausaPalabraMs; $('pausaPalV').textContent = seg(r.pausaPalabraMs);
  $('velPal').value = r.velocidadPalabras; $('velPalV').textContent = x(r.velocidadPalabras);
  $('velTrad').value = r.velocidadTraduccion; $('velTradV').textContent = x(r.velocidadTraduccion);
  $('vel').value = r.velocidad; $('velV').textContent = x(r.velocidad);
  document.querySelectorAll('[data-pref]').forEach(c => c.checked = !!prefs[c.dataset.pref]);
  $('fondos').innerHTML = FONDOS.map(f => `<button class="fondo-op" role="radio" aria-checked="${prefs.fondo === f.id}" data-fondo="${f.id}" style="background-image:${f.css().replace(/"/g, '&quot;')}"><span>${f.nombre}</span></button>`).join('')
    + (urlFondoPropio ? `<button class="fondo-op" role="radio" aria-checked="${prefs.fondo === FONDO_PROPIO}" data-fondo="${FONDO_PROPIO}" style="background-image:url('${urlFondoPropio}')"><span>Mi imagen</span></button>` : '');
  $('dim').value = prefs.dim; $('dimV').textContent = prefs.dim + ' %'; $('blur').value = prefs.blur; $('blurV').textContent = prefs.blur + ' px';
  $('voz').innerHTML = VOCES.map(v => `<option value="${v}">${v === 'device' ? 'Voz del dispositivo' : v.replace('Neural', '').replace(/^es-([A-Z]{2})-/, '$1 · ')}</option>`).join(''); $('voz').value = prefs.voz;
  $('edicion').value = prefs.edicion;
  $('fuentePalabra').value = prefs.fuentePalabra;
  $('vozArabe').innerHTML = VOCES_AR.map(v => `<option value="${v}">${v.includes('Hamed') ? 'Árabe · Hamed (voz masculina)' : 'Árabe · Zariyah (voz femenina)'}</option>`).join(''); $('vozArabe').value = prefs.vozArabe;
  $('notaModo').textContent = datosActual && prefs.fuentePalabra === 'recitacion' && !datosActual.palabrasFiables && prefs.modo !== MODOS.TRADUCCION_RECITACION && prefs.modo !== MODOS.RECITACION ? 'Esta aleya no tiene segmentación fiable para este recitador: se reproduce sin palabra por palabra.' : '';
}
$('ajustes').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.modo) aplicar({ modo: t.dataset.modo });
  else if (t.dataset.rec) aplicar({ recitador: t.dataset.rec });
  else if (t.dataset.fondo) aplicar({ fondo: t.dataset.fondo });
  else if (t.dataset.paso) { const k = t.dataset.paso, max = k === 'repPalabra' ? 5 : 10; aplicarRitmo({ [k]: Math.max(1, Math.min(max, ritmoActual()[k] + Number(t.dataset.d))) }); }
});
document.querySelectorAll('[data-pref]').forEach(c => c.addEventListener('change', () => aplicar({ [c.dataset.pref]: c.checked })));
// Las pausas cambian el plan (reinician la aleya): se aplican al soltar el control, no en cada paso del arrastre.
const segTxt = ms => (ms / 1000).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' s', xTxt = v => Number(v).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + '×';
$('pausa').oninput = e => { $('pausaV').textContent = segTxt(e.target.value); }; $('pausa').onchange = e => aplicarRitmo({ pausaMs: Number(e.target.value) });
$('pausaPal').oninput = e => { $('pausaPalV').textContent = segTxt(e.target.value); }; $('pausaPal').onchange = e => aplicarRitmo({ pausaPalabraMs: Number(e.target.value) });
$('velPal').oninput = e => { $('velPalV').textContent = xTxt(e.target.value); }; $('velPal').onchange = e => aplicarRitmo({ velocidadPalabras: Number(e.target.value) });
$('velTrad').oninput = e => { $('velTradV').textContent = xTxt(e.target.value); }; $('velTrad').onchange = e => aplicarRitmo({ velocidadTraduccion: Number(e.target.value) });
$('vel').oninput = e => { $('velV').textContent = xTxt(e.target.value); }; $('vel').onchange = e => aplicarRitmo({ velocidad: Number(e.target.value) });
$('dim').oninput = e => aplicar({ dim: Number(e.target.value) });
$('blur').oninput = e => aplicar({ blur: Number(e.target.value) });
$('voz').onchange = e => aplicar({ voz: e.target.value });
$('edicion').onchange = e => aplicar({ edicion: e.target.value });
$('fuentePalabra').onchange = e => aplicar({ fuentePalabra: e.target.value });
$('vozArabe').onchange = e => aplicar({ vozArabe: e.target.value });
$('fondoArchivo').onchange = async e => {
  const f = e.target.files?.[0]; if (!f) return;
  try { const b = await prepararImagen(f); await guardarFondoPropio(b).catch(() => {}); if (urlFondoPropio) URL.revokeObjectURL(urlFondoPropio); urlFondoPropio = URL.createObjectURL(b); aplicar({ fondo: FONDO_PROPIO, fondoOn: true }); }
  catch (err) { mostrarAviso('No se pudo usar esa imagen.', true); }
};

// ---- Selector de sura -----------------------------------------------------------------------------------------------
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9؀-ۿ ]/g, '');
function filtrarSuras() {
  const q = norm($('buscar').value).trim(), oidas = progreso.oidas, posiciones = leerJSON('qpositions', {}) || {};
  $('listaSuras').innerHTML = Object.entries(indice).filter(([n, s]) => !q || n === q || norm(s.nombre + ' ' + s.es).includes(q))
    .map(([n, s]) => `<button class="sura-op" data-sura="${n}"><span class="n">${n}</span><span><b>${esc(s.nombre)}</b><small>${esc(s.es)} · ${s.aleyas} aleyas${posiciones[n] > 0 ? ' · va por la aleya ' + (Number(posiciones[n]) + 1) : ''}${oidas[n]?.length ? ' · escuchadas ' + oidas[n].length : ''}</small></span></button>`).join('') || '<p class="nota">No se encontró ninguna sura.</p>';
}
$('buscar').oninput = filtrarSuras;
$('listaSuras').onclick = async e => {
  const b = e.target.closest('[data-sura]'); if (!b) return;
  const n = Number(b.dataset.sura), a = n === sura ? Number($('aleyaIr').value) : aleyaGuardada(n);   // otra sura: donde quedó (en este o en el otro modo)
  cerrarHojas(); await abrirSura(n, a);
};
$('aleyaIr').onchange = () => { const a = Math.max(1, Math.min(Number($('aleyaIr').value) || 1, indice[sura].aleyas)); cerrarHojas(); motor?.irA(a - 1); };

// ---- Ciclo de vida -------------------------------------------------------------------------------------------------
(async function iniciar() {
  pintarPrefsVisibles(); aplicarFondo(); registrarSesionMultimedia();
  try { indice = await cargarIndice(); } catch (e) { $('tituloSura').textContent = 'Sin conexión'; mostrarAviso('No se pudo cargar el índice de suras. Revisa la conexión.'); return; }
  const { s, a } = parametros();
  await abrirSura(s, a);
  if (new URLSearchParams(location.search).get('auto') === '1') motor.reproducir(); // sólo pruebas: el navegador suele exigir un gesto
})();
// Expuesto para pruebas automáticas y depuración.
globalThis.__escucha = { get motor() { return motor; }, get prefs() { return prefs; }, get progreso() { return progreso; }, controlador };
