#!/usr/bin/env node
// Lector: una sura ya abierta (o precargada) se muestra al instante al reabrir la app, sin «Cargando versículos…»,
// aunque la red sea lenta o no haya red hacia las fuentes. Requiere red hacia las fuentes para la primera apertura.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
let lento = 0;
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } setTimeout(() => { r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }, p.startsWith('/data/') ? lento : 0); }).listen(0);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.waitForSelector('[data-ch="2"]');
await p.evaluate(() => openChapter(2, 0)); await p.waitForSelector('#v285 .word', { timeout: 60000 }); await p.waitForTimeout(1500);   // primera vez: desde las fuentes
const glosa = await p.textContent('#v1 .word .meaning');
// reabrir: red lenta (glosas a 4 s) y sin red hacia las fuentes externas, CPU de móvil (×4)
lento = 4000; await ctx.route(/api\.alquran\.cloud|api\.qurancdn\.com|api\.quran\.com/, r => r.abort());
await p.reload(); await p.waitForSelector('[data-ch="2"]', { timeout: 15000 }).catch(() => {});
const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await p.evaluate(() => { window.__cargando = false; new MutationObserver(() => { if (/Cargando versículos/.test(document.getElementById('verses').textContent)) window.__cargando = true; }).observe(document.getElementById('verses'), { childList: true, subtree: true }); });
const t0 = Date.now(); await p.evaluate(() => { openChapter(2, 100); }); await p.waitForSelector('#v100 .word .meaning', { timeout: 10000 }); const ms = Date.now() - t0;
console.log(`Al-Baqarah reabierta en ${ms} ms (CPU ×4, sin red a las fuentes, glosas lentas)`);
assert.equal(await p.evaluate(() => window.__cargando), false, 'no aparece «Cargando versículos…»');
assert.equal(await p.textContent('#v1 .word .meaning'), glosa, 'las mismas glosas');
assert.equal(await p.$$eval('#verses .ayah', e => e.length), 286);
assert.ok(ms < 1500, `se muestra enseguida (${ms} ms)`);
assert.ok(await p.evaluate(() => { const r = document.getElementById('v100').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), 'en la aleya donde se quedó');
await p.waitForTimeout(5000);   // la comprobación en segundo plano termina sin cambios ni errores
assert.deepEqual(errs, []); console.log('✓ reapertura instantánea de una sura ya cargada'); await b.close(); srv.close();
