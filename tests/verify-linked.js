// 四頁的燈、實體導線、配電分路使用同一份選取及更新提示。
const {seedLegacyWorkbench, selectRoom} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {manager} = require('./verify-review-unassigned');

(async () => {
  const file = resolve(process.argv[2]);
  const browser = await chromium.launch();
  const results = [];
  const titles = {layout:'燈具布局', simulator:'接線圖', space:'房間建模', panel:'配電盤'};
  const icon = {layout:'#plan [data-item="lamp:g1"]', simulator:'#board [data-edit-lamp="g1"]', space:'#space-scene [data-space-lamp="g1"]', panel:'#panel-board [data-part="d2"]'};
  async function check(id, title, run, viewport={width:1440,height:900}, touch=false) {
    const page = await browser.newPage({viewport, isMobile:touch, hasTouch:touch});
    page.setDefaultTimeout(4000);
    try {
      await seedLegacyWorkbench(page);
      await page.goto(pathToFileURL(file).href,{waitUntil:'domcontentloaded'});
      await page.locator('#layout-frame').contentFrame().locator('#plan [data-item="lamp:g1"]').waitFor();
      const rooms = await page.evaluate(() => {
        let layout = LayoutModel.defaultState();
        for (const [from,to] of [['box:neutral','ic:neutral'],['box:control','ic:red'],['ic:blue','lamp:g1:a'],['box:neutral','lamp:g1:b'],
          ['lamp:g1:a','lamp:g3:a'],['lamp:g1:b','lamp:g3:b']]) {
          layout = LayoutModel.connect(layout,from,to);
        }
        const P = LightingProject;
        let p = P.fromLayout(layout);
        const first = p.activeRoomId;
        p = P.assignRoomBranch(p, first, 'd2');
        p = P.addRoom(p, '次臥');
        const second = p.activeRoomId;
        p = P.replaceLayout(p, layout);
        p = P.assignRoomBranch(p, second, 'd3');
        LightingProjectHost.replace(P.switchRoom(p, first));
        return {first, second};
      });
      let view='layout';
      const frame = () => page.frame({name:view+'-frame'});
      async function go(target) {
        const active = page.locator('iframe:visible').first();
        if (await active.getAttribute('id') !== target+'-frame') {
          const link = active.contentFrame().locator('.studio-nav a:visible').filter({hasText:titles[target]}).first();
          if (touch) await link.tap();
          else await link.click();
        }
        view=target;
        await page.locator('#'+view+'-frame').waitFor({state:'visible'});
        await frame().locator('.studio-nav a:visible').first().waitFor();
      }
      async function highlighted(selector) {
        const el=frame().locator(selector+'[data-linked-highlight]').first();
        await el.waitFor({state:'visible'});
        const id = view === 'panel' && await el.getAttribute('data-part');
        if (id) {
          const ring = frame().locator('#panel-board [data-part] > rect[fill="none"][stroke="#38bdf8"]');
          await ring.first().waitFor();
          assert.equal(await el.getAttribute('aria-pressed'),'true','連動的分路應成為目前選取元件');
          assert.equal(await ring.count(),1,'盤面應只有一個分路選取框');
          const paint = await ring.evaluate(node => {
            const css = getComputedStyle(node), r = node.getBoundingClientRect();
            return {id:node.parentElement.dataset.part, stroke:css.stroke, width:parseFloat(css.strokeWidth),
              visible:css.visibility === 'visible' && +css.opacity > 0 && +css.strokeOpacity > 0 && r.width > 0 && r.height > 0};
          });
          assert.deepEqual(paint,{id, stroke:'rgb(56, 189, 248)', width:2, visible:true});
          const detail = frame().locator('#panel-inspector [data-b2-device]');
          await detail.waitFor();
          assert.equal(await detail.getAttribute('data-b2-device'),id,'抽屜與盤上選取框指向不同分路');
          return;
        }
        assert.ok(await el.evaluate(node => {
          const s=getComputedStyle(node);
          return s.filter!=='none' || s.outlineStyle!=='none' || (s.stroke==='rgb(56, 189, 248)' && +s.strokeOpacity>0);
        }),'缺少畫面上的選取樣式');
      }
      async function excludeOtherRoom(kind, id) {
        const dialog = await manager(page, loc => loc.click());
        await selectRoom(dialog,rooms.second,n => n.click());
        await go('panel');
        const part = kind === 'branch' ? 'data-part' : 'data-wire';
        const selected = frame().locator('#panel-board [' + part + '="' + id + '"]');
        await selected.focus();
        await selected.press('Enter');
        await page.waitForFunction(({kind,id}) => {
          const selection = LightingSelection.snapshot().selection;
          return selection?.kind === kind && selection.id === id;
        }, {kind,id});
        const result = await page.evaluate(() => ({room:LightingProjectHost.get().activeRoomId, selected:LightingSelection.snapshot().selection}));
        assert.equal(result.room, rooms.second);
        assert.deepEqual(result.selected.branchIds, ['d2']);
        assert.deepEqual(result.selected.lampIds, [], '其他房間同一燈號的燈也被選取');
        for (const target of ['layout','simulator','space']) {
          await go(target);
          await frame().locator(icon[target]).first().waitFor({state:'visible'});
          const lamps = {layout:'#plan [data-item^="lamp:"]', simulator:'#board [data-edit-lamp]', space:'#space-scene [data-space-lamp]'};
          await frame().locator(lamps[target]+'[data-linked-highlight]').first().waitFor({state:'hidden'});
          assert.equal(await frame().locator(lamps[target]+'[data-linked-highlight]').count(),0);
        }
      }
      await run({page,frame,go,highlighted,rooms,excludeOtherRoom});
      results.push([id,title,true]);
    } catch(e) {results.push([id,title,false,e.message.replace(/\s+/g,' ').slice(0,450)]);}
    finally {await page.close();}
  }
  try {
    await check('P4.1','從布局點一盞燈，在另三頁標出該燈與它所屬的分路',async ({frame,go,highlighted})=>{
      await frame().locator(icon.layout).click();
      for(const view of ['simulator','space','panel']) {await go(view);await highlighted(icon[view]);}
    });
    await check('P4.2','點實體導線，接線圖標出同一條線，房間與配電盤指出相連燈及分路',async ({frame,go,highlighted,page})=>{
      const id=await page.evaluate(()=>LightingProjectHost.get().layout.wires.find(w=>w.to==='lamp:g1:a').id);
      const wire=frame().locator('#plan [data-wire="'+id+'"]').first();
      await wire.focus(); await page.keyboard.press('Enter');
      await go('simulator');await highlighted('#board [data-wire-id="'+id+'"]');
      const physical=frame().locator('#board path[data-wire-projection][data-wire-id="'+id+'"][data-linked-highlight]');
      const painted=await physical.evaluate((trace,wireId)=>{
        const board=trace.ownerSVGElement, source=board.querySelector('#controller [data-source="blue"] [data-port-hit]');
        const terminal=board.querySelector('[data-group="g1"][data-terminal="a"] rect');
        const center=node=>{const r=node.getBBox();return new DOMPoint(r.x+r.width/2,r.y+r.height/2);};
        const hit=board.querySelector('.wire-hit[data-wire-id="'+wireId+'"]'), mid=hit.getPointAtLength(hit.getTotalLength()/2);
        const screen=mid.matrixTransform(hit.getScreenCTM());
        const css=getComputedStyle(trace);
        return {source:trace.isPointInStroke(center(source)),lamp:trace.isPointInStroke(center(terminal)),
          tap:trace.isPointInStroke(mid),stroke:css.stroke,opacity:Number(css.strokeOpacity),
          clickable:document.elementFromPoint(screen.x,screen.y)?.closest('[data-wire]')?.getAttribute('data-wire')};
      },id);
      assert.deepEqual(painted,{source:true,lamp:true,tap:true,stroke:'rgb(56, 189, 248)',opacity:1,clickable:'g1:a'},
        '高亮應從同一條實體線的 IC 腳一路延伸到燈腳，燈前支線仍可直接點選');
      await go('space');await highlighted(icon.space);
      await go('panel');await highlighted(icon.panel);
    });
    await check('P4.2a','點一條真正水平的跨燈跳線，選取同一實體線且圖面保持直線',async ({page,go,frame,highlighted})=>{
      const id=await page.evaluate(()=>{
        const room=LayoutModel.connect(LayoutModel.defaultState(),'lamp:g1:b','lamp:g2:a');
        LightingProjectHost.replace(LightingProject.replaceLayout(LightingProjectHost.get(),room));
        return room.wires.at(-1).id;
      });
      await go('simulator');
      const target=frame().locator('#board .direct-wire-hit[data-direct-wire="'+id+'"]');
      await target.waitFor({state:'attached'});
      const midpoint=await target.evaluate(node=>{
        const box=node.getBBox(),p=node.getPointAtLength(node.getTotalLength()/2).matrixTransform(node.getScreenCTM());
        return {x:p.x,y:p.y,span:box.width,height:box.height,
          hit:document.elementFromPoint(p.x,p.y)?.closest('[data-direct-wire]')?.getAttribute('data-direct-wire')};
      });
      assert.ok(midpoint.span>0);
      assert.equal(midpoint.height,0,'真實接線需保持水平');
      assert.equal(midpoint.hit,id);
      const bounds=await page.locator('#simulator-frame').boundingBox();
      await page.mouse.click(bounds.x+midpoint.x,bounds.y+midpoint.y);
      await page.waitForFunction(id=>LightingSelection.snapshot().selection?.kind==='wire'&&LightingSelection.snapshot().selection.id===id,id);
      await highlighted('#board [data-wire-id="'+id+'"]');
    });
    await check('P4.3','從配電盤選分路，另外三頁只標出所屬房間 IC 的燈',async ({frame,go,highlighted,page,excludeOtherRoom})=>{
      await go('panel');
      await frame().locator(icon.panel).first().focus(); await page.keyboard.press('Enter');
      for(const view of ['space','simulator','layout']) {
        await go(view); await highlighted(icon[view]);
        await highlighted(icon[view].replace('g1','g3'));
        assert.equal(await frame().locator(icon[view].replace('g1','g2')+'[data-linked-highlight]').count(),0,
          '同房間的未接線燈可以定位，但不屬於分路的燈');
      }
      await excludeOtherRoom('branch','d2');
    });
    await check('P4.4','在接線圖改名，其餘頁更新同一盞燈與來源提示',async ({frame,go,highlighted,page})=>{
      await go('simulator');
      await frame().locator(icon.simulator).click();
      await frame().locator('#lamp-inline-details').click();
      await frame().locator('#lamp-extra-settings > summary').click();
      await frame().locator('#lamp-name').fill('餐桌測試燈');
      await frame().locator('#lamp-save').click();
      await page.waitForFunction(()=>LightingProjectHost.get().layout.lamps.find(l=>l.id==='g1').name==='餐桌測試燈');
      const dialog=frame().locator('#lamp-dialog[open]');
      if(await dialog.isVisible()) await page.keyboard.press('Escape');
      for(const view of ['layout','space','panel']){
        await go(view);await highlighted(icon[view]);
        const note=frame().locator('[data-linked-change]');
        assert.match(await note.innerText(),/接線圖.*餐桌測試燈/);
      }
    });
    await require('./space-checks')({check});
    await require('./panel-checks')({check});
    await require('./mobile-checks')({check});
  } finally {await browser.close();}
  for(const [id,title,ok,detail] of results) console.log((ok?'PASS ':'FAIL ')+id+' '+title+(detail?' → '+detail:''));
  const fail=results.filter(r=>!r[2]).length;
  console.log((results.length-fail)+' 項通過，'+fail+' 項未通過');
  process.exitCode=fail?1:0;
})().catch(error=>{console.error(error);process.exitCode=1;});
