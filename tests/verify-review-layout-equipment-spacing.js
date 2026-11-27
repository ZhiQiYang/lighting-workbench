const {constructionPage} = require('./construction-page');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {reportChecks}=require('./suite-result');
const {readDrawing}=require('./fixback-audit-device');

async function exercise(page,file,mobile){
  const act=el=>mobile?el.tap():el.click();
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:45000});
  const frame=page.frameLocator('#layout-frame');
  await act(page.locator('dialog[open] [data-start-project="demo"]'));
  await frame.locator('#plan [data-item="lamp:g1"]').waitFor();
  const state=()=>page.evaluate(()=>{
    const {entries,cursor}=LightingProjectHost.getHistory();
    return {layout:LightingProjectHost.get().layout,cursor,label:entries[cursor-1]?.label};
  });
  const before=await state();
  assert.equal(before.layout.room.width,6);
  assert.equal(before.layout.room.depth,4);
  const ed=frame.locator('#geometry-editor[open]');
  const apply=ed.locator('[data-ge-action="apply"]');
  async function resizeDraft(){
    await act(frame.locator('#geometry-open'));
    await act(ed.locator('[data-ge-tab="room"]'));
    await ed.locator('[data-ge-field="width"]').fill('5');
    await act(ed.locator('[data-ge-tab="layout"]'));
    assert.equal(await apply.innerText(),'套用尺寸＋排燈');
  }
  async function undo(){
    await act(frame.locator('[data-history-undo]:visible').first());
    const restored=await state();
    assert.equal(restored.cursor,before.cursor);
    assert.deepEqual(restored.layout,before.layout,'一筆復原應還原房間、設備、燈位與接線');
  }
  await resizeDraft();
  await act(ed.locator('[data-ge-action="discard-size"]'));
  assert.equal(await apply.innerText(),'套用排燈');
  await act(apply);
  await ed.waitFor({state:'hidden'});
  const kept=await state();
  assert.deepEqual(kept.layout.room,before.layout.room);
  assert.deepEqual(kept.layout.box,before.layout.box,'只排燈時保留接線盒的安裝點');
  const keptPlan=frame.locator('#plan');
  const {clearance,oldClearance}=await keptPlan.evaluate(require('./stage8-v2').measureIC,before.layout.ic);
  if(oldClearance<0) {
    assert.notDeepEqual(kept.layout.ic,before.layout.ic,'原機身撞到新燈位時，應調整實際IC安裝點');
    assert.ok(clearance>=0,'移開後機身和端子須完整露出');
  } else {
    assert.deepEqual(kept.layout.ic,before.layout.ic,'原安裝點沒有碰撞時應保留');
  }
  const layoutDrawing=await keptPlan.evaluate(readDrawing,false);
  await act(frame.locator('[data-open-construction]:visible'));
  const planViewer=constructionPage(page,act),roomId=await page.evaluate(()=>LightingProjectHost.get().activeRoomId);
  await planViewer.choose('room',roomId);
  const sheetDrawing=await planViewer.plan(roomId).locator('svg').first().evaluate(readDrawing,true);
  for(const drawing of [layoutDrawing,sheetDrawing])assert.ok(Math.hypot(drawing.centers.ic.x-kept.layout.ic.x,drawing.centers.ic.y-kept.layout.ic.y)<.025,'布局與施工圖都須對準存檔的IC位置');
  await planViewer.close();
  assert.notDeepEqual(kept.layout.lamps,before.layout.lamps,'只排燈的對照應真的改變燈位');
  assert.equal(kept.cursor,before.cursor+1);
  await undo();
  await resizeDraft();
  await act(apply);
  await ed.waitFor({state:'hidden'});
  const after=await state();
  assert.equal(after.layout.room.width,5);
  assert.equal(after.layout.room.depth,4);
  assert.equal(after.cursor,before.cursor+1,'尺寸、排燈與設備移動應只有一筆紀錄');
  assert.match(after.label,/IC/);
  assert.doesNotMatch(after.label,/接線盒/);
  assert.deepEqual(after.layout.box,before.layout.box,'縮房後未受新牆影響的接線盒應留在原安裝點');
  assert.deepEqual(after.layout.wires,before.layout.wires,'縮房應保留原來每條接線的兩個端點');
  assert.deepEqual(after.layout.lamps.map(l=>l.id),before.layout.lamps.map(l=>l.id));
  const output=await frame.locator('#plan').evaluate(svg=>{
    const rect=n=>n.getBoundingClientRect();
    const asCircle=n=>{const r=rect(n);return {x:r.x+r.width/2,y:r.y+r.height/2,r:r.width/2};};
    const getPort=id=>svg.querySelector('[data-port="'+CSS.escape(id)+'"] .potential-ring');
    const ic=rect(svg.querySelector('[data-equipment-art="controller"]'));
    const inputs=[...svg.querySelectorAll('[data-port^="ic:"] .potential-ring')].map(asCircle);
    const circles=[getPort('lamp:g3:a'),getPort('lamp:g3:b'),svg.querySelector('[data-item="lamp:g3"] [data-fixture="trim"]')].map(asCircle);
    let gap=Infinity;
    for(const p of circles){
      gap=Math.min(gap,Math.hypot(Math.max(ic.left-p.x,0,p.x-ic.right),Math.max(ic.top-p.y,0,p.y-ic.bottom))-p.r);
      for(const pin of inputs)gap=Math.min(gap,Math.hypot(pin.x-p.x,pin.y-p.y)-pin.r-p.r);
    }
    // Each painted cable must still end at the two ports from the saved physical connection.
    let error=0;
    for(const wire of parent.LightingProjectHost.get().layout.wires){
      const path=svg.querySelector('[data-wire-core="'+CSS.escape(wire.id)+'"]');
      const m=path.getScreenCTM();
      for(const [id,dist] of [[wire.from,0],[wire.to,path.getTotalLength()]]){
        const p=path.getPointAtLength(dist).matrixTransform(m),q=asCircle(getPort(id));
        error=Math.max(error,Math.hypot(p.x-q.x,p.y-q.y));
      }
    }
    const boxName=[...svg.querySelectorAll('[data-item="box:box"] text')].find(el=>el.textContent.trim()==='接線盒');
    const badge=svg.querySelector('[data-room-dimension="width"]');
    const a=rect(boxName),b=rect(badge.querySelector(':scope > g > rect'));
    const wall=rect(svg.querySelector('[data-room]')),hit=rect(badge.querySelector('[data-dimension-hit]'));
    const receipt=svg.ownerDocument.querySelector('[data-history-notice]:not([hidden])');
    const notice=receipt && receipt.getBoundingClientRect();
    const noticeGap=!notice || !notice.width || !notice.height || notice.bottom<b.top || b.bottom<notice.top || notice.right<b.left || b.right<notice.left;
    const dimensionGap=Math.max(b.top-a.bottom,a.top-b.bottom,b.left-a.right,a.left-b.right);
    const icParts=[ic,...[...svg.querySelectorAll('[data-port^="ic:"] .potential-ring')].map(rect)];
    const room=parent.LightingProjectHost.get().layout.room;
    const unitX=room.width/wall.width,unitY=room.depth/wall.height;
    const icGapMeters=Math.min(...icParts.flatMap(p=>[(p.left-wall.left)*unitX,(wall.right-p.right)*unitX,(p.top-wall.top)*unitY,(wall.bottom-p.bottom)*unitY]));
    const rightOfCenterMeters=(Math.max(...icParts.map(p=>p.right))-(ic.left+ic.width/2))*unitX;
    return {gap,error,dimensionGap,wallGap:wall.top-b.bottom,noticeGap,hitHeight:hit.height,icGapMeters,rightOfCenterMeters};
  });
  console.log(mobile?'手機':'桌面',JSON.stringify({before:before.layout.ic,after:after.layout.ic,...output}));
  assert.ok(after.layout.room.width-before.layout.ic.x-output.rightOfCenterMeters<.1,'若保留原安裝點，新右牆會侵入這顆 IC 的實際機身或端子安全距離');
  assert.ok(output.icGapMeters>=.099,'調整後 IC 機身及所有真端子距牆至少 0.1m，實測 '+output.icGapMeters);
  assert.ok(output.wallGap>1,'房寬膠囊應完整位在牆外框上方');
  assert.ok(output.hitHeight>=43.9,'尺寸原有的 44px 觸控區要保留');
  assert.ok(output.noticeGap,'操作提示應避開房寬膠囊');
  assert.ok(output.dimensionGap>0,'房間尺寸文字應與接線盒名稱分開');
  assert.ok(output.gap>=1,'IC 與第3燈具/端子的實際可見邊緣間距 '+output.gap.toFixed(2)+' px');
  assert.ok(output.error<0.2,'導線末端與實際端子相差 '+output.error.toFixed(2)+' px');
  const plan=await frame.locator('#plan').evaluate(readDrawing,false);
  await act(frame.locator('[data-open-construction]:visible'));
  const viewer=constructionPage(page,act),sheet=viewer.root;
    await viewer.choose('room',await page.evaluate(()=>LightingProjectHost.get().activeRoomId));
  const field=await sheet.locator('[data-sheet-room] svg').first().evaluate(readDrawing,true);
  for(const id of ['ic','box']){
    for(const view of [plan,field]){
      const actual=after.layout[id],drawn=view.centers[id];
      assert.ok(Math.hypot(actual.x-drawn.x,actual.y-drawn.y)<.025,id+' 在布局、施工圖都應位於專案真實安裝點');
    }
  }
  assert.deepEqual(plan.wireErrors,[],'真端子、接線與設備選取範圍須同時對準');
  await viewer.close();
  const widthBadge=frame.locator('#plan [data-room-dimension="width"] > g > rect');
  await act(widthBadge);
  await ed.waitFor();
  assert.equal(await ed.locator('[data-ge-field="width"]').inputValue(),'5','點可見的房寬膠囊要能編輯尺寸');
  await act(ed.locator('.ge-header [data-ge-action="close"]'));
  await ed.waitFor({state:'hidden'});
  await undo();
}
(async()=>{
  const browser=await chromium.launch();const results=[];
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{await exercise(await ctx.newPage(),process.argv[2],mobile);results.push(true);console.log('PASS 8.11s',mobile?'手機':'桌面','示範房縮窄後設備和燈具接點保持可辨');}
      catch(e){results.push(false);console.error('FAIL 8.11s',mobile?'手機':'桌面',e.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  process.exitCode=reportChecks(results);
})().catch(e=>{console.error(e);process.exitCode=1;});
