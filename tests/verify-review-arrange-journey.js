const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const layoutState = page => page.evaluate(() => LightingProjectHost.get().layout);
const history = page => page.evaluate(() => LightingProjectHost.getHistory());
const frame = (page, view) => page.frameLocator('#' + view + '-frame');

async function startDemo(f, file) {
  await f.page.goto(pathToFileURL(file).href, {waitUntil:'domcontentloaded',timeout:45000});
  // The host's first-run chooser can paint before the layout frame mounts
  // its actual editor. Wait for that frame's explicit ready signal.
  await frame(f.page,'layout').locator('html[data-ready="live"] #plan .layout-scene')
    .waitFor({state:'attached',timeout:30000});
  const welcome = f.page.locator('dialog[data-workbench-welcome-dialog][open]');
  await f.act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  await frame(f.page, 'layout').locator('#plan [data-item="lamp:g1"]').waitFor();
}

async function singleRow(buttons, phone, minHeight) {
  const boxes = [];
  for (const b of buttons) {
    const measured = await b.boundingBox();
    assert.ok(measured, '工具鍵應可見');
    assert.ok(measured.width >= 43.9 && measured.height >= minHeight-.1, '工具鍵的觸控範圍不足');
    assert.ok(measured.x >= -.5 && measured.x + measured.width <= (phone ? 390.5 : 1440.5));
    assert.ok(Math.abs(measured.y - (boxes[0]?.y ?? measured.y)) <= 1, '工具鍵應顯示在同一列');
    if (boxes.length) assert.ok(measured.x >= boxes.at(-1).x + boxes.at(-1).width - .5);
    boxes.push(measured);
  }
  if (phone) assert.ok(Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width)) <= 2,'手機工具列應等寬');
}

async function dockErrors(view, key, viewport) {
  if(key==='arrange'||key==='keep')return [];
  const space=['space','spaceHelp','display'].includes(key);
  const dock=view.locator(space?'#space-power-bar':'#switch-dock');
  const rect=await dock.boundingBox(),problems=[];
  if(!rect||rect.y<0||Math.abs(rect.y+rect.height-viewport.height)>2){
    problems.push(key+' 段位列底緣在 '+(rect?Math.round(rect.y+rect.height):'不可見')+'，螢幕底緣為 '+viewport.height);
  }
  const blocked=await dock.locator('[data-power-switch],[data-power-stages] button').evaluateAll(buttons=>buttons.flatMap(b=>{
    const r=b.getBoundingClientRect();
    return !r.width||!r.height||!b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))?[b.textContent.trim()||b.id]:[];
  }));
  if(blocked.length)problems.push(key+' 無法直接點擊的開關／段位 '+blocked.join('、'));
  return problems;
}

async function layoutTools(f) {
  const layout=frame(f.page,'layout');
  const more=layout.locator('#configuration > summary');
  const tools=['#geometry-open','#plan-lamps','#move-lamps','#start-wire'].map(s=>layout.locator(s)).concat(more);
  const editHistory=await history(f.page);
  if (f.mobile) {
    const names=await Promise.all(tools.map(n=>n.innerText()));
    assert.deepEqual(names.map(t=>t.trim()),['房間／排燈','快接','移動','拉線','更多']);
    await singleRow(tools,true,52);
    const rail=layout.locator('[data-tool-rail]');
    assert.ok(await rail.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'工具列不可橫向捲動');
    for(const text of ['線芯顏色代表實際線色','點兩個接腳接線']){
      assert.equal(await layout.getByText(text,{exact:false}).filter({visible:true}).count(),0,'操作說明應收起');
    }
  } else {
    assert.equal((await tools[0].innerText()).trim(),'房間／排燈');
    assert.match(await more.innerText(),/現場設定/);
  }
  await f.shot('home',layout);
  await f.act(more);
  const drawer=layout.locator('#configuration[open] .configuration-popover');
  await drawer.waitFor();
  for(const selector of ['#lamp-count','#layout-type','#controller-profile','#site-settings','#add-junction','#layout-room-info']){
    assert.ok(await drawer.locator(selector).isVisible(),selector+' 應由現場設定操作');
  }
  if(f.mobile){
    for(const selector of ['#plan-goals','#open-materials','#connect-example','#focus-plan']){
      assert.ok(await drawer.locator(selector).isVisible(),selector+' 應可從更多使用');
    }
  }
  await f.shot('more',layout);
  await f.act(drawer.locator('#site-settings'));
  const site=layout.locator('#site-dialog[open]');
  await site.waitFor();await f.act(site.locator('#close-site'));
  if(await drawer.isVisible())await f.page.keyboard.press('Escape');
  if(f.mobile){
    await f.act(layout.locator('#start-wire'));
    const mode=layout.locator('#layout-mode-hint');
    await mode.waitFor();await f.act(mode.locator('#stop-direct'));
    await mode.waitFor({state:'hidden'});
    await f.act(layout.locator('[data-legend-toggle]:visible'));
    assert.ok(await layout.locator('#canvas-legend-panel').isVisible());
    await f.page.keyboard.press('Escape');
  }
  assert.equal((await history(f.page)).cursor,editHistory.cursor,'查看工具不應寫入紀錄');
}

async function openMixedDraft(f) {
  const layout=frame(f.page,'layout'),editor=layout.locator('#geometry-editor[open]');
  await f.act(layout.locator('#geometry-open'));
  await f.act(editor.locator('[data-ge-tab="room"]'));
  const width=editor.locator('[data-ge-field="width"]');
  await width.fill('5');
  await f.act(editor.locator('[data-ge-tab="layout"]'));
  assert.equal((await layoutState(f.page)).room.width,6,'草稿不應先寫入');
  return {layout,editor};
}

// Measured directly from SVG text on reference 04 state 10 at the two viewports.
// Each pair contains the effective CSS font size followed by the on-screen text box height.
const fullPlanType = {
  mobile: {lamp:[15.19,22],pins:[12.86,19],controller:[14.02,20],lead:[11.69,17],common:[10.52,15]},
  desktop:{lamp:[30.04,44],pins:[25.42,36],controller:[27.73,40],lead:[23.11,34],common:[20.80,30]},
};

async function verifyFullPlanLabels(layout, mobile) {
  const labels = await layout.locator('#plan').evaluate(svg => {
    const groups = [
      ['lamp','[data-lamp-name]'], ['pins','[data-lamp-pins]'], ['controller','[data-model-label]'],
      ['lead','[data-pin-label]:not([data-pin-label="ic:common"])'], ['common','[data-pin-label="ic:common"]'],
    ];
    // The editor deliberately uses oversized transparent port targets. For this measurement,
    // hit-test painted symbols and lettering without changing their appearance or position.
    const probe = document.createElement('style');
    probe.textContent = `
      #plan, #plan * { pointer-events:none !important }
      #plan .plan-items :is(text,tspan,rect,image,circle), #plan .plan-ports circle { pointer-events:visiblePainted !important }
      #plan .plan-items :is([data-component-hit],[fill-opacity="0"]),
      #plan .plan-ports circle:is([data-port-hit],[data-picker-port-hit],[fill-opacity="0"]),
      #plan .plan-ports [visibility="hidden"] circle { pointer-events:none !important }
    `;
    document.head.appendChild(probe);
    try {
      return groups.flatMap(([role,selector])=>Array.from(svg.querySelectorAll(selector), n=>{
        const m=n.getScreenCTM(), style=getComputedStyle(n), r=n.getBoundingClientRect();
        const text=n.textContent.trim();
        const screensize=parseFloat(style.fontSize)*Math.hypot(m.c,m.d);
        const sample=[];
        for(let i=0;i<n.getNumberOfChars();i++){
          if(!text[i]?.trim())continue;
          const b=n.getExtentOfChar(i);
          const p=new DOMPoint(b.x+b.width*.5,b.y+b.height*.55).matrixTransform(m);
          const hit=document.elementFromPoint(p.x,p.y);
          if(hit&&!n.contains(hit))sample.push({letter:text[i],hit:hit.closest('[data-owner],[data-item]')?.getAttribute('data-owner')||hit.closest('[data-item]')?.getAttribute('data-item')||hit.localName});
          if(!hit)sample.push({letter:text[i],hit:'視窗外'});
        }
        return {role,text,font:screensize,box:r.height,covered:sample};
      }));
    } finally { probe.remove(); }
  });
  const expected=fullPlanType[mobile?'mobile':'desktop'];
  for(const [role,count] of Object.entries({lamp:6,pins:6,controller:1,lead:5,common:1})){
    assert.equal(labels.filter(l=>l.role===role).length,count,'六盞燈及控制器的可見文字應完整');
  }
  const problems=[];
  for(const label of labels){
    const [targetFont,targetBox]=expected[label.role];
    if(label.font<targetFont-Math.max(1,targetFont*.075)||label.box<targetBox-Math.max(2,targetBox*.10)){
      problems.push(`${label.text} ${label.font.toFixed(2)}/${label.box.toFixed(2)} px（目標 ${targetFont}/${targetBox}）`);
    }
    if(label.covered.length){
      problems.push(`${label.text} 中 ${label.covered.map(s=>s.letter+'→'+s.hit).join('、')}`);
    }
  }
  assert.deepEqual(problems,[],'全圖文字依螢幕實際尺寸量測，不能被其他元件、文字或端子蓋住');
}

async function arrange(f, keepSize) {
  const before=await layoutState(f.page),initialHistory=await history(f.page);
  const {layout,editor}=await openMixedDraft(f);
  const apply=editor.locator('[data-ge-action="apply"]');
  const roomChip=editor.locator('[data-ge-chip="size"]'),lampsChip=editor.locator('[data-ge-chip="placement"]');
  assert.equal(await editor.locator('[data-ge-tab="room"]').getAttribute('data-dirty'),'true');
  assert.match(await editor.locator('[data-ge-draft-notice]').innerText(),/寬.*6.*5/);
  const sizeText=await roomChip.innerText();assert.match(sizeText,/6\s*×\s*4.*5\s*×\s*4/);
  assert.match(await lampsChip.innerText(),/6\s*盞燈重新排位/);
  assert.equal(await apply.innerText(),'套用尺寸＋排燈');
  assert.equal(await editor.locator('[data-ge-new-lamp]').count(),6);
  assert.equal(await editor.locator('[data-ge-old-lamp]').count(),6);
  assert.ok(await editor.locator('[data-ge-current-outline]').isVisible(),'縮小時應看得到原本的房間外框');
  if(keepSize){
    await f.act(editor.locator('[data-ge-action="discard-size"]'));
    await roomChip.waitFor({state:'hidden'});
    assert.equal(await editor.locator('[data-ge-tab="room"]').getAttribute('data-dirty'),'false');
    assert.equal(await apply.innerText(),'套用排燈');
    await f.shot('keep',layout);
  } else {
    await f.shot('arrange',layout);
    await f.act(editor.locator('.ge-header [data-ge-action="close"]'));
    await editor.waitFor({state:'hidden'});await f.act(layout.locator('#geometry-open'));
    await f.act(editor.locator('[data-ge-tab="layout"]'));
    assert.equal(await apply.innerText(),'套用尺寸＋排燈','關閉後應接續尚未套用的尺寸與排燈');
  }
  await f.act(apply);await editor.waitFor({state:'hidden'});
  const next=await layoutState(f.page),steps=await history(f.page);
  assert.equal(next.room.width,keepSize?6:5);
  assert.equal(next.room.depth,4);assert.equal(next.lamps.length,6);
  assert.deepEqual(next.lamps.map(l=>l.id),before.lamps.map(l=>l.id));
  assert.deepEqual(next.wires.map(w=>[w.id,w.from,w.to]),before.wires.map(w=>[w.id,w.from,w.to]));
  assert.equal(steps.cursor,initialHistory.cursor+1);
  const step=steps.entries[steps.cursor-1];assert.equal(step.view,'layout');
  const fit=layout.locator('#fit-view');
  assert.equal(await fit.getAttribute('aria-pressed'),'true','套用後應實際進入全圖');
  const fill=await layout.locator('#plan [data-room]').evaluate(node=>{
    const room=node.getBoundingClientRect(),view=node.ownerSVGElement.getBoundingClientRect();
    return Math.max(room.width/view.width,room.height/view.height);
  });
  const note=layout.locator('[data-history-notice]:visible');
  await note.waitFor();assert.match(await note.innerText(),/畫面已自動調整成全圖/);
  if(!keepSize)await f.shot('applied',layout);
  assert.ok(fill>=.6,'全圖中真實房間外框寬或高須至少佔60%，實際 '+fill);
  const room=await layout.locator('#plan [data-room]').boundingBox();
  for(const item of ['ic:ic','box:box']){
    const body=await layout.locator('#plan [data-item="'+item+'"] > rect[fill]:not([fill="none"]):not([data-component-hit])').boundingBox();
    const gaps=[body.x-room.x,room.x+room.width-body.x-body.width,body.y-room.y,room.y+room.height-body.y-body.height];
    assert.ok(Math.min(...gaps)>=-.5,item+' 實際機身超出房間，距左／右／上／下牆 ' + gaps.map(x=>x.toFixed(2)).join(' / ')+' px');
    if(!keepSize){
      const meters=gaps.map((gap,index)=>gap*(index<2?next.room.width/room.width:next.room.depth/room.height));
      assert.ok(Math.min(...meters)>=.0999,item+' 實際機身離牆應達 0.1 m，實際 '+meters.map(x=>x.toFixed(3)).join(' / ')+' m');
    }
  }
  if(!keepSize){
    await verifyFullPlanLabels(layout,f.mobile);
    const widthChip=await layout.locator('#plan [data-room-dimension="width"] > g > rect').boundingBox();
    const boxName=await layout.locator('#plan [data-item="box:box"] > text').filter({hasText:/^接線盒$/}).boundingBox();
    const overlapX=Math.min(widthChip.x+widthChip.width,boxName.x+boxName.width)-Math.max(widthChip.x,boxName.x);
    const overlapY=Math.min(widthChip.y+widthChip.height,boxName.y+boxName.height)-Math.max(widthChip.y,boxName.y);
    assert.ok(overlapX<=0||overlapY<=0,`5 m 寬度標籤和接線盒名稱相交 ${overlapX.toFixed(2)} × ${overlapY.toFixed(2)} px`);
  }
  await f.act(note.locator('[data-history-action="undo"]'));
  assert.deepEqual(await layoutState(f.page),before,'復原應同時還原房間、設備、全部燈與配線');
}

async function modeling(f) {
  const space=await navigate(f.page,'space',f.act);
  const toolbar=['#space-rotate-left','#space-rotate-right','#space-pan-mode','#space-reset-view','#space-display-toggle']
    .map(s=>space.locator(s));
  const texts=await Promise.all(toolbar.map(b=>b.innerText()));
  for(const [i,name] of ['左轉','右轉','平移','重設視角','顯示'].entries())assert.ok(texts[i].includes(name),name+' 應是可見的文字');
  await singleRow(toolbar,f.mobile,f.mobile?52:44);
  const modes=space.locator('#space-view-modes');
  if(f.mobile)await singleRow(['3d','plan','elevation'].map(m=>modes.locator('[data-space-mode="'+m+'"]')),true,44);
  await f.shot('space',space);
  const before=(await history(f.page)).cursor;
  await f.act(space.locator('#space-help-toggle'));
  const help=space.locator('#space-help-panel');await help.waitFor();
  if(f.mobile){
    assert.match(await help.innerText(),/單指/);
    assert.match(await help.innerText(),/雙指/);
    assert.doesNotMatch(await help.innerText(),/Shift|滾輪/i);
  }else assert.match(await help.innerText(),/滑鼠|拖曳|滾輪/);
  await f.shot('spaceHelp',space);
  await f.page.keyboard.press('Escape');await help.waitFor({state:'hidden'});
  await f.act(toolbar[0]);await f.act(toolbar[1]);
  await f.act(toolbar[2]);assert.equal(await toolbar[2].getAttribute('aria-pressed'),'true');
  await f.act(toolbar[2]);assert.equal(await toolbar[2].getAttribute('aria-pressed'),'false');
  await f.act(toolbar[3]);
  await f.act(toolbar[4]);
  const display=space.locator('#space-display-panel');
  await display.waitFor();await f.shot('display',space);
  const transparent=display.locator('[data-ceiling-mode="transparent"]');
  await f.act(transparent);
  assert.equal(await transparent.getAttribute('aria-pressed'),'true');
  const ceiling=space.locator('#space-scene [data-space-part="ceiling"]').first();
  assert.ok(await ceiling.isVisible(),'半透明天花板應實際畫出');
  assert.ok(await ceiling.evaluate(node=>{
    const opacity=parseFloat(getComputedStyle(node).fillOpacity);
    return opacity>0&&opacity<1;
  }),'半透明設定應反映在畫出的天花板');
  if(!f.mobile) assert.match(await toolbar[4].innerText(),/半透明/);
  for(const id of ['space-show-dimensions','space-show-lamps']){
    const control=display.locator('#'+id), old=await control.isChecked();
    const row=control.locator('xpath=ancestor::label[1]');
    await f.act(row);assert.equal(await control.isChecked(),!old);
  }
  await f.act(display.locator('#space-display-close'));await display.waitFor({state:'hidden'});
  assert.equal((await history(f.page)).cursor,before,'視角與顯示選項不可產生編輯歷程');
}

async function run(filename,options={}) {
  const file=resolve(filename),browser=await chromium.launch(),results=[];
  try {
    if(options.before)await options.before(browser);
    for(const mobile of [true,false]){
      for(const [name,journey] of [
        ['布局與現場設定的實際入口',layoutTools],['取消尺寸只排燈',f=>arrange(f,true)],
        ['接續草稿套用尺寸與排燈、全圖與單步復原',f=>arrange(f,false)],['建模操作、說明與顯示',modeling],
      ]){
        const context=await browser.newContext(contextOptions(mobile));
        try{
          const page=await context.newPage();page.setDefaultTimeout(5500);
          const problems=[];
          const f={page,mobile,act:n=>mobile?n.tap():n.click(),shot:async(key,view)=>{
            await options.shot?.(page,mobile,key,view);
            if(mobile)problems.push(...await dockErrors(view,key,page.viewportSize()));
          }};
          await startDemo(f,file);await journey(f);
          assert.deepEqual(problems,[],'手機段位列須固定在底部並可點擊');
          results.push(true);console.log('PASS 8.11q',mobile?'手機':'桌面',name);
        }catch(error){
          results.push(false);console.error('FAIL 8.11q',mobile?'手機':'桌面',name,error.message.replace(/\s+/g,' ').slice(0,1100));
        }finally{await context.close();}
      }
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={run};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
