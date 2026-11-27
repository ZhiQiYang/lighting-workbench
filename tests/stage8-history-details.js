const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {mkdir, mkdtemp, readFile, rm, writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');

async function serve(body) {
  const server = createServer((req, res) => {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    res.end(body());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {url:'http://127.0.0.1:'+server.address().port+'/', close:() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })};
}

async function record(page, output, key) {
  const state = await page.evaluate(() => {
    const root = document.querySelector('[data-construction-viewer]:not([hidden])');
    return {url:location.href, length:history.length, entry:history.state,
      view:root?.dataset.view || null, title:root?.querySelector('h1')?.textContent || null,
      lamp:root?.querySelector('[data-lamp-card] h2')?.textContent || null,
      toast:root?.querySelector('[role=status]')?.textContent || null,
      workbench:document.querySelector('iframe:not([hidden])')?.id || null,
      outside:!!document.querySelector('h1[data-project-index]')};
  });
  if (output) {
    await writeFile(join(output,key+'.json'),JSON.stringify(state,null,2));
    await page.screenshot({path:join(output,key+'.png')});
  }
  return state;
}

async function openWorkbench(page, previous, act) {
  await page.goto(previous);
  await act(page.getByRole('link',{name:'開啟照明工作台'}));
  const welcome = page.locator('[data-workbench-welcome-dialog][open]');
  await act(welcome.locator('[data-start-project=demo]'));
  await welcome.waitFor({state:'hidden'});
  return navigate(page,'simulator',act);
}

async function downloadDrawing(page, frame, act, file) {
  const menu=frame.locator('[data-workbench-file]');
  await act(menu.locator(':scope > summary'));
  const [download] = await Promise.all([page.waitForEvent('download'),act(menu.locator('[data-download-construction]'))]);
  assert.match(download.suggestedFilename(),/施工圖.*\.html$/);
  await download.saveAs(file);
}

// Press the browser's actual Back command. Its first traversal can schedule a
// second native traversal across origins, so wait for that destination to paint.
async function leavePage(page, previous, capture) {
  await page.goBack();
  const arrived = await page.waitForURL(previous,{timeout:3500,waitUntil:'domcontentloaded'}).then(()=>true,()=>false);
  const state = await capture();
  assert.ok(arrived && state.outside,'返回應抵達原先的外部清單，實際為 '+JSON.stringify(state));
}

async function installer(page,frame,act,previous,file,shot) {
  await downloadDrawing(page,frame,act,file);
  const url=pathToFileURL(file).href;
  await page.goto(previous);
  await page.goto(url);
  const viewer=page.locator('[data-construction-viewer]:visible');
  await viewer.locator('[data-go-room]').first().waitFor();
  const start = await page.evaluate(()=>history.length);
  await page.reload();
  await viewer.locator('[data-go-room]').first().waitFor();
  const refreshed=await shot('standalone-reload');
  assert.equal(await viewer.locator('[data-back],iframe,[data-open-construction]').count(),0,'師傅檔須唯讀');
  await page.goBack();
  const warning=await shot('standalone-warning');
  await leavePage(page,previous,()=>shot('standalone-back2'));
  assert.equal(refreshed.length,start,'重新整理不應重建入口');
  assert.equal(warning.view,'home');
  assert.match(warning.toast,/再按一次/);

  await page.goto(url);
  // Choosing another drawing after an exit warning must rearm the first Back.
  await page.goBack();
  await viewer.getByRole('status').waitFor();
  await act(viewer.locator('[data-go-branch]').first());
  const lamp=viewer.locator('[data-vp] [data-c-lamp]').first();
  await act(lamp);
  const before=await shot('standalone-deep');
  const card=viewer.locator('[data-lamp-card]');
  await card.waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  const after=await shot('standalone-deep-reload');
  assert.equal(after.view,'branch');
  assert.ok(before.lamp && before.lamp===after.lamp,JSON.stringify(after));
  assert.equal(before.length,after.length);
  await page.goBack(); await card.waitFor({state:'hidden'});
  assert.equal(await viewer.getAttribute('data-view'),'branch');
  await page.goBack();await viewer.locator('[data-go-room]').first().waitFor();
  await page.goBack();await viewer.getByRole('status').waitFor();
  await leavePage(page,previous,()=>shot('standalone-deep-exit'));

  // A file opened directly in a new tab can have no previous document.
  // If the browser keeps that tab open, its last local entry stays readable.
  const fresh=await page.context().newPage();
  try{
    fresh.setDefaultTimeout(5500);
    await fresh.goto(url);
    await fresh.reload();
    const cdp=await fresh.context().newCDPSession(fresh);
    let predecessor;
    try{
      const {entries,currentIndex}=await cdp.send('Page.getNavigationHistory');
      predecessor=entries[currentIndex-2]?.url;
    }finally{await cdp.detach();}
    await fresh.goBack();
    const first=fresh.locator('[data-construction-viewer]:visible');
    await first.getByRole('status').waitFor();
    await fresh.goBack();
    if(predecessor){
      // Some browsers create a real about:blank entry for a new tab.
      await fresh.waitForURL(predecessor,{waitUntil:'domcontentloaded'});
    }else{
      assert.equal(fresh.url(),url);
      const room=first.locator('[data-go-room]').first();
      await act(room);
      await fresh.goBack();
      await room.waitFor();
      assert.equal(await first.getByRole('status').count(),0,'看過房間後，第一次返回應回到可操作的首頁');
      await fresh.goBack();
      await first.getByRole('status').waitFor();
    }
  }finally{await fresh.close();}
}

async function workbench(page,frame,act,previous,shot) {
  await act(frame.locator('[data-open-construction]'));
  const viewer=page.locator('[data-construction-viewer]:visible');
  await act(viewer.locator('[data-go-room]').first());
  await act(viewer.locator('[data-vp] [data-c-lamp]').nth(1));
  await viewer.locator('[data-lamp-card]').waitFor();
  const entered=await shot('workbench-lamp');
  await page.reload({waitUntil:'domcontentloaded'});
  const refreshed=await shot('workbench-reload');
  const steps=[];
  for(const name of ['room','home','source']){
    await page.goBack();
    steps.push(await shot('workbench-back-'+name));
  }
  await leavePage(page,previous,()=>shot('workbench-exit'));
  assert.ok(entered.lamp && refreshed.lamp===entered.lamp,JSON.stringify(refreshed));
  assert.equal(refreshed.length,entered.length,'重新整理不能加歷程');
  assert.deepEqual(steps.map(s=>[s.view,!!s.lamp]),[['room',false],['home',false],[null,false]]);
  assert.equal(steps[2].workbench,'simulator-frame','返回要回原本的工作頁');
  // Forward entries are still usable after leaving the application.
  for(let i=0;i<4;i++)await page.goForward();
  await viewer.locator('[data-lamp-card]').waitFor();
  const forward=await shot('workbench-forward');
  assert.equal(forward.lamp,entered.lamp);
}

async function run(file, outputDir) {
  if(outputDir)await mkdir(outputDir,{recursive:true});
  const tmp=await mkdtemp(join(tmpdir(),'lighting-drawing-history-'));
  const bytes=await readFile(file);
  const app=await serve(()=>bytes);
  const previous=await serve(()=>'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>工程檔案</title><main><h1 data-project-index>工程檔案清單</h1><p>已返回發出照明圖面的專案清單。</p><a href="'+app.url+'">開啟照明工作台</a></main></html>');
  let passed=0,failed=0,browser;
  try{
    browser=await chromium.launch();
    for(const mobile of [true,false])for(const id of ['V14','V24']){
      const mode=mobile?'mobile':'desktop', ctx=await browser.newContext(contextOptions(mobile));
      try{
        const page=await ctx.newPage();
        page.setDefaultTimeout(5500);
        const act=control=>mobile?control.tap():control.click();
        const shot=name=>record(page,outputDir,[mode,id,name].join('-'));
        const frame=await openWorkbench(page,previous.url,act);
        if(id==='V14')await installer(page,frame,act,previous.url,join(tmp,mode+'-施工圖.html'),shot);
        else await workbench(page,frame,act,previous.url,shot);
        passed++;console.log('PASS 8.18-'+id,mode,'重新整理、逐層返回外部前頁');
      }catch(error){failed++;console.error('FAIL 8.18-'+id,mode,error.stack);}
      finally{await ctx.close();}
    }
  }finally{
    await browser?.close();
    await Promise.all([previous.close(),app.close(),rm(tmp,{recursive:true,force:true})]);
  }
  return {passed,failed};
}
module.exports={run};
