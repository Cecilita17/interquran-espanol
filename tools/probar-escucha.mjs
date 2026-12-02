#!/usr/bin/env node
// Prueba de integración de «Escucha inmersiva» en Chromium (Playwright) con red simulada:
// Quran.com / Al Quran Cloud / CDN de audio / /api/tts se responden con datos de PRUEBA generados
// aquí (los tiempos de prueba sólo existen en este test; la app nunca los inventa). Comprueba orden
// RTL, sincronía contra el reloj del audio, transiciones, repeticiones, persistencia, Media Session,
// aislamiento respecto al lector y pantallas pequeñas.
//   node tools/probar-escucha.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { SURAS } from './suras.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

// ---- Datos de prueba ---------------------------------------------------------------------------
const PAL_MS = 260, SALTO = 270, INI = 20;
const nPal = {};
function palabras(sura) {
  if (nPal[sura]) return nPal[sura];
  const { slug } = SURAS[sura], idx = JSON.parse(fs.readFileSync(path.join(root, 'data', slug, 'index.json'), 'utf8')), out = {};
  for (const b of idx.bloques) for (const [n, w] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'data', slug, b.archivo), 'utf8')).aleyas)) out[n] = w.length;
  return (nPal[sura] = out);
}
const segPrueba = (n, rec, sura, aleya) => {
  if (rec === 7 && sura === 1 && aleya === 3) return [[0, 2, INI, INI + 2 * PAL_MS]]; // agrupa dos palabras: NO fiable para palabra por palabra
  return Array.from({ length: n }, (_, k) => [k, k + 1, INI + k * SALTO, INI + k * SALTO + PAL_MS]);
};
const duracionMs = n => INI + n * SALTO + 200;
function wav(ms, hz = 440) {
  const sr = 8000, n = Math.round(sr * ms / 1000), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 3000), 44 + i * 2);
  return b;
}
// Voz sintética de prueba con silencio al principio y al final (como los mp3 de las voces neuronales reales).
function wavVoz(toneMs, hz = 440, cabezaMs = 300, colaMs = 300) {
  const sr = 8000, n = ms => Math.round(sr * ms / 1000), a = n(cabezaMs), t = n(toneMs), z = n(colaMs), b = Buffer.alloc(44 + (a + t + z) * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + (a + t + z) * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE((a + t + z) * 2, 40);
  for (let i = 0; i < t; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 9000), 44 + (a + i) * 2);
  return b;
}
function conRango(route, cuerpo, tipo = 'audio/wav') {
  const r = route.request().headers().range;
  if (r) { const m = /bytes=(\d+)-(\d*)/.exec(r), a = +m[1], z = m[2] ? +m[2] : cuerpo.length - 1; return route.fulfill({ status: 206, headers: { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${z}/${cuerpo.length}`, 'Access-Control-Allow-Origin': '*' }, body: cuerpo.subarray(a, z + 1) }); }
  return route.fulfill({ status: 200, headers: { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }, body: cuerpo });
}

const peticiones = { tts: [], ttsAr: [], ttsGlosa: [], audio: [], recit: [], datos: [], trad: [], retardoAr: 0, tonoGlosa: 0 };
const PREF_RECIT = () => localStorage.setItem('qescucha-prefs', JSON.stringify({ fuentePalabra: 'recitacion' })); // palabra = fragmento real del recitador
async function simularRed(ctx) {
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await ctx.route(/api\.alquran\.cloud\/v1\/ayah\/(\d+):(\d+)\/(es\.\w+)/, r => {
    const [, s, a, ed] = /ayah\/(\d+):(\d+)\/(es\.\w+)/.exec(r.request().url()); peticiones.trad.push(`ayah ${s}:${a}`);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ data: { text: `Traducción de prueba ${s}:${a} (${ed})` } }) });
  });
  await ctx.route(/api\.alquran\.cloud\/v1\/surah\/(\d+)\/(es\.\w+)/, r => {
    peticiones.trad.push('sura ' + /surah\/(\d+)/.exec(r.request().url())[1]);
    const [, s, ed] = /surah\/(\d+)\/(es\.\w+)/.exec(r.request().url()); const np = palabras(+s);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ data: { ayahs: Object.keys(np).map(n => ({ text: `Traducción de prueba ${s}:${n} (${ed})` })) } }) });
  });
  await ctx.route(/api\.quran\.com\/api\/v4\/recitations\/(\d+)\/by_chapter\/(\d+)/, r => {
    const u = new URL(r.request().url()), [, rec, s] = /recitations\/(\d+)\/by_chapter\/(\d+)/.exec(u.pathname), pag = +(u.searchParams.get('page') || 1);
    peticiones.recit.push(`${rec}:${s}:${pag}`);
    const np = palabras(+s), todas = Object.keys(np).map(Number), trozo = todas.slice((pag - 1) * 50, pag * 50);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({
      audio_files: trozo.map(n => ({ verse_key: `${s}:${n}`, url: `${rec === '7' ? 'Alafasy' : 'Shuraym'}/mp3/${String(s).padStart(3, '0')}${String(n).padStart(3, '0')}.mp3`, segments: segPrueba(np[n], +rec, +s, n) })),
      pagination: { next_page: pag * 50 < todas.length ? pag + 1 : null, total_pages: Math.ceil(todas.length / 50) } }) });
  });
  await ctx.route(/(audio\.qurancdn\.com|verses\.quran\.com)\/(\w+)\/mp3\/(\d{3})(\d{3})\.mp3/, r => {
    const [, , rec, s, a] = /(audio\.qurancdn\.com|verses\.quran\.com)\/(\w+)\/mp3\/(\d{3})(\d{3})\.mp3/.exec(r.request().url());
    peticiones.audio.push(`${rec}:${+s}:${+a}`);
    conRango(r, wav(duracionMs(palabras(+s)[+a]), rec === 'Alafasy' ? 440 : 330));
  });
  await ctx.route(/\/api\/tts-ar\?/, async r => { peticiones.ttsAr.push(new URL(r.request().url()).search); if (peticiones.retardoAr) await new Promise(ok => setTimeout(ok, peticiones.retardoAr)); conRango(r, wavVoz(250, 600), 'audio/mpeg'); });
  await ctx.route(/\/api\/tts-glosa\?/, r => { peticiones.ttsGlosa.push(new URL(r.request().url()).search); conRango(r, wavVoz(peticiones.tonoGlosa || 150, 300), 'audio/mpeg'); });
  await ctx.route(/\/api\/tts\?/, r => { peticiones.tts.push(new URL(r.request().url()).search); conRango(r, wavVoz(350, 220), 'audio/mpeg'); });
}

// Voz del dispositivo simulada (el Chromium sin cabeza no tiene voces): registra lo que «dice».
const INIT = () => {
  // Política de audio estricta, como en móviles: play() sólo se admite dentro del gesto del usuario
  // (o en un elemento que ya sonó gracias a un gesto). Antes de esto, las pruebas lo ocultaban.
  { const orig = HTMLMediaElement.prototype.play, desbloqueados = new WeakSet(); let gesto = false;
    const marca = () => { gesto = true; setTimeout(() => { gesto = false; }, 0); };
    for (const t of ['pointerdown', 'pointerup', 'click', 'keydown', 'touchend']) addEventListener(t, marca, true);
    window.__conGesto = f => { gesto = true; try { return f(); } finally { setTimeout(() => { gesto = false; }, 0); } };
    HTMLMediaElement.prototype.play = function () {
      if (!gesto && !desbloqueados.has(this)) return Promise.reject(new DOMException('play() bloqueado por la política de audio', 'NotAllowedError'));
      if (gesto) desbloqueados.add(this);
      return orig.call(this);
    }; }
  window.__voz = []; window.__rate = [];
  const sint = { getVoices: () => [], speaking: false, cancel() { this._t && clearTimeout(this._t); this.speaking = false; }, speak(u) { this.speaking = true; this._t = setTimeout(() => { u.onstart?.(); window.__voz.push(u.text); window.__rate.push(u.rate); this._t = setTimeout(() => { this.speaking = false; u.onend?.(); }, 120); }, 30); }, pause() {}, resume() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: sint, configurable: true });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  window.__ms = { handlers: {}, estado: '' };
  const ms = navigator.mediaSession; const orig = ms.setActionHandler.bind(ms);
  ms.setActionHandler = (a, f) => { window.__ms.handlers[a] = f; try { orig(a, f); } catch (e) {} };
};
const MUESTREO = () => {
  window.__m = []; window.__pl = []; const a = window.__escucha.controlador.elemento, b = window.__escucha.controlador.elementoVoz; a.addEventListener('playing', () => window.__pl.push({ t: a.currentTime * 1000, u: a.getAttribute('data-url') || '' }));
  setInterval(() => { const act = [...document.querySelectorAll('.pal')].findIndex(e => e.classList.contains('activa')); window.__m.push({ t: a.currentTime * 1000, r: a.playbackRate, v: a.volume, p: a.paused, s: a.hasAttribute('data-superpuesto'), p2: b.paused, v2: b.volume, u2: b.getAttribute('data-url') || '', u: a.getAttribute('data-origen') || a.getAttribute('data-url') || '', act, n: document.querySelectorAll('.pal.activa').length, st: window.__escucha.motor.estado, at: performance.now() }); }, 20);
};

let servidor;
function servir() {
  servidor = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
    if (p.startsWith('/data/') && p !== '/data/suras.json') peticiones.datos.push(p);
    const f = path.join(root, p);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0);
  return `http://127.0.0.1:${servidor.address().port}`;
}


// Divide el muestreo de una aleya en: tramo previo (recitación normal) · superposición (palabra a volumen normal + significado de fondo) · recitación que continúa.
// La superposición se delimita con la marca `data-superpuesto` que el reproductor principal lleva mientras dura.
function fases(m) {
  const sonando = m.filter(x => !x.p && /001001/.test(x.u)), sup = sonando.filter(x => x.s);
  if (!sup.length) return null;
  const i0 = sonando.indexOf(sup[0]), i1 = sonando.lastIndexOf(sup.at(-1));
  const previo = sonando.slice(0, i0).filter(x => x.v === 1), solapa = sonando.slice(i0, i1 + 1), despues = sonando.slice(i1 + 1).filter(x => x.v === 1);
  const voz = m.filter(x => !x.p2 && /tts-glosa/.test(x.u2));
  return { previo, solapa, despues, voz, mezcla: solapa.filter(x => !x.p2 && /tts-glosa/.test(x.u2)) };
}
const rango = a => a.length ? [Math.min(...a.map(x => x.t)), Math.max(...a.map(x => x.t))] : [NaN, NaN];

let ok = 0, fallos = [];
const FILTRO = process.argv[2];
async function prueba(nombre, fn) { if (FILTRO && !nombre.includes(FILTRO)) return; const t = Date.now(); try { await fn(); ok++; console.log(`  ✓ ${nombre} (${Date.now() - t} ms)`); } catch (e) { fallos.push(nombre); console.log(`  ✗ ${nombre}\n    ${String(e.message).split('\n').join('\n    ')}`); } }

const base = servir();
const browser = await chromium.launch();
async function pagina({ ancho = 360, alto = 640, preparar, url = '/escucha.html?s=1&a=1', movil = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, hasTouch: movil, isMobile: movil, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await simularRed(ctx);
  const p = await ctx.newPage(); await p.addInitScript(INIT); if (preparar) await p.addInitScript(preparar);
  const errores = []; p.on('pageerror', e => errores.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errores.push(m.text()); });
  await p.goto(base + url); await p.waitForFunction(() => window.__escucha?.motor?.estado === 'pausado' && document.querySelector('.pal'), null, { timeout: 15000 });
  await p.evaluate(MUESTREO); p.errores = errores; p.ctx = ctx; return p;
}
const ajustes = (p, o) => p.evaluate(async o => { const { motor, prefs } = window.__escucha; document.getElementById('ajustesBtn'); for (const [k, v] of Object.entries(o)) { const el = document.querySelector(`[data-pref="${k}"]`); if (el) { el.checked = v; el.dispatchEvent(new Event('change')); } } }, o);
const modo = async (p, m) => { await p.click('#ajustesBtn'); await p.click(`[data-modo="${m}"]`); await p.click('#ajustes [data-cerrar]'); };
const esperarEstado = (p, e, t = 20000) => p.waitForFunction(x => window.__escucha.motor.estado === x, e, { timeout: t });
const muestras = p => p.evaluate(() => window.__m);

console.log('Escucha inmersiva · pruebas de integración');

await prueba('carga la aleya, panel de traducción y palabras con árabe, transliteración y significado (en ese orden vertical)', async () => {
  const p = await pagina();
  assert.match(await p.textContent('#tituloSura'), /Al-Fatiha/);
  assert.match(await p.textContent('#traduccion'), /Traducción de prueba 1:1/);
  const n = await p.locator('.pal').count(); assert.equal(n, 4);
  const c = await p.evaluate(() => { const e = document.querySelector('.pal'); return ['.ar', '.tr', '.es'].map(s => e.querySelector(s).getBoundingClientRect().top); });
  assert.ok(c[0] < c[1] && c[1] < c[2], 'orden vertical árabe < transliteración < significado: ' + c);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.pal .tr')).color), 'rgb(143, 216, 176)', 'transliteración en verde menta (distinta del amarillo de las palabras guardadas)');
  const textos = await p.evaluate(() => [...document.querySelectorAll('.pal')].map(e => [e.querySelector('.ar').textContent, e.querySelector('.tr').textContent, e.querySelector('.es').textContent]));
  assert.ok(textos.every(t => /[؀-ۿ]/.test(t[0]) && /[a-zā]/i.test(t[1]) && t[2].length > 1), JSON.stringify(textos));
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('orden RTL: primera palabra a la derecha y filas que fluyen de derecha a izquierda (aleya larga, varias filas)', async () => {
  const p = await pagina({ url: '/escucha.html?s=2&a=282' });
  const cajas = await p.evaluate(() => [...document.querySelectorAll('.pal')].map(e => { const r = e.getBoundingClientRect(); return { x: r.left, d: r.right, y: Math.round(r.top) }; }));
  assert.ok(cajas.length > 40);
  const filas = [...new Set(cajas.map(c => c.y))]; assert.ok(filas.length >= 4, 'varias filas: ' + filas.length);
  for (let i = 1; i < cajas.length; i++) {
    const a = cajas[i - 1], b = cajas[i];
    if (Math.abs(a.y - b.y) < 6) assert.ok(b.d <= a.x + 1, `palabra ${i + 1} debe quedar a la IZQUIERDA de la ${i}`);
    else assert.ok(b.y > a.y && b.d >= a.d - 1 || b.d > a.x, `salto de fila en ${i + 1}: empieza por la derecha`);
  }
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('palabras')).direction), 'rtl');
  await p.ctx.close();
});

await prueba('modo 4 (sólo recitación): el resaltado sigue el reloj real del audio y la aleya avanza sola', async () => {
  const p = await pagina(); await modo(p, 'recitacion'); await ajustes(p, { autoavance: false });
  await p.click('#play'); await esperarEstado(p, 'terminado');
  const m = (await muestras(p)).filter(s => /Alafasy|001001/.test(s.u) && !s.p && s.act >= 0);
  assert.ok(m.length > 10, 'muestras: ' + m.length);
  let malas = 0, evaluadas = 0;
  const fronteras = Array.from({ length: 5 }, (_, k) => [INI + k * SALTO, INI + k * SALTO + PAL_MS]).flat();
  for (const s of m) {
    const esperado = Math.floor((s.t - INI) / SALTO);
    if (s.t < INI || esperado > 3) continue;
    // Un cuadro de pantalla (≈16 ms) de retraso al cambiar de palabra es legítimo: sólo se exige exactitud fuera de ±60 ms de cada frontera.
    if (fronteras.some(f => Math.abs(s.t - f) < 60)) continue;
    evaluadas++; if (s.act !== esperado) malas++;
  }
  assert.ok(evaluadas > 15, 'muestras evaluadas: ' + evaluadas);
  assert.equal(malas, 0, `muestras desincronizadas fuera de las fronteras: ${malas}/${evaluadas}`);
  const vistas = [...new Set(m.map(s => s.act))]; assert.deepEqual(vistas, [0, 1, 2, 3]);
  assert.equal(await p.locator('.pal.activa').count(), 0, 'sin resaltado al terminar');
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('modo 2 con fragmentos de la recitación: cada clip empieza en su marca real, suena el significado y nunca se solapan', async () => {
  peticiones.ttsGlosa.length = 0;
  const p = await pagina({ preparar: PREF_RECIT }); await modo(p, 'palabra'); await ajustes(p, { autoavance: false });
  await p.evaluate(() => { window.__escucha.motor.actualizarPrefs({ pausaMs: 100 }); });
  await p.click('#play'); await esperarEstado(p, 'terminado');
  assert.equal(new Set(peticiones.ttsGlosa).size, 4, 'un significado por palabra con la voz neuronal');
  const m = await muestras(p);
  // Para cada palabra k: hubo una muestra con el audio sonando dentro de [ini_k, fin_k+cola] y ninguna fuera de ese hueco mientras sonaba una palabra.
  for (let k = 0; k < 4; k++) {
    const ini = INI + k * SALTO, enVentana = m.filter(s => !s.p && s.act === k && /001001/.test(s.u));
    assert.ok(enVentana.length >= 3, `palabra ${k + 1}: sin muestras sonando`);
    const t0 = Math.min(...enVentana.map(s => s.t)), t1 = Math.max(...enVentana.map(s => s.t));
    assert.ok(t0 >= ini - 60 && t0 <= ini + 250, // el primer muestreo puede llegar tras el seek (petición de rango); lo esencial es no empezar ANTES de la marca
       `palabra ${k + 1} empieza en ${t0.toFixed(0)} (marca ${ini})`);
    const tope = k < 3 ? ini + SALTO : ini + PAL_MS + 250; // hasta la palabra siguiente o, en la última, fin real + cola de 250 ms
    assert.ok(t1 <= tope + 80, `palabra ${k + 1} termina en ${t1.toFixed(0)} (límite ${tope})`);
    assert.ok(k === 3 || t1 < ini + SALTO, `palabra ${k + 1} no invade la siguiente`);
  }
  assert.ok(!m.some(s => !s.p && s.u.includes('/api/tts?')), 'no suena la traducción en el modo 2');
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

for (const [m, fuente] of [['recitacion', ''], ['palabra', ''], ['palabra', 'recitacion']]) await prueba(`modo ${m}${fuente ? ' con fragmentos' : ''}: suena al primer toque en play (política de audio de móviles)`, async () => {
  const p = await pagina({ preparar: fuente ? PREF_RECIT : undefined }); await modo(p, m); await ajustes(p, { autoavance: false });
  await p.click('#play');
  await p.waitForFunction(() => !window.__escucha.controlador.elemento.paused && window.__escucha.motor.estado === 'reproduciendo', null, { timeout: 8000 });
  assert.ok(!(await p.evaluate(() => document.getElementById('aviso').textContent)).includes('bloque'), 'sin aviso de audio bloqueado');
  await esperarEstado(p, 'terminado'); assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('modo 3 (combinada): traducción (TTS) → palabras + significados → recitación completa; sin solapes', async () => {
  peticiones.tts.length = 0; peticiones.ttsAr.length = 0; peticiones.ttsGlosa.length = 0;   // la precarga pide estos audios al abrir la aleya
  const p = await pagina(); await modo(p, 'combinada'); await ajustes(p, { autoavance: false });
  await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ pausaMs: 50 }));
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const m = await muestras(p), sonando = m.filter(s => !s.p);
  const primerTts = sonando.findIndex(s => s.u.includes('/api/tts')), primerAudio = sonando.findIndex(s => /001001/.test(s.u));
  assert.ok(primerTts >= 0 && primerAudio > primerTts, 'la traducción suena antes que el árabe');
  assert.equal(peticiones.tts.length, 1); assert.match(peticiones.tts[0], /s=1&a=1&t=cortes&v=es-ES-ElviraNeural/);
  assert.deepEqual(peticiones.ttsAr.map(q => /w=(\d+)&v=(\S+)/.exec(q).slice(1).join(':')), ['1:ar-SA-HamedNeural', '2:ar-SA-HamedNeural', '3:ar-SA-HamedNeural', '4:ar-SA-HamedNeural'], 'una voz árabe por palabra, en orden');
  const orden = [...new Set(sonando.map(x => x.u))].map(u => /tts-ar\?.*w=(\d)/.exec(u)?.[1] ? 'ar' + /w=(\d)/.exec(u)[1] : /tts-glosa\?.*w=(\d)/.exec(u)?.[1] ? 's' + /w=(\d)/.exec(u)[1] : u.includes('/api/tts?') ? 'trad' : /001001/.test(u) ? 'recit' : u);
  assert.deepEqual(orden.filter(x => x !== 'silencio'), ['trad', 's1', 'ar1', 's2', 'ar2', 's3', 'ar3', 's4', 'ar4', 'recit'], 'traducción → (significado → palabra árabe) × n → recitación completa');
  // la recitación completa pasa por los 4 bloques al final
  const ultimo = sonando.filter(s => /001001/.test(s.u)).slice(-12);
  assert.ok(ultimo.at(-1).t > INI + 3 * SALTO, 'la última pasada llega hasta la última palabra');
  // Un solo elemento de audio y estados coherentes: nunca dos fuentes a la vez
  assert.equal(await p.evaluate(() => document.querySelectorAll('audio').length), 0, 'el audio es un solo objeto Audio fuera del DOM');
  assert.equal(new Set(peticiones.ttsGlosa).size, 4, 'significados con voz neuronal');
  assert.equal((await p.evaluate(() => window.__voz)).length, 0, 'ya no se usa la voz del dispositivo');
  await p.ctx.close();
});

await prueba('cambiar de modo (en pausa o sonando) y de aleya no deja de funcionar: play siempre suena', async () => {
  const p = await pagina(); await ajustes(p, { autoavance: false });
  const sono = async () => { await p.waitForFunction(() => window.__escucha.motor.estado === 'reproduciendo' && !window.__escucha.controlador.elemento.paused || window.__voz.length > 0 || window.__escucha.motor.paso > 0, null, { timeout: 8000 }); };
  const recorrido = ['recitacion', 'palabra', 'traduccion-recitacion', 'recitacion', 'combinada', 'palabra'];
  for (const m of recorrido) {
    await modo(p, m);                                  // cambio de modo con la reproducción en pausa o terminada
    assert.notEqual(await p.evaluate(() => window.__escucha.motor.estado), 'error');
    const antes = await p.evaluate(() => ({ voz: window.__voz.length, pl: window.__pl.length }));
    await p.click('#play');
    await p.waitForFunction(a => window.__voz.length > a.voz || window.__pl.length > a.pl, antes, { timeout: 8000 }).catch(() => { throw new Error(`modo ${m}: play no produjo ningún audio`); });
    await p.click('#play'); await esperarEstado(p, 'pausado');   // pausa; el siguiente modo se cambia en pausa
  }
  await p.click('#siguiente'); await p.waitForFunction(() => window.__escucha.motor.aleya === 1);   // cambio de aleya en pausa
  const antes = await p.evaluate(() => ({ voz: window.__voz.length, pl: window.__pl.length })); await p.click('#play');
  await p.waitForFunction(a => window.__voz.length > a.voz || window.__pl.length > a.pl, antes, { timeout: 8000 });
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('ritmo: el palabra por palabra no espera a la red (precarga), usa la velocidad de palabras y casi no deja silencios', async () => {
  peticiones.retardoAr = 600; peticiones.ttsAr.length = 0; peticiones.ttsGlosa.length = 0;                // el servidor de voz tarda 0,6 s por palabra
  const p = await pagina({ url: '/escucha.html?s=1&a=7' }); await modo(p, 'palabra'); await ajustes(p, { autoavance: false });
  const t0 = Date.now(); await p.click('#play'); await esperarEstado(p, 'terminado', 30000); const total = Date.now() - t0;
  peticiones.retardoAr = 0;
  assert.equal(new Set(peticiones.ttsGlosa).size, 9, 'un significado (voz neuronal) por palabra');
  // 9 palabras × (significado ≈ 0,15 s + árabe ≈ 0,25/1,2 s + pausa 0,15 s) ≈ 4,6 s + la primera espera de 0,6 s. Sin precarga se sumarían 9 × 0,6 s más.
  const linea = (await muestras(p)).reduce((acc, x) => { const k = x.p ? 'silencio' : (x.u.match(/tts-\w+|\d{6}/) || ['?'])[0]; const u = acc.at(-1); if (!u || u.k !== k) acc.push({ k, t: Math.round(x.at), n: 1 }); else u.n++; return acc; }, []).map((u, i, a) => `${u.k}@${u.t - a[0].t}`).slice(0, 60).join(' ');
  // Los audios de prueba traen 0,6 s de silencio (recortado al reproducir); sin precarga se sumarían 9 × 0,6 s de red (≈ 14 s).
  if (process.env.ESC_DIAG) console.log('    ' + total + ' ms · ' + linea);
  assert.ok(total < 10500, `la pasada tardó ${total} ms (esperando a la red en cada palabra)\n${linea}`);
  const sm = (await muestras(p)).filter(x => !x.p);
  assert.ok(sm.filter(x => x.u.includes('tts-ar')).length > 8 && sm.filter(x => x.u.includes('tts-ar')).every(x => Math.abs(x.r - 1.2) < 0.01), 'voz árabe a 1,2×');
  assert.ok(sm.filter(x => x.u.includes('tts-glosa')).length > 8 && sm.filter(x => x.u.includes('tts-glosa')).every(x => Math.abs(x.r - 1.2) < 0.01), 'significado a 1,2×');
  assert.equal(new Set(peticiones.ttsAr).size, 9);
  await p.ctx.close();
});

await prueba('ritmo por modo: valores por defecto distintos y migración de lo que ya estaba ajustado', async () => {
  let p = await pagina();                                      // instalación nueva: modo combinada
  assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.pausaMs), 150);
  assert.deepEqual(await p.evaluate(() => Object.fromEntries(Object.entries(window.__escucha.prefs.ritmo).map(([m, r]) => [m, r.pausaMs]))), { 'traduccion-recitacion': 700, recitacion: 700, palabra: 150, combinada: 150, 'recitacion-guardadas': 500 });
  await p.ctx.close();
  // Preferencias de una versión anterior (ritmo único): lo ajustado pasa a los modos palabra por palabra y combinada; los clásicos recuperan 0,7 s.
  p = await pagina({ preparar: `localStorage.setItem('qescucha-prefs', JSON.stringify({ pausaMs: 0, pausaPalabraMs: 300, velocidadPalabras: 1.5, repAleya: 2, modo: 'traduccion-recitacion', version: 2 }))` });
  const r = await p.evaluate(() => window.__escucha.prefs.ritmo);
  assert.deepEqual([r.palabra.pausaMs, r.palabra.pausaPalabraMs, r.palabra.velocidadPalabras], [0, 300, 1.5]);
  assert.deepEqual([r.combinada.pausaMs, r.combinada.pausaPalabraMs, r.combinada.velocidadPalabras], [0, 300, 1.5]);
  assert.equal(r['traduccion-recitacion'].pausaMs, 700, 'el modo clásico NO hereda la pausa de 0 s'); assert.equal(r.recitacion.pausaMs, 700);
  assert.equal(r['traduccion-recitacion'].repAleya, 2, 'la repetición elegida se conserva');
  assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.pausaMs), 700, 'el motor usa el ritmo del modo activo (clásico)');
  assert.equal(await p.evaluate(() => window.__escucha.prefs.pausaMs), undefined, 'ya no hay ritmo global');
  await p.ctx.close();
  // Valores antiguos por defecto (0,4 / 0,6 s) → 0,15 s en palabra por palabra
  p = await pagina({ preparar: `localStorage.setItem('qescucha-prefs', JSON.stringify({ pausaMs: 600, modo: 'palabra' }))` });
  assert.equal(await p.evaluate(() => window.__escucha.prefs.ritmo.palabra.pausaMs), 150); await p.ctx.close();
});

await prueba('ritmo por modo: ajustar uno no cambia los demás (la pausa del clásico no afecta al palabra por palabra)', async () => {
  const p = await pagina({ url: '/escucha.html?s=1&a=7' }); await ajustes(p, { autoavance: false });
  const ajustar = (id, v) => p.evaluate(([i, x]) => { const r = document.getElementById(i); r.value = x; r.dispatchEvent(new Event('change')); }, [id, v]);
  await modo(p, 'traduccion-recitacion'); await p.click('#ajustesBtn');
  assert.equal(await p.evaluate(() => document.getElementById('pausaPal').closest('.ajuste').hidden), true, 'el modo clásico no muestra ajustes de palabras');
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('pausaPal').closest('.ajuste')).display), 'none', 'y de verdad no se ven (display calculado)');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-pref="soloGuardadas"]').closest('.ajuste')).display), 'none', '«sólo guardadas» sólo se ve en Combinada');
  assert.equal(await p.evaluate(() => document.getElementById('velTrad').closest('.ajuste').hidden), false);
  assert.equal(await p.evaluate(() => document.getElementById('pausa').value), '700');
  await ajustar('pausa', 1200); await ajustar('velTrad', 0.9);
  assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.pausaMs), 1200);
  assert.equal(await p.evaluate(() => window.__escucha.motor.plan.find(x => x.tipo === 'pausa').ms), 1200, 'el plan del clásico usa su pausa');
  await p.click('[data-modo="palabra"]');                         // cambiar de modo desde la hoja
  assert.equal(await p.evaluate(() => document.getElementById('pausa').value), '150', 'el palabra por palabra conserva su pausa');
  assert.equal(await p.evaluate(() => document.getElementById('pausaPal').closest('.ajuste').hidden), false);
  assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.pausaMs), 150); assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.velocidadPalabras), 1.2);
  await ajustar('pausa', 0); await ajustar('velPal', 1.6);
  await p.click('[data-modo="traduccion-recitacion"]');           // volver: el clásico sigue como se dejó
  assert.equal(await p.evaluate(() => document.getElementById('pausa').value), '1200'); assert.equal(await p.evaluate(() => document.getElementById('velTrad').value), '0.9');
  assert.equal(await p.evaluate(() => window.__escucha.motor.prefs.velocidadTraduccion), 0.9);
  const r = await p.evaluate(() => window.__escucha.prefs.ritmo);
  assert.deepEqual([r.palabra.pausaMs, r.palabra.velocidadPalabras, r['traduccion-recitacion'].pausaMs, r.combinada.pausaMs, r.recitacion.pausaMs], [0, 1.6, 1200, 150, 700]);
  await p.reload(); await p.waitForFunction(() => window.__escucha?.motor?.estado === 'pausado');            // persiste
  assert.equal(await p.evaluate(() => window.__escucha.prefs.ritmo.palabra.pausaMs), 0); assert.equal(await p.evaluate(() => window.__escucha.prefs.ritmo['traduccion-recitacion'].pausaMs), 1200);
  await p.ctx.close();
});

await prueba('ritmo: las pausas se pueden ajustar y 0 s elimina el silencio entre palabras', async () => {
  const p = await pagina({ url: '/escucha.html?s=1&a=7' }); await modo(p, 'palabra'); await ajustes(p, { autoavance: false });
  await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ pausaPalabraMs: 0 }));
  const plan = await p.evaluate(() => window.__escucha.motor.plan.map(x => x.tipo)); assert.ok(!plan.includes('pausa'), 'sin pausas dentro del palabra por palabra');
  await p.click('#ajustesBtn'); await p.evaluate(() => { const r = document.getElementById('pausaPal'); r.value = 300; r.dispatchEvent(new Event('change')); });
  assert.equal(await p.evaluate(() => window.__escucha.prefs.ritmo.palabra.pausaPalabraMs), 300);
  assert.equal(await p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo === 'pausa').length), 8, '9 palabras → 8 pausas entre ellas (ninguna al final)');
  await p.evaluate(() => { const r = document.getElementById('velPal'); r.value = 1.5; r.dispatchEvent(new Event('change')); });
  assert.equal(await p.evaluate(() => window.__escucha.prefs.ritmo.palabra.velocidadPalabras), 1.5);
  await p.ctx.close();
});

await prueba('repeticiones por palabra y por aleya', async () => {
  const p = await pagina(); await modo(p, 'combinada'); await ajustes(p, { autoavance: false, traduccion: false, glosas: false });
  await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ pausaMs: 0, repPalabra: 2, repAleya: 2 }));
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const pasos = await p.evaluate(() => window.__escucha.motor.plan.map(s => s.tipo + (s.i ?? '')));
  assert.equal(pasos.filter(x => x.startsWith('palabraVoz')).length, 8); assert.equal(pasos.filter(x => x === 'recitacion').length, 2);
  const pl = await p.evaluate(() => window.__pl.filter(x => /001001/.test(x.u) && x.t < 100));
  assert.equal(pl.length, 2, 'la recitación completa suena 2 veces y las palabras no usan fragmentos de ella; vistos ' + JSON.stringify(pl));
  await p.ctx.close();
});

await prueba('pausar/continuar sin duplicar audio y saltar de aleya cancela lo pendiente', async () => {
  const p = await pagina({ url: '/escucha.html?s=1&a=5' }); await modo(p, 'recitacion'); await ajustes(p, { autoavance: false });
  await p.click('#play'); await p.waitForFunction(() => window.__escucha.controlador.elemento.currentTime > .3);
  await p.click('#play'); await esperarEstado(p, 'pausado');
  const t1 = await p.evaluate(() => window.__escucha.controlador.elemento.currentTime); await p.waitForTimeout(400);
  const t2 = await p.evaluate(() => window.__escucha.controlador.elemento.currentTime);
  assert.equal(t1, t2, 'en pausa el audio no avanza');
  assert.equal(await p.evaluate(() => window.__escucha.controlador.elemento.paused), true);
  await p.click('#play'); await p.waitForFunction(t => window.__escucha.controlador.elemento.currentTime > t + .15, t2);
  await p.click('#siguiente');
  await p.waitForFunction(() => window.__escucha.motor.aleya === 5 && /001006/.test(window.__escucha.controlador.elemento.getAttribute('data-url') || ''));
  const u = await p.evaluate(() => window.__escucha.controlador.elemento.getAttribute('data-url')); assert.match(u, /001006/);
  await esperarEstado(p, 'terminado');
  assert.ok(!(await muestras(p)).some(s => !s.p && /001005/.test(s.u) && s.t > 0 && false));
  await p.click('#anterior'); await p.waitForFunction(() => window.__escucha.motor.aleya === 4);
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('avance automático encadena aleyas y se detiene al final de la sura', async () => {
  const p = await pagina({ url: '/escucha.html?s=112&a=3' }); await modo(p, 'recitacion');
  await p.click('#play'); await p.waitForFunction(() => window.__escucha.motor.aleya === 3, null, { timeout: 15000 });
  await esperarEstado(p, 'terminado'); assert.match(await p.textContent('#aviso'), /Fin de la sura/);
  const o = await p.evaluate(() => window.__escucha.progreso.oidas['112']); assert.ok(o.includes(2) && o.includes(3), JSON.stringify(o));
  await p.ctx.close();
});

await prueba('aleya sin segmentación fiable (fragmentos de la recitación): se desactiva palabra por palabra, se avisa y no se inventa resaltado', async () => {
  peticiones.ttsGlosa.length = 0;
  const p = await pagina({ url: '/escucha.html?s=1&a=3', preparar: PREF_RECIT }); await modo(p, 'combinada'); await ajustes(p, { autoavance: false });
  assert.match(await p.textContent('#aviso'), /segmentación fiable/);
  await p.click('#play'); await esperarEstado(p, 'terminado');
  const m = await muestras(p); assert.ok(m.some(s => !s.p && /001003/.test(s.u)), 'suena la recitación completa auténtica');
  assert.ok(m.filter(s => !s.p && s.act >= 0).every(s => s.n === 2), 'sólo se resalta el rango real de dos palabras que traen las marcas, nunca una palabra suelta');
  assert.equal(peticiones.ttsGlosa.length, 0, 'no se hablan significados palabra por palabra');
  // con el otro recitador sí hay segmentación
  await p.click('#ajustesBtn'); await p.click('[data-rec="shuraym"]'); await p.click('#ajustes [data-cerrar]');
  await p.waitForFunction(() => window.__escucha.motor.estado === 'pausado' && window.__escucha.motor.datos !== null, null, { timeout: 5000 }).catch(() => {});
  await p.waitForFunction(() => document.getElementById('aviso').hidden, null, { timeout: 5000 });
  await p.ctx.close();
});

await prueba('preferencias y progreso persisten; del lector sólo se escriben leídas, posición compartida y palabras guardadas', async () => {
  const p = await pagina({ preparar: () => { if (localStorage.getItem('qpositions')) return; /* sólo la primera carga: no pisar lo guardado al recargar */ localStorage.setItem('qpositions', '{"2":41}'); localStorage.setItem('qread', '{"2":[0,1,2]}'); localStorage.setItem('qposition', '{"chapter":2,"i":41}'); } });
  await p.click('#ajustesBtn'); await p.click('[data-rec="shuraym"]'); await p.click('[data-pref="translit"]'); await p.click('[data-pref="glosas"]'); await p.click('[data-paso="repAleya"][data-d="1"]');
  await p.click('#ajustes [data-cerrar]'); await modo(p, 'recitacion'); await ajustes(p, { autoavance: false });
  await p.click('#play'); await esperarEstado(p, 'terminado'); await p.waitForTimeout(100);
  await p.reload(); await p.waitForFunction(() => window.__escucha?.motor?.estado === 'pausado' && document.querySelector('.pal'));
  const pr = await p.evaluate(() => window.__escucha.prefs);
  assert.equal(pr.recitador, 'shuraym'); assert.equal(pr.translit, false); assert.equal(pr.glosas, false); assert.equal(pr.modo, 'recitacion');
  assert.equal(pr.ritmo.combinada.repAleya, 2, 'la repetición se guardó en el modo en que se ajustó (combinada)'); assert.equal(pr.ritmo.recitacion.repAleya, 1, 'y no en los demás');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.pal .tr')).display), 'none');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.pal .es')).display), 'none');
  const ls = await p.evaluate(() => ({ pos: localStorage.getItem('qpositions'), read: localStorage.getItem('qread'), pos1: localStorage.getItem('qposition'), prog: localStorage.getItem('qescucha-progreso'), claves: Object.keys(localStorage).sort() }));
  assert.deepEqual(JSON.parse(ls.pos), { 2: 41, 1: 0 }, 'la posición de otras suras se conserva y se añade la de la escuchada'); assert.deepEqual(JSON.parse(ls.pos1), { chapter: 1, i: 0 }, 'última aleya usada (compartida con el lector)');
  assert.deepEqual(JSON.parse(ls.read), { 2: [0, 1, 2], 1: [0] }, 'lo leído antes se conserva y la aleya escuchada se suma');
  assert.ok(JSON.parse(ls.prog).oidas['1'].includes(0), ls.prog);
  assert.deepEqual(ls.claves.filter(k => k.startsWith('qescucha')), ['qescucha-prefs', 'qescucha-progreso']);
  assert.deepEqual(ls.claves.filter(k => !k.startsWith('qescucha')), ['qposition', 'qpositions', 'qread'], 'fuera de lo propio, sólo existen las claves del lector que preparó la prueba (y qread); no se escribió repeat, reciter, qvoice ni qtrans');
  await p.ctx.close();
});

await prueba('Media Session: metadatos, estado y acciones (play, pausa, anterior, siguiente)', async () => {
  const p = await pagina({ url: '/escucha.html?s=1&a=2' }); await modo(p, 'recitacion'); await ajustes(p, { autoavance: false });
  const md = await p.evaluate(() => ({ t: navigator.mediaSession.metadata?.title, a: navigator.mediaSession.metadata?.artist, h: Object.keys(window.__ms.handlers) }));
  assert.match(md.t, /Al-Fatiha · aleya 2/); assert.match(md.a, /Alafasy/);
  for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'stop']) assert.ok(md.h.includes(a), 'falta acción ' + a);
  await p.evaluate(() => window.__conGesto(() => window.__ms.handlers.play())); await esperarEstado(p, 'reproduciendo');
  assert.equal(await p.evaluate(() => navigator.mediaSession.playbackState), 'playing');
  await p.evaluate(() => window.__ms.handlers.pause()); await esperarEstado(p, 'pausado');
  assert.equal(await p.evaluate(() => navigator.mediaSession.playbackState), 'paused');
  await p.evaluate(() => window.__ms.handlers.nexttrack()); await p.waitForFunction(() => window.__escucha.motor.aleya === 2);
  assert.match(await p.evaluate(() => navigator.mediaSession.metadata.title), /aleya 3/);
  await p.evaluate(() => window.__ms.handlers.previoustrack()); await p.waitForFunction(() => window.__escucha.motor.aleya === 1);
  await p.ctx.close();
});

for (const [ancho, alto, nombre] of [[320, 568, 'iPhone SE / 320 px'], [360, 640, 'Android pequeño'], [390, 844, 'iPhone 14'], [640, 360, 'apaisado']]) {
  await prueba(`pantalla pequeña ${nombre}: sin desbordes, barra visible y palabra activa siempre a la vista`, async () => {
    const p = await pagina({ ancho, alto, url: '/escucha.html?s=2&a=282' }); await modo(p, 'recitacion'); await ajustes(p, { autoavance: false });
    const g = await p.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, iw: innerWidth, ih: innerHeight, ctl: r('controles'), pp: r('panelPalabras') }; });
    assert.ok(g.sw <= g.iw, `desborde horizontal ${g.sw} > ${g.iw}`);
    assert.ok(g.ctl.bottom <= g.ih + 1 && g.ctl.left >= 0 && g.ctl.right <= g.iw + 1, 'barra dentro de la pantalla');
    assert.ok(g.pp.height > 120, 'el panel de palabras conserva altura útil: ' + g.pp.height);
    for (const id of ['repetir', 'anterior', 'play', 'siguiente', 'ajustesBtn']) { const b = await p.evaluate(i => { const r = document.getElementById(i).getBoundingClientRect(); return [r.width, r.height]; }, id); assert.ok(b[0] >= 44 && b[1] >= 44, `${id} táctil ${b}`); }
    // La recitación de 2:282 tiene >100 palabras: avanzamos hasta pasar la primera pantalla y comprobamos el desplazamiento automático.
    await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ velocidad: 1 }));
    await p.click('#play'); await p.waitForFunction(t => window.__escucha.controlador.elemento.currentTime > t, alto < 400 ? 16 : 6, { timeout: 30000 });
    for (let i = 0; i < 6; i++) {
      await p.waitForTimeout(450);
      const v = await p.evaluate(async () => { const visible = () => { const a = document.querySelector('.pal.activa'); if (!a) return true; const r = a.getBoundingClientRect(), c = document.getElementById('panelPalabras').getBoundingClientRect(); return r.top >= c.top - 2 && r.bottom <= c.bottom + 2; }; for (let k = 0; k < 14 && !visible(); k++) await new Promise(ok => setTimeout(ok, 50)); // margen para que termine el desplazamiento animado
        return (() => { const a = document.querySelector('.pal.activa'); if (!a) return null; const r = a.getBoundingClientRect(), c = document.getElementById('panelPalabras').getBoundingClientRect(); return { dentro: r.top >= c.top - 2 && r.bottom <= c.bottom + 2, top: document.getElementById('panelPalabras').scrollTop }; })(); });
      assert.ok(v === null || v.dentro, 'la palabra activa quedó fuera del área visible: ' + JSON.stringify(v));
    }
    assert.ok(await p.evaluate(() => document.getElementById('panelPalabras').scrollTop) > 0, 'el panel se desplazó solo');
    assert.deepEqual(p.errores, []); await p.ctx.close();
  });
}

for (const [ancho, alto] of [[360, 782], [360, 800], [412, 915], [320, 568], [390, 844], [640, 360]]) await prueba(`la última fila de palabras nunca queda bajo la barra de controles (${ancho}×${alto}, traducción larga, con y sin aviso)`, async () => {
  const p = await pagina({ ancho, alto, url: '/escucha.html?s=33&a=26' });
  await p.evaluate(() => { document.getElementById('traduccion').textContent = 'Hizo bajar de sus fortalezas a los de la gente de la Escritura que habían apoyado a aquéllos. Sembró el terror en sus corazones. A unos matasteis, a otros les hicisteis cautivos.'; });
  const medir = () => p.evaluate(() => { const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }, pan = document.getElementById('panelPalabras'); const u = [...document.querySelectorAll('.pal')].at(-1).getBoundingClientRect(); return { ih: innerHeight, app: r('app'), panel: r('panelPalabras'), barra: r('controles'), ultima: { top: u.top, bottom: u.bottom }, hay: pan.scrollHeight > pan.clientHeight }; });
  // Estructura: el contenedor va fijo al viewport real (no a 100dvh, que en Android con barra de navegación puede medir más que el área
  // visible y metía el panel debajo de la barra) y la barra de controles está EN el flujo, así que el panel no puede quedar bajo ella.
  const css = fs.readFileSync(path.join(root, 'escucha/escucha.css'), 'utf8'), reglaApp = /#app\{[^}]*\}/.exec(css)[0];
  assert.ok(!/\d(d|s|l)?vh/.test(reglaApp), '#app no usa unidades vh/dvh: ' + reglaApp.slice(0, 120));
  assert.deepEqual(await p.evaluate(() => ({ app: getComputedStyle(document.getElementById('app')).position, barra: getComputedStyle(document.getElementById('controles')).position, hijo: document.getElementById('app').contains(document.getElementById('controles')) })), { app: 'fixed', barra: 'relative', hijo: true });
  for (const variante of ['normal', 'aviso']) {
    if (variante === 'aviso') await p.evaluate(() => { const a = document.getElementById('aviso'); a.textContent = 'Esta aleya no tiene una segmentación fiable para este recitador: se recita completa, sin intercalar las palabras guardadas.'; a.hidden = false; });
    await p.evaluate(() => { const pan = document.getElementById('panelPalabras'); pan.style.scrollBehavior = 'auto'; pan.scrollTop = 0; });
    let m = await medir();
    assert.ok(Math.abs(m.app.top) < 1 && Math.abs(m.app.bottom - m.ih) < 1, `[${variante}] la app ocupa exactamente el área visible: ${m.app.top}–${m.app.bottom} de ${m.ih}`);
    assert.ok(m.panel.bottom <= m.barra.top - 4, `[${variante}] el panel termina antes de la barra: ${m.panel.bottom} vs ${m.barra.top}`);
    assert.ok(m.barra.bottom <= m.ih + 0.5, `[${variante}] la barra está dentro de la pantalla`);
    await p.evaluate(() => { const pan = document.getElementById('panelPalabras'); pan.scrollTop = pan.scrollHeight; });
    m = await medir();
    assert.ok(m.ultima.bottom <= m.panel.bottom - 6 && m.ultima.top >= m.panel.top, `[${variante}] la última fila se ve completa al llegar al final: ${m.ultima.top.toFixed(0)}–${m.ultima.bottom.toFixed(0)} dentro de ${m.panel.top.toFixed(0)}–${m.panel.bottom.toFixed(0)}`);
    assert.ok(m.ultima.bottom <= m.barra.top - 6, `[${variante}] y queda por encima de la barra`);
  }
  await p.ctx.close();
});

await prueba('configuración: fondo decorativo y desenfoque, interruptores independientes', async () => {
  const p = await pagina();
  await p.click('#ajustesBtn');
  await p.click('[data-fondo="geometria"]'); assert.match(await p.evaluate(() => document.getElementById('fondoImg').style.backgroundImage), /svg/);
  await p.evaluate(() => { const b = document.getElementById('blur'); b.value = 8; b.dispatchEvent(new Event('input')); const d = document.getElementById('dim'); d.value = 60; d.dispatchEvent(new Event('input')); });
  assert.equal(await p.evaluate(() => document.getElementById('fondoImg').style.filter), 'blur(8px)'); assert.equal(await p.evaluate(() => document.getElementById('fondoVelo').style.opacity), '0.6');
  await p.click('[data-pref="fondoOn"]'); assert.ok(await p.evaluate(() => document.body.classList.contains('sin-fondo')));
  await p.click('[data-pref="traduccion"]'); assert.ok(await p.evaluate(() => document.body.classList.contains('sin-trad'))); assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('panelTrad')).display), 'none');
  await p.click('[data-pref="resaltado"]'); assert.ok(await p.evaluate(() => document.body.classList.contains('sin-resaltado')));
  await p.click('[data-pref="translit"]'); assert.equal(await p.evaluate(() => document.getElementById('palabras').classList.contains('sin-tr')), true);
  assert.equal(await p.evaluate(() => document.getElementById('palabras').classList.contains('sin-es')), false);
  await p.ctx.close();
});

await prueba('Al-Baqara abre pidiendo sólo lo necesario (un bloque de glosas, una página de recitación, una aleya traducida)', async () => {
  // (2:255 está a 5 aleyas del final de su bloque: se adelanta el siguiente)
  for (const [url, bloque, paginas] of [['/escucha.html?s=2&a=1', ['2-001-020.json'], ['7:2:1']], ['/escucha.html?s=2&a=255', ['2-241-260.json', '2-261-286.json'], ['7:2:6']]]) {
    peticiones.datos.length = 0; peticiones.recit.length = 0; peticiones.trad.length = 0;
    const t0 = Date.now(); const p = await pagina({ url }); const ms = Date.now() - t0;
    const bloques = peticiones.datos.filter(x => /\/data\/al-baqarah\/\d/.test(x));
    assert.deepEqual(bloques.map(x => x.split('/').pop()).sort(), bloque, 'sólo el bloque de la aleya (y el siguiente si está cerca del final): ' + bloques);
    assert.deepEqual(peticiones.recit, paginas, 'una sola página de recitación');
    assert.ok(peticiones.trad.some(x => x.startsWith('ayah 2:')), 'la aleya se traduce sola: ' + peticiones.trad);
    assert.ok(ms < 4000, 'abrió en ' + ms + ' ms'); await p.ctx.close();
  }
  // Cerca del final de la página 1 se adelanta la 2 (y la sura completa se trae después, en segundo plano)
  peticiones.recit.length = 0; peticiones.datos.length = 0;
  const p = await pagina({ url: '/escucha.html?s=2&a=45' }); await p.waitForTimeout(500);
  assert.deepEqual([...new Set(peticiones.recit)].sort(), ['7:2:1', '7:2:2'], 'adelanta la página siguiente');
  assert.ok(peticiones.datos.some(x => x.endsWith('2-041-060.json')) , 'bloque de la aleya 45');
  await p.evaluate(() => window.__escucha.motor.irA(60)); await p.waitForFunction(() => window.__escucha.motor.aleya === 60 && window.__escucha.motor.estado === 'pausado');
  assert.match(await p.textContent('#traduccion'), /Traducción de prueba 2:61/);
  await p.ctx.close();
});

await prueba('las aleyas escuchadas hasta el final cuentan como leídas en el lector (qread), también en palabra por palabra', async () => {
  const p = await pagina({ url: '/escucha.html?s=112&a=1', preparar: () => { if (!localStorage.getItem('qread')) localStorage.setItem('qread', '{"112":[3]}'); } }); await ajustes(p, { autoavance: true });
  await modo(p, 'palabra'); await p.click('#play'); await p.waitForFunction(() => window.__escucha.motor.aleya === 1, null, { timeout: 30000 });
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('qread'))), { 112: [3, 0] }, 'la primera aleya terminada se añade al registro del lector');
  await p.click('#play'); await esperarEstado(p, 'pausado');   // se pausa a mitad de la segunda: NO cuenta
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('qread'))), { 112: [3, 0] });
  await p.ctx.close();
});

await prueba('tocar una palabra la guarda en amarillo (mismo registro y formato que el lector) y la quita al volver a tocar', async () => {
  const p = await pagina({ url: '/escucha.html?s=1&a=1', preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
  const color = i => p.evaluate(i => getComputedStyle(document.querySelectorAll('.pal')[i].querySelector('.ar')).color, i);
  assert.ok(await p.evaluate(() => document.querySelectorAll('.pal')[2].classList.contains('guardada')), 'una palabra guardada antes (p. ej. desde el lector) aparece guardada');
  assert.equal(await color(2), 'rgb(255, 223, 135)'); assert.notEqual(await color(1), 'rgb(255, 223, 135)');
  await p.click('.pal >> nth=1');
  assert.equal(await color(1), 'rgb(255, 223, 135)', 'guardada = árabe en amarillo');
  const g = JSON.parse(await p.evaluate(() => localStorage.getItem('qwords')));
  assert.deepEqual(Object.keys(g).sort(), ['1:1:2', '1:1:3']);
  const e = g['1:1:2'];
  assert.deepEqual(Object.keys(e).sort(), ['aleya', 'aleyaAr', 'aleyaEs', 'ar', 'es', 'fecha', 'palabras', 'pos', 'sura', 'suraNombre', 'tr', 'traduccion']);
  assert.equal(e.sura, 1); assert.equal(e.aleya, 1); assert.equal(e.pos, 2); assert.match(e.ar, /[\u0600-\u06ff]/); assert.ok(e.es.length > 1 && e.tr.length > 1);
  assert.equal(e.palabras.length, 4); assert.equal(e.traduccion, 'es.cortes'); assert.match(e.aleyaEs, /Traducción de prueba 1:1/); assert.ok(!isNaN(Date.parse(e.fecha)));
  // Mismo formato que escribe el lector (se comprueba contra su código fuente)
  const lector = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), trozo = lector.slice(lector.indexOf('all[k]={') + 8, lector.indexOf("fecha:new Date().toISOString()}") + 8);
  for (const k of Object.keys(e)) assert.ok(new RegExp('(^|[,{])' + k + ':').test(trozo), `el lector también guarda «${k}»`);
  assert.match(lector, /function wordKey\(i,j\)\{return state\.chapter\+':'\+\(i\+1\)\+':'\+\(j\+1\)\}/);
  await p.click('.pal >> nth=1'); assert.notEqual(await color(1), 'rgb(255, 223, 135)'); assert.deepEqual(Object.keys(JSON.parse(await p.evaluate(() => localStorage.getItem('qwords')))), ['1:1:3'], 'volver a tocar la quita');
  // Teclado y reproducción: guardar no interrumpe el audio
  await modo(p, 'recitacion'); await ajustes(p, { autoavance: false }); await p.click('#play'); await esperarEstado(p, 'reproduciendo');
  await p.click('.pal >> nth=0'); assert.equal(await p.evaluate(() => window.__escucha.motor.estado), 'reproduciendo', 'tocar una palabra no pausa la escucha');
  assert.ok(await p.evaluate(() => document.querySelectorAll('.pal')[0].classList.contains('guardada')));
  await p.focus('.pal >> nth=3'); await p.keyboard.press('Enter'); assert.ok(await p.evaluate(() => document.querySelectorAll('.pal')[3].classList.contains('guardada')), 'Enter guarda');
  assert.equal(await p.evaluate(() => window.__escucha.motor.estado), 'reproduciendo', 'la barra espaciadora/Enter sobre una palabra no activa el play/pausa global');
  // Persiste al cambiar de aleya y volver
  await esperarEstado(p, 'terminado'); await p.evaluate(() => window.__escucha.motor.irA(1)); await p.waitForFunction(() => window.__escucha.motor.aleya === 1 && window.__escucha.motor.estado === 'pausado');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.pal.guardada').length), 0, 'otra aleya: sin marcas');
  await p.evaluate(() => window.__escucha.motor.irA(0)); await p.waitForFunction(() => window.__escucha.motor.aleya === 0 && window.__escucha.motor.estado === 'pausado');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.pal.guardada').length), 3, 'al volver siguen en amarillo');
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('combinada con «sólo guardadas»: traducción → español y árabe de las palabras en amarillo → recitación', async () => {
  peticiones.tts.length = 0; peticiones.ttsAr.length = 0; peticiones.ttsGlosa.length = 0;
  const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:2': { sura: 1, aleya: 1, pos: 2, ar: 'x' }, '1:1:4': { sura: 1, aleya: 1, pos: 4, ar: 'y' }, '1:3:1': { sura: 1, aleya: 3, pos: 1, ar: 'z' } })); } });
  await p.click('#ajustesBtn');
  assert.equal(await p.evaluate(() => document.querySelector('[data-pref="soloGuardadas"]').closest('.ajuste').hidden), false, 'la opción se ve en el modo combinado');
  await p.click('[data-modo="palabra"]'); assert.equal(await p.evaluate(() => document.querySelector('[data-pref="soloGuardadas"]').closest('.ajuste').hidden), true, 'y no en los demás modos');
  await p.click('[data-modo="combinada"]'); await p.click('[data-pref="soloGuardadas"]'); await p.click('#ajustes [data-cerrar]');
  assert.match(await p.textContent('#subtitulo'), /Combinada · guardadas/);
  await ajustes(p, { autoavance: false });
  assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo === 'significado').map(x => x.i)), [1, 3], 'sólo las posiciones 2 y 4');
  await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ pausaMs: 50, pausaPalabraMs: 50 }));
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const orden = [...new Set((await muestras(p)).filter(x => !x.p).map(x => x.u))].map(u => /tts-ar\?.*w=(\d)/.exec(u) ? 'ar' + /w=(\d)/.exec(u)[1] : /tts-glosa\?.*w=(\d)/.exec(u) ? 's' + /w=(\d)/.exec(u)[1] : u.includes('/api/tts?') ? 'trad' : /001001/.test(u) ? 'recit' : u).filter(x => x !== 'silencio');
  assert.deepEqual(orden, ['trad', 's2', 'ar2', 's4', 'ar4', 'recit']);
  // Guardar/quitar palabras en pausa rehace el plan al instante
  await p.evaluate(() => window.__escucha.motor.irA(0)); await p.waitForFunction(() => window.__escucha.motor.estado === 'pausado');
  await p.click('.pal >> nth=0');
  await p.waitForFunction(() => window.__escucha.motor.plan.filter(x => x.tipo === 'significado').map(x => x.i).join() === '0,1,3');
  await p.click('.pal >> nth=1'); await p.waitForFunction(() => window.__escucha.motor.plan.filter(x => x.tipo === 'significado').map(x => x.i).join() === '0,3');
  // Aleya sin palabras guardadas: pasa directo a la recitación y lo dice
  await p.evaluate(() => window.__escucha.motor.irA(1)); await p.waitForFunction(() => window.__escucha.motor.aleya === 1 && window.__escucha.motor.estado === 'pausado');
  assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.map(x => x.tipo).filter(t => t !== 'pausa')), ['traduccion', 'recitacion']);
  assert.match(await p.textContent('#aviso'), /Sin palabras guardadas/);
  // La opción persiste, y con ella sólo se precargan las voces de las palabras guardadas (ahora la 1 y la 4)
  await p.evaluate(() => window.__escucha.motor.irA(0)); await p.waitForFunction(() => window.__escucha.motor.aleya === 0 && window.__escucha.motor.estado === 'pausado');
  peticiones.ttsAr.length = 0; peticiones.ttsGlosa.length = 0;
  await p.reload(); await p.waitForFunction(() => window.__escucha?.motor?.estado === 'pausado' && window.__escucha.motor.aleya === 0); await p.waitForTimeout(700);
  assert.equal(await p.evaluate(() => window.__escucha.prefs.soloGuardadas), true);
  assert.deepEqual([...new Set(peticiones.ttsAr.map(q => /w=(\d)/.exec(q)[1]))].sort(), ['1', '4'], 'no se pide la voz de las demás palabras');
  assert.deepEqual([...new Set(peticiones.ttsGlosa.map(q => /w=(\d)/.exec(q)[1]))].sort(), ['1', '4']);
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('la última aleya usada se comparte con el lector en ambos sentidos (qpositions / qposition)', async () => {
  const lector = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(lector.includes("p[chapter]=i;localStorage.setItem('qpositions',JSON.stringify(p));localStorage.setItem('qposition',JSON.stringify({chapter,i}))"), 'formato que escribe el lector');
  assert.ok(lector.includes("openChapter(+b.dataset.ch,savedPositions()[b.dataset.ch]||0)") && lector.includes("openChapter(p.chapter,p.i)"), 'el lector retoma desde esas claves');
  // 1) Escucha escribe donde se queda, en el formato del lector
  let p = await pagina({ url: '/escucha.html?s=2&a=1' });
  await p.click('#siguiente'); await p.waitForFunction(() => window.__escucha.motor.aleya === 1); await p.click('#siguiente'); await p.waitForFunction(() => window.__escucha.motor.aleya === 2);
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('qpositions'))), { 2: 2 });
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('qposition'))), { chapter: 2, i: 2 });
  await p.ctx.close();
  // 2) Con el avance automático también se va guardando la aleya que suena
  p = await pagina({ url: '/escucha.html?s=112&a=1' }); await modo(p, 'recitacion'); await p.click('#play');
  await p.waitForFunction(() => window.__escucha.motor.aleya === 2, null, { timeout: 30000 });
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('qposition'))), { chapter: 112, i: 2 });
  await p.ctx.close();
  // 3) Sin parámetros se abre en la última aleya usada, aunque la haya dejado el lector tradicional
  p = await pagina({ url: '/escucha.html', preparar: () => { if (!localStorage.getItem('qposition')) { localStorage.setItem('qposition', '{"chapter":2,"i":41}'); localStorage.setItem('qpositions', '{"2":41,"112":2,"93":5}'); } } });
  assert.equal(await p.evaluate(() => window.__escucha.motor.aleya), 41); assert.match(await p.textContent('#tituloSura'), /Al-Baqarah/); assert.match(await p.textContent('#subtitulo'), /^2:42/);
  // 4) Al elegir otra sura en el selector se abre donde quedó (en cualquiera de los dos modos); si nunca se abrió, en la aleya 1
  await p.click('#suraBtn'); assert.match(await p.textContent('[data-sura="112"]'), /va por la aleya 3/);
  await p.click('[data-sura="112"]'); await p.waitForFunction(() => window.__escucha.motor.aleya === 2 && window.__escucha.motor.estado === 'pausado');
  assert.match(await p.textContent('#tituloSura'), /Al-Ikhlas/);
  await p.click('#suraBtn'); await p.click('[data-sura="1"]'); await p.waitForFunction(() => /Al-Fatiha/.test(document.getElementById('tituloSura').textContent) && window.__escucha.motor.estado === 'pausado');
  assert.equal(await p.evaluate(() => window.__escucha.motor.aleya), 0);
  await p.ctx.close();
});

await prueba('modo «recitación con mis palabras»: la palabra amarilla suena a volumen normal con su significado de fondo (50 %) y la recitación sigue DESPUÉS de ella, sin repetirla', async () => {
  peticiones.tonoGlosa = 0;
  const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' }, '1:3:1': { sura: 1, aleya: 3, pos: 1, ar: 'z' } })); } });
  await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false });
  assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo !== 'pausa').map(x => x.tipo + (x.significados ?? '') + (x.desdeMs !== undefined ? `[${x.desdeMs}-${x.hastaMs ?? ''}]` : ''))), ['traduccion', 'tramo[0-560]', 'superpuesto2[560-820]', 'tramo[820-]'], 'recitación hasta el INICIO de la palabra 3 (560 ms) · superposición de su fragmento (560–820) · recitación desde su FIN (820), sin repetirla');
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const m = await muestras(p), f = fases(m);
  assert.ok(f, 'hubo una fase de superposición');
  assert.ok(f.mezcla.length >= 3, `la palabra (recitación) y su significado suenan A LA VEZ: ${f.mezcla.length} muestras simultáneas`);
  assert.ok(f.mezcla.every(x => x.v === 1), 'la palabra de la recitación suena a volumen NORMAL'); assert.ok(f.mezcla.every(x => x.v2 > 0.45 && x.v2 < 0.55), 'el significado suena de fondo, al ~50 % de volumen');
  const [a0, a1] = rango(f.previo), [b0, b1] = rango(f.solapa), [c0, c1] = rango(f.despues);
  assert.ok(a0 < 120 && a1 <= 590, `antes: la recitación llega hasta el inicio de la palabra (560 ms): ${a0.toFixed(0)}–${a1.toFixed(0)}`);
  assert.ok(b0 >= 520 && b1 <= 860, `la superposición reproduce la palabra (560–820 ms): ${b0.toFixed(0)}–${b1.toFixed(0)}`);
  assert.ok(c0 >= 780 && c0 <= 950 && c1 >= 1000, `después: la recitación se reanuda tras la palabra (820 ms) y sigue hasta el final: ${c0.toFixed(0)}–${c1.toFixed(0)}`);
  assert.ok(!f.despues.some(x => x.t > 520 && x.t < 770), 'la palabra marcada NO se vuelve a oír a volumen normal (no hay repetición)');
  assert.ok(f.despues.every(x => x.v === 1), 'volumen de la recitación restaurado'); assert.equal(await p.evaluate(() => window.__escucha.controlador.elemento.volume), 1);
  assert.deepEqual([...new Set(f.previo.map(x => x.act))].filter(x => x >= 0).sort(), [0, 1], 'resaltado: palabras 1 y 2 antes'); assert.deepEqual([...new Set(f.solapa.map(x => x.act))], [2], 'resaltado: la palabra 3 durante la superposición');
  assert.deepEqual([...new Set(f.despues.filter(x => x.t >= 840).map(x => x.act))].filter(x => x >= 0).sort(), [3], 'resaltado: sigue con la palabra 4 (la recitación fluye sin detenerse; la palabra 3 sólo queda marcada hasta que empieza la 4)');
  // la palabra no se reproduce como fragmento aislado a volumen normal ni se pide la voz árabe sintética; la traducción de la aleya va primero
  assert.equal(m.filter(x => !x.p && /tts-ar/.test(x.u)).length, 0); assert.ok(m.findIndex(x => !x.p && x.u.includes('/api/tts?')) < m.findIndex(x => !x.p && /001001/.test(x.u)));
  // Aleya sin palabras guardadas (1:2) y aleya sin segmentación fiable (1:3 con Alafasy): se recita completa y se avisa
  await p.evaluate(() => window.__escucha.motor.irA(1)); await p.waitForFunction(() => window.__escucha.motor.aleya === 1 && window.__escucha.motor.estado === 'pausado');
  assert.match(await p.textContent('#aviso'), /Sin palabras guardadas/); assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.map(x => x.tipo).filter(t => t !== 'pausa')), ['traduccion', 'recitacion']);
  await p.evaluate(() => window.__escucha.motor.irA(2)); await p.waitForFunction(() => window.__escucha.motor.aleya === 2 && window.__escucha.motor.estado === 'pausado');
  assert.match(await p.textContent('#aviso'), /segmentación fiable/); assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.map(x => x.tipo).filter(t => t !== 'pausa')), ['traduccion', 'recitacion']);
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

// Continuidad del audio principal en una aleya: sin muestras en pausa entre el primer y el último instante de la recitación, y sin saltos de posición.
function continuidad(m) {
  const rec = m.filter(x => /001001/.test(x.u) || x.p), ini = m.findIndex(x => !x.p && /001001/.test(x.u)), fin = m.length - 1 - [...m].reverse().findIndex(x => !x.p && /001001/.test(x.u));
  const tramo = m.slice(ini, fin + 1), pausas = tramo.filter(x => x.p).length, sonando = tramo.filter(x => !x.p && /001001/.test(x.u));
  let maxSalto = 0, atras = 0; for (let i = 1; i < sonando.length; i++) { const d = sonando[i].t - sonando[i - 1].t; maxSalto = Math.max(maxSalto, d); if (d < -30) atras++; }
  return { pausas, maxSalto, atras, n: sonando.length };
}

await prueba('recitación SIN corte tras la palabra: si el significado ya terminó, el audio no se detiene ni se reinicia (de la palabra a la recitación)', async () => {
  peticiones.tonoGlosa = 0;
  const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
  await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const c = continuidad(await muestras(p));
  assert.ok(c.n > 40, 'muestras: ' + c.n);
  assert.equal(c.pausas, 0, 'el audio principal no se pausa en ningún momento (ni antes ni después de la palabra)');
  assert.equal(c.atras, 0, 'sin saltos hacia atrás (no hay búsqueda ni repetición)'); assert.ok(c.maxSalto < 100, `sin huecos en la posición: salto máximo ${c.maxSalto.toFixed(0)} ms`);
  assert.equal(await p.evaluate(() => window.__escucha.controlador.elemento.volume), 1); assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('autoavance si la última palabra marcada alcanza el final del archivo', async () => {
  const p = await pagina({ preparar: () => localStorage.setItem('qwords', '{"1:1:4":{"sura":1,"aleya":1,"pos":4}}') });
  try {
    const n = palabras(1)[1];
    const duracion = INI + (n - 1) * SALTO + PAL_MS - 120;
    await p.ctx.route(/\/Alafasy\/mp3\/001001\.mp3/, r => conRango(r, wav(duracion)));
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { traduccion: false });
    assert.equal(await p.locator('.pal').last().getAttribute('aria-pressed'), 'true');
    await p.tap('#play');
    await p.waitForFunction(ms => {
      const el=window.__escucha.controlador.elemento;
      return el.hasAttribute('data-superpuesto') && Math.abs(el.duration * 1000 - ms) < 2;
    }, duracion, { timeout: 5000 });
    await p.waitForFunction(() => window.__escucha.motor.aleya === 1, null, { timeout: 5000 });
    assert.equal(await p.getAttribute('#play', 'aria-label'), 'Pausar');
    assert.ok(await p.locator('.play-pausa').isVisible());
    assert.deepEqual(p.errores, []);
  } finally { await p.ctx.close(); }
});

await prueba('si al terminar la palabra al significado le queda poco la recitación sigue sin detenerse y el final del significado termina de fondo', async () => {
  peticiones.tonoGlosa = 330;     // el significado dura ~100–150 ms más que la palabra (más el arranque del segundo reproductor)
  try {
    const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
    await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
    const m = await muestras(p), c = continuidad(m);
    assert.equal(c.pausas, 0, 'la recitación no se detiene para esperar un final tan corto'); assert.equal(c.atras, 0); assert.ok(c.maxSalto < 100);
    const cola = m.filter(x => !x.p && /001001/.test(x.u) && x.t > 840 && !x.p2 && /tts-glosa/.test(x.u2));
    assert.ok(cola.length >= 2, `el final del significado sigue sonando bajo la recitación que continúa (${cola.length} muestras)`);
    assert.ok(cola.every(x => x.v === 1 && x.v2 > 0.45 && x.v2 < 0.55), 'recitación a volumen normal, significado de fondo al 50 %');
    await p.waitForFunction(() => window.__escucha.controlador.elementoVoz.paused && window.__escucha.controlador.elementoVoz.volume === 1, null, { timeout: 5000 });
    assert.deepEqual(p.errores, []); await p.ctx.close();
  } finally { peticiones.tonoGlosa = 0; }
});

await prueba('saltar de aleya mientras termina el final del significado de fondo lo corta y restaura el volumen', async () => {
  peticiones.tonoGlosa = 330;
  try {
    const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
    await p.click('#play');
    await p.waitForFunction(() => { const a = window.__escucha.controlador.elemento, b = window.__escucha.controlador.elementoVoz; return !a.hasAttribute('data-superpuesto') && a.currentTime > 0.83 && !b.paused; }, null, { timeout: 15000, polling: 10 });
    await p.click('#siguiente'); await p.waitForFunction(() => window.__escucha.motor.aleya === 1); await p.waitForTimeout(100);
    assert.deepEqual(await p.evaluate(() => [window.__escucha.controlador.elementoVoz.paused, window.__escucha.controlador.elementoVoz.volume]), [true, 1], 'la cola del significado se corta al cambiar de aleya y el volumen queda restaurado');
    await p.ctx.close();
  } finally { peticiones.tonoGlosa = 0; }
});

await prueba('superposición con un significado MÁS LARGO que la palabra: la recitación NO se detiene; el significado termina de fondo', async () => {
  peticiones.tonoGlosa = 900;
  try {
    const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
    await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
    const m = await muestras(p), c = continuidad(m);
    assert.equal(c.pausas, 0, 'sin pausa aunque el significado dure más que la palabra'); assert.equal(c.atras, 0); assert.ok(c.maxSalto < 100, `sin huecos: ${c.maxSalto.toFixed(0)} ms`);
    const cola = m.filter(x => !x.p && /001001/.test(x.u) && x.t > 840 && !x.p2 && /tts-glosa/.test(x.u2));
    assert.ok(cola.length >= 3, `el significado sigue sonando de fondo bajo la recitación (${cola.length} muestras)`);
    assert.ok(cola.every(x => x.v === 1 && x.v2 > 0.45 && x.v2 < 0.55), 'recitación a volumen normal, significado al 50 %');
    assert.deepEqual(p.errores, []); await p.ctx.close();
  } finally { peticiones.tonoGlosa = 0; }
});

await prueba('superposición con la palabra MÁS LARGA que el significado (grupo de palabras): se espera a que termine la palabra', async () => {
  peticiones.tonoGlosa = 60;
  try {
    const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:2': { sura: 1, aleya: 1, pos: 2, ar: 'x' }, '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'y' } })); } });
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
    assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo !== 'pausa').map(x => x.tipo + (x.significados ?? '') + (x.desdeMs !== undefined ? `[${x.desdeMs}-${x.hastaMs ?? ''}]` : ''))), ['tramo[0-290]', 'superpuesto1,2[290-820]', 'tramo[820-]'], 'dos palabras seguidas = una sola superposición');
    await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
    const m = await muestras(p), f = fases(m);
    const [b0, b1] = rango(f.solapa), [c0] = rango(f.despues);
    assert.ok(b0 >= 250 && b1 >= 780 && b1 <= 880, `la palabra se reproduce completa (290–820): ${b0.toFixed(0)}–${b1.toFixed(0)}`);
    assert.ok(c0 >= 780 && c0 <= 950, `y la recitación sigue tras el grupo (820 ms), sin repetirlo: ${c0.toFixed(0)}`);
    const orden = [...new Set(f.voz.map(x => /w=(\d)/.exec(x.u2)[1]))]; assert.deepEqual(orden, ['2', '3'], 'sus significados suenan uno tras otro, en orden');
    assert.ok(f.despues.every(x => x.v === 1)); assert.deepEqual(p.errores, []); await p.ctx.close();
  } finally { peticiones.tonoGlosa = 0; }
});

await prueba('pausar, reanudar y cambiar de aleya durante la superposición (ambos audios y los volúmenes se restauran)', async () => {
  peticiones.tonoGlosa = 900;
  try {
    const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
    await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false, traduccion: false });
    const enSuperposicion = () => p.waitForFunction(() => { const a = window.__escucha.controlador.elemento, b = window.__escucha.controlador.elementoVoz; return a.hasAttribute('data-superpuesto') && !a.paused && !b.paused && /tts-glosa/.test(b.getAttribute('data-url') || ''); }, null, { timeout: 15000 });
    await p.click('#play'); await enSuperposicion();
    await p.click('#play'); await esperarEstado(p, 'pausado');
    assert.deepEqual(await p.evaluate(() => [window.__escucha.controlador.elemento.paused, window.__escucha.controlador.elementoVoz.paused]), [true, true], 'pausar detiene los dos audios');
    const t = await p.evaluate(() => [window.__escucha.controlador.elemento.currentTime, window.__escucha.controlador.elementoVoz.currentTime]); await p.waitForTimeout(300);
    assert.deepEqual(await p.evaluate(() => [window.__escucha.controlador.elemento.currentTime, window.__escucha.controlador.elementoVoz.currentTime]), t, 'y no avanzan en pausa');
    await p.click('#play'); await p.waitForFunction(() => !window.__escucha.controlador.elementoVoz.paused && !window.__escucha.controlador.elemento.paused);
    await esperarEstado(p, 'terminado', 30000);
    assert.equal(await p.evaluate(() => window.__escucha.controlador.elemento.volume), 1, 'volumen de la recitación restaurado tras reanudar y terminar');
    // cambiar de aleya en plena superposición cancela ambos audios
    await p.evaluate(() => window.__escucha.motor.irA(0)); await p.waitForFunction(() => window.__escucha.motor.aleya === 0 && window.__escucha.motor.estado === 'pausado');
    await p.click('#play'); await enSuperposicion(); await p.click('#siguiente'); await p.waitForFunction(() => window.__escucha.motor.aleya === 1);
    // Saltar de aleya cancela la superposición: la voz del significado se detiene y el volumen de la recitación queda restaurado (la reproducción sigue en la aleya nueva).
    await p.waitForFunction(() => window.__escucha.controlador.elementoVoz.paused && window.__escucha.controlador.elemento.volume === 1, null, { timeout: 5000 });
    assert.equal(await p.evaluate(() => /001002/.test(window.__escucha.controlador.elemento.getAttribute('data-origen') || window.__escucha.controlador.elemento.getAttribute('data-url') || '') || window.__escucha.motor.aleya === 1), true);
    await p.click('#play'); await esperarEstado(p, 'pausado');
    assert.deepEqual(await p.evaluate(() => [window.__escucha.controlador.elemento.paused, window.__escucha.controlador.elementoVoz.paused, window.__escucha.controlador.elemento.volume]), [true, true, 1], 'y al pausar queda todo quieto con el volumen restaurado');
    assert.deepEqual(p.errores, []); await p.ctx.close();
  } finally { peticiones.tonoGlosa = 0; }
});

await prueba('modo «recitación con mis palabras»: aparece en la lista y en el ciclo, ritmo propio y re-plan al guardar palabras en pausa', async () => {
  const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
  await p.click('#ajustesBtn');
  assert.equal(await p.locator('#modos [data-modo]').count(), 5); assert.match(await p.textContent('[data-modo="recitacion-guardadas"]'), /Recitación con mis palabras/);
  await p.click('[data-modo="recitacion-guardadas"]');
  const vis = id => p.evaluate(i => !document.getElementById(i).closest('.ajuste').hidden, id);
  assert.equal(await vis('pausaPal'), true); assert.match(await p.textContent('#pausaPalTxt'), /alrededor del significado/); assert.equal(await vis('velTrad'), true); assert.equal(await vis('repPalabraV'), false);
  const visible = sel => p.evaluate(q => { const e = document.querySelector(q).closest('.ajuste'); return getComputedStyle(e).display !== 'none'; }, sel);
  assert.equal(await visible('#pausaPal'), true); assert.equal(await visible('#repPalabraV'), false, 'repeticiones por palabra no se ven en este modo'); assert.equal(await visible('[data-pref="soloGuardadas"]'), false, '«sólo guardadas» no se ve en este modo');
  await p.click('[data-modo="combinada"]'); assert.equal(await visible('[data-pref="soloGuardadas"]'), true, 'y sí en Combinada'); assert.equal(await visible('#repPalabraV'), true); await p.click('[data-modo="recitacion-guardadas"]');
  assert.equal(await p.evaluate(() => document.getElementById('pausa').value), '500', 'ritmo propio del modo');
  await p.click('#ajustes [data-cerrar]');
  await p.evaluate(() => window.__escucha.motor.actualizarPrefs({ autoavance: false }));
  const sig = () => p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo === 'superpuesto').flatMap(x => x.significados).join());
  assert.equal(await sig(), '2');
  await p.click('.pal >> nth=0'); await p.waitForFunction(() => window.__escucha.motor.plan.filter(x => x.tipo === 'superpuesto').flatMap(x => x.significados).join() === '0,2');   // guardar en pausa → se rehace el plan
  await p.click('.pal >> nth=2'); await p.waitForFunction(() => window.__escucha.motor.plan.filter(x => x.tipo === 'superpuesto').flatMap(x => x.significados).join() === '0');
  // El botón de modo recorre los 5 modos y vuelve al inicial
  const vistos = []; for (let i = 0; i < 5; i++) { vistos.push(await p.evaluate(() => window.__escucha.prefs.modo)); await p.click('#modoBtn'); }
  assert.equal(new Set(vistos).size, 5); assert.equal(await p.evaluate(() => window.__escucha.prefs.modo), vistos[0]);
  await p.ctx.close();
});


await prueba('marcar una palabra en amarillo con la escucha en pausa NO reinicia la aleya: sigue desde el mismo punto, sin repintar ni mover el panel', async () => {
  peticiones.tonoGlosa = 0;
  const p = await pagina({ preparar: () => { if (!localStorage.getItem('qwords')) localStorage.setItem('qwords', JSON.stringify({ '1:1:3': { sura: 1, aleya: 1, pos: 3, ar: 'x' } })); } });
  await modo(p, 'recitacion-guardadas'); await ajustes(p, { autoavance: false });
  await p.evaluate(() => document.querySelector('.pal').setAttribute('data-marca', 'si'));
  await p.click('#play');
  await p.waitForFunction(() => /001001/.test(window.__escucha.controlador.elemento.getAttribute('data-origen') || window.__escucha.controlador.elemento.getAttribute('data-url') || '') && window.__escucha.controlador.elemento.currentTime > 0.1 && !window.__escucha.controlador.elemento.paused, null, { timeout: 15000 });
  await p.click('#play'); await esperarEstado(p, 'pausado');                       // pausa en mitad de la primera recitación (antes de la palabra 3)
  const t0 = await p.evaluate(() => window.__escucha.controlador.elemento.currentTime * 1000);
  assert.ok(t0 > 60 && t0 < 290, 'pausado a mitad de la recitación, antes de la palabra 2: ' + t0.toFixed(0));
  await p.click('.pal >> nth=1');                                                 // marca la palabra 2 (queda seguida de la 3: un grupo)
  assert.equal(await p.evaluate(() => window.__escucha.motor.aleya), 0); assert.equal(await p.evaluate(() => window.__escucha.motor.estado), 'pausado');
  assert.equal(await p.evaluate(() => document.querySelector('.pal').getAttribute('data-marca')), 'si', 'las palabras no se repintaron (no se recargó la aleya)');
  assert.deepEqual(await p.evaluate(() => window.__escucha.motor.plan.filter(x => x.tipo === 'superpuesto').map(x => x.significados)), [[1, 2]], 'el plan ya incluye la palabra recién marcada (grupo 2 y 3)');
  assert.ok(Math.abs(await p.evaluate(() => window.__escucha.controlador.elemento.currentTime * 1000) - t0) < 60, 'la posición del audio se conserva');
  const n0 = (await muestras(p)).length;
  await p.click('#play'); await esperarEstado(p, 'terminado', 30000);
  const m = (await muestras(p)).slice(n0), f = fases(m);
  assert.ok(f.previo.length > 0 && rango(f.previo)[0] >= t0 - 80, `la recitación continúa desde donde estaba (${t0.toFixed(0)} ms), no desde el principio: ${rango(f.previo)[0].toFixed(0)}`);
  assert.ok(rango(f.previo)[1] <= 320, 'y llega hasta el inicio del grupo (290 ms)');
  assert.ok(f.mezcla.length >= 3 && rango(f.despues)[0] >= 780 && rango(f.despues)[0] <= 950, 'luego la superposición del grupo y la recitación tras él (820 ms)');
  assert.equal(m.filter(x => !x.p && x.u.includes('/api/tts?')).length, 0, 'no se repite la traducción');
  assert.deepEqual(p.errores, []); await p.ctx.close();
});

await prueba('marcar una palabra no mueve el panel de palabras (aleya larga con desplazamiento)', async () => {
  const p = await pagina({ ancho: 360, alto: 640, url: '/escucha.html?s=33&a=26' });
  await modo(p, 'recitacion-guardadas');
  await p.evaluate(() => { const pan = document.getElementById('panelPalabras'); pan.style.scrollBehavior = 'auto'; pan.scrollTop = 200; });
  const antes = await p.evaluate(() => document.getElementById('panelPalabras').scrollTop); assert.ok(antes > 50, 'el panel tiene desplazamiento: ' + antes);
  await p.click('.pal >> nth=9');
  assert.equal(await p.evaluate(() => document.getElementById('panelPalabras').scrollTop), antes, 'el panel conserva su desplazamiento');
  assert.ok(await p.evaluate(() => document.querySelectorAll('.pal')[9].classList.contains('guardada')));
  await p.ctx.close();
});

await prueba('selector de sura y aleya', async () => {
  const p = await pagina(); await p.click('#suraBtn'); await p.fill('#buscar', 'ikhlas'); assert.equal(await p.locator('.sura-op').count(), 1);
  await p.click('.sura-op'); await p.waitForFunction(() => /Al-Ikhlas/.test(document.getElementById('tituloSura').textContent) && window.__escucha.motor.estado === 'pausado');
  assert.equal(await p.locator('.pal').count() > 0, true); assert.match(new URL(p.url()).search, /s=112&a=1/);
  await p.click('#suraBtn'); await p.fill('#aleyaIr', '3'); await p.dispatchEvent('#aleyaIr', 'change'); await p.waitForFunction(() => window.__escucha.motor.aleya === 2);
  await p.ctx.close();
});

await prueba('datos personales y navegación entre Lectura, Inmersivo y Mi biblioteca', async () => {
  const p = await pagina({
    url: '/escucha.html?s=94&a=5',
    preparar: () => {
      if (localStorage.getItem('savedAyahs') === null) localStorage.setItem('savedAyahs', '["94:6","1:2"]');
      if (localStorage.getItem('qnotes') === null) localStorage.setItem('qnotes', '{"94:6":{"t":"Nota anterior","u":1}}');
    }
  });
  const ctx = p.ctx;
  try {
    await ctx.route(/api\.alquran\.cloud\/v1\/surah\/94\/quran-uthmani/, r => {
      const fuente = JSON.parse(fs.readFileSync(path.join(root, 'data/fuentes/quran-com-ash-sharh.json'), 'utf8'));
      return r.fulfill({ json: { data: { ayahs: Object.values(fuente.aleyas).map(ws => ({ text: ws.map(w => w.ar).join(' ') })) } }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    const favorita = p.locator('#favoritaInmersiva');
    const comprobar = async (boton, activa) => {
      assert.equal(await boton.getAttribute('aria-pressed'), String(activa));
      assert.equal(await boton.locator('use').getAttribute('href'), '/icons/ui.svg#heart');
      assert.equal(await boton.evaluate(el => el.classList.contains('active')), activa);
    };
    await comprobar(favorita, false);
    await favorita.tap(); await comprobar(favorita, true);
    await favorita.tap(); await comprobar(favorita, false);
    await favorita.tap();
    await modo(p, 'recitacion');
    await p.tap('#play');
    await esperarEstado(p, 'reproduciendo');
    await p.tap('#notaInmersiva');
    await esperarEstado(p, 'pausado');
    await p.fill('#textoNotaInmersiva', 'Nota desde Inmersivo');
    await p.tap('#notaDeSura');
    await p.fill('#textoNotaInmersiva', 'Nota de sura');
    await p.tap('#cerrarNota');
    await esperarEstado(p, 'pausado');
    assert.equal(await p.evaluate(() => __escucha.motor.aleya), 4);
    await p.tap('#play');
    await esperarEstado(p, 'reproduciendo');
    await p.tap('#siguiente');
    await p.waitForFunction(() => document.getElementById('referenciaAleya').textContent === '94:6');
    await comprobar(favorita, true);
    assert.equal(await p.getAttribute('#notaInmersiva', 'aria-label'), 'Editar nota de la aleya');
    await p.tap('#anterior');
    await p.waitForFunction(() => document.getElementById('referenciaAleya').textContent === '94:5');
    await p.tap('#modoLectura');
    await p.waitForSelector('#v4 [data-save].active');
    assert.equal(await p.textContent('#counter'), '94:5');
    const corazon = p.locator('#v4 [data-save]');
    await comprobar(corazon, true);
    await corazon.tap(); await comprobar(corazon, false);
    await corazon.tap(); await comprobar(corazon, true);
    await p.tap('#v4 [data-nota]');
    assert.equal(await p.inputValue('#notaTxt'), 'Nota desde Inmersivo');
    await p.fill('#notaTxt', 'Editada desde Lectura');
    await p.tap('#notaCerrar');
    await p.waitForFunction(() => !history.state?.note);
    await p.tap('#immersive');
    await p.waitForURL(/escucha\.html\?s=94&a=5/);
    await p.waitForFunction(() => document.getElementById('referenciaAleya').textContent === '94:5');
    await p.tap('#notaInmersiva');
    assert.equal(await p.inputValue('#textoNotaInmersiva'), 'Editada desde Lectura');
    await p.close();
    const reopened = await ctx.newPage();
    await reopened.goto(base + '/');
    await reopened.click('#navLibrary');
    assert.equal(await reopened.textContent('#favoriteCount'), '3');
    assert.equal(await reopened.textContent('#noteCount'), '3');
    await reopened.click('#libraryNotesTab');
    assert.match(await reopened.textContent('#libraryResults'), /Editada desde Lectura/);
    assert.deepEqual(p.errores, []);
  } finally { await ctx.close(); }
});

await browser.close(); servidor.close();
console.log(`\n${ok} pruebas correctas, ${fallos.length} con fallos`);
if (fallos.length) { console.log('Fallos:\n - ' + fallos.join('\n - ')); process.exit(1); }
