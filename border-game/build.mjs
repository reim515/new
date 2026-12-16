// Builds a single self-contained index.html from src/.
import fs from 'fs';
import { buildSync } from 'esbuild';
const js = buildSync({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020' }).outputFiles[0].text;
const data = fs.readFileSync('src/world.json', 'utf8');
const html = fs.readFileSync('src/template.html', 'utf8').split('/*DATA*/').join(data).split('/*APP*/').join(js.replace(/<\/script/gi, '<\\/script'));
fs.writeFileSync('index.html', html);
console.log('index.html', (html.length / 1024).toFixed(0) + ' KB');
