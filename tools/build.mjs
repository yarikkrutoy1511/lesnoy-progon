#!/usr/bin/env node
/* Сборка одного автономного HTML-файла: шрифты, Three.js, стили и игра внутри.
   Никаких внешних запросов во время игры — файл можно открыть даже без интернета. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const readBuf = (p) => fs.readFileSync(path.join(root, p));

let fonts = read('vendor/fonts.css');
fonts = fonts.replace(/url\('vendor\/fonts\/([^']+)'\)/g, (_, name) => {
  const data = readBuf(path.join('vendor', 'fonts', name)).toString('base64');
  return `url(data:font/woff2;base64,${data})`;
});
// Убираем дублирующиеся объявления одного и того же файла для разных насыщенностей Manrope,
// если они совпали по содержимому, но оставляем корректные веса.
const css = read('src/styles.css');
const template = read('src/index.template.html');
let three = read('vendor/three.min.js').replace(/<\/script/gi, '<\\/script');
const jsDir = path.join(root, 'src', 'js');
const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).sort();
const game = files.map((f) => `\n/* ── ${f} ── */\n` + read(path.join('src', 'js', f))).join('\n').replace(/<\/script/gi, '<\\/script');
const scripts = `<script>\n${three}\n</script>\n<script>\n${game}\n</script>`;

let html = template;
html = html.replace('%%FONTS%%', () => fonts);
html = html.replace('%%CSS%%', () => css);
html = html.replace('%%SCRIPTS%%', () => scripts);
for (const outDir of ['dist', 'docs']) {
  fs.mkdirSync(path.join(root, outDir), { recursive: true });
  fs.writeFileSync(path.join(root, outDir, 'index.html'), html, 'utf8');
  fs.writeFileSync(path.join(root, outDir, '.nojekyll'), '', 'utf8');
}
// Preview и файлы для поисковых роботов — только в публикуемой папке docs.
const previewOut = path.join(root, 'docs', 'preview.webp');
if (fs.existsSync(previewOut)) fs.chmodSync(previewOut, 0o666);
fs.copyFileSync(path.join(root, 'media', 'race.webp'), previewOut);
const siteUrl = 'https://yarikkrutoy1511.github.io/lesnoy-progon/';
fs.writeFileSync(path.join(root, 'docs', 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`, 'utf8');
const lastmod = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(root, 'docs', 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${siteUrl}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`, 'utf8');
const bytes = Buffer.byteLength(html, 'utf8');
console.log(`dist/index.html + docs/index.html — ${(bytes / 1024).toFixed(0)} КБ · ${files.length} модулей · офлайн-сборка готова`);
