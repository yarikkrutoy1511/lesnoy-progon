#!/usr/bin/env node
/* Быстрая проверка автономной сборки без браузера. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'dist', 'index.html');
const errors = [];
const ok = (cond, message) => { if (!cond) errors.push(message); };
ok(fs.existsSync(file), 'Нет dist/index.html — запустите node tools/build.mjs');
if (fs.existsSync(file)) {
  const html = fs.readFileSync(file, 'utf8');
  ok(!html.includes('%%FONTS%%') && !html.includes('%%CSS%%') && !html.includes('%%SCRIPTS%%'), 'В сборке остались незаполненные placeholder-ы');
  ok(html.includes('ЛЕСНОЙ ПРОГОН') && html.includes('МШИСТАЯ ТОПЬ') && html.includes('ЧЁРНАЯ ХЛЯБЬ'), 'В сборке нет обязательных текстов/зон');
  ok(html.includes('data:font/woff2;base64,'), 'Шрифты не встроены в бинарный HTML');
  ok(!/<script[^>]+src=/.test(html), 'Найден внешний script src — автономность нарушена');
  ok(!/<link[^>]+rel=["']stylesheet/.test(html), 'Найден внешний stylesheet');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  ok(scripts.length >= 2, 'Ожидались встроенные скрипты Three.js и игры');
  scripts.forEach((src, i) => {
    try { new vm.Script(src, { filename: `inline-${i}.js` }); }
    catch (e) { errors.push(`Синтаксис встроенного скрипта #${i}: ${e.message}`); }
  });
  for (const needle of ['LP.Track', 'LP.Buggy', 'LP.AudioEngine', 'LP.VehiclePhysics', 'LP.Effects', 'mudAt(', 'autopilot()', 'requestAnimationFrame(frame)']) {
    ok(scripts[scripts.length - 1].includes(needle), `В игровом бандле отсутствует модуль/маркер: ${needle}`);
  }
  if (!errors.length) {
    const kb = (Buffer.byteLength(html) / 1024).toFixed(0);
    console.log(`Проверка пройдена: одиночный офлайн-билд ${kb} КБ, встроенных скриптов: ${scripts.length}.`);
  }
}
if (errors.length) {
  console.error('Ошибки:\n - ' + errors.join('\n - '));
  process.exit(1);
}
