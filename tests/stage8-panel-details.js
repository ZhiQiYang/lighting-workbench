const assert=require('node:assert/strict');
const {mkdirSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {contextOptions}=require('./verify-header');
const {navigate,manager,overview}=require('./verify-review-unassigned');
const {loadProjectModels}=require('./review-model');
const {seedExisting}=require('./verify-review-room-journey');
const {mixedFeed}=require('./fixback-rcd');

function fixture(file,id) {
  const {LightingProject:P,PanelModel:M,LayoutModel:L}=loadProjectModels(file);
  if(id==='V26'){
    const f=mixedFeed(file,M);
    return {project:P.toStoredProject(P.sanitize({...f.project,panel:f.panel})),rcd:f.rcd};
  }
  let p=id==='V13'?P.createBlankProject():P.createDemoProject();
  if(id==='V12'){
    // Keep six physical lamps total. 1–4 are IC outputs, 5 is on unswitched
    // L with a real N return, and 6 has no wire on either terminal.
    let layout={...p.layout,box:{...p.layout.box,hasLive:true}};
    for(const w of [...layout.wires]){
      if([w.from,w.to].some(port=>/^lamp:g[56]:/.test(port)))layout=L.disconnect(layout,w.id);
    }
    layout=L.connect(layout,'box:live','lamp:g5:a');
    layout=L.connect(layout,'box:neutral','lamp:g5:b');
    p=P.replaceLayout(p,layout);
  }
  return {project:P.toStoredProject(p)};
}

async function run(file,outputDir,only) {
  const browser=await chromium.launch(),totals={passed:0,failed:0};
  if(outputDir)mkdirSync(outputDir,{recursive:true});
  try{
    for(const mobile of [true,false]) {
      const size=mobile?'mobile':'desktop',act=n=>mobile?n.tap():n.click();
      for(const id of ['V12','V13','V18','V19','V25','V26']){
        if(only && only!==id)continue;
        const ctx=await browser.newContext(contextOptions(mobile));
        try{
          const input=fixture(file,id);await seedExisting(ctx,input.project);
          const url=pathToFileURL(resolve(file));url.searchParams.set('view',id==='V19'?'layout':'panel');
          const page=await ctx.newPage();page.setDefaultTimeout(9000);
          await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:45000});
          const snap=async state=>{if(outputDir)await page.screenshot({path:join(outputDir,size+'-'+id+'-'+state+'.png'),animations:'disabled'});};
          const frame=page.frameLocator('#panel-frame'),detail=frame.locator('#panel-inspector');
          const pick=async device=>{
            const list=await overview(page,act);
            await act(list.locator(mobile?'[data-mobile-device="'+device+'"]':'[data-select-part="'+device+'"]').first());
            await detail.locator('[data-b2-device="'+device+'"]').waitFor();
          };
          const disclose=async key=>{
            const d=detail.locator('[data-b2-disclosure="'+key+'"]');
            if(!await d.evaluate(n=>n.open))await act(d.locator(':scope > summary'));
          };
          if(id==='V12'){
            await pick('d2');
            const title=await detail.locator('.b2-switch').innerText(),list=detail.locator('[data-branch-lamps]');
            const before=await list.innerText();
            const directState=async()=>list.locator('[data-direct-room] [data-lamp-lit]').evaluateAll(nodes=>nodes.map(n=>n.dataset.lampLit));
            const directBefore=await directState();await snap('direct');
            await act(detail.locator('#panel-toggle-selected'));
            const receipt=await frame.locator('[data-history-notice]').innerText(),directOff=await directState();await snap('off');
            const on=async()=>page.evaluate(()=>{const p=LightingProjectHost.get();return p.rooms.map(r=>LightingProject.evaluateLayout(LightingProject.switchRoom(p,r.id)).lamps.map(l=>l.isOn));});
            const off=await on();
            await act(frame.locator('[data-history-undo]')); const restored=await on();
            assert.match(title,/直接供電|直供/);assert.match(before,/直接供電|直供/);
            assert.match(before,/燈具 5/);assert.doesNotMatch(before,/燈具 6/);
            assert.match(title,/房間 1 的 IC/);assert.match(title,/共\s*5\s*盞/);assert.match(receipt,/5\s*盞/);
            assert.match(before,/1\s*顆、\s*4\s*盞/);assert.deepEqual(directBefore,['true']);assert.deepEqual(directOff,['false']);
            assert.equal(off[0].filter(Boolean).length,0);assert.equal(restored[0][4],true);
            assert.equal(restored[0][5],false);assert.deepEqual(off[1],restored[1]);assert.ok(off[1].some(Boolean));
          }
          if(id==='V13'){
            const list=await overview(page,act);const words=await list.innerText();
            await snap('preview');
            assert.match(words,/盤面範例/);assert.match(words,/0\s*顆\s*IC/);
            assert.doesNotMatch(words,/0\s*盞不亮|ON\s*[・·]\s*未供電|WS-5003\s*[・·]\s*(?:\n|$)/);
            assert.equal(await page.evaluate(()=>Boolean(LightingProjectHost.get().panel)),false);
          }
          if(id==='V18'){
            await pick('d2');await disclose('more');await disclose('protection');
            const buttons=detail.locator('[data-panel-load]');
            await buttons.first().scrollIntoViewIfNeeded();await snap('presets');
            const sizes=await buttons.evaluateAll(ns=>ns.map(n=>({w:n.offsetWidth,h:n.offsetHeight})));
            assert.equal(sizes.length,3);
            if(mobile)assert.ok(sizes.every(r=>r.w>=44&&r.h>=44),JSON.stringify(sizes));
            for(const w of [1100,4400,0]){
              await act(detail.locator('[data-panel-load="'+w+'"]'));
              assert.equal(await detail.locator('#panel-load-watts').inputValue(),String(w));
            }
          }
          if(id==='V19'){
            await navigate(page,'layout',act);
            const rooms=await manager(page,act),field=rooms.locator('#room-branch');
            await field.selectOption('d3');
            await act(rooms.getByRole('button',{name:'關閉',exact:true}));
            await navigate(page,'panel',act);
            await act(frame.locator('[data-linked-notice] [data-linked-locate]'));
            await frame.locator('#panel-board [data-part][data-linked-located]').first().waitFor({state:'attached'});
            const locatedNotice=frame.locator('[data-linked-notice]');
            const info=await locatedNotice.evaluate((n,mobile)=>{
              const area=n.getBoundingClientRect();
              const controls=mobile?[...document.querySelectorAll('[data-mobile-device],#panel-mobile-zoom,.panel-work-tools > button,.panel-work-tools > details > summary,#panel-mobile-tools')]:[...document.querySelectorAll('#panel-board [data-part] [data-panel-device-label]')];
              const blocked=controls.filter(b=>{const r=b.getBoundingClientRect();return r.width && r.height && r.bottom>0 && r.top<innerHeight && Math.min(r.right,area.right)>Math.max(r.left,area.left) && Math.min(r.bottom,area.bottom)>Math.max(r.top,area.top);}).map(n=>n.textContent);
              const main=mobile && document.querySelector('[data-mobile-device="d1"]');
              const box=main && main.getBoundingClientRect();
              const mainHit=!main || main.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
              return {blocked,label:n.textContent,controls:controls.length,mainHit};
            },mobile);
            assert.match(info.label,/已標出/);assert.ok(info.controls>0);
            assert.deepEqual(info.blocked,[]);
            assert.ok(info.mainHit,'定位提示出現時，總開關中心必須能接收觸控');
            // A focused receipt stays available during screenshot capture and filesystem I/O.
            const close=locatedNotice.locator('[data-linked-close]');
            await close.focus();
            await snap('located');
            assert.ok(await close.evaluate(n=>n===document.activeElement),'截圖期間仍是同一張可關閉的定位提示');
            if(mobile){
              const main=frame.locator('[data-mobile-device="d1"]');
              await act(main);
              assert.equal(await main.getAttribute('aria-expanded'),'true');
            }
          }
          if(id==='V25'){
            const menus={};
            for(const view of ['layout','simulator','space','panel']){
              const f=await navigate(page,view,act),menu=f.locator('[data-workbench-file]');
              await act(menu.locator(':scope > summary'));menus[view]=(await menu.innerText()).split('\n').map(s=>s.trim()).filter(Boolean);
              if(view==='panel')await snap('file');
              await act(menu.locator(':scope > summary'));
            }
            for(const choices of Object.values(menus))assert.deepEqual(choices,menus.layout);
          }
          if(id==='V26'){
            await pick(input.rcd);const words=await detail.innerText();await snap('cause');
            assert.match(words,/照明 N 回路也已中斷/);assert.doesNotMatch(words,/。。/);
            const m=await manager(page,act);
            await m.locator('#room-branch').selectOption('');
            await act(m.getByRole('button',{name:'關閉',exact:true}));
            const list=await overview(page,act);
            const content=await list.locator('[data-unassigned-room] strong').first().innerText();
            assert.match(content,/臥室 的 IC/);
          }
          totals.passed++;console.log('PASS 8.18-'+id,size);
        }catch(error){totals.failed++;console.error('FAIL 8.18-'+id,size,error.stack);}
        finally{await ctx.close();}
      }
    }
  }finally{await browser.close();}
  return totals;
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(r=>{console.log(r.passed+' 項通過，'+r.failed+' 項未通過');process.exitCode=r.failed?1:0;}).catch(e=>{console.error(e);process.exitCode=1;});
