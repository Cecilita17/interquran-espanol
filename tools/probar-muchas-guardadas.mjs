#!/usr/bin/env node
// Lector: con muchas palabras guardadas en amarillo (cada una guarda su aleya completa), abrir Al-Baqarah sigue siendo rápido.
// Antes se releía toda la lista por cada palabra de la sura (6.000+ veces). Requiere red hacia las fuentes para la primera apertura.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const N = +(process.argv[2] || 300);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.waitForSelector('[data-ch="2"]');
await p.evaluate(() => openChapter(2, 0)); await p.waitForSelector('#v285 .word', { state: 'attached', timeout: 60000 }); await p.waitForTimeout(1500);
// N palabras guardadas con el mismo formato que toggleWord (aleya completa incluida)
await p.evaluate(n => { const all = {}; for (let k = 0; k < n; k++) { const i = k % 286, v = state.verses[i], j = Math.floor(k / 286) % v.words.length, w = v.words[j];
  all['2:' + (i + 1) + ':' + (j + 1)] = { sura: 2, suraNombre: 'Al-Baqarah', aleya: i + 1, pos: j + 1, ar: w.ar, tr: w.tr, es: w.es, aleyaAr: v.ar, aleyaEs: v.es, traduccion: 'es.cortes', palabras: v.words.map(x => ({ ar: x.ar, tr: x.tr, es: x.es })), fecha: new Date().toISOString() }; }
  localStorage.setItem('qwords', JSON.stringify(all)); }, N);
const kb = await p.evaluate(() => Math.round(localStorage.qwords.length / 1024));
await p.reload(); await p.waitForSelector('[data-ch="2"]');
const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const t0 = Date.now(); await p.evaluate(() => { openChapter(2, 50); }); await p.waitForSelector('#v50 .word', { timeout: 120000 }); const ms = Date.now() - t0;
const amarillas = await p.$$eval('.saved-word', e => e.length);
console.log(`${N} palabras guardadas (${kb} KB): Al-Baqarah abierta en ${ms} ms (CPU ×4); ${amarillas} en amarillo`);
assert.equal(amarillas, await p.evaluate(() => Object.keys(JSON.parse(localStorage.qwords)).length), 'todas las guardadas siguen en amarillo');
assert.ok(ms < 2500, `abre rápido (${ms} ms)`);
assert.deepEqual(errs, []); console.log('✓ con muchas palabras guardadas la sura se abre rápido'); await b.close(); srv.close();
