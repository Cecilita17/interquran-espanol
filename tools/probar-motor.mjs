#!/usr/bin/env node
// Pruebas del motor de «Escucha inmersiva» (máquina de estados) y de la validación de marcas
// de tiempo, con un controlador de audio simulado y reloj virtual. Sin red ni navegador.
//   node --test tools/probar-motor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { construirPlan, crearMotor, MODOS } from '../escucha/motor.js';
import { evaluarSegmentos, palabraActiva, COLA_MS } from '../escucha/segmentos.js';

const ale = (o = {}) => ({ clave: '1:1', nPalabras: 3, traduccionDisponible: true, palabrasFiables: true, palabrasVoz: true, urlsPalabra: ['a1', 'a2', 'a3'], palabras: [{ ar: 'أ' }, { ar: 'ب' }, { ar: 'ت' }], recitacionDisponible: true,
  traduccion: 'Texto', significados: ['a', 'b', 'c'], clips: [{ ini: 0, fin: 500 }, { ini: 510, fin: 900 }, { ini: 910, fin: 1500 }],
  rangos: [{ desde: 0, hasta: 1, ini: 0, fin: 500 }, { desde: 1, hasta: 2, ini: 510, fin: 900 }, { desde: 2, hasta: 3, ini: 910, fin: 1400 }],
  urlAudio: 'x.mp3', urlsAlt: [], ...o });
const tipos = plan => plan.pasos.map(p => p.tipo === 'palabra' ? 'P' + p.i : p.tipo === 'palabraVoz' ? 'A' + p.i : p.tipo === 'tramo' ? 'R[' + p.desdeMs + '-' + (p.hastaMs ?? '') + ']' : p.tipo === 'superpuesto' ? 'P' + p.significados.join('') : p.tipo === 'significado' ? 'S' + p.i : p.tipo === 'recitacion' ? 'R' : p.tipo === 'traduccion' ? 'T' : '_').join(' ');

test('plan: los cuatro modos', () => {
  const base = { pausaMs: 0, pausaPalabraMs: 0 };
  assert.equal(tipos(construirPlan(ale(), { ...base, modo: MODOS.TRADUCCION_RECITACION })), 'T R');
  assert.equal(tipos(construirPlan(ale(), { ...base, modo: MODOS.PALABRA })), 'S0 A0 S1 A1 S2 A2');
  assert.equal(tipos(construirPlan(ale(), { ...base, modo: MODOS.COMBINADA })), 'T S0 A0 S1 A1 S2 A2 R');
  assert.equal(tipos(construirPlan(ale(), { ...base, modo: MODOS.RECITACION })), 'R');
});
test('plan: pausas entre audios y ninguna al final', () => {
  const p = construirPlan(ale(), { modo: MODOS.TRADUCCION_RECITACION, pausaMs: 700 });
  assert.equal(tipos(p), 'T _ R');
  assert.equal(p.pasos[1].ms, 700);
  assert.ok(!tipos(construirPlan(ale(), { modo: MODOS.COMBINADA, pausaMs: 300 })).endsWith('_'));
});
test('plan: repeticiones por palabra y por aleya', () => {
  const p = construirPlan(ale(), { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0, repPalabra: 2, repAleya: 3 });
  assert.equal(p.pasos.filter(s => s.tipo === 'palabraVoz').length, 6);
  assert.equal(p.pasos.filter(s => s.tipo === 'recitacion').length, 3);
  assert.equal(p.pasos.filter(s => s.tipo === 'traduccion').length, 1);
  const q = construirPlan(ale(), { modo: MODOS.PALABRA, pausaMs: 0, pausaPalabraMs: 0, repAleya: 2 });
  assert.equal(q.pasos.filter(s => s.tipo === 'palabraVoz').length, 6); // el recorrido completo se repite
});
test('plan: interruptores de traducción y glosas', () => {
  assert.equal(tipos(construirPlan(ale(), { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0, traduccion: false, glosas: false })), 'A0 A1 A2 R');
});
test('plan: con voz neuronal no hace falta segmentación; con fragmentos de la recitación sí (y se avisa)', () => {
  const sinMarcas = ale({ palabrasFiables: false });
  assert.equal(tipos(construirPlan(sinMarcas, { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0 })), 'T S0 A0 S1 A1 S2 A2 R'); // voz: funciona en toda aleya
  const c = construirPlan(sinMarcas, { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0, fuentePalabra: 'recitacion' });
  assert.equal(tipos(c), 'T R'); assert.equal(c.avisos.length, 1);
  const p = construirPlan(sinMarcas, { modo: MODOS.PALABRA, pausaMs: 0, pausaPalabraMs: 0, fuentePalabra: 'recitacion' });
  assert.equal(tipos(p), 'R'); assert.match(p.avisos[0], /segmentación fiable/);
  assert.equal(tipos(construirPlan(ale(), { modo: MODOS.PALABRA, pausaMs: 0, pausaPalabraMs: 0, fuentePalabra: 'recitacion' })), 'S0 P0 S1 P1 S2 P2');
});
test('plan: sin voz árabe disponible se desactiva palabra por palabra y se avisa', () => {
  const p = construirPlan(ale({ palabrasVoz: false }), { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0 });
  assert.equal(tipos(p), 'T R'); assert.match(p.avisos[0], /Voz árabe no disponible/);
});
test('plan: sin audio de recitación no se inventa nada', () => {
  const p = construirPlan(ale({ recitacionDisponible: false }), { modo: MODOS.RECITACION, pausaMs: 0, pausaPalabraMs: 0 });
  assert.equal(p.pasos.length, 0); assert.equal(p.avisos.length, 1);
});

test('segmentos: validación estricta', () => {
  const ok = [[0, 1, 60, 610], [1, 2, 620, 1310], [2, 3, 1320, 2450]];
  const e = evaluarSegmentos(ok, 3);
  assert.ok(e.fiable);
  assert.equal(e.porPalabra[0].fin, 610, 'palabras seguidas: se corta en el fin real, sin cola que arrastre la palabra siguiente');
  assert.equal(e.porPalabra[2].fin, 2450 + COLA_MS, 'la última palabra sí conserva su cola');
  assert.ok(!evaluarSegmentos(ok, 4).fiable);                       // faltan palabras
  assert.ok(!evaluarSegmentos([[0, 2, 0, 500], [2, 3, 510, 900]], 3).fiable); // agrupa
  assert.ok(evaluarSegmentos([[0, 2, 0, 500], [2, 3, 510, 900]], 3).rangos);   // pero sirve para resaltar
  assert.ok(!evaluarSegmentos([[0, 1, 0, 500], [2, 3, 510, 900]], 3).rangos);  // salto
  assert.ok(!evaluarSegmentos([[0, 1, 500, 900], [1, 2, 100, 200]], 2).rangos); // tiempo retrocede
  assert.ok(!evaluarSegmentos([], 3).fiable);
  assert.ok(!evaluarSegmentos(null, 3).fiable);
  assert.ok(!evaluarSegmentos([[0, 1, 'a', 3]], 1).fiable);
});
test('segmentos: el fin de cada palabra no arrastra la siguiente (sólo hay cola si hay pausa de verdad)', () => {
  const fin = (gap, extra = 0) => evaluarSegmentos([[0, 1, 0, 100], [1, 2, 100 + gap, 400 + gap + extra]], 2).porPalabra[0].fin;
  assert.equal(fin(10), 100, 'sin pausa (10 ms): fin real');
  assert.equal(fin(50), 100, 'pausa corta (50 ms, menos que el margen): fin real');
  assert.equal(fin(200), 100 + 140, 'pausa de 200 ms: cola hasta 60 ms antes de la siguiente');
  assert.equal(fin(400), 100 + COLA_MS, 'pausa larga: cola completa');
  for (const g of [0, 10, 30, 80, 150, 200, 400, 1000]) { const f = fin(g); assert.ok(f >= 100 && f <= 100 + g - (g > 60 ? 60 : g), `gap ${g}: fin ${f} no invade la siguiente`); }
});
test('segmentos: palabra activa según marcas reales', () => {
  const r = evaluarSegmentos([[0, 1, 100, 500], [1, 2, 600, 900]], 2).rangos;
  assert.equal(palabraActiva(r, 50), null);
  assert.deepEqual(palabraActiva(r, 100), { desde: 0, hasta: 1 });
  assert.deepEqual(palabraActiva(r, 550), { desde: 0, hasta: 1 }); // silencio: se mantiene la anterior
  assert.deepEqual(palabraActiva(r, 600), { desde: 1, hasta: 2 });
  assert.equal(palabraActiva(r, 900), null);
});

// ---- Motor con controlador simulado ------------------------------------------------------------
function entorno({ total = 3, datos = i => ale({ clave: '1:' + (i + 1) }), prefs = {} } = {}) {
  let ahora = 0, nTimer = 0; const timers = new Map();
  const temporizador = { set: (f, ms) => { const id = ++nTimer; timers.set(id, { f, t: ahora + ms }); return id; }, clear: id => timers.delete(id) };
  const orig = Date.now; Date.now = () => ahora;
  const adelantar = ms => { const fin = ahora + ms; for (;;) { const s = [...timers].sort((a, b) => a[1].t - b[1].t)[0]; if (!s || s[1].t > fin) break; ahora = s[1].t; timers.delete(s[0]); s[1].f(); } ahora = fin; };
  const log = [], eventos = []; let activa = null, maxSimultaneas = 0, pausado = false;
  const op = (nombre, d) => new Promise(res => {
    if (activa) log.push('SOLAPE:' + nombre);
    const o = { nombre, d, res }; activa = o; log.push(nombre); maxSimultaneas = Math.max(maxSimultaneas, 1);
    if (d.alTiempo) o.alTiempo = d.alTiempo;
  });
  const velocidades = [];
  let tiempo = null; const supers = [], armadas = [], clips = [];
  const controlador = {
    tiempoMs: () => tiempo,
    superponer: d => { supers.push(d); return op(`super:${d.desdeMs}-${d.hastaMs}`, d); }, armarVoz: u => armadas.push(u),
    reproducirClip: d => { clips.push(d); return op(`clip:${d.desdeMs}-${d.hastaMs}`, d); },
    hablar: d => { velocidades.push(d.velocidad); return op(d.lang === 'ar-SA' ? 'arabe:' + d.url : 'traduccion', d); }, hablarLocal: d => { velocidades.push(d.velocidad); return op('significado:' + d.texto, d); },
    pausar() { pausado = true; log.push('pausar'); }, reanudar() { pausado = false; log.push('reanudar'); },
    cancelar() { if (activa) { const a = activa; activa = null; log.push('cancelar:' + a.nombre); a.res('cancelado'); } }
  };
  const terminar = (r = 'ok') => { const a = activa; assert.ok(a, 'no hay audio activo'); activa = null; a.res(r); };
  const asentar = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const motor = crearMotor({ controlador, total, obtenerAleya: async i => datos(i), alEvento: e => eventos.push(e), temporizador, prefs: { pausaMs: 0, pausaPalabraMs: 0, ...prefs } });
  return { motor, log, eventos, controlador, velocidades, supers, armadas, clips, ponerTiempo: t => { tiempo = t; }, terminar, asentar, adelantar, get activa() { return activa; }, get pausado() { return pausado; }, restaurar: () => { Date.now = orig; } };
}

test('motor: ejecuta el plan paso a paso sin solapes', async () => {
  const e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false, fuentePalabra: 'recitacion' } });
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 8; k++) { await e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'significado:a', 'clip:0-500', 'significado:b', 'clip:510-900', 'significado:c', 'clip:910-1500', 'clip:0-null']);
  assert.equal(e.motor.estado, 'terminado'); assert.ok(!e.log.some(x => x.startsWith('SOLAPE')));
  e.restaurar();
});
test('motor: pausa y continúa sin avanzar ni repetir', async () => {
  const e = entorno({ prefs: { modo: MODOS.TRADUCCION_RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  e.motor.pausar(); assert.equal(e.motor.estado, 'pausado'); assert.ok(e.pausado);
  await e.asentar(); assert.deepEqual(e.log, ['traduccion', 'pausar']);
  e.motor.reanudar(); assert.equal(e.motor.estado, 'reproduciendo'); assert.ok(!e.pausado);
  e.terminar(); await e.asentar(); assert.equal(e.log.at(-1), 'clip:0-null');
  e.restaurar();
});
test('motor: pausa durante un silencio conserva el tiempo restante', async () => {
  const e = entorno({ prefs: { modo: MODOS.TRADUCCION_RECITACION, autoavance: false, pausaMs: 1000 } });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar();
  e.adelantar(400); e.motor.pausar(); e.adelantar(5000); await e.asentar();
  assert.ok(!e.log.includes('clip:0-null'));
  e.motor.reanudar(); e.adelantar(500); await e.asentar(); assert.ok(!e.log.includes('clip:0-null'));
  e.adelantar(200); await e.asentar(); assert.equal(e.log.at(-1), 'clip:0-null');
  e.restaurar();
});
test('motor: saltar de aleya cancela el audio pendiente y el viejo no avanza el plan nuevo', async () => {
  const e = entorno({ prefs: { modo: MODOS.TRADUCCION_RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  const antes = e.log.length;
  e.motor.siguiente(); await e.asentar();
  assert.equal(e.motor.aleya, 1); assert.equal(e.log[antes], 'cancelar:traduccion'); assert.equal(e.log[antes + 1], 'traduccion');
  assert.ok(!e.log.some(x => x.startsWith('SOLAPE')));
  e.terminar(); await e.asentar(); assert.equal(e.motor.paso, 1);
  e.motor.anterior(); await e.asentar(); assert.equal(e.motor.aleya, 0); assert.equal(e.motor.paso, 0);
  e.restaurar();
});
test('motor: cargar no reproduce y avance automático encadena aleyas', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: true } });
  await e.motor.cargar(1); await e.asentar(); assert.equal(e.motor.estado, 'pausado'); assert.deepEqual(e.log, []);
  await e.motor.reproducir(); await e.asentar();
  e.terminar(); await e.asentar(); assert.equal(e.motor.aleya, 2); assert.equal(e.eventos.filter(x => x.tipo === 'escuchada').length, 1);
  e.terminar(); await e.asentar(); assert.equal(e.motor.estado, 'terminado'); assert.ok(e.eventos.some(x => x.tipo === 'fin' && x.finSura));
  e.restaurar();
});
test('motor: sin avance automático se detiene al terminar la aleya', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar();
  assert.equal(e.motor.estado, 'terminado'); assert.equal(e.motor.aleya, 0);
  e.restaurar();
});
test('motor: audio bloqueado pausa y reintenta el mismo paso', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar(); e.terminar('bloqueado'); await e.asentar();
  assert.equal(e.motor.estado, 'pausado'); assert.ok(e.eventos.some(x => x.tipo === 'aviso'));
  e.motor.reanudar(); await e.asentar();
  assert.equal(e.log.filter(x => x === 'clip:0-null').length, 2); assert.equal(e.motor.estado, 'reproduciendo');
  e.restaurar();
});
test('motor: un audio con error se omite con aviso y continúa', async () => {
  const e = entorno({ prefs: { modo: MODOS.TRADUCCION_RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar(); e.terminar('error'); await e.asentar();
  assert.equal(e.log.at(-1), 'clip:0-null'); assert.ok(e.eventos.some(x => x.tipo === 'aviso' && x.paso === 'traduccion'));
  e.restaurar();
});
test('motor: cambiar de modo reinicia la aleya con el plan nuevo', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  e.motor.actualizarPrefs({ modo: MODOS.PALABRA }); await e.asentar();
  assert.deepEqual(e.log.slice(-2), ['cancelar:clip:0-null', 'significado:a']);
  e.motor.actualizarPrefs({ autoavance: true }); await e.asentar(); // no cambia el plan: no reinicia
  assert.equal(e.log.at(-1), 'significado:a');
  e.restaurar();
});
test('motor: resaltado sólo con tiempos reales de la grabación', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  const alTiempo = e.activa.d.alTiempo;
  alTiempo(100); alTiempo(550); alTiempo(1000); alTiempo(1450);
  const pal = e.eventos.filter(x => x.tipo === 'palabra').map(x => x.palabra && x.palabra.desde);
  assert.deepEqual(pal.slice(-4), [0, 1, 2, null]);
  e.restaurar();
});
test('motor: aleya sin marcas reproduce la recitación sin resaltar', async () => {
  const e = entorno({ datos: () => ale({ rangos: null, palabrasFiables: false, clips: null }), prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  assert.equal(e.activa.d.alTiempo, null);
  e.restaurar();
});
test('motor: fallo al cargar datos → estado error', async () => {
  const e = entorno({ datos: () => null }); await e.motor.reproducir(0); await e.asentar();
  assert.equal(e.motor.estado, 'error'); e.restaurar();
});

test('motor: tras pausar y cambiar de modo (o de aleya), play vuelve a sonar', async () => {
  for (const cambio of [m => m.actualizarPrefs({ modo: MODOS.PALABRA }), m => m.siguiente(), m => m.actualizarPrefs({ modo: MODOS.RECITACION })]) {
    const e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false } });
    await e.motor.reproducir(0); await e.asentar();
    e.motor.pausar(); await e.asentar();
    cambio(e.motor); await e.asentar();
    assert.equal(e.motor.estado, 'pausado');
    const antes = e.log.length;
    e.motor.alternar(); await e.asentar();           // play
    assert.equal(e.motor.estado, 'reproduciendo');
    assert.ok(e.log.length > antes && e.activa, 'debe iniciar un audio nuevo: ' + JSON.stringify(e.log.slice(antes)));
    e.restaurar();
  }
});
test('motor: tras terminar, cargar otra aleya y dar play también suena', async () => {
  const e = entorno({ prefs: { modo: MODOS.RECITACION, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar();
  assert.equal(e.motor.estado, 'terminado'); await e.motor.irA(1); await e.asentar();
  e.motor.alternar(); await e.asentar(); assert.ok(e.activa); assert.equal(e.motor.aleya, 1);
  e.restaurar();
});

test('motor: palabra por palabra con voz neuronal: significado → voz árabe de esa palabra, y la recitación completa al final', async () => {
  const e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false } });
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 8; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'significado:a', 'arabe:a1', 'significado:b', 'arabe:a2', 'significado:c', 'arabe:a3', 'clip:0-null']);
  assert.ok(!e.log.some(x => x.startsWith('clip:') && x !== 'clip:0-null'), 'ningún fragmento de recitación suelto');
  e.restaurar();
});

test('plan: pausa corta entre palabras y pausa de bloque entre traducción / palabras / recitación', () => {
  const p = construirPlan(ale({ nPalabras: 2, clips: [1, 2], urlsPalabra: ['a1', 'a2'], significados: ['a', 'b'] }), { modo: MODOS.COMBINADA, pausaMs: 500, pausaPalabraMs: 100 });
  assert.equal(tipos(p), 'T _ S0 A0 _ S1 A1 _ R');
  assert.deepEqual(p.pasos.filter(s => s.tipo === 'pausa').map(s => s.ms), [500, 100, 500]); // bloque, entre palabras, bloque
  const q = construirPlan(ale({ nPalabras: 2, clips: [1, 2], urlsPalabra: ['a1', 'a2'], significados: ['a', 'b'] }), { modo: MODOS.COMBINADA, pausaMs: 500, pausaPalabraMs: 0 });
  assert.equal(tipos(q), 'T _ S0 A0 S1 A1 _ R');
});
test('motor: velocidad de las palabras se pasa al significado y a la voz árabe, y se precargan los próximos audios', async () => {
  const e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false, velocidadPalabras: 1.3 } });
  const precargas = []; e.controlador.precargar = urls => precargas.push([...urls]);
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 4; k++) { e.terminar(); await e.asentar(); }
  assert.ok(e.velocidades.filter(v => v === 1.3).length >= 3, 'significado y voz árabe usan la velocidad de palabras: ' + e.velocidades);
  assert.ok(precargas.length > 0 && precargas[0].length > 0, 'se precargan los próximos audios desde el inicio');
  assert.ok(precargas.flat().includes('a1') && precargas.flat().includes('a3'), 'incluye las voces árabes de las próximas palabras');
  e.restaurar();
});

test('motor: el significado usa la voz neuronal precargada si hay URL y la del dispositivo si no', async () => {
  const e = entorno({ prefs: { modo: MODOS.PALABRA, autoavance: false }, datos: () => ale({ urlsSignificado: ['g1', null, 'g3'] }) });
  const pre = []; e.controlador.precargar = u => pre.push(...u);
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 6; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'arabe:a1', 'significado:b', 'arabe:a2', 'traduccion', 'arabe:a3'], 'palabras 1 y 3: voz neuronal (hablar); palabra 2: dispositivo');
  assert.ok(pre.includes('g1') && pre.includes('g3') && pre.includes('a1'), 'se precargan significados y voces árabes');
  e.restaurar();
});

test('plan: combinada con «sólo guardadas» → traducción, únicamente las palabras guardadas (significado y árabe) y recitación', () => {
  const base = { modo: MODOS.COMBINADA, pausaMs: 0, pausaPalabraMs: 0, soloGuardadas: true };
  assert.equal(tipos(construirPlan(ale({ guardadas: [2, 0] }), base)), 'T S0 A0 S2 A2 R', 'en orden de aparición, sin duplicar');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1, 1, 7, -1] }), base)), 'T S1 A1 R', 'ignora repetidas y fuera de rango');
  const vacia = construirPlan(ale({ guardadas: [] }), { ...base, pausaMs: 300 });
  assert.equal(tipos(vacia), 'T _ R'); assert.match(vacia.avisos[0], /Sin palabras guardadas/);
  assert.equal(tipos(construirPlan(ale(), base)), 'T R', 'sin dato de guardadas = ninguna');
  // la opción sólo existe en el modo combinado; sin ella se reproducen todas
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), { ...base, modo: MODOS.PALABRA })), 'S0 A0 S1 A1 S2 A2');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), { ...base, soloGuardadas: false })), 'T S0 A0 S1 A1 S2 A2 R');
  // con repetición por palabra y glosas apagadas
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), { ...base, repPalabra: 2, glosas: false })), 'T A1 A1 R');
});
test('motor: «sólo guardadas» sólo precarga y reproduce las palabras guardadas', async () => {
  const e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false, soloGuardadas: true }, datos: () => ale({ guardadas: [1], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  const pre = []; e.controlador.precargar = u => pre.push(...u);
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 4; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'traduccion', 'arabe:a2', 'clip:0-null'], 'traducción, significado (voz) y árabe de la palabra 2, recitación');
  assert.ok(pre.includes('g2') && pre.includes('a2') && !pre.includes('a1') && !pre.includes('g1') && !pre.includes('a3'));
  e.restaurar();
});

test('plan: recitación con palabras guardadas → recitación hasta el INICIO de la palabra, palabra (quedo) + significado superpuestos, y la recitación sigue desde la palabra', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  // palabras: 0 → [0,500], 1 → [510,900], 2 → [910,1500]
  assert.equal(tipos(construirPlan(ale({ guardadas: [2] }), g)), 'T R[0-910] P2 R[1500-]', 'ej.: recita hasta antes de «al-ʿālamīn», superpone palabra (quedo)+significado y sigue DESPUÉS de la palabra, sin repetirla');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), g)), 'T R[0-510] P1 R[900-]');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1, 2] }), g)), 'T R[0-510] P12 R[1500-]', 'palabras seguidas = un grupo');
  assert.equal(tipos(construirPlan(ale({ guardadas: [2, 0] }), g)), 'T P0 R[500-910] P2 R[1500-]', 'una palabra guardada al inicio: se omite el tramo previo vacío y la recitación sigue tras la palabra');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1, 1, 9, -2] }), g)), 'T R[0-510] P1 R[900-]');
  const p = construirPlan(ale({ guardadas: [2] }), g).pasos.find(x => x.tipo === 'superpuesto');
  assert.deepEqual([p.desdeMs, p.hastaMs, p.volumenPalabra, p.volumenVoz], [910, 1500, 1, 0.45], 'la palabra suena de 910 a 1500 ms a volumen normal y su significado de fondo al 45 %');
  // sin pausas adicionales: sólo la de bloque tras la traducción
  const c = construirPlan(ale({ guardadas: [2] }), { ...g, pausaMs: 400, pausaPalabraMs: 120 });
  assert.equal(tipos(c), 'T _ R[0-910] P2 R[1500-]'); assert.deepEqual(c.pasos.filter(x => x.tipo === 'pausa').map(x => x.ms), [400]);
  // la recitación que se reanuda empieza en la palabra y el siguiente grupo NO la vuelve a disparar
  const pasos = construirPlan(ale({ nPalabras: 4, clips: [{ ini: 0, fin: 500 }, { ini: 510, fin: 900 }, { ini: 910, fin: 1400 }, { ini: 1410, fin: 2000 }], significados: ['a', 'b', 'c', 'd'], guardadas: [1, 3] }), g);
  assert.equal(tipos(pasos), 'T R[0-510] P1 R[900-1410] P3 R[2000-]', 'cada tramo empieza donde terminó la palabra anterior y acaba donde empieza la siguiente guardada: ninguna palabra se repite');
  assert.equal(pasos.pasos.filter(x => x.tipo === 'superpuesto').length, 2);
});
test('plan: recitación con palabras guardadas — casos sin intercalar (se recita completa y se avisa)', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  const sin = construirPlan(ale({ guardadas: [] }), g); assert.equal(tipos(sin), 'T R'); assert.match(sin.avisos[0], /Sin palabras guardadas/);
  const noFiable = construirPlan(ale({ guardadas: [1], palabrasFiables: false, clips: null }), g); assert.equal(tipos(noFiable), 'T R'); assert.match(noFiable.avisos[0], /segmentación fiable/);
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), { ...g, glosas: false })), 'T R', 'sin glosas no hay significados que superponer');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1], significados: ['a', '', 'c'] }), g)), 'T R', 'palabra guardada sin significado: no se intercala');
  assert.equal(tipos(construirPlan(ale({ guardadas: [2] }), { ...g, traduccion: false })), 'R[0-910] P2 R[1500-]');
  assert.equal(tipos(construirPlan(ale({ guardadas: [2] }), { ...g, repAleya: 2 })), 'T R[0-910] P2 R[1500-] R[0-910] P2 R[1500-]', 'repeticiones: se repite todo el recorrido');
});
test('plan: palabras guardadas seguidas forman un grupo y las separadas, cada una el suyo', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  const cuatro = o => ale({ nPalabras: 4, clips: [{ ini: 0, fin: 500 }, { ini: 510, fin: 900 }, { ini: 910, fin: 1400 }, { ini: 1410, fin: 2000 }], significados: ['a', 'b', 'c', 'd'], ...o });
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [1, 2] }), g)), 'T R[0-510] P12 R[1400-]');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 1, 2] }), g)), 'T P012 R[1400-]', 'tres seguidas desde el inicio');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 1, 3] }), g)), 'T P01 R[900-1410] P3 R[2000-]');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 2] }), g)), 'T P0 R[500-910] P2 R[1400-]', 'no contiguas: no se agrupan');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [2, 3] }), g)), 'T R[0-910] P23 R[2000-]', 'grupo al final');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [1, 2], significados: ['a', 'b', '', 'd'] }), g)), 'T R[0-510] P1 R[900-]', 'una guardada sin significado no entra al grupo');
});
test('motor: recitación con palabras guardadas — la palabra (quedo) y su significado se superponen y la recitación vuelve a la palabra', async () => {
  const e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  const pre = []; e.controlador.precargar = u => pre.push(...u);
  await e.motor.reproducir(0); await e.asentar();
  assert.deepEqual(e.armadas, [], 'durante la traducción aún no hay nada que armar (el siguiente paso es un tramo)');
  for (let k = 0; k < 4; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'clip:0-910', 'super:910-1500', 'clip:1500-null'], 'traducción · recitación hasta la palabra · SUPERPOSICIÓN (un solo paso) · recitación DESPUÉS de la palabra');
  assert.ok(!e.log.some(x => x.startsWith('significado')), 'el significado ya no es un paso aparte');
  const sp = e.supers[0];
  assert.deepEqual([sp.desdeMs, sp.hastaMs, sp.volumen, sp.volumenVoz, sp.regresarAMs], [910, 1500, 1, 0.45, 1500]);
  assert.deepEqual(sp.voces.map(v => [v.url, v.texto]), [['g3', 'c']], 'su significado, en el mismo paso');
  assert.ok(pre.includes('g3') && !pre.includes('g1'), 'sólo se precarga el significado de la palabra guardada');
  assert.ok(e.armadas.includes('g3'), 'la voz se deja armada antes de la superposición para que arranque a la vez');
  assert.deepEqual(e.clips.map(c => c.sinPausa), [true, false], 'el tramo que desemboca en la palabra NO detiene el audio (sin corte); el último sí termina');
  assert.equal(e.clips[0].fundidoMs, 0, 'y sin fundido de salida (no hay corte que suavizar)'); assert.equal(e.supers[0].toleranciaColaMs, undefined, 'la recitación nunca espera al significado');
  assert.equal(e.motor.estado, 'terminado');
  e.restaurar();
});
test('motor: la superposición de un grupo lleva sus significados en orden; y no hay otra reproducción aislada de la palabra', async () => {
  const e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false, traduccion: false, pausaPalabraMs: 80 }, datos: () => ale({ guardadas: [1, 2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 3; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['clip:0-510', 'super:510-1500', 'clip:1500-null']);
  assert.deepEqual(e.supers[0].voces.map(v => v.url), ['g2', 'g3']); assert.equal(e.supers[0].huecoMs, 80);
  assert.equal(e.log.filter(x => x.startsWith('arabe') || x.startsWith('traduccion')).length, 0, 'no hay voz árabe sintética ni reproducción aislada');
  e.restaurar();
});
test('motor: pausa/reanudación/salto durante la superposición', async () => {
  const e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false, traduccion: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar();       // empieza la superposición
  assert.equal(e.log.at(-1), 'super:910-1500');
  e.motor.pausar(); await e.asentar(); assert.equal(e.motor.estado, 'pausado'); assert.ok(e.pausado);
  e.motor.reanudar(); await e.asentar(); assert.equal(e.motor.estado, 'reproduciendo'); assert.ok(!e.pausado);
  assert.equal(e.log.filter(x => x === 'super:910-1500').length, 1, 'reanudar no repite la superposición');
  e.motor.siguiente(); await e.asentar();
  assert.ok(e.log.includes('cancelar:super:910-1500'), 'cambiar de aleya cancela la superposición pendiente'); assert.equal(e.motor.aleya, 1);
  e.restaurar();
});
test('motor: marcar una palabra en pausa NO reinicia la aleya: sigue desde el mismo instante y aplica el plan nuevo', async () => {
  // a) pausado en la recitación ANTES del grupo nuevo: sigue desde ahí hasta el inicio de la palabra
  let e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false, traduccion: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  await e.motor.reproducir(0); await e.asentar();
  assert.equal(e.log.at(-1), 'clip:0-910'); e.ponerTiempo(300); e.motor.pausar(); await e.asentar();
  const aleyas = e.eventos.filter(x => x.tipo === 'aleya').length;
  e.motor.replanificar({ guardadas: [1, 2] }); await e.asentar();
  assert.equal(e.motor.estado, 'pausado'); assert.equal(e.eventos.filter(x => x.tipo === 'aleya').length, aleyas, 'no se recarga la aleya'); assert.equal(e.motor.aleya, 0);
  assert.deepEqual(e.motor.plan.map(x => x.tipo + (x.significados ?? '')), ['tramo', 'superpuesto1,2', 'tramo']);
  e.motor.alternar(); await e.asentar(); assert.equal(e.log.at(-1), 'clip:300-510', 'continúa desde 300 ms hasta donde empieza el grupo, no desde 0');
  e.terminar(); await e.asentar(); assert.equal(e.log.at(-1), 'super:510-1500'); e.restaurar();
  // b) pausado DENTRO de la palabra recién marcada: se traduce ahora (no se salta)
  e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false, traduccion: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  await e.motor.reproducir(0); await e.asentar(); e.ponerTiempo(700); e.motor.pausar(); await e.asentar();
  e.motor.replanificar({ guardadas: [1, 2] }); await e.asentar(); e.motor.alternar(); await e.asentar();
  assert.equal(e.log.at(-1), 'super:510-1500', 'al marcar la palabra que acaba de sonar, su grupo se superpone ahora'); e.restaurar();
});
test('motor: re-plan en pausa — en la traducción la conserva; en un significado lo retoma; sonando no toca el plan', async () => {
  // a) pausa durante la traducción: sigue la MISMA operación (no se reinicia) y luego rige el plan nuevo
  let e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar(); e.motor.pausar(); await e.asentar();
  const llamadas = e.log.length; e.motor.replanificar({ guardadas: [0] }); await e.asentar();
  assert.equal(e.log.length, llamadas, 'no se cancela ni se relanza la traducción'); e.motor.alternar(); await e.asentar();
  e.terminar(); await e.asentar(); assert.equal(e.log.at(-1), 'super:0-500', 'tras la traducción rige el plan nuevo (palabra 1 guardada)'); e.restaurar();
  // b) combinada con «sólo guardadas»: pausa durante un significado → se retoma ese mismo significado
  e = entorno({ prefs: { modo: MODOS.COMBINADA, autoavance: false, soloGuardadas: true }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar();
  assert.equal(e.log.at(-1), 'significado:c'); e.motor.pausar(); await e.asentar();
  e.motor.replanificar({ guardadas: [1, 2] }); await e.asentar(); e.motor.alternar(); await e.asentar();
  assert.equal(e.log.at(-1), 'significado:c', 'sigue en el significado de la palabra 3'); e.restaurar();
  // c) sonando: el plan no cambia (lo nuevo vale desde la próxima pasada)
  e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar();
  const antes = JSON.stringify(e.motor.plan); e.motor.replanificar({ guardadas: [0, 1, 2] }); assert.equal(JSON.stringify(e.motor.plan), antes); assert.equal(e.motor.estado, 'reproduciendo'); e.restaurar();
});

test('el audio de silencio que desbloquea la reproducción es de 44,1 kHz (no 8 kHz, que sonaba «de tarro» en el primer audio)', async () => {
  const fs = await import('node:fs'), src = fs.readFileSync(new URL('../escucha/audio.js', import.meta.url), 'utf8');
  assert.match(src, /setUint32\(24, 44100, true\)/); assert.doesNotMatch(src, /setUint32\(24, 8000/);
});
