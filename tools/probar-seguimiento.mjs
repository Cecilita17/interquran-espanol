#!/usr/bin/env node
// Lector: durante la reproducción la vista sigue lo que suena (traducción y luego cada palabra recitada).
// Audio simulado (silencio) con las marcas reales de Quran.com; requiere red hacia api.alquran.cloud y api.qurancdn.com.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p === '/') p = '/index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const wav = s => { const n = 8000 * s, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b; };
const TTS = wav(4), REC = wav(60);
const br = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), ctx = await br.newContext({ viewport: { width: 390, height: 560 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e)));
await ctx.route(/\/api\/tts/, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: TTS }));
await ctx.route(/audio\.qurancdn\.com|verses\.quran\.com/, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: REC }));
await p.goto(`http://127.0.0.1:${srv.address().port}`); await p.click('[data-ch="2"]'); await p.waitForSelector('#v0 .words');
await p.evaluate(() => openChapter(2, 254)); await p.waitForSelector('#v254 .words'); await p.waitForTimeout(1500);   // Ayat al-Kursi: aleya alta
await p.evaluate(() => { document.getElementById('spanish').checked = true; document.getElementById('pause').value = 0; });
const zona = () => p.evaluate(() => { const c = document.querySelector('#readerToolbar').getBoundingClientRect().bottom, b = document.getElementById('player').getBoundingClientRect().top; return [c, b]; });
const visible = (sel, [c, b]) => p.evaluate(([s, c, b]) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return r.top >= c - 2 && r.bottom <= b + 2; }, [sel, c, b]);
await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.getElementById('v254').scrollIntoView({ block: 'start', behavior: 'instant' }); }); await p.waitForTimeout(300); await p.click('#play');
await p.waitForFunction(() => /Traducción/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
await p.waitForTimeout(1200); let z = await zona();
assert.ok(await visible('#v254 .translation', z), 'mientras suena la traducción, su texto está a la vista');
await p.waitForFunction(() => /Recitación/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
const vistos = new Set(); let fuera = 0, muestras = 0, scrolls = new Set();
for (let k = 0; k < 90; k++) { await p.waitForTimeout(250); z = await zona(); const w = await p.evaluate(() => document.querySelector('.active-word')?.dataset.word || null); if (!w) continue; muestras++; vistos.add(w); scrolls.add(await p.evaluate(() => Math.round(scrollY / 20)));
  if (muestras > 3 && !(await visible('.active-word', z))) { await p.waitForTimeout(700); if (!(await visible('.active-word', await zona()))) fuera++; } if (vistos.size >= 14) break; }
console.log(`palabras vistas ${vistos.size}, posiciones de scroll distintas ${scrolls.size}, veces fuera de zona ${fuera}`);
assert.ok(vistos.size >= 6, 'el resaltado avanza');
assert.ok(scrolls.size >= 2, 'la vista se desplazó siguiendo las palabras');
assert.equal(fuera, 0, 'la palabra que suena siempre acaba a la vista');
assert.deepEqual(errs, []); console.log('✓ el lector sigue la traducción y las palabras recitadas'); await br.close(); srv.close();
