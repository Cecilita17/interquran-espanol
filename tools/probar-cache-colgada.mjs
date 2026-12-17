#!/usr/bin/env node
// Lector: si la caché del navegador (Cache API) no responde, la sura se abre igual desde las fuentes, sin quedarse en «Cargando…».
// Requiere red hacia api.alquran.cloud y api.qurancdn.com.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
await ctx.addInitScript(() => { const nunca = () => new Promise(() => {}); window.caches.open = nunca; window.caches.match = nunca; });   // la Cache API no responde
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.waitForSelector('[data-ch="2"]', { timeout: 30000 });
const t0 = Date.now(); await p.evaluate(() => { openChapter(2, 0); });
await p.waitForSelector('#v285 .word .meaning', { state: 'attached', timeout: 30000 }); const ms = Date.now() - t0;
console.log(`Al-Baqarah con la caché colgada: visible en ${ms} ms`);
assert.ok(ms < 8000, `no se queda esperando a la caché (${ms} ms)`);
// el diagnóstico aparece si la carga tarda más de 2 s (aquí, con Quran.com colgado además de la caché)
await ctx.route(/api\.qurancdn\.com|surah\/3\/quran-uthmani/, () => {});
await p.evaluate(() => { openChapter(3, 0); }); await p.waitForTimeout(3000);
const diag = (await p.textContent('#diagCarga').catch(() => '')).replace(/\s+/g, ' '); console.log('diagnóstico:', diag.slice(0, 240));
assert.match(diag, /Texto árabe \(Al Quran Cloud\) · \d+ s…/, 'dice qué está esperando'); assert.match(diag, /versión /);
assert.deepEqual(errs, []); console.log('✓ con la caché del navegador colgada, la sura se abre igual'); await b.close(); srv.close();
