process.env.PLAYWRIGHT_BROWSERS_PATH='D:/lighting-workbench/.browsers';
const T='C:/Users/Yang/AppData/Local/Temp/claude/e2d8b6a570bc0e8e/ef9ed932-4a4d-4aa1-a09c-b1da643d3e9a/scratchpad/wtq4/';
const {chromium}=require('D:/lighting-workbench/node_modules/playwright');const path=require('path');const {pathToFileURL}=require('url');
const {loadProjectModels}=require(T+'tests/review-model');const {contextOptions}=require(T+'tests/verify-header');
const released=T+'app/lighting-layout-v4.29-construction.html';const outputs=['blue','yellow','white','blue','yellow','white'];
function fixture(){const {LayoutModel:L,LightingProject:P}=loadProjectModels(released);let room=L.setLampCount(L.defaultState(),6);const c=(a,b)=>room=L.connect(room,a,b);c('box:control','ic:red');c('box:neutral','ic:neutral');c('box:neutral','ic:common');outputs.forEach((s,i)=>{c(i===2?'lamp:g1:a':'ic:'+s,'lamp:g'+(i+1)+':a');c('box:neutral','lamp:g'+(i+1)+':b');});const p=P.assignRoomBranch(P.fromLayout(room),'r1','d2');p.id='x';p.updatedAt=1770000000000;return structuredClone(p);}
(async()=>{const browser=await chromium.launch();
 for(const file of [released,T+'app/lighting-layout-v4.30-review-fixes.html']){
  const ctx=await browser.newContext(contextOptions(true));await ctx.addInitScript(raw=>{if(window===parent&&location.protocol==='file:')localStorage.setItem('ws5003-lighting-project-v6',JSON.stringify(raw));},fixture());
  const page=await ctx.newPage();const url=pathToFileURL(file);url.searchParams.set('view','simulator');await page.goto(url.href);
  const frame=page.frameLocator('#simulator-frame');await frame.locator('#board [data-lamp="g6"] [data-terminal="b"]').first().waitFor({state:'attached'});await page.waitForTimeout(1000);
  const sc=frame.locator('.phone-circuit-scroll');
  const st=()=>sc.evaluate(n=>{const last=[...n.querySelectorAll('#board [data-edit-lamp]')].reduce((a,b)=>a.getBoundingClientRect().bottom>b.getBoundingClientRect().bottom?a:b);const r=last.getBoundingClientRect(),c=n.getBoundingClientRect();return {top:n.scrollTop,max:n.scrollHeight-n.clientHeight,last:last.dataset.editLamp,lastBottom:Math.round(r.bottom),clipBottom:Math.round(c.bottom),hasScrollend:'onscrollend' in n};});
  console.log(path.basename(file),'start',JSON.stringify(await st()));
  const clip=await sc.boundingBox();const cdp=await ctx.newCDPSession(page);
  for(let i=0;i<2;i++){const x=Math.round(clip.x+clip.width*.4),from=Math.round(clip.y+clip.height*.84),to=from-Math.round(clip.height*.65);
   const ev=await sc.evaluate(n=>{window.__ev=[];window.__t0=0;for(const t of ['touchend','scrollend'])n.addEventListener(t,e=>{if(t==='touchend')__t0=performance.now();__ev.push(t+(e.target===n?'':'(child)')+'@'+Math.round(performance.now()-__t0));},{capture:true,passive:true});return 1;});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:from}]});for(let s=1;s<=5;s++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:from+(to-from)*s/5}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.waitForTimeout(8000);const evs=await sc.evaluate(()=>__ev.join(','));console.log('  swipe',i,JSON.stringify(await st()),'events',evs);}
  await ctx.close();}
 await browser.close();})().catch(e=>console.error('ERR',e.message));
