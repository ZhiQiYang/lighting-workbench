// 02 / C3: select real breakers through the overview at either side of the 760px breakpoint.
const assert = require('node:assert/strict');
const {resolve,join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function installHouse() {
  const P = LightingProject;
  let house = P.fromLayout(LayoutModel.demoState());
  const first = house.activeRoomId;
  house = P.addRoom(house,'臥室');
  house = P.replaceLayout(house,LayoutModel.demoState(),house.layout);
  house = P.assignRoomBranch(house,first,'d3');
  house = P.switchRoom(house,first);
  house.panel = PanelModel.add(house.panel,'rcd');
  LightingProjectHost.replace(house);
}

async function run(file,shots) {
  const browser = await chromium.launch();
  const results = [];
  async function check(name,fn) {
    try { await fn(); results.push(true); console.log('PASS 8.14c',name); }
    catch (e) { results.push(false); console.log('FAIL 8.14c',name,e.message); }
  }
  if (shots) mkdirSync(shots,{recursive:true});
  try {
    for (const mobile of [true,false]) {
      const width = mobile ? 390 : 1440, height = mobile ? 844 : 900;
      const ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
      try {
        const page=await ctx.newPage();
        page.setDefaultTimeout(5000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
        await page.evaluate(installHouse);
        const act = node => mobile ? node.tap() : node.click();
        const panel=await navigate(page,'panel',act);
        const list=panel.locator('#panel-mobile-list'), drawer=panel.locator('#panel-drawer');
        const head=id=>list.locator('[data-mobile-device="'+id+'"]');
        const snapshot = () => page.evaluate(()=>JSON.stringify(LightingProjectHost.get()));
        const before=await snapshot();
        const capture=async mode=>{if(shots) await page.screenshot({path:join(shots,(mobile?'mobile':'desktop')+'-'+mode+'.png')});};
        await capture('overview');
        if(mobile) {
          await check('390 盤內配置工具、全屋摘要、四組順序與可讀元件',async()=>{
            const counts=await list.locator('.mobile-panel-intro').innerText();
            assert.match(counts,/4 個開關.*2 條照明分路/s);
            assert.match(counts,/2 間、2 顆 IC、12 盞燈.*6 盞.*1 顆 IC 沒接.*6 盞不亮/s);
            assert.deepEqual(await list.locator('h3').allTextContents().then(xs=>xs.filter(x=>x!=='盤面')),
              ['總開關','照明分路（計算全部房間）','沒接分路的 IC','其他開關']);
            const metrics = await head('d3').evaluate(n=>{
              const style=selector=>getComputedStyle(n.querySelector(selector));
              const art=n.querySelector('[data-device-art]').getBoundingClientRect();
              const pill=style('.panel-switch-pill');
              return {name:style('.mobile-device-heading b').fontSize,weight:style('.mobile-device-heading b').fontWeight,
                model:style('.mobile-device-copy small').fontSize,load:style('.mobile-device-coverage').fontSize,
                pill:[pill.fontSize,pill.color,pill.backgroundColor],art:[art.width,art.height],height:n.getBoundingClientRect().height};
            });
            assert.equal(metrics.name,'18px'); assert.ok(Number(metrics.weight)>=700); assert.equal(metrics.model,'12px');
            assert.equal(metrics.load,'14px'); assert.deepEqual(metrics.pill,['12px','rgb(56, 189, 248)','rgb(14, 49, 75)']); assert.deepEqual(metrics.art,[56,80]);
            assert.ok(metrics.height>=96); assert.match(await panel.locator('.panel-scene-head').innerText(),/盤內配置/);
            const controls=await panel.locator('.panel-work-tools').evaluate(n=>[...n.querySelectorAll(':scope > button,:scope > details > summary')].map(b=>{
              const r=b.getBoundingClientRect();
              return [r.width,r.height,b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))];
            }));
            assert.ok(controls.length>=3 && controls.every(([w,h,hit])=>w>=44 && h>=44 && hit),JSON.stringify(controls));
          });
          await check('點縮圖本身開放大、關閉回同一頁，不修改盤或歷程',async()=>{
            await list.locator('[data-panel-thumbnail]').tap();
            assert.equal(await panel.locator('body.mobile-panel-zoom').count(),1,'整張縮圖摘要可進入放大');
            await act(panel.locator('#panel-mobile-done'));
            assert.equal(await list.isVisible(),true); assert.equal(await snapshot(),before);
          });
          await check('卡頭、摘要與盤面一致，展開或收合都保留所選把手狀態及焦點',async()=>{
            await head('d3').tap();
            await head('d3').evaluate(n=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
            await capture('selected');
            assert.match(await list.locator('.mobile-panel-selected').innerText(),/盤面框起來的：房間照明/);
            const expanded=list.locator('[data-device-card="d3"]');
            assert.equal(await expanded.locator('#panel-drawer:visible').count(),1);
            const nameClickable=await head('d3').evaluate(button=>{
              const box=button.querySelector('.mobile-device-heading b').getBoundingClientRect();
              return button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
            });
            assert.ok(nameClickable,'選取後須仍看得到且可點卡頭名稱');
            assert.match(await expanded.innerText(),/已選取.*開關.*按鈕/s);
            await head('d2').tap();
            assert.equal(await list.locator('[data-mobile-device][aria-expanded="true"]').count(),1);
            assert.equal(await head('d3').getAttribute('aria-expanded'),'false');
            assert.equal(await list.locator('[data-device-card="d2"] #panel-drawer:visible').count(),1);
            await head('d2').tap();
            assert.equal(await drawer.isVisible(),false);
            assert.equal(await head('d2').evaluate(n=>n===document.activeElement),true);
            assert.equal(await snapshot(),before);
          });
          await check('手機撥 OFF 後，底部收據、撥回 ON 及指派列各自能直接觸控',async()=>{
            await act(head('d3'));
            const toggle=drawer.locator('#panel-toggle-selected');
            await act(toggle);
            const receipt=panel.locator('[data-history-notice]:visible');
            await receipt.waitFor();
            assert.match(await toggle.innerText(),/撥到 ON/);
            const box=await receipt.boundingBox();
            const clip=await panel.locator('.panel-page-scroll').boundingBox();
            await capture('off-receipt');
            const toggleHit=await toggle.evaluate(n=>{
              const r=n.getBoundingClientRect(),node=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
              return {hit:n.contains(node),receiver:node?.closest('[data-history-notice]')?'歷程提示':node?.tagName};
            });
            assert.ok(toggleHit.hit,'「撥到 ON」中心被 '+toggleHit.receiver+' 遮住');
            assert.ok(Math.abs(box.width-(width-32))<=1 && Math.abs(height-box.y-box.height-16)<=1,
              '收據須在底部獨立列，實際為 '+JSON.stringify(box));
            assert.ok(clip.y+clip.height<=box.y+1,'清單內容與收據交疊');
            async function tapAtCenter(button) {
              const r=await button.boundingBox();
              assert.ok(r && r.y>=0 && r.y+r.height<=clip.y+clip.height+1,'控制應完整在捲動區內');
              const hit=await button.evaluate(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
              assert.ok(hit,'收據攔住了 '+await button.innerText());
              await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
            }
            await tapAtCenter(toggle);
            assert.match(await toggle.innerText(),/撥到 OFF/);
            const assign=drawer.locator('details[data-b2-disclosure="assign"]');
            await tapAtCenter(assign.locator(':scope > summary'));
            assert.equal(await assign.evaluate(n=>n.open),true);
            const undo=receipt.locator('[data-history-action="undo"]');
            const target=await undo.boundingBox();
            assert.ok(target.width>=44 && target.height>=44,'收據復原鈕至少 44×44');
          });
        } else {
          await check('1440 盤面與 380px 抽屜並排，總覽與選取共用詳情',async()=>{
            const board=await panel.locator('#panel-board-wrap').boundingBox();
            const side=await drawer.boundingBox();
            assert.ok(board.width>900 && side.width===380 && board.x+board.width<=side.x+1);
            await drawer.locator('[data-select-part="d3"]').click();
            await drawer.locator('[data-branch-lamps="d3"]').waitFor();
            await capture('selected');
            assert.equal((await drawer.boundingBox()).width,380); assert.equal(await snapshot(),before);
            assert.match(await panel.locator('.panel-board-foot').innerText(),/選取.*ON.*OFF.*開關/s);
          });
        }
        await check(width+' 同頁復原另一房的 IC 指派，保留開卡、勾選列與畫面位置',async()=>{
          const data=await page.evaluate(()=>{
            const p=LightingProjectHost.get();
            return {active:p.activeRoomId,bedroom:p.rooms.find(r=>r.name==='臥室').id};
          });
          assert.notEqual(data.active,data.bedroom);
          if(mobile && await head('d3').getAttribute('aria-expanded')!=='true') await act(head('d3'));
          const section=drawer.locator('[data-b2-disclosure="assign"]');
          if(!await section.evaluate(n=>n.open)) await act(section.locator(':scope > summary'));
          const bedroom=section.locator('[data-b2-assign-room="'+data.bedroom+'"]');
          const row=bedroom.locator('xpath=parent::*');
          await act(row); assert.ok(await bedroom.isChecked());
          await act(row); assert.equal(await bedroom.isChecked(),false);
          const y=await row.evaluate(n=>n.getBoundingClientRect().top);
          const oldDocument=await page.evaluateHandle(()=>document.querySelector('#panel-frame').contentDocument);
          try {
            await act(panel.locator('[data-history-action="undo"]'));
            await page.waitForFunction(old=>{
              const doc=document.querySelector('#panel-frame').contentDocument;
              return doc && doc!==old && doc.readyState==='complete' && doc.documentElement.dataset.ready==='interactive';
            },oldDocument);
          } finally { await oldDocument.dispose(); }
          const active=await page.evaluate(()=>LightingProjectHost.get().activeRoomId);
          assert.equal(active,data.bedroom);
          await capture('assign-undo');
          assert.ok(await section.isVisible() && await section.evaluate(n=>n.open),'復原後應保留房間照明卡的可見指派列');
          assert.equal(await section.locator('input:checked').count(),2);
          const restored=await row.evaluate(n=>n.getBoundingClientRect().top);
          assert.ok(restored>=0 && restored<height && Math.abs(restored-y)<30,'勾選列復原前後 y='+y+' / '+restored);
          await act(panel.locator('[data-history-action="redo"]'));
          await page.waitForFunction(id=>LightingProjectHost.get().rooms.find(r=>r.id===id).branchId===null,data.bedroom);
          assert.ok(await section.isVisible() && await section.evaluate(n=>n.open));
          assert.equal(await bedroom.isChecked(),false);
          await act(row); assert.equal(await bedroom.isChecked(),true,'切房後仍可由這張卡重新指派');
        });
        await check(mobile?'760 仍可觸控開關卡':'761 使用右側抽屜，沒有水平頁捲',async()=>{
          const edge=mobile?760:761;
          await page.setViewportSize({width:edge,height});
          await panel.locator(mobile?'body.mobile-panel-list':'body:not(.mobile-panel-list)').waitFor();
          assert.equal(await panel.locator('html').evaluate(n=>n.scrollWidth<=innerWidth),true);
          if(mobile) {
            const id=(await head('d3').getAttribute('aria-expanded'))==='true'?'d2':'d3';
            await head(id).tap();
            assert.equal(await list.locator('[data-device-card="'+id+'"] #panel-drawer:visible').count(),1);
          } else assert.equal((await drawer.boundingBox()).width,380);
        });
      } catch(e) { results.push(false); console.log('FAIL 8.14c',width,'操作流程',e.message); }
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module)run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
