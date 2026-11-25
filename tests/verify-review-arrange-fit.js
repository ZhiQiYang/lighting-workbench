const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');

const cases = [
  {title:'6 × 4 m 排燈', width:6, depth:4, placement:true},
  {title:'5 × 4 m 只改房間', width:5, depth:4},
  {title:'示範客廳 5 × 4 m 同改尺寸與六盞燈位', width:5, depth:4, arrangeOnResize:true, demo:true},
  {title:'8 × 3 m 同步調整尺寸及排燈', width:8, depth:3, arrangeOnResize:true},
  {title:'L 型缺角房間', width:6, depth:4, lShape:true},
  {title:'移除一盞後全圖', width:6, depth:4, remove:true}
];

async function measure(plan) {
  return plan.evaluate(svg => {
    const room = svg.querySelector('[data-room]').getBoundingClientRect();
    const canvas = svg.getBoundingClientRect();
    const {layout} = parent.LightingProjectHost.get();
    const units = room.width / layout.room.width;
    const fixtures = [layout.ic,layout.box,...layout.junctions];
    const wall = svg.querySelector('path[data-room]');
    const screenToRoom = wall.getScreenCTM().inverse();
    const outside = [];
    function inspect(name, screenX, screenY) {
      const p = new DOMPoint(screenX,screenY).matrixTransform(screenToRoom);
      if(!wall.isPointInFill(p) && !wall.isPointInStroke(p) && !outside.includes(name)) outside.push(name);
    }
    for(const [name,selector] of [['IC 機身','[data-equipment-art="controller"]'],['接線盒機身','[data-item="box:box"] > rect[stroke]:not([fill="none"])']]) {
      const box = svg.querySelector(selector).getBoundingClientRect();
      // Test the painted body along its edges, including concave room outlines.
      const steps = Math.ceil(Math.max(box.width,box.height)/3);
      for(let i=0;i<=steps;i++) {
        const x=box.left+i/steps*box.width, y=box.top+i/steps*box.height;
        inspect(name,x,box.top);inspect(name,x,box.bottom);
        inspect(name,box.left,y);inspect(name,box.right,y);
      }
    }
    const pins = svg.querySelectorAll('[data-port^="ic:"] .potential-ring,[data-port^="box:"] .potential-ring');
    if(pins.length<8) throw Error('找不到控制器六個端子與接線盒的可見端子');
    for(const glyph of pins) {
      const box=glyph.getBoundingClientRect();
      const name=glyph.closest('[data-port]').getAttribute('data-port');
      for(let i=0;i<16;i++){
        const angle=i*Math.PI/8;
        inspect(name,box.x+(1+Math.cos(angle))*box.width/2,box.y+(1+Math.sin(angle))*box.height/2);
      }
    }
    return {
      width:layout.room.width, depth:layout.room.depth, vertices:window.RoomGeometry.vertices(layout.room).length,
      valid:fixtures.every(p => window.RoomGeometry.contains(layout.room,p)),
      x:room.x-canvas.x, y:room.y-canvas.y, w:room.width, h:room.height,
      ratio:Math.max(room.width/canvas.width,room.height/canvas.height),
      margin:[room.left-canvas.left,canvas.right-room.right,room.top-canvas.top,canvas.bottom-room.bottom].map(px=>px/units),
      count:layout.lamps.length,outside
    };
  });
}

async function exercise(browser, mobile, testcase, url) {
  const context = await browser.newContext({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},isMobile:mobile,hasTouch:mobile});
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    if(!testcase.demo) await seedLegacyWorkbench(page);
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
    const layout = page.frameLocator('#layout-frame');
    const act = el => mobile ? el.tap() : el.click();
    if(testcase.demo) {
      const welcome=page.locator('dialog[data-workbench-welcome-dialog][open]');
      await act(welcome.locator('[data-start-project="demo"]'));
      await welcome.waitFor({state:'hidden'});
    }
    const plan = layout.locator('#plan');
    await plan.locator('[data-room]').waitFor();
    const fit = layout.locator('#fit-view');
    let confirmation;
    if (testcase.remove) {
      const prior = await measure(plan);
      await act(plan.locator('[data-item="lamp:g2"]'));
      await act(layout.locator('[data-direct-action="item-details"]:visible').first());
      const item = layout.locator('#component-dialog[open]');
      await act(item.locator('[data-remove-lamp-info] > summary'));
      await act(item.locator('[data-action="remove-lamp"]'));
      await plan.locator('[data-item="lamp:g2"]').waitFor({state:'detached'});
      assert.equal((await measure(plan)).count,prior.count-1);
      await act(fit);
    } else {
      await act(layout.locator('#geometry-open'));
      const dialog = layout.locator('dialog[open]:has([data-ge-tab="room"])');
      if (testcase.placement) {
        await act(dialog.locator('[data-ge-tab="layout"]'));
        await dialog.locator('[data-ge-field="x.count"]').fill('4');
        await dialog.locator('[data-ge-field="y.count"]').fill('2');
      } else {
        await act(dialog.locator('[data-ge-tab="room"]'));
        if (testcase.lShape) await act(dialog.locator('[data-ge-action="shape-l"]'));
        if (testcase.width!==6) await dialog.locator('[data-ge-field="width"]').fill(String(testcase.width));
        if (testcase.depth!==4) await dialog.locator('[data-ge-field="depth"]').fill(String(testcase.depth));
        if (testcase.arrangeOnResize) {
          // The old back row lies beyond the new wall. Explicitly include new positions.
          await act(dialog.locator('[data-ge-tab="layout"]'));
          await dialog.locator('[data-ge-field="x.count"]').fill('3');
          await dialog.locator('[data-ge-field="y.count"]').fill('2');
          assert.equal(await dialog.locator('[data-ge-action="apply"]').innerText(),'套用尺寸＋排燈');
        }
      }
      await act(dialog.locator('[data-ge-action="apply"]'));
      await dialog.waitFor({state:'hidden'});
      const receipt = layout.locator('[data-history-notice]:visible');
      await receipt.waitFor();
      confirmation = await receipt.evaluate(el=>({
        title:el.querySelector('strong')?.textContent, detail:el.querySelector('small')?.textContent,
        undo:el.querySelector('[data-history-action="undo"]')?.textContent
      }));
    }
    const automatic = await measure(plan);
    assert.deepEqual([automatic.width,automatic.depth],[testcase.width,testcase.depth]);
    if (testcase.lShape) assert.ok(automatic.vertices>4);
    if (testcase.placement) assert.equal(automatic.count,8);
    assert.ok(automatic.valid,'控制器、接線盒與所有共接點都在實際房間內');
    assert.deepEqual(automatic.outside,[],'牆外可見的元件本體或端子：'+automatic.outside.join('、'));
    assert.ok(automatic.ratio>=0.60,'實際房間佔圖面比例 '+automatic.ratio.toFixed(3));
    assert.ok(automatic.margin.every(m=>m>=0.585),'四邊需各保留 0.6 m，實測 '+automatic.margin.map(m=>m.toFixed(3)));
    assert.equal(await fit.getAttribute('aria-pressed'),'true');
    if (confirmation) {
      assert.match(confirmation.title,/^已套用[：:]/);
      assert.match(confirmation.detail,/畫面已自動調整成全圖/);
      assert.equal(confirmation.undo,'復原');
    }
    const cursor = () => page.evaluate(()=>LightingProjectHost.getHistory().cursor);
    const before = await cursor();
    await act(layout.locator('#zoom-in'));
    assert.ok((await measure(plan)).w>automatic.w*1.01,'實際放大以後才能比較手動全圖');
    await act(fit);
    const manual = await measure(plan);
    for (const k of ['x','y','w','h']) assert.ok(Math.abs(automatic[k]-manual[k])<=1,k+' 手動全圖與套用後的圖面不同');
    assert.equal(await cursor(),before,'全圖與縮放不寫入編輯紀錄');
  } finally { await context.close(); }
}

(async()=>{
  const url = pathToFileURL(resolve(process.argv[2])).href;
  const browser = await chromium.launch();
  const checks = [];
  try {
    for(const mobile of [true,false]) for(const testcase of cases) {
      const name = '8.11f '+(mobile?'手機觸控':'桌面')+' '+testcase.title;
      try {await exercise(browser,mobile,testcase,url);checks.push(true);console.log('PASS '+name);}
      catch(error){checks.push(false);console.error('FAIL '+name+' '+error.message);}
    }
  } finally {await browser.close();}
  process.exitCode=reportChecks(checks);
})().catch(error=>{console.error(error);process.exitCode=1;});
