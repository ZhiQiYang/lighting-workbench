const assert = require('node:assert/strict');
const {mkdir} = require('node:fs/promises');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {loadProjectModels} = require('./review-model');

function verifyMount(file) {
  const {LayoutModel:M,RoomGeometry:G,LightingProject:P}=loadProjectModels(file);
  const layout=P.createDemoProject().layout, saved=JSON.stringify(layout);
  const room=G.makeLRoom(6,4,2,4/3,'bottom-right');
  const axis=(count,spacing)=>({count,spacing,mode:'margins',start:1,end:1,anchor:'center'});
  const placement={x:axis(3,1.2),y:axis(2,1.5),reference:'bounds',wallIndex:0,wallClearance:.6,obstacleClearance:.05};
  const change={room,placement,points:G.generate(room,placement).points,automaticPlacement:true,allowRemove:true};
  const allowed=M.updateGeometry(layout,change).state.ic;
  assert.equal(Number(allowed.y.toFixed(2)),1.65);
  assert.notEqual(allowed.y,1.65,'公尺的小數顯示不應捨入安裝點模型');
  assert.throws(()=>M.updateGeometry(layout,{...change,keepICPosition:true}),/原安裝點.*燈位/);
  const scaling={room:{width:6.8,depth:4},resizeMode:'scale',keepICPosition:true};
  const scaled=M.updateGeometry(layout,scaling).state;
  assert.deepEqual(scaled.ic,layout.ic);assert.notEqual(scaled.lamps[0].x,layout.lamps[0].x);
  assert.throws(()=>M.updateGeometry(layout,{...scaling,room:{width:4,depth:4}}),/原安裝點.*新輪廓/);
  assert.equal(JSON.stringify(layout),saved,'預覽與不相容的鎖定不得更動既有專案');
}

async function run(file,out) {
  if(out) await mkdir(out,{recursive:true});
  const browser=await chromium.launch();
  let passed=0,failed=0;
  try {
    try {verifyMount(file);passed++;console.log('PASS 8.19-W11 安裝點精度與縮放保留原座標');}
    catch(e){failed++;console.error('FAIL 8.19-W11 安裝點模型',e.message);}
    for(const mobile of [true,false]) {
      const mode=mobile?'mobile':'desktop';
      const ctx=await browser.newContext(contextOptions(mobile));
      try {
        const page=await ctx.newPage(),act=el=>mobile?el.tap():el.click();
        const state=()=>page.evaluate(()=>({layout:LightingProjectHost.get().layout, cursor:LightingProjectHost.getHistory().cursor}));
        await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
        await act(page.locator('dialog[open] [data-start-project="demo"]'));
        const layout=page.frameLocator('#layout-frame');
        await layout.locator('#plan [data-item="lamp:g6"]').waitFor();
        const before=await state();
        await act(layout.locator('#geometry-open'));
        const edit=layout.locator('#geometry-editor[open]');
        const tapAction=key=>act(edit.locator('[data-ge-action="'+key+'"]').last());
        await act(edit.locator('[data-ge-tab="room"]'));
        await tapAction('shape-l');
        await act(edit.locator('[data-ge-tab="layout"]'));
        await tapAction('review-removal');
        const chip=edit.locator('[data-ge-chip="equipment"]');
        const label=await chip.innerText();
        if(out) await page.screenshot({path:join(out,mode+'-W11-list.png')});
        assert.match(label,/\(\s*\d+(?:\.\d{1,2})?\s*,\s*\d+(?:\.\d{1,2})?\s*\)\s*m/);
        await act(chip.getByRole('button',{name:/不移動|保留.*(?:位置|安裝點)/}));
        assert.deepEqual(await state(),before,'撤回草稿項目不立即改動燈位、歷程或實線');
        if(out) await page.screenshot({path:join(out,mode+'-W11-kept.png')});
        const apply=edit.locator('[data-ge-action="apply"]').last();
        assert.ok(await apply.isDisabled());
        assert.match(await edit.locator('.ge-error:visible').innerText(),/保留.*安裝點.*燈位.*允許移動.*調整輪廓或燈位/);
        await act(chip.getByRole('button',{name:/允許移動/}));
        assert.equal(await chip.innerText(),label,'再度允許移動應回到同一精算座標');
        assert.ok(await apply.isEnabled(),'排燈與原先同意移除的項目均未改變');
        await act(chip.getByRole('button',{name:/不移動/}));
        await tapAction('keep-positions');
        assert.ok(await apply.isDisabled(),'更改燈位選擇後須重新覆核即將拔除的實線');
        await tapAction('review-removal');
        assert.ok(await apply.isEnabled(),'保留既有燈位後，原 IC 不再與新排燈衝突，草稿應可套用');
        assert.deepEqual(await state(),before);
        await act(apply);
        await edit.waitFor({state:'hidden'});
        const after=await state();
        assert.deepEqual(after.layout.ic,before.layout.ic,'已撤回的安裝點不能在套用時移動');
        assert.equal(after.layout.room.outline.length,6,'同次選擇的 L 型輪廓應已正式套用');
        assert.deepEqual(after.layout.lamps,before.layout.lamps.slice(0,5));
        const kept=before.layout.wires.filter(w=>![w.from,w.to].some(pin=>pin.startsWith('lamp:g6:')));
        assert.deepEqual(after.layout.wires,kept,'只移除已覆核的兩條接線');
        assert.equal(after.cursor,before.cursor+1,'一次套用生成一筆歷程');
        if(out) await page.screenshot({path:join(out,mode+'-W11-applied.png')});
        passed++;console.log('PASS 8.19-W11', mode, 'IC 安裝點精度及撤回草稿');
      } catch(e) {failed++;console.error('FAIL 8.19-W11',mode,e.message);}
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
  return {passed,failed};
}
module.exports={run,verifyMount};
