const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');

async function checkMobileDock(frame, state) {
  const report=await frame.locator('#switch-dock').evaluate((dock,phase)=>{
    const rect=element=>{const r=element.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};};
    const controls=[dock.querySelector('#power-toggle'),...dock.querySelectorAll('#stage-buttons button')];
    const positions=controls.map(button=>{
      const b=rect(button),hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
      return {...b,hit:button===hit || button.contains(hit)};
    });
    const drawing=document.querySelector('#plan-viewport');
    const overlays=[drawing.querySelector('[data-legend-toggle]'),drawing.querySelector('#zoom-in'),drawing.querySelector('#fit-view')].map(rect);
    const menu=phase==='更多'?rect(document.querySelector('.configuration-popover')):null;
    return {viewport:window.innerHeight,dock:rect(dock),canvas:rect(drawing),status:rect(dock.querySelector('[data-power-reading]')),positions,overlays,menu};
  },state);
  assert.equal(report.positions.length,4);
  assert.ok(report.dock.bottom>=report.viewport-8 && report.dock.bottom<=report.viewport+1,state+' 段位列固定在可視範圍底端 '+JSON.stringify(report));
  assert.ok(report.status.top>=report.dock.top && report.status.bottom<=report.viewport+1,state+' 組數可見');
  for(const b of report.positions)assert.ok(b.top>=report.dock.top && b.bottom<=report.viewport+1 && b.left>=0 && b.right<=390 && b.hit,state+' 段位鍵被遮住');
  for(const b of report.overlays)assert.ok(b.top>=report.canvas.top && b.bottom<=report.canvas.bottom+1 && b.bottom<=report.dock.top+1,state+' 圖例與縮放應在圖面上');
  if(report.menu)assert.ok(report.menu.bottom<=report.dock.top+1,'更多抽屜蓋住段位列');
}

async function exercise(page, file, mobile) {
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:45000});
  const frame = page.frameLocator('#layout-frame');
  const act = node => mobile ? node.tap() : node.click();
  await frame.locator('#geometry-open').waitFor({timeout:45000});
  if (mobile) {
    const stats = await frame.locator('[data-tool-rail]').evaluate(rail => {
      const controls = [...rail.querySelectorAll('button,summary')].filter(e => e.getClientRects().length && !e.closest('.configuration-popover'));
      return {width:rail.clientWidth, scroll:rail.scrollWidth, items:controls.map(element=>{
        const r = element.getBoundingClientRect();
        return {text:element.innerText.trim(),x:r.x,y:r.y,width:r.width,height:r.height};
      })};
    });
    await checkMobileDock(frame,'首頁');
    assert.deepEqual(stats.items.map(i=>i.text),['房間／排燈','快接','移動','拉線','更多']);
    assert.ok(stats.scroll <= stats.width);
    for (const item of stats.items) {
      assert.ok(item.width >= 44 && item.height >= 52 && item.x >= 0 && item.x+item.width <= 390.5);
      assert.ok(Math.abs(item.y-stats.items[0].y)<1);
    }
  }
  assert.equal((await frame.locator('#geometry-open').innerText()).trim(),'房間／排燈');
  assert.equal(await frame.locator('.measure-note').isVisible(),false);
  assert.equal(await frame.locator('#plan-instruction').isVisible(),false);
  const legend=frame.locator('[data-legend-toggle]');
  await act(legend);
  assert.ok(await frame.locator('#canvas-legend-panel .measure-note').isVisible());
  await act(legend);
  if(mobile) {
    await act(frame.locator('#layout-help'));
    assert.match(await frame.locator('[data-layout-help-notice]').innerText(),/接腳.*接線/);
    await act(frame.locator('[data-layout-help-close]'));
  }
  await act(frame.locator('#move-lamps'));
  const hint=frame.locator('#layout-mode-hint');
  assert.match(await hint.innerText(),/移動|拖動/);
  await act(hint.locator('#stop-direct'));
  assert.equal(await hint.isVisible(),false);
  await act(frame.locator('#configuration > summary'));
  const menu=frame.locator('.configuration-popover');
  assert.ok(await menu.isVisible());
  for(const id of ['lamp-count','layout-type','controller-profile','site-settings','add-junction','layout-room-info']){
    assert.ok(await menu.locator('#'+id).isVisible(),id+' 應在更多內可操作');
  }
  if(mobile){
    await checkMobileDock(frame,'更多');
    const rect=await menu.boundingBox();
    assert.ok(rect.width>=365 && rect.x>=0 && rect.x+rect.width<=390.5);
    assert.equal(await menu.locator('[data-config-row]').count()>=6,true);
    for(const h of await menu.locator('[data-config-row]').evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().height))) assert.ok(h>=52);
    for(const label of ['規劃亮燈','備料清單','預覽示範接線','展開圖面']){
      assert.ok(await menu.getByRole('button',{name:label,exact:true}).isVisible(), label);
    }
    const count=await menu.locator('#lamp-count').inputValue();
    await act(menu.locator('[data-count-step="1"]'));
    assert.equal(Number(await menu.locator('#lamp-count').inputValue()), Number(count)+1);
    await act(menu.getByRole('button',{name:'關閉更多工具'}));
    await menu.waitFor({state:'hidden'});
    await act(frame.locator('#configuration > summary'));
    assert.equal(Number(await menu.locator('#lamp-count').inputValue()), Number(count)+1);
  }
  if(!mobile){
    await act(frame.locator('#configuration > summary'));
    assert.equal(await menu.isVisible(),false,'再次點桌面現場設定可收合');
    await act(frame.locator('#configuration > summary'));
  }
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(),false);
  if(mobile){
    await act(frame.locator('#configuration > summary'));
    await act(frame.locator('#stage-buttons [data-stage="1"]'));
    assert.equal(await frame.locator('#stage-buttons [data-stage="1"]').getAttribute('aria-pressed'),'true');
    await act(frame.locator('#geometry-open'));
    const editor=frame.locator('#geometry-editor[open]');
    await act(editor.locator('[data-ge-tab="room"]'));
    await editor.locator('[data-ge-field="width"]').fill('7');
    await act(editor.locator('[data-ge-action="apply"]'));
    await editor.waitFor({state:'hidden'});
    await frame.locator('[data-history-notice]:visible').waitFor();
    await checkMobileDock(frame,'套用後');
  }
}
(async()=>{
  const browser=await chromium.launch(), results=[];
  try{for(const mobile of [true,false]){
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
    try{const page=await context.newPage();page.setDefaultTimeout(4000);await exercise(page,process.argv[2],mobile);
      results.push(true);console.log('PASS 8.11t',mobile?'手機':'桌面','工具列、模式、說明、圖例與現場設定');}
    catch(e){results.push(false);console.error('FAIL 8.11t',mobile?'手機':'桌面',e.message);}
    finally{await context.close();}
  }}finally{await browser.close();}
  process.exitCode=reportChecks(results);
})().catch(e=>{console.error(e);process.exitCode=1;});
