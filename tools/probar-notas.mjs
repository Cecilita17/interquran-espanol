#!/usr/bin/env node
// Notas del lector (index.html): icono por sura y por aleya, guardado automático en localStorage 'qnotes', persistencia al recargar.
// Requiere red hacia api.alquran.cloud (texto del lector).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 800 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
await p.goto(base); await p.click('[data-ch="1"]'); await p.waitForSelector('#v0 .words');
assert.ok(await p.isVisible('#notasSura'), 'icono de notas de la sura');
assert.ok(await p.isVisible('#v2 [data-nota]'), 'icono de notas en cada aleya');
// nota de aleya
await p.click('#v2 [data-nota]'); await p.fill('#notaTxt', 'Nota de la aleya 3'); await p.click('#notaCerrar');
assert.equal(await p.$('#notas'), null); assert.ok(await p.$eval('#v2 [data-nota]', e => e.classList.contains('active')), 'el icono se marca si hay nota');
assert.ok(!(await p.$eval('#v0 [data-nota]', e => e.classList.contains('active'))));
// nota de sura (con el listado de notas de aleyas)
await p.click('#notasSura'); assert.equal(await p.inputValue('#notaTxt'), ''); await p.fill('#notaTxt', 'Nota de la sura');
assert.match(await p.textContent('#notas .lista'), /1:3 Nota de la aleya 3/); await p.waitForTimeout(400);
assert.deepEqual(Object.keys(await p.evaluate(() => JSON.parse(localStorage.qnotes))).sort(), ['1', '1:3'], 'se guarda sola, sin cerrar');
await p.keyboard.press('Escape');
// persistencia tras recargar
await p.reload(); await p.click('[data-ch="1"]'); await p.waitForSelector('#v2 [data-nota].active');
await p.click('#v2 [data-nota]'); assert.equal(await p.inputValue('#notaTxt'), 'Nota de la aleya 3');
// borrar
p.once('dialog', d => d.accept()); await p.click('#notaBorrar'); assert.equal(await p.$('#notas'), null);
assert.deepEqual(Object.keys(await p.evaluate(() => JSON.parse(localStorage.qnotes))), ['1']);
assert.ok(!(await p.$eval('#v2 [data-nota]', e => e.classList.contains('active'))));
// no desborda y el modal cabe en pantalla
await p.click('#notasSura'); const bx = await p.$eval('#notas .hoja', e => e.getBoundingClientRect().toJSON()); assert.ok(bx.left >= 0 && bx.right <= 390 && bx.bottom <= 800.5, JSON.stringify(bx));
assert.deepEqual(errs, []); console.log('✓ notas del lector: sura y aleya, autoguardado, persistencia y borrado');
await b.close(); srv.close();
