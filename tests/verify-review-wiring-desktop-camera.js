const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { loadProjectModels } = require('./review-model');
const { contextOptions } = require('./verify-header');
const { navigate } = require('./verify-review-unassigned');
const { seedExisting } = require('./verify-review-room-journey');
const { seedLegacyWorkbench } = require('./existing-workbench');
const { reportChecks } = require('./suite-result');

function measure(svg) {
  if (document.documentElement.dataset.appState === 'failed') {
    throw Error(document.querySelector('#startup-error').textContent);
  }
  const rect = element => {
    const {left, right, top, bottom} = element.getBoundingClientRect();
    return {left, right, top, bottom};
  };
  const shell = rect(document.querySelector('#board-shell'));
  const drawer = document.querySelector('#lamp-inline-tools');
  const right = drawer.hidden ? innerWidth - 24 : Math.min(shell.right, rect(drawer).left - 16);
  const region = {left:96, right, top:shell.top+66, bottom:shell.bottom-100};
  const lamps = [...svg.querySelectorAll('[data-edit-lamp]')].map(el => ({id:el.dataset.editLamp, ...rect(el)}));
  const neutral = [...svg.querySelectorAll('.network-rail-core-layer [data-net="neutral"] [data-neutral-outline], [data-neutral-wire] [data-neutral-outline]')].map(rect);
  const fits = b => b.left >= region.left-1 && b.right <= region.right+1 && b.top >= region.top-1 && b.bottom <= region.bottom+1;
  const matrix = svg.getScreenCTM();
  return {scale:svg.clientWidth/svg.viewBox.baseVal.width, actualScale:matrix.a, drawingWidth:svg.width.baseVal.value,
    origin:{x:matrix.e,y:matrix.f}, region, neutralCount:neutral.length, visibleNeutral:neutral.every(fits),
    lamps:lamps.map(b=>({id:b.id,visible:fits(b)})), zoom:document.querySelector('#circuit-zoom-value').textContent,
    controls:rect(document.querySelector('.circuit-camera-controls')), dock:rect(document.querySelector('#switch-dock')),
    hintVisible:!!document.querySelector('.desktop-circuit-scroll-hint:not([hidden])'),
    scroll:[window.scrollY,parent.scrollY]};
}

function assertZoom(snapshot,scale) {
  assert.ok(Math.abs(snapshot.scale-scale)<=.01 && Math.abs(snapshot.actualScale-scale)<=.01 &&
    snapshot.zoom===Math.round(scale*100)+'%', JSON.stringify(snapshot));
}

async function importedZoomJourney(browser, filename, reducedMotion) {
  const context=await browser.newContext({...contextOptions(false),reducedMotion});
  try {
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    const {LightingProject:P}=loadProjectModels(filename);
    const data=P.toStoredProject(P.createDemoProject());
    await page.goto(pathToFileURL(filename).href,{waitUntil:'domcontentloaded'});
    const welcome=page.locator('[data-workbench-welcome-dialog][open]');
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),welcome.locator('[data-welcome-import]').click()]);
    await picker.setFiles({name:'現場接線.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await page.locator('.project-import-dialog[open] [data-import-action=confirm]').click();
    const frame=await navigate(page,'simulator',el=>el.click());
    const board=frame.locator('#board'),lamp=board.locator('[data-edit-lamp=g4]');
    await lamp.waitFor();
    const records=[];
    for(const [title,selector,expected] of [
      ['未選',null,1], ['縮小','#circuit-zoom-out',.9], ['還原','#circuit-fit-view',1],
      ['放大','#circuit-zoom-in',1.1], ['放大後選燈','[data-edit-lamp=g4]',1.1],
      ['關抽屜','#lamp-inline-dismiss',1.1], ['實際大小','#circuit-fit-view',1],
    ]) {
      if(selector)await frame.locator(selector).first().click();
      const inspect=svg=>{
        const card=id=>svg.querySelector('[data-lamp="'+id+'"] .lamp-card').getBoundingClientRect();
        const a=card('g1'),b=card('g2');
        return {scale:svg.getScreenCTM().a,svgWidth:svg.clientWidth,viewWidth:svg.viewBox.baseVal.width,
          pitch:b.left-a.left,card:a.width,zoom:document.getElementById('circuit-zoom-value').textContent};
      };
      const immediate=await board.evaluate(inspect);
      await page.waitForTimeout(400);
      const settled=await board.evaluate(inspect);
      records.push({title,expected,immediate,settled});
    }
    for(const {title,expected,immediate,settled} of records)for(const [moment,result] of Object.entries({immediate,settled})){
      assert.ok(Math.abs(result.scale-expected)<.01 && Math.abs(result.pitch-230*expected)<1 &&
        Math.abs(result.card-128*expected)<1 && result.zoom===Math.round(expected*100)+'%',
        title+' '+moment+' '+JSON.stringify(records));
    }
    return records;
  } finally {await context.close();}
}

async function run(file, out) {
  const browser=await chromium.launch(), results=[];
  const filename=resolve(file), url=pathToFileURL(filename).href;
  const {LightingProject:P, LayoutModel:L}=loadProjectModels(filename);
  if(out)mkdirSync(out,{recursive:true});
  try {
    for(const motion of ['reduce','no-preference']){
      try{
        const trace=await importedZoomJourney(browser,filename,motion);
        results.push(true);
        console.log('PASS 8.13c 匯入後真實縮放與卡距',motion,trace.map(({title,settled})=>title+' '+settled.pitch.toFixed(1)+'px').join('、'));
      }
      catch(error){results.push(false);console.error('FAIL 8.13c 匯入後真實縮放與卡距',motion,error.message);}
    }
    for(const fixture of [6,12,24,'原始v5']){
      const legacy=typeof fixture!=='number', count=legacy?6:fixture;
      const ctx=await browser.newContext(contextOptions(false));
      try {
        const page=await ctx.newPage();
        if(legacy)await seedLegacyWorkbench(page);
        else{
          const layout=L.resizeLampCount(L.demoState(),count).state;
          if(count===24){
            const last=layout.lamps.at(-1);
            last.number=123456; last.name='機房走道末端'; layout.nextLampNumber=123457;
          }
          let project=P.fromLayout(layout);
          project=P.assignRoomBranch(project,project.activeRoomId,count===12?null:'d2');
          await seedExisting(ctx,P.toStoredProject(project));
        }
        page.setDefaultTimeout(6500);
        await page.goto(url,{waitUntil:'domcontentloaded'});
        const frame=await navigate(page,'simulator',el=>el.click());
        const board=frame.locator('#board');
        const snap=()=>board.evaluate(measure);
        const shot=async label=>{ if(out)await page.screenshot({path:join(out,'desktop-'+fixture+'-'+label+'.png')}); };
        async function check(label,fn){
          try {await fn();results.push(true);console.log('PASS 8.13c',fixture,label);}
          catch(error){results.push(false);console.error('FAIL 8.13c',fixture,label,error.message);}
        }
        const id='g'+(count===6?4:count), target=board.locator('[data-edit-lamp="'+id+'"]');
        await target.waitFor({state:'attached'});
        const initialDock=(await snap()).dock;
        await check('一般檢視以980單位原尺寸顯示',async()=>{
          const state=await snap(); await shot('一般');
          assertZoom(state,1); assert.equal(state.drawingWidth,980);
          assert.ok(Math.abs(state.origin.x-(state.region.left+state.region.right-980)/2)<=2 &&
            Math.abs(state.origin.y-state.region.top)<=2, JSON.stringify(state));
        });
        await check('開抽屜保留比例、可及末燈與實際線路',async()=>{
          if(count>6){
            const entering=await snap();
            assert.equal(entering.lamps.find(l=>l.id===id).visible,false);
            assert.ok(entering.hintVisible,'長圖應顯示往下捲動的提示');
            const b=await board.boundingBox();
            await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.wheel(0,10000);
            await page.waitForFunction(({id})=>{
              const doc=document.getElementById('simulator-frame').contentDocument;
              const lamp=doc.querySelector('[data-edit-lamp="'+id+'"]').getBoundingClientRect();
              const shell=doc.getElementById('board-shell').getBoundingClientRect();
              return lamp.top>=shell.top && lamp.bottom<=shell.bottom-95;
            },{id},{timeout:3000});
          }
          await target.click(); await frame.locator('#lamp-inline-tools:not([hidden])').waitFor();
          await board.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
          const selected=await snap(); await shot('已選');
          assertZoom(selected,1);assert.deepEqual(selected.scroll,[0,0]);
          assert.ok(selected.lamps.find(l=>l.id===id).visible,JSON.stringify(selected));
          assert.ok(Math.abs(selected.controls.right-1424)<=1 && Math.abs(selected.controls.bottom-886)<=1,
            JSON.stringify(selected.controls));
          assert.deepEqual(selected.dock,initialDock,'抽屜改變了段位列的位置');
          assert.ok(Math.abs(selected.dock.left-319)<=2 && Math.abs(selected.dock.right-988)<=2 &&
            Math.abs(selected.dock.bottom-selected.dock.top-73)<=1 && Math.abs(selected.dock.bottom-886)<=1,
            JSON.stringify(selected.dock));
          if(count===6){
            assert.ok(selected.lamps.every(l=>l.visible) && selected.neutralCount>0 && selected.visibleNeutral,JSON.stringify(selected));
            assert.ok(Math.abs(selected.origin.x-102)<=2,JSON.stringify(selected));
            for(const {id:other} of selected.lamps.filter(l=>l.id!==id)){
              await board.locator('[data-edit-lamp="'+other+'"]').click();
              const next=await snap();assertZoom(next,1);
              assert.ok(next.lamps.every(l=>l.visible) && next.visibleNeutral,other+' '+JSON.stringify(next));
            }
          }
          if(count===24)assert.match(await frame.locator('#lamp-drawer-title').innerText(),/123456.*機房走道末端/);
        });
        if(await frame.locator('#lamp-inline-dismiss').isVisible())await frame.locator('#lamp-inline-dismiss').click();
        await check('整線保持1:1、六盞完整',async()=>{
          await frame.locator('#tidy-circuit').click();
          const state=await snap(); await shot('整線');
          assertZoom(state,1);
          if(count===6){
            assert.ok(state.lamps.every(l=>l.visible),JSON.stringify(state));
            assert.equal(state.hintVisible,false,'六盞與實際接線都已顯示');
          }
          if(legacy){
            const labels=await board.locator('[data-edit-lamp]').evaluateAll(nodes=>nodes.map(lamp=>{
              const supply=lamp.querySelector('.lamp-supply'), name=lamp.querySelector('.lamp-name');
              return {text:supply?.textContent, gap:supply && name && supply.getBoundingClientRect().top-name.getBoundingClientRect().bottom};
            }));
            assert.equal(labels.length,6);
            assert.ok(labels.every(label=>label.text==='未指派・不亮' && label.gap>=1),JSON.stringify(labels));
          }
        });
        if(count===6 && !legacy)await check('手動到70%，選燈保留比例，實際大小回100%',async()=>{
          const minus=frame.locator('#circuit-zoom-out');
          for(let i=0;i<6 && await minus.isEnabled();i++)await minus.click();
          assertZoom(await snap(),.7);
          await target.click(); await frame.locator('#lamp-inline-tools:not([hidden])').waitFor();
          assertZoom(await snap(),.7);
          const reset=frame.getByRole('button',{name:'實際大小',exact:true});
          await reset.click();assertZoom(await snap(),1);
          await minus.click();
          assertZoom(await snap(),.9);
          await page.evaluate(()=>LightingProjectHost.replace(LightingProject.createDemoProject()));
          await frame.locator('#lamp-inline-tools').waitFor({state:'hidden'});
          assertZoom(await snap(),1);
        });
      }catch(error){results.push(false);console.error('FAIL 8.13c',count,'開啟實際專案',error.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={importedZoomJourney};
if(require.main===module)run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
