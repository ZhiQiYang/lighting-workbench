// D4 conditional dialogs reached from an actual saved workbench.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdirSync,readFileSync,writeFileSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {keyboardMap,sampleFocus} = require('./verify-review-keyboard');
const {contextOptions,seedHistory} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

async function run(file,output,onlyView,onlyMode) {
  const results=[], records=[],browser=await chromium.launch();
  if(output)mkdirSync(output,{recursive:true});
  try {
    for(const mobile of [true,false]){
      if(onlyMode && onlyMode!==(mobile?'mobile':'desktop'))continue;
      for(const view of onlyView?[onlyView]:['layout','simulator','space']){
        const test=require('./keyboard-'+({simulator:'wiring'}[view]||view)+'-dialogs');
        const key=(mobile?'mobile':'desktop')+'-'+view,ctx=await browser.newContext(contextOptions(mobile));
        try {
          if(test.fixture)await seedExisting(ctx,structuredClone(test.fixture(file)));
          else await seedHistory(ctx);
          const page=await ctx.newPage(),url=pathToFileURL(resolve(file));
          page.setDefaultTimeout(5500);
          url.searchParams.set('view',view);
          await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:35000});
          const frame=page.frameLocator('#'+view+'-frame');
          await frame.locator('[data-workbench-header]').waitFor();
          const act=el=>mobile?el.tap():el.click();
          const shot=async name=>{if(output)await page.screenshot({path:join(output,key+'-'+name+'.png'),animations:'disabled'});};
          async function walk(scope,name){
            await scope.waitFor();
            const state=await scope.evaluateHandle(keyboardMap);
            try{
              const total=await state.evaluate(m=>m.controls.length);
              assert.ok(total,name+' 沒有可操作按鈕');
              const limit=await scope.evaluate(el=>el.ownerDocument.querySelectorAll('input, textarea, select, button, summary, a, [tabindex]').length+16);
              for(let i=0;i<=limit;i++){
                if(await state.evaluate(sampleFocus)===total)break;
                await page.keyboard.press('Tab');
              }
              const missing=await state.evaluate(m=>m.description.filter((_,i)=>!m.seen.has(i)));
              assert.deepEqual(missing,[],name+' 仍有 Tab 到不了的按鈕');
              const entry={key,name,buttons:await state.evaluate(m=>m.description)};
              records.push(entry);return entry;
            }finally{await state.dispose();}
          }
          async function verifyDialog(scope,{name,restore,beforeEscape}={}){
            name=name||await scope.getAttribute('id')||'對話框';
            const entry=await walk(scope,name),base=name.replace(/[^a-zA-Z0-9\u4e00-\u9fff-]/g,'-');
            await shot(base);
            if(beforeEscape)await beforeEscape();
            await page.keyboard.press('Escape');
            await scope.waitFor({state:'hidden'});
            if(restore){
              const focus=await restore.evaluate(n=>{
                const doc=n.ownerDocument,a=doc.activeElement;
                return {restored:a===n&&doc.hasFocus(),actual:a?.id||a?.getAttribute('aria-label')||a?.localName};
              });
              entry.afterEscape=focus;
              if(name==='重新選擇專案')await shot(base+'-返回');
              assert.ok(focus.restored,name+' 關閉後應回到 '+restore+'，實際焦點 '+focus.actual);
            }
          }
          await (test.exercise||test)({page,frame,mobile,act,verifyDialog,walk,shot,file,output});
          results.push(true);console.log('PASS D4',key,'條件對話框逐鍵操作');
        }catch(e){results.push(false);console.error('FAIL D4',key,e.stack);}
        finally{await ctx.close();}
      }
    }
  }finally{
    await browser.close();
    if(output){
      const sha256=createHash('sha256').update(readFileSync(file)).digest('hex');
      writeFileSync(join(output,'dialog-controls.json'),JSON.stringify({sha256,states:records},null,2));
    }
  }
  return reportChecks(results);
}
if(require.main===module)run(...process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run};
