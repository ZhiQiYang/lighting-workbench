const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate,manager} = require('./verify-review-unassigned');
const {contextOptions} = require('./verify-header');

async function geometry(frame,cardSelector) {
  return frame.locator(cardSelector).evaluate(card=>{
    const rect=node=>{
      const {left,top,right,bottom,width,height}=node.getBoundingClientRect();
      return {left,top,right,bottom,width,height};
    };
    const cardRect=rect(card), canvas=document.querySelector('#plan-viewport'), header=document.querySelector('.studio-header');
    const parts=['[data-item="box:box"] > rect:not([data-component-hit]):not([fill="none"])',
      '[data-item="ic:ic"] [data-equipment-art="controller"]'].map(selector=>{
      const visible=[...canvas.querySelectorAll('#plan '+selector)].map(rect).filter(r=>r.width>0 && r.height>0);
      if(!visible.length)throw Error('沒有可量測的設備 '+selector);
      const bounds=visible.sort((a,b)=>b.width*b.height-a.width*a.height)[0];
      const x=(bounds.left+bounds.right)/2,y=(bounds.top+bounds.bottom)/2;
      return {bounds,centerCovered:card.contains(document.elementFromPoint(x,y)),
        overlap:Math.max(0,Math.min(cardRect.right,bounds.right)-Math.max(cardRect.left,bounds.left))*
          Math.max(0,Math.min(cardRect.bottom,bounds.bottom)-Math.max(cardRect.top,bounds.top))};
    });
    const labels=[...canvas.querySelectorAll('#plan [data-item="ic:ic"] text,#plan [data-item="box:box"] text,#plan [data-port-ref^="ic:"] text,#plan [data-port-ref^="box:"] text')].flatMap(n=>{
      const r=rect(n);
      if(!r.width || !r.height)return [];
      return [{text:n.textContent,overlap:Math.max(0,Math.min(cardRect.right,r.right)-Math.max(cardRect.left,r.left))*
        Math.max(0,Math.min(cardRect.bottom,r.bottom)-Math.max(cardRect.top,r.top))}];
    });
    return {card:cardRect,canvas:rect(canvas),header:rect(header),parts,labels};
  });
}

async function deleted({page,act,mobile,shot,details}) {
  const layout=await navigate(page,'layout',act);
  const chrome=()=>layout.locator('#plan-viewport').evaluate(viewport=>{
    const box=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height];};
    const zoom=document.querySelector('#zoom-in'),z=zoom.getBoundingClientRect();
    return {viewport:box(viewport),zoom:box(zoom),hit:zoom.contains(document.elementFromPoint(z.x+z.width/2,z.y+z.height/2)),pageWidth:document.documentElement.scrollWidth};
  });
  const initial=await chrome(), list=await manager(page,act);
  const rooms=()=>page.evaluate(()=>LightingProject.toStoredProject(LightingProjectHost.get()).rooms);
  const original=await rooms(), bedroom=original.find(r=>r.name==='臥室');
  await act(list.locator('[data-delete-room="'+bedroom.id+'"]'));
  const confirm=page.locator('[data-room-delete-confirm]:visible');
  assert.match(await confirm.innerText(),/4\s*盞/);
  await act(confirm.locator('#room-delete-apply'));
  await list.waitFor({state:'hidden'});
  const receipt=layout.locator('[data-history-notice]:visible');
  await receipt.waitFor();
  await shot('V21-移除房間');
  const result=await geometry(layout,'[data-history-notice]:visible');
  details.placement=result;
  const during=await chrome();details.chrome={initial,during};
  assert.deepEqual(during,initial,'收據出現時圖框、頁寬與縮放控制不得位移');
  assert.ok(during.hit,'縮放按鈕仍可點');
  const text=await receipt.innerText();
  assert.match(text,/臥室/);
  assert.equal((await rooms()).some(r=>r.id===bedroom.id),false);
  await act(receipt.locator('[data-history-action=undo]'));
  await page.waitForFunction(id=>LightingProjectHost.get().rooms.some(r=>r.id===id),bedroom.id);
  assert.deepEqual(await rooms(),original,'復原後每房的設備、線路、分路與固定燈號');
  const expectedTop=mobile?result.canvas.top+8:result.header.bottom+88;
  assert.ok(Math.abs(result.card.top-expectedTop)<=3,'提示頂 '+result.card.top+'，預期 '+expectedTop);
  assert.ok(result.parts.every(p=>p.overlap<1) && result.labels.every(l=>l.overlap<1),'頂部提示壓設備或標籤 '+JSON.stringify(result));
}

async function linked({page,act,mobile,shot,details}) {
  const drawing=await navigate(page,'layout',act);
  await act(drawing.locator('#plan [data-item="lamp:g2"] [data-fixture=lens]'));
  await act(drawing.locator('[data-direct-action=item-details]:visible').first());
  const edit=drawing.locator('#component-dialog[open]');
  await act(edit.locator('[data-remove-lamp-info] > summary'));
  await act(edit.locator('button[data-action=remove-lamp]'));
  await drawing.locator('#plan [data-item="lamp:g2"]').waitFor({state:'detached'});
  const panel=await navigate(page,'panel',act);
  const select=panel.locator(mobile?'[data-mobile-device="d2"]':'#panel-board [data-part="d2"] [data-handle-state]').first();
  await act(select);
  const layout=await navigate(page,'layout',act), notice=layout.locator('#linked-selection:visible');
  await notice.waitFor();
  assert.match(await notice.innerText(),/客廳照明/);
  await act(layout.locator('[data-history-undo]'));
  await layout.locator('#plan [data-item="lamp:g2"]').waitFor();
  await layout.locator('[data-history-action=redo]:visible').waitFor();
  await notice.waitFor();
  await shot('V22-布局定位');
  const result=await geometry(layout,'#linked-selection:visible');
  details.placement=result;
  const replayCard='[data-history-notice]:visible';
  details.replay=await geometry(layout,replayCard);
  if(mobile){
    await act(layout.locator('#zoom-in'));
    await shot('V22-放大定位');
    details.zoom=await geometry(layout,'#linked-selection:visible');
    details.zoomReplay=await geometry(layout,replayCard);
    await act(layout.locator('#fit-view'));
    await shot('V22-全圖定位');
    details.fit=await geometry(layout,'#linked-selection:visible');
    details.fitReplay=await geometry(layout,replayCard);
    details.toolsOverLabels=await layout.locator('#plan').evaluate(plan=>{
      const tools=[...plan.parentElement.querySelectorAll('.canvas-tools button,.canvas-legend summary')].map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height);
      return [...plan.querySelectorAll('[data-item^="lamp:"] text')].filter(el=>{
        const r=el.getBoundingClientRect();
        return tools.some(t=>Math.min(t.right,r.right)>Math.max(t.left,r.left)+1 && Math.min(t.bottom,r.bottom)>Math.max(t.top,r.top)+1);
      }).map(el=>el.textContent);
    });
  }
  await act(notice.locator('[data-linked-locate]'));
  const marked=layout.locator('#plan [data-item^="lamp:"][data-linked-highlight]');
  await marked.first().waitFor();
  assert.equal(await marked.count(),6,'分路對應六盞燈');
  await shot('V22-已定位');
  await act(notice.locator('[data-linked-close]'));
  await notice.waitFor({state:'hidden'});
  assert.equal(await marked.count(),0,'關閉定位後清除原分路標記');
  if(mobile)assert.deepEqual(details.toolsOverLabels,[],'全圖應保住下緣燈名與端點標示');
  for(const state of [result,details.replay,details.zoom,details.zoomReplay,details.fit,details.fitReplay].filter(Boolean)){
    assert.ok(state.parts.every(p=>p.overlap<1 && !p.centerCovered) && state.labels.every(l=>l.overlap<1),'跨頁提示蓋住接線盒/IC或端子名稱 '+JSON.stringify(state));
  }
}

async function numbered({page,act,mobile,shot,details}) {
  const layout=await navigate(page,'layout',act);
  const original=()=>page.evaluate(()=>LightingProjectHost.get().layout.wires.map(w=>[w.id,w.from,w.to]));
  const stored=await original();
  await act(layout.locator('[data-open-construction]'));
  const view=page.locator('[data-construction-viewer]');
  await act(view.locator('[data-go-room]').first());
  await act(view.locator('[data-c-tab=wires]:visible'));
  const rows=view.locator('[data-wire-row]:visible');
  const read=()=>rows.evaluateAll(nodes=>nodes.map(el=>({id:el.dataset.wireRow,n:Number(el.querySelector('.widx').textContent.match(/\d+/)[0])})));
  const ordered=await read();
  const output=rows.nth(3);
  await output.scrollIntoViewIfNeeded();
  await shot('V23-接線表');
  const returns=view.locator('[data-wire-row]:visible:has(.stripe[data-role=neutral])');
  if(await returns.count()>2){
    await returns.nth(2).scrollIntoViewIfNeeded();
    await shot('V23-N線');
  }
  assert.deepEqual(ordered.map(w=>w.id).sort(),stored.map(w=>w[0]).sort());
  await act(output);
  const selected=ordered[3], chip=view.locator('.hl-chip:visible');
  assert.equal(await view.locator('[data-vp]:visible [data-c-wire][opacity="1"]').getAttribute('data-c-wire'),selected.id);
  const summary=await chip.innerText();
  await act(view.locator('[data-vp]:visible [data-c-lamp="g2"]'));
  await act(view.locator('[data-lamp-card] [data-only]'));
  const filtered=await read();
  await shot('V23-只看這盞');
  details.full=ordered;details.filtered=filtered;details.onPlan=summary;
  assert.deepEqual(await original(),stored,'切表、點線與只看單燈不改存檔導線');
  assert.ok(filtered.length>=2 && filtered.length<ordered.length);
  for(const w of filtered) assert.equal(w.n,ordered.findIndex(row=>row.id===w.id)+1,'篩選後沿用該線表號');
  assert.deepEqual(ordered.map(w=>w.n),ordered.map((_,i)=>i+1),'功能群組間連號');
  assert.match(summary,/第\s*4\s*條/,'圖面標示和接線表對應');
}

async function run(file,outputDir,only) {
  const record={sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),checks:[]};
  if(outputDir)fs.mkdirSync(outputDir,{recursive:true});
  const browser=await chromium.launch();
  try {
    for(const mobile of [true,false])for(const [id,check] of Object.entries({V21:deleted,V22:linked,V23:numbered})){
      if(only && id!==only)continue;
      const device=mobile?'mobile':'desktop',ctx=await browser.newContext(contextOptions(mobile));
      const details={id,device};
      try {
        const page=await ctx.newPage(),act=node=>mobile?node.tap():node.click();
        page.setDefaultTimeout(5500);
        await page.goto(pathToFileURL(path.resolve(file)).href,{waitUntil:'domcontentloaded',timeout:30000});
        await act(page.locator('dialog[data-workbench-welcome-dialog] [data-start-project=demo]'));
        const shot=async(name)=>{
          await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
          if(outputDir)await page.screenshot({path:path.join(outputDir,device+'-'+name+'.png')});
        };
        await check({page,act,mobile,shot,details});
        details.ok=true;
        console.log('PASS 8.18-'+id,device);
      } catch(error){details.ok=false;details.error=error.message;console.error('FAIL 8.18-'+id,device,error.message);}
      finally {record.checks.push(details);await ctx.close();}
    }
  }finally{await browser.close();}
  if(outputDir)fs.writeFileSync(path.join(outputDir,'sheet-details.json'),JSON.stringify(record,null,2));
  const passed=record.checks.filter(r=>r.ok).length;
  return {passed,failed:record.checks.length-passed};
}
module.exports={run};
if(require.main===module)run(process.argv[2],process.argv[3],process.argv[4]).then(r=>{console.log(r);process.exitCode=Number(r.failed>0);}).catch(e=>{console.error(e);process.exitCode=1;});
