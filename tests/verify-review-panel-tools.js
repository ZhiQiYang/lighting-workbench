// 02 §5: use the public controls to edit the actual shared panel.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { loadProjectModels } = require('./review-model');
const { contextOptions } = require('./verify-header');
const { seedExisting } = require('./verify-review-room-journey');
const { reportChecks } = require('./suite-result');

async function disclosure(panel, key, act) {
  const details = panel.locator('#panel-inspector details[data-b2-disclosure="' + key + '"]');
  if (!await details.evaluate(el => el.open)) await act(details.locator(':scope > summary'));
}

// SVG boxes can include other devices, wires and empty space. Pick a painted point
// which currently receives this object's pointer event, in top-level coordinates.
async function targetPoint(node, selector) {
  await node.scrollIntoViewIfNeeded();
  return node.evaluate((el, selector) => {
    const doc = el.ownerDocument, frame = window.frameElement.getBoundingClientRect();
    const paths = el.matches('path') ? [el] : [...el.querySelectorAll('path')];
    const rect = el.getBoundingClientRect(), points = [{x:rect.x+rect.width/2,y:rect.y+rect.height/2}];
    for (let y = .1; y < 1; y += .1) for (let x = .1; x < 1; x += .1) {
      points.push({x:rect.x + x * rect.width, y:rect.y + y * rect.height});
    }
    for (const path of paths) {
      const length = path.getTotalLength();
      for (let step = 1; step < 80 && length > 0; step++) {
        points.push(path.getPointAtLength(length * step / 80).matrixTransform(path.getScreenCTM()));
      }
    }
    for (const {x, y} of points) {
      const screenX=Math.round(x+frame.x),screenY=Math.round(y+frame.y);
      const surface = doc.elementFromPoint(screenX-frame.x,screenY-frame.y)?.closest('[data-wire],[data-rail],[data-part],[data-port],[data-toggle],[data-outlet-side]');
      if (surface?.matches(selector)) return {x:screenX,y:screenY};
    }
    throw Error('找不到可由指標點選的 ' + selector + '，位置 ' + JSON.stringify(rect));
  }, selector);
}

async function run(file) {
  const url = pathToFileURL(resolve(file)); url.searchParams.set('view','panel');
  const {LightingProject:P, LayoutModel:L, PanelModel:M} = loadProjectModels(resolve(file));
  let project = P.fromLayout(L.defaultState());
  project = P.assignRoomBranch(project,project.activeRoomId,'d3');
  project.panel = M.add(project.panel,'rcd');
  const rcd = project.panel.devices.find(d=>d.kind==='rcd').id;
  const browser = await chromium.launch(), results = [];
  try {
    for (const mobile of [true,false]) {
      const act = locator => mobile ? locator.tap() : locator.click();
      async function journey(label, exercise) {
        const context = await browser.newContext(contextOptions(mobile));
        try {
          await seedExisting(context,P.toStoredProject(project));
          const page = await context.newPage(); page.setDefaultTimeout(3500);
          const errors = []; page.on('pageerror',error=>errors.push(error.message));
          await page.goto(url.href,{waitUntil:'domcontentloaded'});
          const f = page.frameLocator('#panel-frame'), board = f.locator('#panel-board');
          await board.locator('[data-part="d3"]').waitFor({state:'attached'});
          const inspector = f.locator('#panel-inspector');
          const saved = () => page.evaluate(()=>LightingProjectHost.get().panel);
          async function branch() {
            const button = mobile ? f.locator('[data-mobile-device="d3"]') : inspector.locator('[data-select-part="d3"]');
            await act(button); await inspector.locator('[data-b2-device="d3"]').waitFor();
          }
          async function aim(selector) {
            const point = await targetPoint(board.locator(selector).first(),selector);
            if (mobile) await page.touchscreen.tap(point.x,point.y);
            else await page.mouse.click(point.x,point.y);
          }
          await exercise({page,f,board,inspector,saved,branch,aim});
          assert.deepEqual(errors,[]);
          console.log('PASS 8.14t',mobile?'手機':'桌面',label); results.push(true);
        } catch (error) {
          console.error('FAIL 8.14t',mobile?'手機':'桌面',label,error.message); results.push(false);
        } finally { await context.close(); }
      }

      await journey('既有分路換 BH、過載快轉跳脫、移除負載並復歸至 OFF', async ({f,inspector,saved,branch}) => {
        await branch(); await disclosure(f,'more',act);
        const before = await saved();
        await disclosure(f,'rename',act);
        await inspector.locator('#panel-name').fill('書房試驗分路');
        await act(inspector.locator('#panel-rename-form button[type="submit"]'));
        assert.equal((await saved()).devices.find(d=>d.id==='d3').name,'書房試驗分路');
        await act(inspector.getByRole('button',{name:'換成士林 BH 20 A'}));
        const confirm = f.locator('#panel-confirm[open]');
        if (await confirm.isVisible()) await act(confirm.locator('#panel-confirm-apply'));
        const upgraded = await saved();
        const upgradedBranch=upgraded.devices.find(d=>d.id==='d3');
        assert.equal(upgradedBranch.model,'bh-1p20'); assert.equal(upgradedBranch.name,'書房試驗分路');
        assert.deepEqual(upgraded.wires,before.wires); assert.deepEqual(upgraded.assignments,before.assignments);
        await disclosure(f,'more',act); await disclosure(f,'protection',act);
        await act(inspector.locator('[data-panel-load="4400"]'));
        assert.match(await inspector.locator('#panel-protection-status').innerText(),/超過額定電流/);
        assert.equal((await saved()).devices.find(d=>d.id==='d3').extraWatts,4400);
        await inspector.locator('#panel-step-seconds').selectOption('600');
        await act(inspector.getByRole('button',{name:'快轉'}));
        const trip = (await saved()).devices.find(d=>d.id==='d3');
        assert.equal(trip.tripped,true); assert.equal(trip.on,false);
        assert.match(await inspector.locator('[data-b2-status]').innerText(),/跳脫/);
        await act(inspector.locator('[data-panel-load="0"]'));
        await act(inspector.getByRole('button',{name:'復歸至 OFF'}));
        const reset = (await saved()).devices.find(d=>d.id==='d3');
        assert.equal(reset.tripped,false); assert.equal(reset.on,false); assert.equal(reset.extraWatts,0);
        assert.ok(await inspector.getByRole('button',{name:'撥到 ON'}).isVisible());
      });

      await journey('從更多選端子接線，再於盤面選取實體導線、移除並復原', async ({f,inspector,saved,branch,aim}) => {
        const before = await saved();
        await branch(); await disclosure(f,'more',act); await disclosure(f,'ports',act);
        await act(inspector.locator('[data-pick-port="d3:out"]'));
        await aim('[data-port="'+rcd+':l-in"]');
        const added = (await saved()).wires.filter(w=>!before.wires.some(old=>old.id===w.id));
        assert.equal(added.length,1); const wire=added[0];
        assert.deepEqual([wire.from,wire.to].sort(),['d3:out',rcd+':l-in'].sort());
        await aim('[data-wire="'+wire.id+'"]');
        assert.match(await inspector.innerText(),/房間照明/);
        await act(inspector.getByRole('button',{name:'移除這條線'}));
        assert.deepEqual((await saved()).wires,before.wires);
        await act(f.locator('header [data-history-undo]'));
        assert.deepEqual((await saved()).wires,[...before.wires,wire]);
      });

      await journey('盤體尺寸設定、從元件庫裝入導軌，再以位置表單移動與更長度', async ({f,inspector,saved}) => {
        const before = await saved();
        await act(f.locator('#panel-config'));
        await f.locator('#panel-width').fill(String(before.width+20));
        await act(inspector.getByRole('button',{name:'套用設定'}));
        assert.equal((await saved()).width,before.width+20);
        if (mobile) await act(f.locator('#panel-mobile-done'));
        await act(f.locator('#panel-library-menu > summary'));
        await act(f.locator('#panel-library-menu [data-add-kind="rail"]'));
        await act(f.locator('#panel-place-auto'));
        const after = await saved(), rail = after.rails.find(r=>!before.rails.some(old=>old.id===r.id));
        assert.ok(rail); assert.equal(after.rails.length,before.rails.length+1);
        await f.locator('#panel-x').fill(String(rail.x+5));
        await f.locator('#panel-length').fill(String(rail.length-10));
        await act(inspector.getByRole('button',{name:'套用位置與長度'}));
        assert.deepEqual((await saved()).rails.find(r=>r.id===rail.id),{...rail,x:rail.x+5,length:rail.length-10});
      });

      await journey('未接線專案可接上示範燈具並直接到房間看燈光', async ({page,f,inspector,saved}) => {
        const before = await saved();
        if (mobile) await act(f.getByRole('button',{name:'更多盤面工具'}));
        await act(inspector.getByRole('button',{name:'接上示範燈具'}));
        await act(f.locator('#panel-confirm[open] #panel-confirm-apply'));
        const layout = await page.evaluate(()=>LightingProjectHost.get().layout);
        for (const lamp of layout.lamps) for(const [box,pin] of [['box:control','a'],['box:neutral','b']]) {
          const terminal = 'lamp:'+lamp.id+':'+pin;
          assert.ok(layout.wires.some(w=>[w.from,w.to].includes(box)&&[w.from,w.to].includes(terminal)));
        }
        assert.deepEqual((await saved()).wires,before.wires);
        if (!await inspector.locator('[data-panel-nav="space"]').isVisible()) {
          if (mobile && await f.locator('#panel-mobile-done').isVisible()) await act(f.locator('#panel-mobile-done'));
          await act(f.locator(mobile?'#panel-mobile-tools':'#panel-overview'));
        }
        await act(inspector.getByRole('link',{name:/到房間看燈光/}));
        await page.locator('#space-frame:visible').waitFor();
        const lights = page.frameLocator('#space-frame').locator('#space-scene [data-space-lamp][data-lamp-state]');
        await lights.first().waitFor();
        const shown = await lights.evaluateAll(nodes=>[...new Set(nodes.map(el=>el.dataset.spaceLamp))].sort());
        assert.deepEqual(shown,layout.lamps.map(lamp=>lamp.id).sort());
      });

      await journey('Tab 遍歷每顆開關，Enter／空白只選取，撥到 OFF 鍵才改變供電', async ({page,f,inspector,saved}) => {
        const original = await saved(), ids = original.devices.filter(d=>['main','branch','rcd'].includes(d.kind)).map(d=>d.id);
        const visited = new Set(), frame = page.frame({name:'panel-frame'});
        await f.locator('#panel-config').focus();
        for (let step=0; step<180 && visited.size<ids.length; step++) {
          await page.keyboard.press('Tab');
          const item = await frame.evaluate(() => {
            const e=document.activeElement, css=getComputedStyle(e);
            const ring=e.querySelector(':scope > .panel-hit-light');
            const stroke=ring && getComputedStyle(ring);
            const ringPixels=stroke && parseFloat(stroke.strokeWidth)*
              (stroke.vectorEffect==='non-scaling-stroke'?1:ring.getScreenCTM().a);
            return {id:e.dataset.mobileDevice || e.dataset.part,focus:e.matches(':focus-visible'),
              outline:css.outlineColor==='rgb(56, 189, 248)' && css.outlineStyle!=='none' && css.outlineWidth==='2px',
              svg:!!stroke && Number(stroke.opacity)>0 && Number(stroke.strokeOpacity)>0 &&
                stroke.stroke==='rgb(56, 189, 248)' && Math.abs(ringPixels-2)<.1,ringPixels};
          });
          if (!ids.includes(item.id) || visited.has(item.id)) continue;
          assert.ok(item.focus && (item.outline || item.svg),'焦點應有 2px #38BDF8 外框 '+JSON.stringify(item));
          await page.keyboard.press(visited.size%2 ? 'Space' : 'Enter');
          const controls=inspector.locator('#panel-toggle-selected');
          await controls.waitFor();
          const selectedName=await inspector.locator('#panel-name').inputValue();
          assert.equal(selectedName,original.devices.find(d=>d.id===item.id).name,'鍵盤選取 '+item.id);
          assert.deepEqual(await saved(),original,'只選取 '+item.id+' 時不應存檔到配電盤');
          visited.add(item.id);
          await page.keyboard.press('Escape');
        }
        assert.deepEqual([...visited].sort(),ids.sort(),'Tab 可到達的開關');
        const select=f.locator(mobile?'[data-mobile-device="d3"]':'#panel-board [data-part="d3"]').first();
        await select.focus(); await page.keyboard.press('Enter');
        const toggle=inspector.getByRole('button',{name:'撥到 OFF'});
        await toggle.focus(); await page.keyboard.press('Enter');
        assert.equal((await saved()).devices.find(d=>d.id==='d3').on,false);
      });

      await journey('Esc 依序解除確認、放大與選取，保留元件和接線', async ({page,f,inspector,saved,branch}) => {
        const before=await saved();
        await branch();
        const card=f.locator('[data-mobile-device="d3"]');
        if (mobile) {
          await act(f.locator('#panel-mobile-zoom')); await f.locator('body.mobile-panel-zoom').waitFor();
          await page.keyboard.press('Delete');
        } else {
          await disclosure(f,'more',act);
          await act(inspector.getByRole('button',{name:'移除元件'}));
        }
        const confirm=f.locator('#panel-confirm[open]'); await confirm.waitFor();
        await page.keyboard.press('Escape'); await confirm.waitFor({state:'hidden'});
        if (mobile) {
          await f.locator('body.mobile-panel-zoom').waitFor();
          assert.match(await f.locator('#panel-mobile-current').innerText(),/房間照明/);
          await page.keyboard.press('Escape'); await f.locator('body.mobile-panel-list').waitFor();
          assert.equal(await card.getAttribute('aria-expanded'),'true');
        } else {
          await act(f.locator('#panel-detail-open'));
          const detail=f.locator('#panel-detail-dialog[open]'); await detail.waitFor();
          await page.keyboard.press('Escape'); await detail.waitFor({state:'hidden'});
        }
        assert.equal(await inspector.locator('[data-b2-device]').getAttribute('data-b2-device'),'d3');
        await page.keyboard.press('Escape');
        if (mobile) assert.equal(await card.getAttribute('aria-expanded'),'false');
        await inspector.locator('[data-b2-device="d3"]').waitFor({state:'hidden'});
        assert.deepEqual(await saved(),before);
      });

      if (!mobile) await journey('從盤面拖動真實導軌及元件，固定的端子連線保持不變', async ({page,board,saved}) => {
        const initial=await saved(), rail=initial.rails.find(r=>r.id==='r7');
        const initialBreaker=initial.devices.find(d=>d.id==='d3');
        async function drag(selector,dx,dy) {
          const from=await targetPoint(board.locator(selector).first(),selector);
          const scale=await board.evaluate(svg=>svg.getScreenCTM().a);
          await page.mouse.move(from.x,from.y); await page.mouse.down();
          await page.mouse.move(from.x+dx*scale,from.y+dy*scale,{steps:12}); await page.mouse.up();
        }
        await drag('[data-rail="r7"]',0,20);
        const moved=await saved(), nextRail=moved.rails.find(r=>r.id===rail.id);
        const mounted=moved.devices.find(d=>d.id===initialBreaker.id);
        assert.equal(nextRail.y,rail.y+20); assert.equal(mounted.y,initialBreaker.y+20);
        await drag('[data-part="d3"]',20,0);
        const final=await saved(), device=final.devices.find(d=>d.id==='d3');
        assert.equal(device.x,mounted.x+20); assert.equal(device.y,mounted.y); assert.equal(device.on,initialBreaker.on);
        assert.deepEqual(final.wires,initial.wires); assert.deepEqual(final.assignments,initial.assignments);
      });
    }
  } finally { await browser.close(); }
  return reportChecks(results);
}
if (require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
