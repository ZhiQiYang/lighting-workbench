const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {contextOptions}=require('./verify-header');
const {seedLegacyWorkbench}=require('./existing-workbench');
const {navigate}=require('./verify-review-unassigned');
const {reportChecks}=require('./suite-result');

async function run(file){
  const browser=await chromium.launch(),checks=[];
  const url=pathToFileURL(resolve(file)).href;
  try {
    for(const mobile of [true,false]){
      const act=node=>mobile?node.tap():node.click();
      async function scenario(name,fn){
        const ctx=await browser.newContext(contextOptions(mobile));
        try{
          const page=await ctx.newPage();
          page.setDefaultTimeout(4500);
          await seedLegacyWorkbench(page);
          await page.goto('data:text/html,<title>previous</title>');
          await page.goto(url);
          await page.frameLocator('#layout-frame').locator('#plan').waitFor();
          await page.evaluate(()=>LightingProjectHost.replace(LightingProject.createDemoProject()));
          await fn(page);
          checks.push(true);console.log('PASS 8.15n',mobile?'手機':'桌面',name);
        }catch(e){checks.push(false);console.error('FAIL 8.15n',mobile?'手機':'桌面',name,e.message);}
        finally{await ctx.close();}
      }
      await scenario('四頁同一個施工圖鍵與一致的完整檔案選單',async page=>{
        const positions=[],menus=[];
        for(const view of ['layout','space','panel','simulator']){
          const frame=await navigate(page,view,act);
          const button=frame.locator('[data-workbench-header] [data-open-construction]');
          const r=await button.boundingBox();assert.ok(r.width>=44 && r.height>=44,JSON.stringify(r));
          positions.push(r.x);
          const menu=frame.locator('details[data-workbench-file]');
          await act(menu.locator(':scope > summary'));
          const labels=await menu.locator('button:visible > span:first-child').allTextContents();
          menus.push(labels);
          await page.keyboard.press('Escape');
          await menu.locator('.wb-file-items').waitFor({state:'hidden'});
        }
        assert.ok(Math.max(...positions)-Math.min(...positions)<=4,positions.join(' / '));
        for(const labels of menus){
          assert.deepEqual(labels.slice(0,5),['施工圖（手機檢視）','下載給師傅的施工圖檔','下載整個工作台','匯出專案資料','匯入專案資料…']);
          assert.deepEqual(labels,menus[0]);
        }
      });
      await scenario('四頁入口各自返回原頁；檔案選單進入後逐層返回燈、房、工作台',async page=>{
        const viewer=page.locator('[data-construction-viewer]:visible');
        const project=await page.evaluate(()=>{
          LightingProjectHost.edit({view:'rooms',label:'更新房名'},p=>LightingProject.renameRoom(p,p.activeRoomId,'施工現場'));
          return {cursor:LightingProjectHost.getHistory().cursor,revision:LightingProjectHost.get().revision};
        });
        assert.ok(project.cursor>0,'需有可復原的工作台變更');
        for(const view of ['layout','panel','space','simulator']){
          const frame=await navigate(page,view,act);
          if(view==='simulator'){
            const menu=frame.locator('[data-workbench-file]');
            await act(menu.locator(':scope > summary'));
            await act(menu.locator('[data-file-construction]'));
          }else await act(frame.locator('[data-open-construction]'));
          await viewer.locator('[data-go-room]').first().waitFor();
          assert.equal(await viewer.getAttribute('data-view'),'home');
          if(view==='simulator'){
            await page.keyboard.press('Control+z');
            assert.deepEqual(await page.evaluate(()=>({cursor:LightingProjectHost.getHistory().cursor,revision:LightingProjectHost.get().revision})),project);
            await act(viewer.locator('[data-go-room]').first());
            await act(viewer.locator('[data-c-lamp]').nth(1));
            await viewer.locator('[data-lamp-card]').waitFor();
            await page.goBack();await viewer.locator('[data-lamp-card]').waitFor({state:'hidden'});
            assert.equal(await viewer.getAttribute('data-view'),'room');
            await page.goBack();await viewer.locator('[data-go-room]').first().waitFor();
          }
          await page.goBack();await viewer.waitFor({state:'hidden'});
          assert.equal(page.url(),url);
          assert.equal(await page.locator('iframe:visible').getAttribute('id'),view+'-frame');
          assert.equal(await frame.locator('[data-workbench-file]').evaluate(n=>n.open),false);
          assert.ok(await frame.locator(view==='simulator'?'[data-workbench-file] > summary':'[data-open-construction]').evaluate(n=>n===document.activeElement));
        }
      });
      await scenario('房間管理的刪除確認、房間清單依序返回，房間與燈保留',async page=>{
        const frame=await navigate(page,'simulator',act);
        const rooms=page.locator('dialog[data-room-manager]');
        const before=await page.evaluate(()=>JSON.stringify(LightingProjectHost.get()));
        await act(frame.locator('[data-open-rooms]'));
        await act(rooms.locator('[data-delete-room]').last());
        const confirm=page.locator('dialog[data-room-delete-confirm]');
        await confirm.waitFor();
        await page.goBack();
        assert.equal(page.url(),url,'第一次返回應只取消刪房');
        await confirm.waitFor({state:'hidden'});assert.ok(await rooms.isVisible());
        await page.goBack();await rooms.waitFor({state:'hidden'});
        assert.equal(page.url(),url);assert.equal(await page.evaluate(()=>JSON.stringify(LightingProjectHost.get())),before);
        assert.equal(await page.locator('iframe:visible').getAttribute('id'),'simulator-frame');
        await act(frame.locator('[data-open-rooms]'));
        await act(rooms.getByRole('button',{name:'關閉',exact:true}));
        await page.waitForFunction(()=>!history.state?.workbenchLayer);
        await page.goBack();
        assert.match(page.url(),/^data:/,'手動關閉後不留下空的返回步驟');
      });
      await scenario('燈具抽屜上方的檔案選單先關閉，再關燈具詳情',async page=>{
        const frame=await navigate(page,'simulator',act);
        await act(frame.locator('#board [data-edit-lamp="g1"]').first());
        const drawer=frame.locator('#lamp-inline-tools'),menu=frame.locator('[data-workbench-file]');
        await drawer.waitFor();await act(menu.locator(':scope > summary'));
        await menu.locator('.wb-file-items').waitFor();
        await page.goBack();assert.equal(page.url(),url);
        await menu.locator('.wb-file-items').waitFor({state:'hidden'});assert.ok(await drawer.isVisible());
        await page.goBack();assert.equal(page.url(),url);await drawer.waitFor({state:'hidden'});
      });
      await scenario('布局、房間建模、配電盤詳情可以用瀏覽器返回關閉',async page=>{
        for(const [view,selector,drawer] of [
          ['layout','#plan [data-item="lamp:g1"] [data-fixture="trim"]','#layout-drawer'],
          ['space','#space-room-inspect','#space-inspector'],
          ['panel',mobile?'[data-mobile-device="d2"]':'#panel-board [data-part="d2"]','#panel-drawer']
        ]){
          const frame=await navigate(page,view,act),pick=frame.locator(selector).first();
          if(view==='panel' && mobile && await pick.getAttribute('aria-expanded')==='true'){
            // The previous page may already have located this branch. Exercise
            // a fresh open so the history entry really belongs to this gesture.
            await act(pick);await frame.locator(drawer).waitFor({state:'hidden'});
          }
          if(view==='panel' && !mobile){await pick.focus();await pick.press('Enter');}else await act(pick);
          const detail=frame.locator(drawer);await detail.waitFor();
          await page.goBack();assert.equal(page.url(),url,view);await detail.waitFor({state:'hidden'});
        }
        if(mobile){
          const panel=page.frameLocator('#panel-frame');
          await act(panel.locator('#panel-mobile-zoom'));await panel.locator('#panel-mobile-done').waitFor();
          await page.goBack();assert.equal(page.url(),url);await panel.locator('#panel-mobile-done').waitFor({state:'hidden'});
        }
      });
      await scenario('從配電盤開卡切回布局，收起浮層後重新整理仍在布局',async page=>{
        const panel=await navigate(page,'panel',act);
        if(mobile)await act(panel.locator('[data-mobile-device="d3"]'));
        else{const part=panel.locator('#panel-board [data-part="d3"]').first();await part.focus();await part.press('Enter');}
        await panel.locator('#panel-drawer').waitFor();
        const layout=await navigate(page,'layout',act),detail=layout.locator('#layout-drawer');
        if(!await detail.isVisible())await act(layout.locator('#plan [data-item="lamp:g1"] [data-fixture="trim"]').first());
        await detail.waitFor();
        await act(layout.locator('#layout-drawer-close'));
        await detail.waitFor({state:'hidden'});
        const file=layout.locator('[data-workbench-file]');
        await act(file.locator(':scope > summary'));await file.locator('.wb-file-items').waitFor();
        await page.keyboard.press('Escape');await file.locator('.wb-file-items').waitFor({state:'hidden'});
        await page.waitForFunction(()=>!history.state?.workbenchLayer?.length);
        const remembered=await page.evaluate(()=>history.state?.lightingView);
        await page.reload();
        await page.locator('iframe:visible').contentFrame().locator('[data-workbench-header]').waitFor();
        assert.equal(await page.locator('iframe:visible').getAttribute('id'),'layout-frame','重新整理前儲存分頁為 '+remembered);
        assert.equal(remembered,'layout');
      });
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
