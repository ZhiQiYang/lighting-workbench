const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function install() {
  const P = LightingProject;
  let p = P.fromLayout(LayoutModel.demoState());
  const first = p.activeRoomId;
  p = P.addRoom(p, '臥室');
  p = P.replaceLayout(p, LayoutModel.demoState(), p.layout);
  p = P.assignRoomBranch(p, first, 'd3');
  p = P.assignRoomBranch(p, p.activeRoomId, 'd3');
  p.panel = PanelModel.add(p.panel, 'rcd');
  const name = '一樓玄關及走道西側緊急照明分路';
  p.panel.devices.find(d => d.id === 'd3').name = name;
  LightingProjectHost.replace(p);
  const actual = LightingProjectHost.get();
  return {name, room:actual.activeRoomId, breakers:actual.panel.devices.filter(d => ['branch','main','rcd'].includes(d.kind)).map(d => d.id),
    names:Object.fromEntries(actual.panel.devices.map(d=>[d.id,d.name])),
    quantity:P.panelRoomLoads(actual).flatMap(room => room.lamps).filter(lamp => lamp.branchId === 'd3').reduce((n,lamp) => n+lamp.quantity, 0)};
}

async function checkBoard(page, mobile, check, output) {
  const activate = node => mobile ? node.tap() : node.click();
  await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
  const {name,breakers,quantity,names} = await page.evaluate(install);
  const frame = await navigate(page,'panel',activate);
  if (mobile) await activate(frame.locator('#panel-mobile-zoom'));
  const board = frame.locator('#panel-board');
  const part = id => board.locator('[data-part="'+id+'"]');
  const label = id => board.locator('[data-panel-device-label="'+id+'"]');
  const state = () => page.evaluate(() => JSON.stringify(LightingProjectHost.get()));
  const original = await state();
  await check('實際手柄、實物盒身、標籤及 Enter／空白只選取，盤與儲存內容不變', async () => {
    for (const id of breakers) {
      const device = part(id);
      const grip = device.locator('[data-handle-state]').first();
      await activate(grip);
      assert.equal(await device.getAttribute('aria-pressed'),'true',id+' 手柄');
      const physicalShell = device.locator(':scope > rect').first();
      const size = await physicalShell.boundingBox();
      assert.ok(size && size.height > 20);
      // Above the grip and below the top terminal, on the face of the enclosure.
      const coordinates = {x:size.width * .27, y:size.height * .25};
      await (mobile ? physicalShell.tap({position:coordinates}) : physicalShell.click({position:coordinates}));
      assert.equal(await device.getAttribute('aria-pressed'),'true',id+' 盒身');
      await activate(label(id));
      assert.equal(await device.getAttribute('aria-pressed'),'true',id+' 標籤');
      const info=mobile ? frame.locator('#panel-mobile-current') : frame.locator('#panel-inspector [data-b2-device="'+id+'"]');
      assert.ok((await info.innerText()).includes(names[id]),id+' 詳情或選取列沒有對應實物名稱');
      await device.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      assert.equal(await device.getAttribute('aria-pressed'),'true',id+' 鍵盤');
      assert.equal(await state(),original,id+' 單純選取寫了專案');
    }
  });
  await check('分路長名逐字可讀、列出兩房真實盞數，各標籤至少12px', async () => {
    const d3 = label('d3');
    assert.ok(quantity > 6, '必須驗全屋而非單房');
    const words = (await d3.textContent()).replace(/\s+/g,'');
    assert.ok(words.includes(name) && words.includes(quantity+'盞'), '盤面名稱或全屋盞數遺失：'+words);
    const main = await label('d1').textContent();
    assert.ok(main.replace(/\s+/g,'').includes(quantity+'盞'),'總開關未包含真實全屋下游 '+main);
    const bounds = [];
    for (const id of breakers) {
      const plate=label(id);
      const box=await plate.boundingBox();
      for(const previous of bounds) {
        const w=Math.min(box.x+box.width,previous.x+previous.width)-Math.max(box.x,previous.x);
        const h=Math.min(box.y+box.height,previous.y+previous.height)-Math.max(box.y,previous.y);
        assert.ok(w<=1 || h<=1,id+' 名牌覆蓋 '+previous.id+' '+w+'×'+h);
      }
      bounds.push({...box,id});
      const actual = await label(id).locator('text').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM().a);
      assert.ok(actual >= 12 && actual <= 14,id+' 字級 '+actual);
    }
  });
  await check('選取框及藍色名牌唯一，停在另一元件不會多出第二框', async () => {
    await activate(label('d3'));
    if(output) await page.screenshot({path:path.join(output,(mobile?'mobile':'desktop')+'-分路實物與全屋名牌.png')});
    const focusStyle=await part('d3').evaluate(g=>({outline:getComputedStyle(g).outlineStyle,focused:g.matches(':focus'),keyboard:g.matches(':focus-visible')}));
    assert.equal(focusStyle.outline,'none','選取後另出現包住實物與名牌的原生外框 '+JSON.stringify(focusStyle));
    if (!mobile) await part('d2').locator('[data-handle-state]').first().hover();
    const result = await board.evaluate(svg => {
      const active = [...svg.querySelectorAll('[data-part][aria-pressed=true]')];
      const rings = [...svg.querySelectorAll('[data-part] > rect[fill=none]')].filter(rect => {
        const style = getComputedStyle(rect);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > .5 && !rect.hasAttribute('stroke-dasharray');
      }).map(rect => rect.parentElement.dataset.part);
      return {active:active.map(g=>g.dataset.part),rings,fill:svg.querySelector('[data-panel-device-label="d3"] rect')?.getAttribute('fill')?.toLowerCase()};
    });
    assert.deepEqual(result,{active:['d3'],rings:['d3'],fill:'#38bdf8'});
  });
  await check('各端子中心確實落在該端子，接線實體能優先於44px選取區',async()=>{
    const misses=await board.evaluate(svg=>{
      const misses=[];
      for (const port of svg.querySelectorAll('[data-port]')) {
        const center=new DOMPoint(0,0).matrixTransform(port.getScreenCTM());
        const hit=document.elementFromPoint(center.x,center.y);
        if(hit?.closest('[data-port]')!==port) misses.push([port.dataset.port,hit?.tagName]);
      }
      return misses;
    });
    assert.deepEqual(misses,[]);
    const port=board.locator('[data-port="d2:in"]');
    await activate(port);
    await frame.locator('#panel-prompt [data-panel-cancel]').waitFor();
    assert.equal(await state(),original,'察看進線端子改寫了專案');
    await activate(frame.locator('#panel-prompt [data-panel-cancel]'));
  });
  await check('本頁選取無遮擋，跨頁選燈會帶出對應的分路及資訊', async () => {
    await activate(label('d2'));
    assert.equal(await frame.locator('#linked-selection').isVisible(),false,'普通選取出現了跨頁定位浮條');
    if (mobile) {
      // At least 44px of real tap target for every mechanical switch in full-board view.
      for (const id of breakers) {
        const body=board.locator('[data-part-hit="'+id+'"]');
        const size=await body.boundingBox();
        assert.ok(size && size.width >= 43.95 && size.height >= 43.95,id+' 真實板面觸控尺寸 '+JSON.stringify(size));
      }
      // Use an uncovered spot outside the physical BH face but inside its touch target.
      const rim=board.locator('[data-part-hit="d2"]');
      const spot=await rim.evaluate(el=>{
        const r=el.getBoundingClientRect();
        for(const dx of [3,r.width-3]) for(const dy of [.4,.5,.6]) {
          if(document.elementFromPoint(r.left+dx,r.top+r.height*dy)===el) return {x:dx,y:r.height*dy};
        }
        return null;
      });
      assert.ok(spot,'窄型斷路器沒有可點的擴大區');
      await activate(label('d3'));
      await rim.tap({position:spot});
      assert.equal(await part('d2').getAttribute('aria-pressed'),'true','點擴大區未選中實物');
      await activate(frame.locator('#panel-mobile-done'));
    }
    const layout=await navigate(page,'layout',activate);
    const lamp=layout.locator('#plan [data-item="lamp:g1"]');
    const text=lamp.locator('[data-lamp-name="g1"]');
    const title=await text.boundingBox();
    assert.ok(title,'實際布局圖上找不到燈名');
    const x=title.x+title.width/2, y=title.y+title.height/2;
    if(mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
    await page.waitForFunction(()=>LightingSelection.snapshot().selection?.id==='g1');
    await navigate(page,'panel',activate);
    const detail=frame.locator('#panel-inspector [data-b2-device="d3"]');
    await detail.waitFor();
    assert.equal(await part('d3').getAttribute('aria-pressed'),'true');
    assert.deepEqual(await page.evaluate(()=>LightingSelection.snapshot().selection?.branchIds),['d3']);
    assert.ok((await detail.textContent()).includes(name),'跨頁選燈開啟的詳情名稱不同');
    assert.equal(await state(),original,'定位與瀏覽不應改寫專案');
  });
}

async function run(file,output) {
  if(output) await require('node:fs/promises').mkdir(output,{recursive:true});
  const browser = await chromium.launch();
  const checks = [];
  try {
    for (const mobile of [false,true]) {
      const context = await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
      const prefix = '8.14A6 '+(mobile?'手機':'桌面');
      const check = async (name,fn) => {
        try { await fn(); checks.push(true); console.log('PASS',prefix,name); }
        catch (err) { checks.push(false); console.log('FAIL',prefix,name,err.message); }
      };
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(4500);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(path.resolve(file)).href);
        await checkBoard(page,mobile,check,output);
      } catch (err) { checks.push(false); console.log('FAIL',prefix,'開啟盤面',err.message); }
      finally { await context.close(); }
    }
  } finally { await browser.close(); }
  return reportChecks(checks);
}
if (require.main === module) run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(err=>{console.error(err);process.exitCode=1;});
