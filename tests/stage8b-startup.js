// Click each packed editor's real tab while its controller is still parsing.
const assert = require('node:assert/strict');
const {writeFile} = require('node:fs/promises');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');

async function run(file,output) {
  const url = pathToFileURL(resolve(file));
  const {LightingProject:P,LayoutModel:L} = loadProjectModels(resolve(file));
  const value = P.toStoredProject(P.fromLayout(L.defaultState()));
  const barrier = 'https://workbench-startup.invalid/controller.js';
  const browser = await chromium.launch();
  let passed=0, failed=0;
  try {
    for (const [source,target,touch] of [
      ['layout','space',true], ['panel','space',false], ['simulator','layout',true], ['space','panel',false]
    ]) {
      const page = await browser.newPage({
        viewport:touch ? {width:390,height:844} : {width:1440,height:900}, hasTouch:touch, isMobile:touch
      });
      let release;
      const resumeParser = new Promise(resolve=>{release=resolve;});
      try {
        // Serve a local, test-controlled parser barrier immediately after the
        // real tabs. Release it only after the user's input selected a view.
        await page.route(barrier,async route=>{
          await resumeParser;
          await route.fulfill({contentType:'text/javascript',body:''}).catch(()=>{});
        });
        await page.addInitScript(({source,key,value,barrier})=>{
          if (window !== parent || location.protocol !== 'file:') return;
          localStorage.setItem(key,JSON.stringify(value));
          const proto=HTMLIFrameElement.prototype, srcdoc=Object.getOwnPropertyDescriptor(proto,'srcdoc');
          Object.defineProperty(proto,'srcdoc',{...srcdoc,set(markup) {
            if (this.id===source+'-frame') {
              markup=markup.replace(/<nav\b[^>]*class="[^"]*\bstudio-nav\b[^"]*"[^>]*>[\s\S]*?<\/nav>/i,
                nav=>nav+'<script src="'+barrier+'"></script>');
            }
            srcdoc.set.call(this,markup);
          }});
        },{source,key:P.STORAGE,value,barrier});
        url.searchParams.set('view',source);
        const pending=page.waitForRequest(barrier);
        await Promise.all([pending,page.goto(url.href,{waitUntil:'commit'})]);
        page.setDefaultTimeout(4000);
        const frame = page.locator('#'+source+'-frame:visible').contentFrame();
        const link = frame.locator('.studio-nav a[href="./'+target+'.html"]');
        await link.evaluate(anchor=>{
          window.addEventListener('click',event=>{
            if (anchor.contains(event.target)) parent.__tabInput={
              trusted:event.isTrusted, prevented:event.defaultPrevented,
              loading:document.readyState, editor:document.documentElement.dataset.ready || document.documentElement.dataset.appState || ''
            };
          },{once:true});
        });
        if (touch) await link.tap(); else await link.click();
        await page.locator('#'+target+'-frame:visible').waitFor();
        const event=await page.evaluate(()=>window.__tabInput);
        assert.ok(event.trusted && event.prevented);
        assert.equal(event.loading,'loading');
        assert.ok(['','preview'].includes(event.editor),'操作已進入正常編輯器');
        const sourceURL=page.frame({name:source+'-frame'}).url();
        assert.equal(sourceURL,'about:srcdoc');
        if (output) await writeFile(resolve(output,source+'-navigation.json'),
          JSON.stringify({source,target,input:touch?'touch':'mouse',sourceURL,...event},null,2)+'\n');
        console.log('PASS 8.19-W3 '+(touch?'手機':'桌面')+' '+source+' 初始化時點頁籤會在同一工作台開啟 '+target);
        passed++;
      } catch(error) {
        console.error('FAIL 8.19-W3 '+source+' 初始化頁籤 '+error.message);
        failed++;
      } finally {release();await page.close();}
    }
  } finally {await browser.close();}
  return {passed,failed};
}

module.exports={run};
