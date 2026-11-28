// Post-build step. Turns dist/index.html into a fast first-paint document:
//   1. prerenders the landing page into #root,
//   2. inlines the CSS (no render-blocking request),
//   3. adds a tiny loader that starts the app script at the right moment for each route.
// Run after both builds; see the "build" script in package.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const indexPath = path.join(dist, 'index.html');
const { render } = await import(pathToFileURL(path.join(root, 'dist-ssr/entry-server.js')).href);

let html = fs.readFileSync(indexPath, 'utf8');
if (!html.includes('<div id="root"></div>')) throw new Error('dist/index.html has no empty #root');

// 1. Prerendered markup for "/".
const app = await render('/');
html = html.replace('<div id="root"></div>', () => `<div id="root">${app}</div>`);

// 2. Inline the stylesheet.
const cssLink = html.match(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"[^>]*>/);
if (!cssLink) throw new Error('No stylesheet link found in dist/index.html');
const css = fs.readFileSync(path.join(dist, cssLink[1]), 'utf8');
// On non-landing paths the prerendered markup is hidden from the very first paint (the loader at
// the end of <body> then removes it), so a deep link never flashes the landing page.
const guard =
  `<script>if(location.pathname!=='/')document.documentElement.setAttribute('data-spa','')</script>` +
  `<style>html[data-spa] #root{visibility:hidden}</style>`;
// Hold the first render until the whole document is parsed (Chrome 124+, ignored elsewhere), so
// streaming HTML does not trigger several full layouts on slow phones.
const expect = `<link rel="expect" href="#nv-end" blocking="render">`;
html = html.replace(cssLink[0], () => `${expect}${guard}<style>${css}</style>`);

// 3. Loader. This file is also the SPA fallback for every route, but the prerendered markup is for
//    "/" only. On any other path it clears the markup before first paint and starts the app at
//    once. On "/" it hydrates lazily: on first interaction, or after 10 s, so a visitor who is just
//    reading spends no CPU on hydration. (Links are plain anchors until then, so they still work.)
const script = html.match(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/);
if (!script) throw new Error('No module script found in dist/index.html');
const loader = `<script>(function(){
var r=document.getElementById('root');
var go=function(){import('${script[1]}')};
if(location.pathname!=='/'){r.textContent='';document.documentElement.removeAttribute('data-spa');go();return}
var done=false,ev=['pointerdown','keydown','touchstart','wheel','scroll','mousemove','focusin'];
function once(){if(done)return;done=true;ev.forEach(function(e){removeEventListener(e,once,true)});go()}
ev.forEach(function(e){addEventListener(e,once,{capture:true,passive:true})});
setTimeout(once,10000)})()</script>`;
html = html.replace(script[0], '');
html = html.replace('</body>', () => `<span id="nv-end"></span>${loader}</body>`);
// The loader sits at the end of <body>, after #root has been parsed, so it runs before first paint.

// modulepreload hints would pull chunks early and compete with the first paint.
html = html.replace(/<link rel="modulepreload"[^>]*>\s*/g, '');

fs.writeFileSync(indexPath, html);
console.log(
  `Prerendered / (${(app.length / 1024).toFixed(1)} KB markup, ${(css.length / 1024).toFixed(1)} KB CSS inlined)`,
);
