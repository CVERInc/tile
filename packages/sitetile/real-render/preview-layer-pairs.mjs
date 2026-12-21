// Numeric fixed/sticky inventory; run with PLAYWRIGHT and an optional receipt path.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const root=fileURLToPath(new URL('../../../', import.meta.url));
const output=resolve(process.argv[2] || 'lane-receipts/preview-layers-round4.txt');
const rows=[];const auto=[];
const files=execFileSync('git',['ls-files','packages/'],{cwd:root,encoding:'utf8'}).trim().split('\n');
// Cards, their QR/drawer clients and borrowed editor styles are not site-renderer inputs.

for(const file of files){
 if(file.startsWith('packages/cardtile/') || /dynamic-corals\/(qr|drawer)\//.test(file))continue;
 if(!/\.(css|js|mjs|astro)$/.test(file)||/real-render\/|fixtures\/|\.fixture\.|-assets\.mjs|\.test\.|\.smoke\.|\/verify\/|\/examples\/|\.legacy\.|smoke-build/.test(file))continue;
 if(/dynamic-corals\/([^/]+)\/\1\.js$/.test(file)&&!/(square-shop|inbox-bubble)/.test(file))continue;
 let text=readFileSync(root+'/'+file,'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replaceAll('${PREFIX}',file.includes('square-shop')?'dc-square-shop':'dc-inbox-bubble').replaceAll("'\n  + '",'');
 if(file.endsWith('.astro')) text=[...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join('\n');
 const take=(label,body)=>{
  const pos=/position\s*:\s*(fixed|sticky)\b/.exec(body)?.[1];if(!pos)return;
  const z=/z-index\s*:\s*([^;}]+)/.exec(body)?.[1]?.trim();
  const row={file,label:(file.endsWith('dock-core.mjs') && label.includes('.px') ? ':host([slot=more]) .px' : label.trim().replace(/\s+/g,' ')),position:pos,z:z||'auto'};
  if(!z)auto.push(row);else rows.push(row);
 };
 for(const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
  const label=(file.endsWith('.css') ? m[1].trim().split('\n').at(-1) : m[1].split(/[\n'"`]/).at(-1)).trim();
  if(label&&/[.#:]|\bbody\b/.test(label))take(label,m[2]);
 }
 for(const m of text.matchAll(/(\w+)\.style\.cssText\s*=\s*['"]([^'"]+)/g))take(m[1],m[2]);
}
const add=(file,label,position,z)=>rows.push({file,label,position,z});
const layout=readFileSync(root+'/packages/sitetile/astro/src/layouts/SiteLayout.astro','utf8');
add('packages/sitetile/astro/src/layouts/SiteLayout.astro','.locale-banner.bleedblend-top (sticky only)','sticky',layout.match(/'([^']*calc\(var\(--rf-preview-z[^']*)'/)[1]);
const siteCss=readFileSync(root+'/packages/sitetile/astro/src/styles/site.css','utf8');
const nav=siteCss.match(/body\[data-nav-mobile\]:has\(#rf-nav-toggle:checked\) \.rf-header \{ z-index: ([^;]+)/)[1];
add('packages/sitetile/astro/src/styles/site.css','open mobile .rf-header (overlay/sticky variants)','fixed',nav);
for (const file of ['packages/dynamic-corals/shared/dock.mjs', 'packages/dynamic-corals/inbox-bubble/inbox-bubble.js']) {
 const text=readFileSync(root+'/'+file,'utf8');
 add(file, ':host (dock)', 'fixed', text.match(/:host\{position:fixed!important;z-index:([^;]+)/)[1]);
}
const unique=[...new Map(rows.map(r=>[r.file+'|'+r.label+'|'+r.z,r])).values()];
const browser=await chromium.launch();
for(const viewport of [{width:390,height:844},{width:1381,height:900}]) {
const page=await browser.newPage({viewport});
await page.setContent('<!doctype html><style>' + siteCss + '</style><body></body>');
const results=await page.evaluate(rows=>{
 return rows.map(r=>{
  const e=document.createElement('div');
  e.style.position=r.position;e.style.zIndex=r.z;
  if(r.file.endsWith('/bleedblend/style.css')) e.className=r.label.slice(1);
  document.body.append(e);
  const live=getComputedStyle(e).zIndex;
  const bar=document.createElement('feelreef-preview-bar');document.body.prepend(bar);
  const preview=getComputedStyle(e).zIndex;
  bar.remove();e.remove();return {...r,live,preview};
 });
},unique);
const C=await page.evaluate(()=>{
 const bar=document.createElement('feelreef-preview-bar');document.body.prepend(bar);
 const value=Number(getComputedStyle(document.body).getPropertyValue('--rf-preview-z'));
 bar.remove();return value;
});
const numeric=results.filter(r=>r.live!=='auto');let fail=0;const pairs=[];
for(let i=0;i<numeric.length;i++)for(let j=i+1;j<numeric.length;j++){
 const a=numeric[i],b=numeric[j];const order=(x,y)=>Number(x)<Number(y)?'<':Number(x)>Number(y)?'>':'=';
 const live=order(a.live,b.live),preview=order(a.preview,b.preview);if(live!==preview)fail++;
 pairs.push(`| ${i+1} / ${j+1} | ${a.live} ${live} ${b.live} | ${a.preview} ${preview} ${b.preview} | ${live===preview?'PASS':'FAIL'} |`);
}
const low=numeric.filter(r=>Number(r.live)<1002);
const high=numeric.filter(r=>Number(r.live)>=1002);
const minLow=Math.min(...low.map(r=>Number(r.live)),0); // preserved overlay-header auto exception
const maxLow=Math.max(...low.map(r=>Number(r.live)));
const minHigh=Math.min(...high.map(r=>Number(r.live)));
assert.ok(C>=1003-minLow && C<=minHigh-maxLow-1);
for(const r of numeric) assert.equal(Number(r.preview),Number(r.live)+(Number(r.live)<1002?C:0),r.label);
const computation=`C=${C}; low numeric range [${Math.min(...low.map(r=>Number(r.live)))},${maxLow}]; overlay-header auto exception uses offset 0.\n`+
 `Shift above bar: 0+C > 1002. Do not cross high floor: ${maxLow}+C < ${minHigh}.\n`+
 `Integer interval: ${1003-minLow} <= C <= ${minHigh-maxLow-1}. Shifted maximum ${maxLow+C}; no clamping.\n`;
writeFileSync(output.replace(/\.txt$/, '') + '-' + viewport.width + '.json',JSON.stringify({results,auto},null,2));
writeFileSync(output.replace(/\.txt$/, '') + '-' + viewport.width + '.txt',`# Chromium numeric fixed/sticky pairs\n\nComputed declarations in isolated contexts; not a claim that different stacking contexts overlap. Sources are runtime inputs; generated copies, unserved legacy references, fixtures and owner examples are excluded. Auto layers are listed separately in the JSON inventory.\n\n${computation}\n${numeric.length} numeric layers, ${pairs.length} pairs, ${fail} failures.\n\n| ID | Source | Layer | Live | Preview |\n|---|---|---|---:|---:|\n`+numeric.map((r,i)=>`| ${i+1} | ${r.file} | ${r.label} | ${r.live} | ${r.preview} |`).join('\n')+'\n\n| Pair | Live order | Preview order | Result |\n|---|---|---|---|\n'+pairs.join('\n')+'\n');
console.log(computation);
console.log({viewport,browser:browser.version(),layers:results.length,numeric:numeric.length,auto:auto.length,pairs:pairs.length,fail});
await page.close();
if(fail) process.exitCode=1;
}
await browser.close();
