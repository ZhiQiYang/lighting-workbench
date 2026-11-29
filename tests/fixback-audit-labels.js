const assert = require('node:assert/strict');

async function applyPlan(open, act, scenario) {
  const page=await open(),f=page.frameLocator('#layout-frame');
  await f.locator('html[data-ready="live"] #plan').waitFor({state:'attached'});
  await act(page.locator('dialog[data-workbench-welcome-dialog][open] [data-start-project="demo"]'));
  await f.locator('#plan [data-item="lamp:g6"]').waitFor();
  const anchors=()=>page.evaluate(()=>LightingProjectHost.get().layout.lamps.slice(0,6).map(l=>[l.id,l.x,l.y]));
  const before=scenario==='add-only' ? await anchors() : null;
  await act(f.locator('#geometry-open'));
  const dialog = f.locator('#geometry-editor');
  const action = name => dialog.locator('[data-ge-action="' + name + '"]').last();
  await act(dialog.locator('[data-ge-tab="room"]'));
  if (scenario === 'l-shape') await act(action('shape-l'));
  else if(scenario==='slanted'){
    await act(action('shape-custom'));
    await dialog.locator('[data-ge-field="selection"]').selectOption('vertex:1');
    await dialog.locator('[data-ge-field="vertexX"]').fill('4.26');
  } else if(scenario!=='add-only') await dialog.locator('[data-ge-field="width"]').fill('5');
  await act(dialog.locator('[data-ge-tab="layout"]'));
  if (scenario === 'four-across'||scenario==='add-only') await dialog.locator('[data-ge-field="x.count"]').fill('4');
  if(scenario==='add-only')await act(dialog.locator('[data-ge-chip="placement"] button'));
  if (scenario === 'keep-six') await act(action('discard-size'));
  if (scenario === 'l-shape'||scenario==='slanted') {
    const acknowledge = dialog.locator('[data-ge-field="allowRemove"]');
    if (await acknowledge.isVisible()) await act(acknowledge);
    else await act(action('review-removal'));
    assert.ok(await acknowledge.isChecked());
  }
  await act(action('apply'));
  await dialog.waitFor({state:'hidden'});
  await f.locator('[data-history-action="undo"]').waitFor();
  await f.locator('#plan').evaluate(svg => new Promise(resolve => {
    const w = svg.ownerDocument.defaultView;
    w.requestAnimationFrame(() => w.requestAnimationFrame(resolve));
  }));
  if(before)assert.deepEqual(await anchors(),before,'只新增兩盞時實際保留原有六盞安裝點');
  return {page, plan:f.locator('#plan')};
}

function labelGeometry(svg) {
  const get=(node) => {
    const r=node.getBoundingClientRect();
    return {x:r.left,y:r.top,w:r.width,h:r.height};
  };
  const all=selector=>Array.from(svg.querySelectorAll(selector));
  const plainText=node=>node.textContent.trim();
  const dimensions=all('[data-room-dimension], [data-geometry-wall]').map(group=>{
    const text=group.querySelector('text');
    const badge=group.querySelector('[pointer-events] > rect:not([data-dimension-hit]), :scope > rect:not([data-dimension-hit])');
    return {name:(group.hasAttribute('data-geometry-wall')?'牆':'外框')+' '+plainText(text),r:get(badge||text),text:get(text)};
  });
  const labels=all('[data-lamp-name], text[data-lamp-pins], text[data-lamp-status]').map(node=>({
    name:node.closest('[data-item]').dataset.item+' '+plainText(node),owner:node.closest('[data-item]').dataset.item,r:get(node)
  }));
  const equipment=all('[data-equipment-art="controller"],[data-item="box:box"] > rect:not([data-component-hit]):not([fill="none"]),[data-fixture="trim"],[data-port^="ic:"] .potential-ring').map(node=>({
    name:node.closest('[data-item],[data-port]').getAttribute('data-item')||node.closest('[data-port]').dataset.port,r:get(node)
  }));
  const badges=all('[data-feed-badge]').map(node=>({name:node.dataset.feedBadge,r:get(node)}));
  const plates=all('[data-name-backing],[data-feed-badge],text[data-lamp-status],text[data-lamp-pins]').map(n=>({
    name:(n.getAttribute('data-name-backing')||n.getAttribute('data-feed-badge')||n.textContent)+' 標籤',r:get(n)
  }));
  const boxText=all('[data-item="box:box"] text').find(n=>plainText(n)==='接線盒');
  const t=boxText.getScreenCTM();
  const boxSize=parseFloat(getComputedStyle(boxText).fontSize)*Math.hypot(t.c,t.d);
  const panel=get(svg.closest('#plan-viewport'));
  const room=get(svg.querySelector('[data-room]'));
  return {dimensions,labels,equipment,badges,plates,boxSize,panel,room};
}

function overlap(a,b,gap=0) {
  const dx=Math.min(a.r.x+a.r.w,b.r.x+b.r.w)-Math.max(a.r.x,b.r.x);
  const dy=Math.min(a.r.y+a.r.h,b.r.y+b.r.h)-Math.max(a.r.y,b.r.y);
  return dx>-gap && dy>-gap ? a.name+' / '+b.name+' ('+dx.toFixed(1)+' × '+dy.toFixed(1)+' px)' : null;
}

function wallTargets(svg){
  const walls=Array.from(svg.querySelectorAll('[data-geometry-wall][role="button"]'));
  const document=svg.ownerDocument;
  const bad=[],reachable=[],keyboard=[];
  const owner=n=>n?.closest('[data-geometry-wall],[data-geometry-wall-hit]');
  const index=n=>n?.dataset.geometryWall??n?.dataset.geometryWallHit;
  const hit=(x,y)=>index(owner(document.elementFromPoint(x,y)));
  for(const wall of walls){
    const id=wall.dataset.geometryWall;
    const badge=wall.querySelector('rect'),text=wall.querySelector('text');
    for(const mark of [badge,text]){
      const b=mark.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;
      const actual=hit(x,y);
      if(actual!==id)bad.push('牆 '+id+' '+mark.localName+' 中心由 '+(actual??document.elementFromPoint(x,y)?.tagName)+' 攔截');
    }
    const line=svg.querySelector('[data-geometry-wall-hit="'+id+'"]') || wall.querySelector('path[pointer-events="stroke"]');
    if(!line){bad.push('牆 '+id+' 缺實際線命中');continue;}
    const m=line.getScreenCTM(),coords=Number(line.getAttribute('stroke-width'))*Math.hypot(m.a,m.b);
    if(coords<17.9)bad.push('牆 '+id+' 點擊寬只剩 '+coords+'px');
    const length=line.getTotalLength();
    for(const f of [.2,.35,.62,.78]){
      const p=line.getPointAtLength(length*f).matrixTransform(m);
      if(hit(p.x,p.y)===id && document.elementFromPoint(p.x,p.y)===line){
        const frame=window.frameElement.getBoundingClientRect();
        reachable.push({id,x:frame.x+p.x,y:frame.y+p.y});break;
      }
    }
    if(wall.tabIndex===0)keyboard.push(id);
  }
  if(new Set(keyboard).size!==walls.length)bad.push('牆面缺獨立鍵盤焦點');
  return {bad,reachable,keyboard};
}

async function examineS3({open,act,shot,mobile}) {
  const issues=[];
  for(const [scenario,expected] of [['l-shape',8],['slanted',6],['rectangle',2]]){
    const {page,plan}=await applyPlan(open,act,scenario);
    await shot(page,scenario==='l-shape'?'':scenario);
    const g=await plan.evaluate(labelGeometry);
    assert.equal(g.dimensions.length,expected,'輪廓每面牆與外框寬／深皆顯示');
    if(scenario==='l-shape')assert.equal(g.labels.filter(x=>/燈具/.test(x.name)).length,5,'L 型五盞既有燈名應全部保留');
    for(const [i,d] of g.dimensions.entries()){
      if(d.text.w<=0||d.text.h<10)issues.push(d.name+' 缺少可讀的尺寸文字');
      for(const other of [...g.dimensions.slice(i+1),...g.labels,...g.equipment]){
        const hit=overlap(d,other,1); if(hit)issues.push(scenario+' '+hit);
      }
      const {x,y,w,h}=d.r,v=g.panel;
      if(x<v.x-.5||x+w>v.x+v.w+.5||y<v.y-.5||y+h>v.y+v.h+.5)issues.push(d.name+' 裁出圖面');
    }
    if(scenario!=='rectangle'){
      const targets=await plan.evaluate(wallTargets);
      issues.push(...targets.bad.map(v=>scenario+' '+v));
      if(!targets.reachable.length)issues.push(scenario+' 沒有可直接點的牆線');
      if(!targets.bad.length && scenario==='l-shape'){
        const ed=page.frameLocator('#layout-frame').locator('#geometry-editor[open]');
        const check=async id=>{
          assert.equal(await ed.locator('[data-ge-field="selection"]').inputValue(),'edge:'+id,'須開啟點選的實際牆面');
          await page.keyboard.press('Escape');await ed.waitFor({state:'hidden'});
        };
        await act(plan.locator('[data-geometry-wall="1"] rect'));
        await check('1');
        const next=await plan.evaluate(wallTargets);
        const line=next.reachable.find(row=>row.id!=='1')||next.reachable[0];
        assert.ok(line,'應能直接點實際牆線');
        if(mobile)await page.touchscreen.tap(line.x,line.y);else await page.mouse.click(line.x,line.y);
        await check(line.id);
        const keyboard=plan.locator('[data-geometry-wall="4"]');
        await keyboard.focus();await page.keyboard.press('Enter');await check('4');
      }
    }
    await page.context().close();
  }
  assert.deepEqual(issues,[],'全圖各牆長、外框尺寸、燈名及設備應分開');
}

async function examineS7({open,act,shot,mobile}) {
  const issues=[];
  for(const scenario of ['keep-six','four-across','l-shape','add-only']){
    const {page,plan}=await applyPlan(open,act,scenario);
    await shot(page,scenario==='four-across'?'':scenario);
    if(scenario==='keep-six'||scenario==='l-shape'){
      try { await require('./fixback-audit-device').verifyCompactIC(plan); }
      catch(error){issues.push(scenario+' IC 端子 '+error.message);}
    }
    const g=await plan.evaluate(labelGeometry);
    const count=await plan.locator('[data-fixture="trim"]').count();
    assert.equal(count,scenario==='keep-six'?6:scenario==='l-shape'?5:8);
    for(const [i,a] of g.labels.entries())for(const b of g.labels.slice(i+1)){
      if(a.owner===b.owner)continue;
      const hit=overlap(a,b,1.5);if(hit)issues.push(scenario+' 兩燈文字相貼 '+hit);
    }
    for(const d of g.dimensions)for(const l of g.labels){
      const hit=overlap(d,l,1);if(hit)issues.push(hit);
    }
    const terminals=g.equipment.filter(x=>x.name.startsWith('ic:') && x.name!=='ic:ic');
    const fixtures=g.equipment.filter(x=>x.name.startsWith('lamp:'));
    for(const plate of g.plates)for(const lamp of fixtures){
      const a=plate.r,b=lamp.r,x=b.x+b.w/2,y=b.y+b.h/2;
      const gap=Math.hypot(Math.max(a.x-x,0,x-a.x-a.w),Math.max(a.y-y,0,y-a.y-a.h))-b.w/2;
      if(gap<1)issues.push(scenario+' '+plate.name+' 蓋住 '+lamp.name+' 真燈面，距離 '+gap.toFixed(1)+' px');
    }
    for(const pin of terminals)for(const lamp of fixtures){
      const a=pin.r,b=lamp.r;
      const gap=Math.hypot(a.x+a.w/2-b.x-b.w/2,a.y+a.h/2-b.y-b.h/2)-(a.w+b.w)/2;
      if(gap<2)issues.push(pin.name+' 與 '+lamp.name+' 實體圓邊只隔 '+gap.toFixed(1)+' px');
    }
    for(const [i,a] of g.badges.entries())for(const b of g.badges.slice(i+1)){
      const hit=overlap(a,b,6);if(hit)issues.push('接法膠囊間距 '+hit);
    }
    if(mobile&&g.boxSize<11.99)issues.push('接線盒 '+g.boxSize.toFixed(2)+' px');
    if(scenario==='add-only'){
      await act(plan.locator('[data-lamp-name="g7"]'));
      assert.equal(await plan.locator('[data-item="lamp:g7"]').getAttribute('aria-pressed'),'true','移開的第7盞標籤仍選中正確的燈具');
    }
    await page.context().close();
  }
  assert.deepEqual(issues,[],'不改尺寸及密集排燈仍需留白且可讀');
}

module.exports.cases=[
  {id:'S3',title:'L 型套用全圖的外框與每面牆長避開字、端子和設備',run:examineS3},
  {id:'S7',title:'6×4 與 5×4 每排四盞時尺寸、端子、接法與盒名可讀',run:examineS7}
];
