const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {constructionPage} = require('./construction-page');
const {readDrawing} = require('./fixback-audit-device');
const {loadProjectModels} = require('./review-model');
const {activateVisible} = require('./visible-control-input');

function measureIC(svg,oldMount) {
  const body=svg.querySelector('[data-equipment-art="controller"]');
  const rect = el => {
    const r=el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};
  };
  const ic=rect(body);
  const pins=[...svg.querySelectorAll('[data-port^="ic:"]')].map(node=>{
    const id=node.dataset.port, ring=rect(node.querySelector('.potential-ring'));
    const hit=rect(node.querySelector('[data-port-hit],[data-picker-port-hit]'));
    const label=rect(svg.querySelector('[data-pin-label="'+id+'"]'));
    const found=svg.ownerDocument.elementFromPoint(ring.x,ring.y)?.closest('[data-port]')?.dataset.port;
    const dx=Math.max(0,Math.abs(label.x-ring.x)-label.w/2),dy=Math.max(0,Math.abs(label.y-ring.y)-label.h/2);
    return {id,ring,hit,label,found,distance:Math.hypot(dx,dy)};
  });
  const matrix=body.getScreenCTM();
  const wall=rect(svg.querySelector('[data-room]')),room=parent.LightingProjectHost.get().layout.room;
  const worldPx=wall.w/room.width;
  const lamps=[...svg.querySelectorAll('[data-item^="lamp:"]')].map(g=>{
    const id=g.dataset.item; const dot=rect(g.querySelector('[data-fixture=trim]'));
    return [dot,...['a','b'].map(k=>rect(svg.querySelector('[data-port="'+id+':'+k+'"] .potential-ring')))];
  });
  const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)-(a.w+b.w)/2;
  const clearanceAt=(dx,dy)=>{const shifted=t=>({...t,x:t.x+dx,y:t.y+dy});const housing=shifted(ic);return Math.min(...lamps.flat().map(l=>Math.min(Math.hypot(Math.max(0,Math.abs(housing.x-l.x)-housing.w/2),Math.max(0,Math.abs(housing.y-l.y)-housing.h/2))-l.w/2,...pins.map(p=>gap(shifted(p.ring),l)))));};
  const clearance=clearanceAt(0,0), mount=parent.LightingProjectHost.get().layout.ic;
  const oldClearance=oldMount ? clearanceAt((oldMount.x-mount.x)*worldPx,(oldMount.y-mount.y)*worldPx) : null;
  return {body:ic,worldPx,lamps,clearance,oldClearance,angle:Math.atan2(matrix.b,matrix.a)*180/Math.PI,pins};
}

function measureTitle(svg) {
  const housing=svg.querySelector('[data-item="ic:ic"]');
  const title=housing.querySelector('[data-model-label]');
  const inkContext=svg.ownerDocument.createElement('canvas').getContext('2d');
  function bounds(node) {
    const style=getComputedStyle(node), matrix=node.getScreenCTM(), box=node.getBoundingClientRect();
    inkContext.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
    const ink={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
    for(let i=0;i<node.getNumberOfChars();i++){
      const start=node.getStartPositionOfChar(i), glyph=inkContext.measureText(node.textContent[i]);
      const topLeft=new DOMPoint(start.x-glyph.actualBoundingBoxLeft,start.y-glyph.actualBoundingBoxAscent).matrixTransform(matrix);
      const bottomRight=new DOMPoint(start.x+glyph.actualBoundingBoxRight,start.y+glyph.actualBoundingBoxDescent).matrixTransform(matrix);
      ink.left=Math.min(ink.left,topLeft.x);ink.right=Math.max(ink.right,bottomRight.x);
      ink.top=Math.min(ink.top,topLeft.y);ink.bottom=Math.max(ink.bottom,bottomRight.y);
    }
    return {ink,box};
  }
  const separate=(a,b)=>{
    const x=Math.max(b.left-a.right,a.left-b.right),y=Math.max(b.top-a.bottom,a.top-b.bottom);
    return x<0 && y<0 ? Math.max(x,y) : Math.hypot(Math.max(0,x),Math.max(0,y));
  };
  if(!title)return [];
  const t=bounds(title);
  return [...housing.querySelectorAll('[data-pin-label]')].map(n=>{
    const b=bounds(n);
    return {pin:n.dataset.pinLabel,label:n.textContent,font:parseFloat(getComputedStyle(n).fontSize)*n.getScreenCTM().a,boxGap:separate(t.box,b.box),inkGap:separate(t.ink,b.ink)};
  });
}

async function workflow(page,file,mobile,kind,record,shot) {
  await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
  const frame=page.frameLocator('#layout-frame'),act=el=>mobile?el.tap():el.click();
  if(kind==='legacy'){
    const {LayoutModel:L,LightingProject:P}=loadProjectModels(file);
    const demo=P.createDemoProject();
    const layout=L.connect(demo.layout,'ic:common','box:neutral');
    const raw=P.toStoredProject(P.replaceLayout(demo,layout));
    const picker=page.waitForEvent('filechooser');
    await act(page.locator('[data-welcome-import]'));
    await (await picker).setFiles({name:'兩個舊實體回線.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
    await act(page.locator('dialog.project-import-dialog[open] [data-import-action=confirm]'));
  }else await act(page.locator('[data-start-project=demo]'));
  const plan=frame.locator('#plan');await plan.locator('[data-item="lamp:g6"]').waitFor();
  const state=()=>page.evaluate(()=>({layout:LightingProjectHost.get().layout,cursor:LightingProjectHost.getHistory().cursor}));
  const original=await state(),before=await plan.evaluate(measureIC);
  if(kind==='l') await shot('original');
  await act(frame.locator('#geometry-open'));
  const editor=frame.locator('#geometry-editor[open]');
  await act(editor.locator('[data-ge-tab=room]'));
  if(kind==='l' || kind==='legacy')await act(editor.locator('[data-ge-action=shape-l]'));
  if(kind==='8x3'){
    await editor.locator('[data-ge-field=width]').fill('8');
    await editor.locator('[data-ge-field=depth]').fill('3');
  }
  await act(editor.locator('[data-ge-tab=layout]'));
  if(kind==='four')await editor.locator('[data-ge-field="x.count"]').fill('4');
  if(kind==='four')await editor.locator('[data-ge-field="x.count"]').press('Tab');
  const roomWidth=kind==='8x3'?8:6;
  const preview=await editor.locator('[data-ge-draft-outline]').evaluate((wall,width)=>{
    const points=[...wall.points],left=Math.min(...points.map(p=>p.x)),right=Math.max(...points.map(p=>p.x)),top=Math.min(...points.map(p=>p.y));
    const perMetre=(right-left)/width;
    const installed=wall.ownerSVGElement.querySelector('[data-ge-install=ic] rect');
    const mount=installed?{x:(installed.x.baseVal.value+installed.width.baseVal.value/2-left)/perMetre,y:(installed.y.baseVal.value+installed.height.baseVal.value/2-top)/perMetre}:null;
    return {mount,lamps:[...wall.ownerSVGElement.querySelectorAll('[data-ge-proposed]')].map(c=>({x:(c.cx.baseVal.value-left)/perMetre,y:(c.cy.baseVal.value-top)/perMetre}))};
  },roomWidth);
  if(kind==='8x3')await shot('8x3-preview');
  const removal=editor.locator('[data-ge-field=allowRemove]');
  if(await removal.isVisible())await act(removal);
  await act(editor.locator('[data-ge-action=apply]'));await editor.waitFor({state:'hidden'});
  await plan.locator('[data-equipment-art=controller]').waitFor();
  const after=await plan.evaluate(measureIC),project=await state();
  const actual=await plan.evaluate(readDrawing,false),titleGaps=await plan.evaluate(measureTitle);
  await shot(kind);
  const problems=[];
  const check=(test,label)=>{if(!test)problems.push(label);};
  check(project.cursor===original.cursor+1,'排燈只增加一次歷程');
  check((kind==='l'||kind==='legacy')?project.layout.room.outline.length===6:kind==='four'?project.layout.lamps.length===8:project.layout.room.width===8&&project.layout.room.depth===3,'實際套用指定排燈');
  check(preview.lamps.length===project.layout.lamps.length && preview.lamps.every((p,i)=>Math.hypot(p.x-project.layout.lamps[i].x,p.y-project.layout.lamps[i].y)<.025),'預覽圓心與套用後每一個安裝點一致');
  check(Boolean(preview.mount) && Math.hypot(preview.mount.x-project.layout.ic.x,preview.mount.y-project.layout.ic.y)<.025,'預定IC安裝點與實際套用的位置一致');
  const near=(a,b)=>Math.abs(a-b)<=Math.max(1.0,.02*b);
  check(near(after.body.w,before.body.w)&&near(after.body.h,before.body.h),'機身大小');
  check(Math.abs(after.angle-before.angle)<.25 && after.body.w>after.body.h,'原安裝方向');
  check(after.clearance>=0,'IC 與燈體或接腳之淨距 '+after.clearance.toFixed(2)+' px');
  check(titleGaps.length===6,'機身標題旁的六個端名應完整顯示');
  for(const g of titleGaps){
    check(g.font>=11.98,g.pin+' 端名實際字級需達12px，實測 '+g.font.toFixed(2));
    check(g.inkGap>=2,'IC 標題與 '+g.pin+' 的可見字需相隔 2px，實測 '+g.inkGap.toFixed(2)+'px');
    if(g.pin==='ic:red'||g.pin==='ic:neutral')check(g.boxGap>=2,'頂列 IC 標題及 '+g.pin+' 字框應分開，實測 '+g.boxGap.toFixed(2)+'px');
  }
  for(const pin of after.pins){
    const initial=before.pins.find(p=>p.id===pin.id);
    check(near(pin.ring.w,initial.ring.w)&&near(pin.ring.h,initial.ring.h),pin.id+' 圓環等大');
    check(pin.distance<=Math.max(9,pin.ring.w),pin.id+' 名稱緊鄰');
    check(pin.found===pin.id,pin.id+' 中心命中 '+pin.found);
    if(mobile)check(pin.hit.w>=43.99&&pin.hit.h>=43.99,pin.id+' 手指目標44px');
  }
  async function tapPainted(element) {
    const b=await element.boundingBox();
    const x=b.x+b.width/2,y=b.y+b.height/2;
    if(mobile)await page.touchscreen.tap(x,y);
    else await page.mouse.click(x,y);
  }
  const active=()=>plan.evaluate(svg=>svg.querySelector('[data-port][aria-pressed=true]')?.dataset.port??null);
  const buttonSizes=[], initialRows=[];
  if(kind==='legacy')check(['ic:neutral','ic:common'].every(alias=>project.layout.wires.some(w=>w.from===alias||w.to===alias)),'匯入的兩條舊黑線各自存在');
  for(const pin of [...after.pins].sort((a,b)=>Number(b.id==='ic:blue')-Number(a.id==='ic:blue'))){
    const contact=plan.locator('[data-port="'+pin.id+'"]');
    await activateVisible(contact,mobile,'.potential-ring');
    const selected=await active();
    check(selected===pin.id,'直接點 '+pin.id+' 選到 '+selected);
    if(pin.id==='ic:blue')await shot(kind+'-blue');
    await page.keyboard.press('Escape');
    if(await active())await page.keyboard.press('Escape');
  }
  if(mobile || kind==='legacy') {
    for(const pin of after.pins){
      // Select the painted metal case. Its action sheet provides a full-sized,
      // separately named button for each of the six closely spaced contacts.
      await tapPainted(plan.locator('[data-equipment-art="controller"]'));
      const panel=frame.locator('#direct-context:visible');
      let choice=pin.id;
      if(kind!=='legacy' && pin.id==='ic:common') {
        const equivalent=await plan.evaluate(svg=>{
          const L=svg.ownerDocument.defaultView.LayoutModel, model=parent.LightingProjectHost.get().layout;
          const ports=L.evaluate(model).ports, a=ports['ic:common'], b=ports['ic:neutral'];
          return /COM/.test(a.label) && a.label===b.label && a.nodeId!=null && a.nodeId===b.nodeId &&
            !model.wires.some(w=>w.from==='ic:common'||w.to==='ic:common');
        });
        if(equivalent)choice='ic:neutral';
      }
      const button=panel.locator('[data-direct-port="'+choice+'"]');
      try {await button.waitFor({state:'visible',timeout:1000});}catch {
        check(false,'IC機身選擇後缺少 '+pin.id+' 的操作按鈕');await page.keyboard.press('Escape');continue;
      }
      if(mobile && pin.id===after.pins[0].id){
        // Inspect the complete row before any automation can scroll a control
        // into view. A large box beyond the drawer's edge cannot be tapped.
        const row=await panel.evaluate(el=>{
          const drawer=el.closest('#layout-drawer').getBoundingClientRect(),d=el.ownerDocument;
          const pane=el.querySelector('.context-ports');
          const buttons=[...pane.querySelectorAll('[data-direct-port]')].map(b=>{
            const r=b.getBoundingClientRect(),inside=r.left>=Math.max(0,drawer.left)-.5 && r.right<=Math.min(d.documentElement.clientWidth,drawer.right)+.5 &&
              r.top>=drawer.top-.5 && r.bottom<=Math.min(d.documentElement.clientHeight,drawer.bottom)+.5;
            const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
            const hits=[[x,y],[r.left+8,y],[r.right-8,y],[x,r.top+8],[x,r.bottom-8]].every(([x,y])=>b.contains(d.elementFromPoint(x,y)));
            return {id:b.dataset.directPort,left:r.left,top:r.top,width:r.width,height:r.height,inside,hits,label:b.innerText};
          });
          return {buttons,scroll:pane.parentElement.scrollLeft};
        });
        initialRows.push(row);
        for(const b of row.buttons)check(b.inside && b.hits && b.width>=44 && b.height>=44,'初開抽屜 '+b.id+' 應完整顯示且可從中央和四側點中，實際 x='+b.left.toFixed(1)+'、y='+b.top.toFixed(1));
        if(kind==='legacy')await shot('legacy-all-ports');
      }
      const size=await button.boundingBox(),label=await button.getAttribute('aria-label');
      const visibleName=(await button.innerText()).trim();
      buttonSizes.push({id:pin.id,choice,w:size.width,h:size.height,label,visibleName});
      check(label.trim() && (!mobile || size.width>=44 && size.height>=44),'具名操作 '+pin.id+' '+size.width+'×'+size.height);
      if(kind==='legacy' && ['ic:neutral','ic:common'].includes(pin.id)){
        const wire=project.layout.wires.find(w=>w.from===pin.id || w.to===pin.id);
        check(wire && visibleName.includes(wire.id) && label.includes(wire.id),'兩條既有實線的按鈕與朗讀名稱應顯示 '+wire?.id+'：'+visibleName+' / '+label);
        if(pin.id==='ic:common')await shot('legacy-black-choices');
      }
      if(pin.id==='ic:blue' && kind==='8x3')await shot('8x3-port-picker');
      await act(button);const chosen=await active();check(chosen===choice,'點具名按鈕 '+pin.id+' 後正確選中，實得 '+chosen);
      await page.keyboard.press('Escape');
    }
  }
  await act(frame.locator('[data-open-construction]:visible'));
  const viewer=constructionPage(page,act),room=await page.evaluate(()=>LightingProjectHost.get().activeRoomId);
  await viewer.choose('room',room);
  const field=await viewer.plan(room).locator('svg').first().evaluate(readDrawing,true);
  await shot(kind+'-sheet');await viewer.close();
  const err=p=>Math.hypot(p.x-project.layout.ic.x,p.y-project.layout.ic.y);
  check(err(actual.centers.ic)<.025&&err(field.centers.ic)<.025,'兩圖的機身須在同一實際安裝點');
  check(!actual.wireErrors.length,'真實導線與選取區 '+actual.wireErrors.join(','));
  await act(frame.locator('[data-history-undo]:visible').first());
  const restored=await state();
  for(const key of ['room','ic','box','lamps','wires','nextLampNumber'])assert.deepEqual(restored.layout[key],original.layout[key],key+' 應單步復原');
  assert.equal(restored.cursor,original.cursor,'只應復原一筆');
  record({before,after,actual,field,preview,titleGaps,lamps:project.layout.lamps.map(({id,x,y})=>({id,x,y})),buttonSizes,initialRows,install:project.layout.ic,originalInstall:original.layout.ic,problems});
  assert.deepEqual(problems,[]);
}

async function run(file,outputDir) {
  file=path.resolve(file);
  if(outputDir)fs.mkdirSync(outputDir,{recursive:true});
  const reports=[],counts={passed:0,failed:0},browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      for(const kind of ['l','8x3','four','legacy']){
        const device=mobile?'mobile':'desktop',context=await browser.newContext(contextOptions(mobile));
        try{
          const page=await context.newPage();page.setDefaultTimeout(9000);
          const record=item=>reports.push({device,kind,...item});
          const shot=async name=>{if(outputDir)await page.screenshot({path:path.join(outputDir,device+'-V2-'+name+'.png'),animations:'disabled'});};
          await workflow(page,file,mobile,kind,record,shot);counts.passed++;console.log('PASS 8.18-V2',device,kind);
        }catch(error){counts.failed++;console.error('FAIL 8.18-V2',device,kind,error.message);}
        finally{await context.close();}
      }
    }
  }finally{await browser.close();}
  if(outputDir)fs.writeFileSync(path.join(outputDir,'source.json'),JSON.stringify({sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),...counts,reports},null,2));
  return counts;
}
module.exports={run,measureIC};
if(require.main===module)run(...process.argv.slice(2)).then(({passed,failed})=>{console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed?1:0;}).catch(e=>{console.error(e);process.exitCode=1;});
