const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {point} = require('./verify-review-wiring-touch-mode');
const {scrollToLastLamp} = require('./verify-review-wiring-drawer');

function fixture(models, key, mobile) {
  const {LightingProject:P,LayoutModel:L}=models;
  const project=P.createDemoProject();
  let layout=project.layout;
  const physicalWire=port=>layout.wires.find(w=>w.from===port || w.to===port);
  if(key==='V10' && mobile) layout={...layout,wires:layout.wires.filter(w=>!w.from.startsWith('lamp:')&&!w.to.startsWith('lamp:'))};
  if(key==='V11') {
    layout=L.disconnect(layout,physicalWire('lamp:g5:b').id);
    layout.box.hasLive=true;
    layout=L.connect(layout,'box:live','lamp:g5:b');
  }
  if(key==='V16') {
    layout=L.disconnect(layout,physicalWire('ic:red').id);
    layout=L.disconnect(layout,physicalWire('ic:neutral').id);
    layout=L.connect(layout,'box:neutral','ic:red');
    layout=L.connect(layout,'box:control','ic:neutral');
  }
  if(key==='V17') layout=L.resizeLampCount(layout,24).state;
  return P.toStoredProject(P.replaceLayout(project,layout));
}
async function refused({f,page,act,mobile,shot}) {
  const before=await page.evaluate(()=>JSON.stringify(LightingProjectHost.get().layout.wires));
  if(mobile){
    // Touch wiring explicitly replaces a branch. Use the same refusal notice
    // renderer through the phone's real action for an already-empty selection.
    await act(f.locator('#wiring-tools'));await act(f.locator('#circuit-extra-tools'));
    await act(f.locator('#clear-wires'));
  }else{
    const src=await point(f.locator('#board .port[data-source="blue"]').first());
    const end=await point(f.locator('#board .terminal[data-group="g2"][data-terminal="a"]'));
    await page.mouse.move(src.x,src.y);await page.mouse.down();
    await page.mouse.move(end.x,end.y,{steps:12});await page.mouse.up();
  }
  const toast=f.locator('#toast.visible');
  await toast.waitFor();
  assert.match(await toast.innerText(),mobile?/沒有可拔除/:/燈端已有支線/);
  await shot(mobile?'V10-沒有可拔除的支線':'V10-已有支線提示');
  const pos=await toast.evaluate(n=>{
    const r=n.getBoundingClientRect(),d=n.ownerDocument,v=d.getElementById('board').getBoundingClientRect();
    const conflicts=['#switch-dock','#stage-buttons','#open-comparison','#lamp-inline-tools','.wire-actions','.circuit-tool-rail','#wiring-issues','.studio-header'].filter(s=>{
      const q=d.querySelector(s).getBoundingClientRect();
      return q.width&&q.height&&r.left<q.right&&q.left<r.right&&r.top<q.bottom&&q.top<r.bottom;
    });
    return {conflicts,y:r.top,chartTop:v.top,height:v.height};
  });
  assert.deepEqual(pos.conflicts,[],'拒絕提示應完整避開常用控制。'+JSON.stringify(pos));
  assert.ok(pos.y<pos.chartTop+pos.height*.45,'提示應在圖面上緣 '+JSON.stringify(pos));
  assert.equal(await page.evaluate(()=>JSON.stringify(LightingProjectHost.get().layout.wires)),before);
  await act(toast.getByRole('button',{name:'關閉提示'}));
  assert.ok(await toast.isHidden());
}
async function readStages({f,act,shot},id) {
  await act(f.locator('#board [data-edit-lamp="'+id+'"]').first());
  const list=f.locator('#lamp-drawer-stages');
  await list.scrollIntoViewIfNeeded();
  await shot(id==='g5'?'V11-燈5三段':'V11-同路燈2三段');
  const stages=await list.locator('strong').allTextContents();
  await act(f.locator('#lamp-inline-dismiss'));
  return stages;
}
async function stageOutcomes(env){
  const {page,f}=env;
  const model=await page.evaluate(()=>{
    const p=LightingProjectHost.get();
    return LightingProject.stageSummaryGraph(p).map(r=>['g5','g2'].map(id=>{
      const lamp=r.groups.find(l=>l.id===id);return {on:lamp.isOn,volts:lamp.voltageAcross};
    }));
  });
  const wrong=await readStages(env,'g5'),same=await readStages(env,'g2');
  for(const [i,[bad,good]] of model.entries()){
    // The sample's yellow output is active on stages 1 and 2. The inactive
    // stage can backfeed through both lamps with unknown load impedances.
    assert.deepEqual([bad.on,good.on],i<2?[false,true]:[null,null]);
    await env.act(f.locator('#stage-buttons [data-stage="'+i+'"]'));
    const volts=await Promise.all(['g5','g2'].map(id=>f.locator('#board [data-lamp="'+id+'"]').getAttribute('data-voltage-across')));
    assert.deepEqual(volts,[bad,good].map(l=>l.volts===null?'unknown':String(l.volts)),'在頁面實際切段後，兩盞燈的圖面電位必須一致');
    if(bad.on===false)assert.equal(bad.volts,0);
    assert.match(wrong[i],bad.on===null?/無法判定/:/不亮|滅/,'燈5 第'+(i+1)+'段 '+wrong[i]);
    assert.match(same[i],good.on===null?/無法判定/:/^亮$/,'同路正接燈2 第'+(i+1)+'段 '+same[i]);
  }
  assert.ok(!(await f.locator('[data-edit-lamp="g2"]').first().getAttribute('class')).includes('fault'));
}
async function ic({page,f,mobile,act,shot}){
  assert.equal(await page.evaluate(()=>LightingProject.evaluateLayout(LightingProjectHost.get()).controllerPowered),null);
  const chip=f.locator('#controller .controller-body');
  assert.match(await chip.textContent(),/供電未判定/);
  await shot('V16-IC輸入未判定');
  if(mobile) {
    const gap=await chip.evaluate(node=>{
      const img=node.querySelector('image'),txt=[...node.querySelectorAll('text')].find(t=>t.textContent.includes('輸入見布局'));
      const sheet=new DOMParser().parseFromString(decodeURIComponent(img.getAttribute('href').split(',').slice(1).join(',')),'image/svg+xml');
      const face=sheet.querySelector('rect[fill="url(#label)"]'),h=parseFloat(sheet.documentElement.getAttribute('height'));
      const r=img.getBoundingClientRect(),t=txt.getBoundingClientRect();
      return r.top+r.height*(+face.getAttribute('y') + +face.getAttribute('height')-.5)/h-t.bottom;
    });
    console.log('量測 8.18-V16 mobile 說明字框至 IC 內框底線 '+gap.toFixed(2)+' px');
    assert.ok(gap>=2,'輸入說明字框應在 IC 內框底線上方，實測 '+gap.toFixed(2)+' px');
  }
  await act(chip.locator('text').filter({hasText:'IC 供電未判定'}));
  assert.match(await f.locator('#confirm-dialog[open]').innerText(),/檢查 IC 輸入接線/);
}
async function scrollEnd({page,f,mobile,act,shot}){
  const hint=f.locator(mobile?'#phone-scroll-hint':'.desktop-circuit-scroll-hint');
  await hint.waitFor();
  const board=f.locator('#board');
  const initial=await hint.boundingBox(),drawing=await board.boundingBox();
  let lamp;
  if(mobile)lamp=await scrollToLastLamp(page,f);
  else {
    lamp=board.locator('[data-edit-lamp=g24]');
    const card=await lamp.locator('.lamp-card').boundingBox();
    // Land on the final row like a reader. An excessive wheel delta would
    // skip the bug by jumping straight past the bottom neutral collector.
    await page.mouse.move(drawing.x+drawing.width/2,drawing.y+drawing.height/2);
    await page.mouse.wheel(0,Math.ceil(card.y+card.height-drawing.y-drawing.height+22));
    await lamp.evaluate(n=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  }
  await act(lamp);
  await f.locator('#lamp-inline-tools').waitFor();
  await shot('V17-24盞末端');
  assert.ok(await hint.isHidden(),'最後一盞完整可見時，捲動提示應已收起');
  if(!mobile)console.log('量測 8.18-V17 desktop 捲動提示上緣 '+initial.y+' px，圖面下緣 '+(drawing.y+drawing.height)+' px');
  if(!mobile)assert.ok(initial.y>=drawing.y+drawing.height-1,'捲動提示應有獨立位置，不可蓋住 N 回線 '+JSON.stringify({initial,drawing}));
  await act(f.locator('#lamp-inline-dismiss'));
  if(!mobile){
    await board.hover();await page.mouse.wheel(0,5000);
    await board.evaluate(n=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.ok(await hint.isHidden(),'圖面已真正捲到底');
    await page.mouse.wheel(0,-5000);await hint.waitFor();
  }
}
async function run(file,outputDir,filter){
  file=resolve(file);
  const models=loadProjectModels(file),browser=await chromium.launch();
  if(outputDir)mkdirSync(outputDir,{recursive:true});
  let passed=0,failed=0;
  try{
    for(const mobile of [true,false])for(const [id,test] of Object.entries({V10:refused,V11:stageOutcomes,V16:ic,V17:scrollEnd})){
      if(filter && filter!==id)continue;
      const context=await browser.newContext(contextOptions(mobile)),size=mobile?'mobile':'desktop';
      try{
        await seedExisting(context,fixture(models,id,mobile));
        const page=await context.newPage();page.setDefaultTimeout(5500);
        await page.goto(pathToFileURL(file).href+'?view=simulator',{waitUntil:'domcontentloaded'});
        const f=page.frameLocator('#simulator-frame');
        await f.locator('#board [data-edit-lamp="g1"]').first().waitFor();
        const act=n=>mobile?n.tap():n.click();
        const shot=name=>outputDir?page.screenshot({path:join(outputDir,size+'-'+name+'.png'),animations:'disabled'}):Promise.resolve();
        await test({page,f,mobile,act,shot});passed++;console.log('PASS 8.18-'+id+' '+size);
      }catch(e){failed++;console.error('FAIL 8.18-'+id+' '+size,e.message);}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return {passed,failed};
}
module.exports={run};
if(require.main===module)run(process.argv[2],process.argv[3],process.argv[4]).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;
}).catch(e=>{console.error(e);process.exitCode=1;});
