#!/usr/bin/env node
// Lector: las suras se precargan en segundo plano (mismas fuentes) y, ya precargadas, se abren al instante aunque no haya red hacia esas fuentes.
// Requiere red hacia api.alquran.cloud, api.qurancdn.com y api.quran.com.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [], hosts = new Set();
p.on('pageerror', e => errs.push(String(e))); p.on('request', r => hosts.add(new URL(r.url()).host));
await ctx.addInitScript(() => { if (!localStorage.getItem('qposition')) localStorage.setItem('qposition', JSON.stringify({ chapter: 111, i: 0 })); });
await p.goto(base); await p.waitForSelector('[data-ch="113"]');
await p.waitForFunction(() => { try { return Object.values(JSON.parse(localStorage.qprecarga2))[0].length >= 4 } catch (e) { return false } }, null, { timeout: 90000, polling: 500 });
const hechas = await p.evaluate(() => Object.values(JSON.parse(localStorage.qprecarga2))[0]); console.log('suras precargadas:', hechas.join(','));
assert.deepEqual(hechas.slice(0, 4), [111, 112, 113, 114], 'empieza por la sura actual y sigue en orden');
// «Una vez y listo»: con todo precargado, abrir la app de nuevo no descarga nada de las fuentes externas.
await p.evaluate(() => { const k = Object.keys(JSON.parse(localStorage.qprecarga2))[0], o = {}; o[k] = Array.from({ length: 114 }, (_, i) => i + 1); localStorage.setItem('qprecarga2', JSON.stringify(o)); });
const externas = []; p.on('request', r => { if (/api\.alquran\.cloud|api\.qurancdn\.com|api\.quran\.com/.test(r.url())) externas.push(r.url()); });
await p.reload(); await p.waitForSelector('[data-ch="113"]'); await p.waitForTimeout(6000);   // más que el retardo de arranque de la precarga
const t1 = Date.now(); await p.evaluate(() => openChapter(113, 0)); await p.waitForSelector('#v0 .word', { timeout: 5000 }); const ms1 = Date.now() - t1;
await p.waitForTimeout(1500);
console.log(`segunda apertura de la app: ${externas.length} peticiones externas; sura 113 en ${ms1} ms`);
assert.deepEqual(externas, [], 'ya precargado: no se vuelve a descargar nada');
// sin red hacia las fuentes externas: lo precargado sale de la caché
await ctx.route(/api\.alquran\.cloud|api\.qurancdn\.com|api\.quran\.com/, r => r.abort());
await p.reload(); await p.waitForSelector('[data-ch="113"]', { timeout: 15000 }).catch(() => {});
await p.evaluate(() => { window.__t0 = performance.now(); });
const t0 = Date.now(); await p.evaluate(() => openChapter(113, 0));
await p.waitForSelector('#v0 .word', { timeout: 5000 }); const ms = Date.now() - t0;
const n = await p.$$eval('#verses .ayah', e => e.length), palabras = await p.$$eval('#v0 .word .meaning', e => e.map(x => x.textContent));
console.log(`sura 113 abierta sin red en ${ms} ms: ${n} aleyas, glosas: ${palabras.join(' | ')}`);
assert.equal(n, 5); assert.ok(palabras.every(x => x && x !== 'Traduciendo…'));
assert.ok(ms < 1500, `abre al instante (${ms} ms)`);
const raros = [...hosts].filter(h => !/^127\.0\.0\.1|api\.alquran\.cloud|api\.qurancdn\.com|api\.quran\.com|audio\.qurancdn\.com|verses\.quran\.com|fonts\./.test(h)); assert.deepEqual(raros, [], 'sólo las mismas fuentes de siempre');
assert.deepEqual(errs, []); console.log('✓ precarga de suras: segundo plano, mismas fuentes, apertura instantánea'); await b.close(); srv.close();
