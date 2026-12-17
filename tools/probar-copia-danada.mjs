#!/usr/bin/env node
// Lector: si la copia guardada de una sura no se puede dibujar, se descarta, se carga desde las fuentes y el error queda a la vista y anotado.
// Requiere red hacia api.alquran.cloud y api.qurancdn.com.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage();
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.waitForSelector('[data-ch="112"]');
await p.evaluate(() => { openChapter(112, 0); }); await p.waitForSelector('#v0 .word'); await p.waitForTimeout(800);
// se estropea la copia guardada (palabras nulas: dibujarla lanza un error)
await p.evaluate(async () => { const c = await caches.open('interquran-suras-v1'), k = claveSura(112), d = await (await c.match(k)).json(); d.verses.forEach(v => { v.words = null; }); await c.put(k, new Response(JSON.stringify(d))); });
await p.reload(); await p.waitForSelector('[data-ch="112"]');
await p.evaluate(() => { openChapter(112, 0); }); await p.waitForSelector('#v3 .word', { timeout: 15000 });
const r = await p.evaluate(() => [document.getElementById('counter').textContent, JSON.parse(localStorage.qerrores || '[]')[0] || '']);
console.log('contador', r[0], '· error anotado:', r[1].slice(0, 120));
assert.equal(r[0], '112:1'); assert.match(r[1], /copia guardada/);
await p.waitForTimeout(800); await p.reload(); await p.waitForSelector('[data-ch="112"]');
await p.evaluate(() => { openChapter(112, 0); }); await p.waitForSelector('#v3 .word', { timeout: 5000 });
console.log('✓ una copia guardada dañada se descarta y la sura se muestra igual'); await b.close(); srv.close();
