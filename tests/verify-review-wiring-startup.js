const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {navigate} = require('./verify-review-unassigned');
const {scrollToLastLamp} = require('./verify-review-wiring-drawer');
const {reportChecks} = require('./suite-result');

const phone = {width:390,height:844};
const deliveryNotice = 'ResizeObserver loop completed with undelivered notifications.';
async function openWiring(page,file) {
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
  await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
  return navigate(page,'simulator',el=>el.tap());
}
async function deferResize(frame) {
  // Change an observed box during delivery. Chromium itself emits the trusted ErrorEvent.
  return frame.evaluate(message=>new Promise((resolve,reject)=>{
    const box=document.createElement('div');
    box.style.cssText='position:fixed;left:-200px;top:0;width:10px;height:10px;pointer-events:none';
    document.body.append(box);
    const observer=new ResizeObserver(()=>{
      if(box.style.width==='10px')box.style.width='20px';
    });
    const onError=event=>{
      if(event.message!==message)return;
      finish();resolve({trusted:event.isTrusted,hasError:event.error!=null});
    };
    function finish(){clearTimeout(timer);removeEventListener('error',onError);observer.disconnect();box.remove();}
    const timer=setTimeout(()=>{finish();reject(Error('瀏覽器未送出延後繪製的 ResizeObserver 通知'));},4000);
    addEventListener('error',onError);observer.observe(box);
  }),deliveryNotice);
}
async function mobileFlow(page,file) {
  const view=await openWiring(page,file), frame=page.frame({name:'simulator-frame'});
  await view.locator('html[data-app-state="ready"] body.wide-workspace').waitFor();
  assert.deepEqual(await deferResize(frame),{trusted:true,hasError:false});
  assert.equal(await frame.evaluate(()=>document.documentElement.dataset.appState),'ready','瀏覽器延後派送尺寸通知時仍可操作');
  const last=await scrollToLastLamp(page,view);
  assert.equal(await last.getAttribute('data-edit-lamp'),'g6');
  await last.locator('.lamp-card').tap({timeout:4000});
  const drawer=view.locator('#lamp-inline-tools[data-lamp-id="g6"]');
  await drawer.waitFor();
  await drawer.locator('#lamp-inline-dismiss').tap();
  const wireCount=await page.evaluate(()=>LightingProjectHost.get().layout.wires.length);
  const terminal=view.locator('#board [data-group="g6"][data-terminal="a"] [data-port-hit]');
  await terminal.scrollIntoViewIfNeeded();
  const bounds=await terminal.boundingBox();
  const client=await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2}]});
    await view.locator('#touch-wiring-mode[aria-pressed="true"]').waitFor({timeout:4000});
    await page.setViewportSize({width:844,height:390});
    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await view.locator('#touch-wiring-mode[aria-pressed="false"]').waitFor({state:'attached',timeout:4000});
    assert.equal(await frame.evaluate(()=>document.documentElement.dataset.appState),'ready','長按接腳後轉橫向仍能操作');
  } finally {await client.detach();}
  await page.setViewportSize(phone);
  await view.locator('body.wide-workspace .phone-circuit-scroll').waitFor();
  assert.equal(await page.evaluate(()=>LightingProjectHost.get().layout.wires.length),wireCount,'旋轉螢幕不應增減接線');
}
async function fatalErrors(page,file) {
  const view=await openWiring(page,file);
  for(const failure of ['error','rejection']){
    await view.locator('html[data-app-state="ready"] #board [data-edit-lamp="g6"]').waitFor();
    // The matching Error text is deliberate: a real exception with this text is still fatal.
    const message=failure==='error'?deliveryNotice:'已啟動後的未處理 Promise 錯誤';
    await view.locator('body').evaluate((_,{failure,message})=>{
      setTimeout(()=>{if(failure==='error')throw new Error(message);Promise.reject(new Error(message));},0);
    },{failure,message});
    await view.locator('html[data-app-state="failed"] #retry-start').waitFor();
    assert.equal(await view.locator('#startup-error').textContent(),message);
    assert.ok(await view.locator('#board [data-edit-lamp="g6"]').count(),'致命錯誤後保留已繪製的接線圖');
    await view.locator('#retry-start').tap();
    await view.locator('html[data-app-state="ready"] body.wide-workspace #board [data-edit-lamp="g6"]').waitFor();
  }
}
(async()=>{
  const browser=await chromium.launch(),results=[];
  try{
    for(const [name,exercise] of [['尺寸通知後點燈、長按接腳與轉向',mobileFlow],['真實例外與未處理拒絕都能顯示診斷並重新載入',fatalErrors]]){
      const ctx=await browser.newContext({viewport:phone,isMobile:true,hasTouch:true});
      try{const page=await ctx.newPage();await exercise(page,process.argv[2]);results.push(true);console.log('PASS 8.12',name);}
      catch(e){results.push(false);console.error('FAIL 8.12',name,e.stack);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  process.exitCode=reportChecks(results);
})().catch(e=>{console.error(e);process.exitCode=1;});
