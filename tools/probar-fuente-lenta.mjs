#!/usr/bin/env node
// Lector: si una fuente opcional (palabras de Quran.com, lista de audio) tarda o se cuelga, la sura se muestra igual enseguida
// (árabe, traducción y glosas), se guarda para la próxima vez y se completa cuando la fuente responde.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
let colgar = true; const colgadas = [];
await ctx.route(/api\.qurancdn\.com|api\.quran\.com|\/surah\/\d+\/ar\.(alafasy|shuraym)/, r => { if (colgar) colgadas.push(r); else r.continue(); });   // no responden nunca
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.waitForSelector('[data-ch="67"]');
const t0 = Date.now(); await p.evaluate(() => { openChapter(67, 0); }); await p.waitForSelector('#v29 .word .meaning', { timeout: 15000 }); const ms = Date.now() - t0;
const g = await p.textContent('#v0 .word .meaning'); console.log(`Al-Mulk con Quran.com colgado: visible en ${ms} ms; primera glosa «${g}»`);
assert.ok(ms < 6000, `no espera a la fuente colgada (${ms} ms)`); assert.ok(g && g !== '—', 'con las glosas en español');
assert.ok(await p.textContent('#v0 .translation'), 'con la traducción');
// reabrir: aparece al instante desde lo guardado aunque siga colgado
await p.reload(); await p.waitForSelector('[data-ch="67"]');
const t1 = Date.now(); await p.evaluate(() => { openChapter(67, 0); }); await p.waitForSelector('#v29 .word', { timeout: 5000 }); const ms1 = Date.now() - t1;
console.log(`reabierta en ${ms1} ms`); assert.ok(ms1 < 1000);
// la fuente vuelve: se completa sola (lista de audio) sin cambiar lo que se ve
colgar = false; colgadas.splice(0).forEach(r => r.continue().catch(() => {}));
await p.waitForFunction(() => state.audio.length === 30, null, { timeout: 30000 }); console.log('lista de audio completada en segundo plano');
assert.deepEqual(errs, []); console.log('✓ una fuente lenta o colgada no bloquea la apertura'); await b.close(); srv.close();
