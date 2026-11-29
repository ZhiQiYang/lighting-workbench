const assert = require('node:assert/strict');
const {mkdir} = require('node:fs/promises');
const {resolve, join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {contextOptions} = require('./verify-header');
const {manager,navigate} = require('./verify-review-unassigned');
const {createFixture} = require('./verify-review-rcd-ui');
const {reportChecks} = require('./suite-result');

async function pinch(page, board) {
  const box = await board.boundingBox();
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(Math.min(box.y + box.height / 2, 410));
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const [index, offset] of [29,36,44,54,66].entries()) {
      await cdp.send('Input.dispatchTouchEvent', {
        type:index ? 'touchMove' : 'touchStart',
        touchPoints:[{x:x-offset,y,id:1},{x:x+offset,y,id:2}]
      });
    }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  } finally { await cdp.detach(); }
}

async function run(file, output) {
  const checks = [];
  const browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      const name = mobile ? '手機' : '桌面';
      const ctx = await browser.newContext({...contextOptions(mobile),reducedMotion:'reduce'});
      const check = async (description, operation) => {
        try { await operation(); console.log('PASS 8.14C',name,description); checks.push(true); }
        catch (err) { console.error('FAIL 8.14C',name,description,err.message); checks.push(false); }
      };
      try {
        const page = await ctx.newPage();
        page.setDefaultTimeout(6500);
        const fixture = createFixture(file,{neutral:'unwired',referenceHouse:true});
        const url = pathToFileURL(resolve(file));
        url.searchParams.set('view','panel');
        await seedLegacyWorkbench(page);
        await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:30000});
        const frame = page.frameLocator('#panel-frame'), board = frame.locator('#panel-board');
        const act = element => mobile ? element.tap() : element.click();
        await frame.locator('[data-workbench-header]').waitFor();
        await page.evaluate(p=>LightingProjectHost.replace(p),fixture.project);
        await board.locator('[data-part="'+fixture.rcd+'"]').waitFor({state:'attached'});
        const saved = () => page.evaluate(()=>JSON.stringify({
          project:LightingProjectHost.get(), stored:localStorage.getItem('ws5003-lighting-project-v7')
        }));
        const before = await saved();
        const entry = frame.locator(mobile ? '#panel-mobile-zoom' : '#panel-board-expand');
        const done = frame.locator('#panel-mobile-done');
        const detail = frame.locator('#panel-mobile-detail');
        const scale = () => board.evaluate(svg=>svg.getScreenCTM().a);
        const save = async state => {
          if (!output) return;
          await mkdir(output,{recursive:true});
          await page.screenshot({path:join(output,(mobile?'mobile':'desktop')+'-'+state+'.png')});
        };
        await check('可從盤面進入完整畫面並看見操作說明',async()=>{
          assert.ok(await entry.isVisible(),'缺少整盤入口');
          if (!mobile) {
            await act(board.locator('[data-part="d3"] [data-component-face]').first());
          }
          await act(entry);
          await done.waitFor();
          await board.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          const header=frame.locator('[data-workbench-header]');
          const r=await done.boundingBox();
          const h=await header.boundingBox();
          const hit=await done.evaluate(button=>{
            const r=button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          });
          assert.ok(h && await header.isVisible() && h.y>=0 && r.height>=44 && r.width>=44 &&
            r.y>=h.y+h.height-1 && r.y<=h.y+h.height+20 && hit,
            '放大後共用頁首下的關閉鈕可操作：'+JSON.stringify({header:h,close:r,hit}));
          assert.ok(await frame.getByText(/點開關.*選取.*不會切換/).isVisible(),'缺少盤面點選說明');
        });
        await save('放大盤面');
        if (!(await done.isVisible())) continue;
        await check('＋、−、全盤會改變實際 SVG 螢幕比例',async()=>{
          const zoom = cmd=>act(frame.locator('[data-panel-zoom="'+cmd+'"]'));
          if (!mobile) {
            const cabinet=await board.locator('[data-panel-hardware="enclosure"]').boundingBox();
            const main=await board.locator('[data-part="d1"] [data-handle-state]').first().boundingBox();
            const viewport=page.viewportSize();
            assert.ok(cabinet.x>=0 && cabinet.x<65 && cabinet.width>=viewport.width*.94 &&
              Math.abs(main.x+main.width/2-viewport.width/2)<60,'整箱與總開關的螢幕位置 '+JSON.stringify({cabinet,main}));
            const scroller=frame.locator('#panel-board-wrap'),bounds=await scroller.boundingBox();
            await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
            await page.mouse.wheel(0,540);
            await page.waitForFunction(()=>document.querySelector('#panel-frame').contentDocument.querySelector('#panel-board-wrap').scrollTop>200);
            const handle=board.locator('[data-part="d2"] [data-handle-state]').first();
            const r=await handle.boundingBox(), x=r.x+r.width/2, y=r.y+r.height/2;
            assert.ok(x>=bounds.x && x<=bounds.x+bounds.width && y>=bounds.y && y<=bounds.y+bounds.height,
              '垂直捲盤後的客廳照明手柄 '+JSON.stringify(r));
            await page.mouse.click(x,y);
            assert.equal(await board.locator('[data-part="d2"]').getAttribute('aria-pressed'),'true');
          }
          await zoom('fit');
          const initial=await scale();
          await zoom('in'); const enlarged=await scale();
          assert.ok(enlarged>initial*1.25,initial+' → '+enlarged);
          await zoom('out'); assert.ok(Math.abs(await scale()-initial)<.02);
          await zoom('in'); await zoom('fit'); assert.ok(Math.abs(await scale()-initial)<.02);
        });
        if (mobile) await check('兩指能在盤內放大且不改動專案',async()=>{
          const initial=await scale();
          await pinch(page,frame.locator('#panel-board-wrap'));
          assert.ok((await scale())>initial*1.3,'雙指前後 '+initial+' → '+await scale());
          assert.equal(await saved(),before);
          assert.equal(await page.evaluate(()=>visualViewport.scale),1,'雙指未放大整個網頁');
          await act(frame.locator('[data-panel-zoom="fit"]'));
        });
        await check('開關盤名至少12px、可命中的元件至少44×44',async()=>{
          for (const d of fixture.project.panel.devices.filter(d=>['main','branch','rcd'].includes(d.kind))) {
            const part=board.locator('[data-part="'+d.id+'"]');
            const r=await part.boundingBox();
            const px=await part.locator('[data-panel-device-label] text').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().a);
            assert.ok(px>=12 && r.width>=44 && r.height>=44,d.name+' '+JSON.stringify({px,...r}));
          }
        });
        const label=board.locator('[data-panel-device-label="d3"] text');
        await check('按實物手柄切換所選開關、不改動其電源與專案',async()=>{
          const other=fixture.project.panel.devices.find(d=>d.id==='d2');
          await act(board.locator('[data-part="d2"] [data-handle-state]').first());
          assert.equal(await board.locator('[data-part="d2"]').getAttribute('aria-pressed'),'true');
          assert.ok((await frame.locator('#panel-mobile-current').innerText()).includes(other.name));
          assert.equal(await saved(),before);
        });
        await act(label);
        await save('選取房間照明');
        await check('底部名稱、通電狀態、跨房涵蓋與看詳細皆可見',async()=>{
          const footer=frame.locator('#panel-mobile-picked');
          const info=await footer.innerText();
          assert.match(info,/房間照明/); assert.match(info,/ON/); assert.match(info,/房間 1.*6 盞/);
          assert.ok(await detail.isVisible());
          assert.equal(await saved(),before);
        });
        await check('端子可選並取消，回到元件詳情仍保留選取',async()=>{
          await act(board.locator('[data-port="supply:N"]'));
          await act(frame.locator('#panel-prompt [data-panel-cancel]'));
          await act(label); await act(detail);
          assert.ok(!(await done.isVisible()));
          assert.ok(await frame.locator('[data-b2-device="d3"]:visible').count());
          assert.equal(await saved(),before);
          await act(entry);
          if (mobile) await act(done); else await page.keyboard.press('Escape');
          assert.ok(await frame.locator('[data-b2-device="d3"]:visible').count());
        });
        if (mobile) await check('按「看詳細」將客廳照明卡片置頂，普通關閉返回進入前位置',async()=>{
          await act(entry);
          await act(board.locator('[data-panel-device-label="d2"] text'));
          await act(detail);
          await save('看詳細返回卡片');
          const card=frame.locator('[data-device-card="d2"]');
          const r=await card.boundingBox();
          const adjust=await card.locator('[data-b2-disclosure="assign"] > summary').boundingBox();
          assert.ok(Math.abs(r.y-8)<=2 && adjust && adjust.y+adjust.height<=page.viewportSize().height,
            '卡頭與分路調整的位置 '+JSON.stringify({y:r.y,adjust}));
          await entry.scrollIntoViewIfNeeded();
          const scroll=frame.locator('.panel-page-scroll'), top=await scroll.evaluate(el=>el.scrollTop);
          await act(entry);await act(done);
          const returned=await scroll.evaluate(el=>el.scrollTop);
          assert.ok(Math.abs(top-returned)<=1,'關閉應保留原本捲動位置 '+top+' → '+returned);
        });
        await check('跨頁定位提示保留時仍可操作放大、全盤、關閉和頁首',async()=>{
          await navigate(page,'layout',act);
          const rooms=await manager(page,act);
          const branch=rooms.locator('#room-branch');
          const other=(await branch.inputValue())==='d3' ? 'd2' : 'd3';
          await branch.selectOption(other);
          await act(rooms.getByRole('button',{name:'關閉',exact:true}));
          await navigate(page,'panel',act);
          await act(frame.locator('[data-linked-notice] [data-linked-locate]'));
          assert.ok(!await done.isVisible(),'跨頁定位不應自動開盤');
          await act(entry);
          const fit=frame.locator('[data-panel-zoom="fit"]');
          await act(fit); const normal=await scale();
          await act(frame.locator('[data-panel-zoom="in"]'));
          assert.ok((await scale())>normal);
          await act(fit);
          await save('跨頁定位');
          const undo=frame.locator('[data-workbench-header] [data-history-undo]');
          assert.ok(await undo.evaluate(el=>{
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          }),'共用頁首操作被覆蓋');
          await act(done);
          assert.ok(!await done.isVisible());
        });
      } catch (e) {checks.push(false); console.error('FAIL 8.14C',name,e.message);}
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
  return reportChecks(checks);
}

if (require.main===module) run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;})
  .catch(e=>{console.error(e);process.exitCode=1;});
