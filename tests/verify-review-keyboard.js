const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const {seedHistory,contextOptions}=require('./verify-header');
const {open}=require('./verify-review-number-ui');
const {reportChecks}=require('./suite-result');

// Record what the browser actually focuses. The observer reads DOM state only.
// Every move and activation comes from a real Tab/Shift+Tab/Enter/Space/Escape.
function keyboardMap(scope) {
  const doc=scope.ownerDocument;
  const selector='button,input[type=button],input[type=submit],input[type=reset],a[href],summary,[role=button],[role=tab]';
  function visible(el) {
    if(el.matches(':disabled,[aria-disabled="true"]') || el.closest('[inert],[hidden]'))return false;
    if(!el.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}))return false;
    for(let p=el.parentElement;p;p=p.parentElement) {
      if(p.tagName==='DETAILS' && !p.open && !p.querySelector(':scope>summary')?.contains(el))return false;
    }
    const r=el.getBoundingClientRect();return r.width>0 && r.height>0;
  }
  const all=[...scope.querySelectorAll(selector)].filter(visible);
  const roving=all.filter(el=>el.matches('[role=tab][tabindex="-1"]') &&
    el.closest('[role=tablist]')?.querySelectorAll('[role=tab][tabindex="0"]').length===1);
  const controls=all.filter(el=>!roving.includes(el));
  const name=el=>[el.tagName.toLowerCase(),el.id?'#'+el.id:'',el.getAttribute('aria-label')||el.title||el.textContent.trim().replace(/\s+/g,' ').slice(0,55)].filter(Boolean).join(' ');
  function key(el){
    const tail=[];
    for(let node=el;node;node=node.parentElement){
      if(node.id){tail.unshift('#'+node.id);break;}
      const siblings=node.parentElement?Array.from(node.parentElement.children):[node];
      tail.unshift(node.localName+':'+siblings.indexOf(node));
    }
    return tail.join('/')+' '+name(el);
  }
  return {doc,controls,key,description:controls.map(name),roving:roving.map(name),seen:new Set(),
    index:new Map(controls.map((e,i)=>[e,i])),logical:new Map(controls.map((e,i)=>[key(e),i]))};
}
function sampleFocus(map) {
  const el=map.doc.activeElement;
  if(el&&el!==map.doc.body&&el!==map.doc.documentElement&&map.doc.hasFocus()){
    let index=map.index.get(el);
    // A drawing may replace its SVG on resize. Count its replacement only
    // when an actual Tab landed on the same labelled control at the same path.
    if(index===undefined){
      const replaced=map.logical.get(map.key(el));
      if(replaced!==undefined&&!map.controls[replaced].isConnected)index=replaced;
    }
    if(index!==undefined)map.seen.add(index);
  }
  return map.seen.size;
}
async function run(file,output,onlyView) {
  assert.ok(file,'請指定工作台 HTML');
  const views=['layout','simulator','space','panel'];
  if(onlyView)assert.ok(views.includes(onlyView),'未知的頁面 '+onlyView);
  const browser=await chromium.launch(), checks=[];
  const log={file:path.resolve(file),sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),states:[],journeys:[]};
  if(output)fs.mkdirSync(output,{recursive:true});
  const save=()=>{if(output)fs.writeFileSync(path.join(output,'keyboard.json'),JSON.stringify(log,null,2));};
  try {
    for(const mobile of [true,false]){
      const device=mobile?'mobile':'desktop',ctx=await browser.newContext(contextOptions(mobile));
      await seedHistory(ctx);
      for(const view of onlyView?[onlyView]:views){
        const page=await ctx.newPage(),where=device+'/'+view;
        page.setDefaultTimeout(4500);
        const frame=page.frameLocator('#'+view+'-frame');
        const active=locator=>locator.evaluate(el=>el.ownerDocument.activeElement===el&&el.ownerDocument.hasFocus());
        const shot=async name=>{if(output)await page.screenshot({path:path.join(output,device+'-'+name+'.png'),animations:'disabled'});};
        async function reach(locator) {
          const el=locator.first();await el.waitFor();
          const limit=await el.evaluate(e=>e.ownerDocument.querySelectorAll('a,button,input,select,textarea,summary,[tabindex]').length+16);
          for(let i=0;i<=limit;i++){
            if(await active(el))return el;
            await page.keyboard.press('Tab');
          }
          throw new Error('Tab 無法到達 '+await el.evaluate(e=>e.outerHTML.slice(0,190)));
        }
        async function activate(locator,key='Enter') {
          await reach(locator);await page.keyboard.press(key);
        }
        async function walk(label,scope) {
          const map=await scope.evaluateHandle(keyboardMap),names=await map.evaluate(m=>m.description);
          try{
            assert.ok(names.length,label+' 沒有可驗的按鈕');
            const limit=await map.evaluate(m=>m.doc.querySelectorAll('a,button,input,select,textarea,summary,[tabindex]').length+16);
            let n=await map.evaluate(sampleFocus);
            for(let i=0;i<limit&&n<names.length;i++){await page.keyboard.press('Tab');n=await map.evaluate(sampleFocus);}
            const seen=await map.evaluate(m=>[...m.seen]);
            const missing=names.filter((_,i)=>!seen.includes(i));
            log.states.push({where,label,available:names,roving:await map.evaluate(m=>m.roving),visited:seen.map(i=>names[i]),missing});save();
            assert.deepEqual(missing,[],label+' Tab 遺漏');
          }finally{await map.dispose();}
        }
        async function escape(layer,returnsTo) {
          const surface=await layer.evaluate(e=>e.id||e.getAttribute('aria-labelledby')||e.getAttribute('aria-label')||e.className||e.tagName);
          await page.keyboard.press('Escape');await layer.waitFor({state:'hidden'});
          await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
          const focus=await page.evaluate(()=>{
            const el=document.activeElement?.contentDocument?.activeElement||document.activeElement;
            return el.tagName.toLowerCase()+(el.id?'#'+el.id:'')+' '+(el.getAttribute('aria-label')||el.title||el.textContent.trim().slice(0,30));
          });
          log.states.push({where,closedWithEscape:surface,returnFocus:focus});save();
          if(surface==='materials-dialog'||surface==='space-downlight-dialog')await shot(surface+'-return');
          if(returnsTo){
            const matched=await returnsTo.evaluateAll(els=>els.some(el=>el===el.ownerDocument.activeElement && el.ownerDocument.hasFocus()));
            assert.ok(matched,'Esc 後焦點未回「'+returnsTo+'」；實際 '+focus);
          }
        }
        async function modal(label,opener,layer,returnsTo=opener) {
          await activate(opener);await layer.waitFor();await walk(label,layer);
          const groups=layer.locator('[role=tablist]:visible:has([role=tab][tabindex="-1"])');
          for(const group of await groups.all()){
            const tabs=group.locator('[role=tab]:visible'), count=await tabs.count();
            const selected=group.locator('[role=tab][aria-selected=true]');
            const visited=[];
            for(let i=0;i<count;i++){
              await reach(selected);
              await page.keyboard.press('ArrowRight');
              assert.ok(await active(selected),'方向鍵須移動鍵盤焦點及選取');
              const text=await selected.innerText();visited.push(text);
              if(i<count-1)await walk(label+'／'+text,layer);
            }
            assert.equal(new Set(visited).size,count,label+' 的箭頭鍵必須遍訪所有分頁');
            await page.keyboard.press('Tab');
            assert.equal(await active(selected),false,'Tab 離開分頁列');
            log.states.push({where,label:label+' 分頁方向鍵',visited});save();
          }
          await escape(layer,returnsTo);
        }
        async function disclose(el){
          if(!await el.evaluate(e=>e.open))await activate(el.locator(':scope>summary'));
        }
        async function reveal(el){
          const ancestor=el.locator('xpath=ancestor::details[not(@open)]').first();
          while(await ancestor.count())await disclose(ancestor);
        }
        try{
          await open(page,file);
          if(view!=='layout'){
            const name={simulator:'接線圖',space:'房間建模',panel:'配電盤'}[view];
            await activate(page.frameLocator('#layout-frame').locator('.studio-nav a').filter({hasText:name}));
          }
          await frame.locator('[data-workbench-header]').waitFor();
          await frame.locator({layout:'#plan [data-item="lamp:g1"]',simulator:'#board [data-edit-lamp="g1"]',space:'#space-scene [data-space-lamp="g1"]',panel:mobile?'[data-mobile-device="d3"]':'#panel-board [data-part="d3"]'}[view]).first().waitFor();
          await walk('初始工作區',frame.locator('body'));
          if(view==='layout'){
            const fileMenu=frame.locator('[data-workbench-file]');await disclose(fileMenu);
            await walk('檔案選單',fileMenu);
            await activate(fileMenu.locator(':scope>summary'));
            const rooms=page.locator('dialog[data-room-manager]'),opener=frame.locator('[data-open-rooms]');
            await activate(opener);await rooms.waitFor();await walk('房間管理',rooms);
            const del=rooms.locator('[data-delete-room]').last(),confirmation=page.locator('dialog[data-room-delete-confirm]');
            await activate(del);await confirmation.waitFor();await walk('刪除房間確認',confirmation);
            await escape(confirmation,rooms.locator('[data-delete-room]'));await shot('room-manager');
            await escape(rooms,opener);
            const sheets=frame.locator('[data-open-construction]'),viewer=page.locator('[data-construction-viewer]');await activate(sheets);
            await walk('施工圖首頁',viewer);
            await activate(viewer.locator('[data-go-room]'));const lamp=viewer.locator('[data-c-lamp]').first();
            await walk('施工圖房間',viewer);await activate(lamp,'Space');
            const card=viewer.locator('[data-lamp-card]');await walk('施工燈卡',card);await shot('sheet-lamp');
            await escape(card,lamp);await shot('lamp-focus-restored');await page.keyboard.press('Escape');
            await viewer.locator('[data-go-room]').first().waitFor();await escape(viewer,sheets);
            for(const [key,id] of [['geometry-open','geometry-editor'],['open-materials','materials-dialog'],['site-settings','site-dialog'],
              ['pick-wire-port','component-dialog'],['switch-settings','switch-dialog'],['controller-info','controller-dialog']]){
              const trigger=frame.locator('#'+key); await reveal(trigger);
              const returnTarget=trigger.or(trigger.locator('xpath=ancestor::details[not(@open)]/summary'));
              await modal(key,trigger,frame.locator('#'+id),returnTarget);
            }
          }else if(view==='simulator'){
            for(const [key,id] of [['wiring-tools','circuit-more-dialog'],['organize-wires','wiring-overview-dialog'],['open-comparison','circuit-results-dialog']]){
              const trigger=frame.locator('#'+key);
              await modal(key,trigger,frame.locator('#'+id));
            }
            const diagramLamp=frame.locator('#board [data-edit-lamp="g1"]').first(),drawer=frame.locator('#lamp-inline-tools');
            await activate(diagramLamp,'Space');await drawer.waitFor();await walk('查看燈具',drawer);
            const settings=drawer.locator('#lamp-inline-details');
            await modal('燈具設定',settings,frame.locator('#lamp-dialog'));
            await activate(drawer.locator('#lamp-start-rewire'));await walk('改接草稿',drawer);
            await page.keyboard.press('Escape');await drawer.locator('#lamp-start-rewire').waitFor();
            await escape(drawer,diagramLamp);
          }else if(view==='space'){
            const bulb=frame.locator('#space-scene [data-space-lamp="g1"]').first();
            const downlight=frame.locator('#space-downlight-dialog');
            await activate(bulb,'Space');await downlight.waitFor();await walk('崁燈詳情',downlight);await escape(downlight,bulb);
            const room=frame.locator('#space-room-inspect');
            await activate(room);await frame.locator('#space-edit-outline').waitFor();
            await modal('房間輪廓',frame.locator('#space-edit-outline'),frame.locator('#geometry-editor'));
          }else{
            const deviceButton=frame.locator(mobile?'[data-mobile-device="d3"]':'#panel-board [data-part="d3"]').first();
            await activate(deviceButton,'Space');
            const drawer=frame.locator('#panel-drawer');
            await walk('分路資訊',drawer);
            if(mobile){
              const zoom=frame.locator('#panel-mobile-zoom'), layer=frame.locator('body.mobile-panel-zoom');
              await activate(zoom);await layer.waitFor();await walk('放大盤面',layer);
              await page.keyboard.press('Delete');
              const confirm=frame.locator('#panel-confirm');await confirm.waitFor();await walk('移除分路確認',confirm);await escape(confirm);
              await escape(layer);
            }else{
              const details=frame.locator('#panel-detail-open');await reveal(details);
              await modal('元件放大檢視',details,frame.locator('#panel-detail-dialog'));
            }
          }
          checks.push(true);log.journeys.push({where,pass:true});console.log('PASS 8.16keyboard',where);
        }catch(error){checks.push(false);log.journeys.push({where,error:error.message});console.error('FAIL 8.16keyboard',where,error.message);}
        finally{save();await page.close();}
      }
      await ctx.close();
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={keyboardMap,sampleFocus,run};
if(require.main===module)run(...process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
