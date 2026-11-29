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
const tipos = plan => plan.pasos.map(p => p.tipo === 'palabra' ? 'P' + p.i : p.tipo === 'palabraVoz' ? 'A' + p.i : p.tipo === 'tramo' ? 'R[' + p.desdeMs + '-' + (p.hastaMs ?? '') + ']' : p.tipo === 'significado' ? 'S' + p.i : p.tipo === 'recitacion' ? 'R' : p.tipo === 'traduccion' ? 'T' : '_').join(' ');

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
  let tiempo = null;
  const controlador = {
    tiempoMs: () => tiempo,
    reproducirClip: d => op(`clip:${d.desdeMs}-${d.hastaMs}`, d),
    hablar: d => { velocidades.push(d.velocidad); return op(d.lang === 'ar-SA' ? 'arabe:' + d.url : 'traduccion', d); }, hablarLocal: d => { velocidades.push(d.velocidad); return op('significado:' + d.texto, d); },
    pausar() { pausado = true; log.push('pausar'); }, reanudar() { pausado = false; log.push('reanudar'); },
    cancelar() { if (activa) { const a = activa; activa = null; log.push('cancelar:' + a.nombre); a.res('cancelado'); } }
  };
  const terminar = (r = 'ok') => { const a = activa; assert.ok(a, 'no hay audio activo'); activa = null; a.res(r); };
  const asentar = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const motor = crearMotor({ controlador, total, obtenerAleya: async i => datos(i), alEvento: e => eventos.push(e), temporizador, prefs: { pausaMs: 0, pausaPalabraMs: 0, ...prefs } });
  return { motor, log, eventos, controlador, velocidades, ponerTiempo: t => { tiempo = t; }, terminar, asentar, adelantar, get activa() { return activa; }, get pausado() { return pausado; }, restaurar: () => { Date.now = orig; } };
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

test('plan: recitación con palabras guardadas → se recita hasta el final de la palabra, se dice su significado y se repite esa palabra', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  // palabras: 0 → [0,500], 1 → [510,900], 2 → [910,1500]
  assert.equal(tipos(construirPlan(ale({ guardadas: [2] }), g)), 'T R[0-1500] S2 R[910-]', 'ej.: recita hasta «al-ʿālamīn» incluida, dice el significado y recita «al-ʿālamīn» otra vez');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), g)), 'T R[0-900] S1 R[510-]', 'tras el significado se repite la palabra y sigue el resto');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1, 2] }), g)), 'T R[0-1500] S1 S2 R[510-]', 'dos palabras guardadas seguidas = un grupo: se recitan juntas, se traducen juntas y se vuelven a recitar juntas');
  assert.equal(tipos(construirPlan(ale({ guardadas: [2, 0] }), g)), 'T R[0-500] S0 R[0-1500] S2 R[910-]', 'orden de aparición; la 1.ª palabra se pronuncia completa antes de su significado');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1, 1, 9, -2] }), g)), 'T R[0-900] S1 R[510-]');
  const c = construirPlan(ale({ guardadas: [2] }), { ...g, pausaMs: 400, pausaPalabraMs: 120 });
  assert.equal(tipos(c), 'T _ R[0-1500] _ S2 _ R[910-]'); assert.deepEqual(c.pasos.filter(x => x.tipo === 'pausa').map(x => x.ms), [400, 120, 120]);
});
test('plan: recitación con palabras guardadas — casos sin intercalar (se recita completa y se avisa)', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  const sin = construirPlan(ale({ guardadas: [] }), g); assert.equal(tipos(sin), 'T R'); assert.match(sin.avisos[0], /Sin palabras guardadas/);
  const noFiable = construirPlan(ale({ guardadas: [1], palabrasFiables: false, clips: null }), g); assert.equal(tipos(noFiable), 'T R'); assert.match(noFiable.avisos[0], /segmentación fiable/);
  assert.equal(tipos(construirPlan(ale({ guardadas: [1] }), { ...g, glosas: false })), 'T R', 'sin glosas no hay significados que intercalar');
  assert.equal(tipos(construirPlan(ale({ guardadas: [1], significados: ['a', '', 'c'] }), g)), 'T R', 'palabra guardada sin significado: no se intercala');
  assert.equal(tipos(construirPlan(ale({ guardadas: [2] }), { ...g, traduccion: false })), 'R[0-1500] S2 R[910-]');
  // repeticiones por aleya: se repite todo el recorrido intercalado
  const r = construirPlan(ale({ guardadas: [2] }), { ...g, repAleya: 2 }); assert.equal(tipos(r), 'T R[0-1500] S2 R[910-] R[0-1500] S2 R[910-]');
});
test('motor: recitación con palabras guardadas ejecuta tramos reales y el significado en el punto exacto', async () => {
  const e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  const pre = []; e.controlador.precargar = u => pre.push(...u);
  await e.motor.reproducir(0); await e.asentar();
  for (let k = 0; k < 4; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')), ['traduccion', 'clip:0-1500', 'traduccion', 'clip:910-null'], 'traducción · recitación hasta el final de la palabra · significado (voz) · recitación que vuelve a la palabra');
  assert.ok(pre.includes('g3') && !pre.includes('g1'), 'sólo se precarga el significado de la palabra guardada');
  assert.equal(e.motor.estado, 'terminado');
  e.restaurar();
});

test('plan: palabras guardadas seguidas forman un grupo (recitación del grupo → sus significados → el grupo otra vez y el resto)', () => {
  const g = { modo: MODOS.GUARDADAS, pausaMs: 0, pausaPalabraMs: 0 };
  const cuatro = o => ale({ nPalabras: 4, clips: [{ ini: 0, fin: 500 }, { ini: 510, fin: 900 }, { ini: 910, fin: 1400 }, { ini: 1410, fin: 2000 }], significados: ['a', 'b', 'c', 'd'], ...o });
  // Ej. 1:5 (iyyaka · na'budu · wa·iyyaka · nasta'inu) con las palabras 2 y 3 guardadas
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [1, 2] }), g)), 'T R[0-1400] S1 S2 R[510-]');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 1, 2] }), g)), 'T R[0-1400] S0 S1 S2 R[0-]', 'tres seguidas');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 1, 3] }), g)), 'T R[0-900] S0 S1 R[0-2000] S3 R[1410-]', 'un grupo y una palabra suelta: cada uno por separado');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [0, 2] }), g)), 'T R[0-500] S0 R[0-1400] S2 R[910-]', 'no contiguas: no se agrupan');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [2, 3] }), g)), 'T R[0-2000] S2 S3 R[910-]', 'grupo al final');
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [1, 2], significados: ['a', 'b', '', 'd'] }), g)), 'T R[0-900] S1 R[510-]', 'una guardada sin significado no entra al grupo');
  const c = construirPlan(cuatro({ guardadas: [1, 2] }), { ...g, pausaMs: 400, pausaPalabraMs: 120 });
  assert.equal(tipos(c), 'T _ R[0-1400] _ S1 _ S2 _ R[510-]'); assert.deepEqual(c.pasos.filter(x => x.tipo === 'pausa').map(x => x.ms), [400, 120, 120, 120]);
  assert.equal(tipos(construirPlan(cuatro({ guardadas: [1, 2] }), { ...g, repAleya: 2 })), 'T R[0-1400] S1 S2 R[510-] R[0-1400] S1 S2 R[510-]');
});

test('motor: marcar una palabra en pausa NO reinicia la aleya: sigue desde el mismo instante de la recitación y aplica el plan nuevo', async () => {
  const e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2], urlsSignificado: ['g1', 'g2', 'g3'] }) });
  await e.motor.reproducir(0); await e.asentar();
  e.terminar(); await e.asentar();                                  // termina la traducción → empieza el tramo [0-1500]
  assert.equal(e.log.at(-1), 'clip:0-1500');
  e.ponerTiempo(700); e.motor.pausar(); await e.asentar();
  const eventosAntes = e.eventos.filter(x => x.tipo === 'aleya').length;
  e.motor.replanificar({ guardadas: [1, 2] });                       // el usuario marca la palabra 2 (seguida de la 3) con la escucha en pausa
  await e.asentar();
  assert.equal(e.motor.estado, 'pausado'); assert.equal(e.eventos.filter(x => x.tipo === 'aleya').length, eventosAntes, 'no se recarga ni se repinta la aleya');
  assert.equal(e.motor.aleya, 0);
  assert.deepEqual(e.motor.plan.filter(x => x.tipo !== 'pausa').map(x => x.tipo + (x.i ?? '') + (x.desdeMs !== undefined ? `[${x.desdeMs}-${x.hastaMs ?? ''}]` : '')), ['traduccion', 'tramo[0-1500]', 'significado1', 'significado2', 'tramo[510-]'], 'plan nuevo: las dos palabras forman un grupo');
  e.motor.alternar(); await e.asentar();
  assert.equal(e.log.at(-1), 'clip:700-1500', 'continúa desde 700 ms, no desde el principio');
  assert.ok(!e.log.slice(-3).includes('traduccion') || e.log.at(-1) === 'clip:700-1500');
  for (let k = 0; k < 4; k++) { e.terminar(); await e.asentar(); }
  assert.deepEqual(e.log.filter(x => !x.startsWith('cancelar')).slice(-4), ['clip:700-1500', 'traduccion', 'traduccion', 'clip:510-null'], 'después, los dos significados y la recitación del grupo');
  e.restaurar();
});
test('motor: re-plan en pausa — en la traducción la conserva; en un significado lo retoma; sonando no toca el plan', async () => {
  // a) pausa durante la traducción: sigue la MISMA operación (no se reinicia) y luego rige el plan nuevo
  let e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar(); e.motor.pausar(); await e.asentar();
  const llamadas = e.log.length; e.motor.replanificar({ guardadas: [0] }); await e.asentar();
  assert.equal(e.log.length, llamadas, 'no se cancela ni se relanza la traducción'); e.motor.alternar(); await e.asentar();
  e.terminar(); await e.asentar(); assert.equal(e.log.at(-1), 'clip:0-500', 'tras la traducción rige el plan nuevo (palabra 1 guardada)'); e.restaurar();
  // b) pausa durante un significado: se retoma ese mismo significado
  e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar(); e.terminar(); await e.asentar(); e.ponerTiempo(1500); e.terminar(); await e.asentar();
  assert.equal(e.log.at(-1), 'significado:c'); e.motor.pausar(); await e.asentar();
  e.motor.replanificar({ guardadas: [1, 2] }); await e.asentar(); e.motor.alternar(); await e.asentar();
  assert.equal(e.log.at(-1), 'significado:c', 'sigue en el significado de la palabra 3'); e.restaurar();
  // c) sonando: el plan no cambia (lo nuevo vale desde la próxima pasada)
  e = entorno({ prefs: { modo: MODOS.GUARDADAS, autoavance: false }, datos: () => ale({ guardadas: [2] }) });
  await e.motor.reproducir(0); await e.asentar();
  const antes = JSON.stringify(e.motor.plan); e.motor.replanificar({ guardadas: [0, 1, 2] }); assert.equal(JSON.stringify(e.motor.plan), antes); assert.equal(e.motor.estado, 'reproduciendo'); e.restaurar();
});
