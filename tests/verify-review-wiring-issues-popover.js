const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {seedExisting}=require('./verify-review-room-journey');
const {loadProjectModels}=require('./review-model');
const {contextOptions}=require('./verify-header');
const {reportChecks}=require('./suite-result');
const {activateVisible}=require('./visible-control-input');

function projectFor(models,wrong) {
  const {LightingProject:P,LayoutModel:L}=models;
  let layout=L.setLampCount(L.defaultState(),6);
  layout.wires=[];layout.box.hasLive=true;
  const join=(a,b)=>{layout=L.connect(layout,a,b);};
  join('box:control','ic:red');join('box:neutral','ic:neutral');join('box:neutral','ic:common');
  layout.lamps.forEach((g,i)=>{
    join('ic:'+['white','blue','yellow'][i%3],'lamp:'+g.id+':a');
    join(wrong&&i===4?'box:live':'box:neutral','lamp:'+g.id+':b');
  });
  const p=P.fromLayout(layout);
  return structuredClone(P.toStoredProject(P.assignRoomBranch(p,p.activeRoomId,'d2')));
}
function intersection(a,b) {
  return Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>1 && Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>1;
}
async function inspect(browser,file,models,mobile,junction) {
  const ctx=await browser.newContext(contextOptions(mobile));
  try{
    await seedExisting(ctx,projectFor(models,!junction));
    const page=await ctx.newPage();page.setDefaultTimeout(5500);
    await page.goto(pathToFileURL(file).href+'?view=simulator');
    const frame=page.frameLocator('#simulator-frame'), board=frame.locator('#board');
    const act=el=>mobile?el.tap():el.click();
    await board.locator('[data-edit-lamp="g6"]').waitFor();
    const tidy=frame.locator('#tidy-circuit');
    if(!mobile && (await tidy.getAttribute('aria-pressed')!=='true'))await activateVisible(tidy,false);
    if(junction){
      await act(frame.locator('#add-junction'));
      const receipt=frame.locator('[data-history-notice]').filter({hasText:/新增共接點/});
      await receipt.waitFor();
      await receipt.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const box=await receipt.boundingBox();
      if(mobile) {
        const rail=await frame.locator('.circuit-tool-rail').boundingBox();
        const actions=await frame.locator('.circuit-action-overlay .wire-actions').boundingBox();
        const hits=await frame.locator('.circuit-tool-rail button:visible').evaluateAll(buttons=>buttons.map(b=>{
          const r=b.getBoundingClientRect();
          const top=b.ownerDocument.elementFromPoint(r.left+r.width/2,r.bottom-2);
          return {label:b.textContent,ok:top===b || b.contains(top)};
        }));
        const actionHits=await frame.locator('.circuit-action-overlay .wire-actions button:visible').evaluateAll(buttons=>buttons.map(b=>{
          const r=b.getBoundingClientRect(),hit=b.ownerDocument.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return {label:b.textContent,ok:hit===b || b.contains(hit)};
        }));
        assert.ok(actions.y>=rail.y+rail.height+4 && hits.every(item=>item.ok) && actionHits.every(item=>item.ok),
          '共接點操作列與五個工具皆應可觸控 '+JSON.stringify({rail,actions,hits,actionHits}));
      }
      for(const selector of ['.studio-header','#switch-dock','#lamp-inline-tools','#controller [data-equipment-art="controller"]','.circuit-action-overlay .wire-actions','#wiring-issues']){
        const item=frame.locator(selector).first();
        if(await item.isVisible()){
          const rect=await item.boundingBox();
          if(mobile&&selector.startsWith('#controller')){
            const surface=await frame.locator('.phone-circuit-scroll').boundingBox();
            if(rect.y+rect.height<=surface.y || rect.y>=surface.y+surface.height)continue;
          }
          assert.ok(!intersection(box,rect),'收據蓋到 '+selector+' '+JSON.stringify({box,rect}));
        }
      }
      await act(receipt.locator('[data-history-action=undo]'));
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().layout.junctions.length),0);
      return;
    }
    const opener=frame.locator('#wiring-issues'), dialog=frame.locator('#wiring-issues-dialog');
    await act(opener);await dialog.waitFor();
    const list=dialog.locator('li');
    assert.equal(await list.count(),1);
    assert.match(await list.innerText(),/燈具 5.*|燈具 5/);
    const locate=list.getByRole('button',{name:'定位'}), repair=list.locator('[data-repair-issue="g5"]');
    assert.ok(await repair.isVisible() && await locate.isVisible());
    if(!mobile){
      const panel=await dialog.boundingBox(),button=await opener.boundingBox();
      assert.ok(Math.abs(panel.x+panel.width-button.x-button.width)<=2 && panel.y>=button.y+button.height+4 && panel.y<=button.y+button.height+16,
        '清單應靠在右上需檢查正下方 '+JSON.stringify({panel,button}));
      assert.ok(Math.abs(panel.width-340)<=2 && panel.height<=148,'單筆清單視覺尺寸 '+JSON.stringify(panel));
      assert.equal(await dialog.evaluate(d=>d.matches(':modal')),false,'桌面背景圖要維持可操作');
      for(const card of await board.locator('.lamp-card').all())assert.ok(!intersection(panel,await card.boundingBox()),'問題清單遮住燈卡');
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
      assert.equal(await opener.evaluate(b=>b===b.ownerDocument.activeElement),true);
      await opener.press('Enter');await dialog.waitFor();
      assert.equal(await locate.evaluate(b=>b===b.ownerDocument.activeElement),true);
      await page.keyboard.press('Tab');
      assert.equal(await repair.evaluate(b=>b===b.ownerDocument.activeElement),true,'Tab 由定位到修正');
      await act(board.locator('[data-edit-lamp="g2"]'));
      await dialog.waitFor({state:'hidden'});assert.equal(await frame.locator('#lamp-inline-tools').getAttribute('data-lamp-id'),'g2');
      await act(frame.locator('#lamp-inline-dismiss'));await act(opener);
    }
    await act(locate);await dialog.waitFor({state:'hidden'});
    assert.equal(await frame.locator('#lamp-inline-tools').getAttribute('data-lamp-id'),'g5');
    await act(frame.locator('#lamp-inline-dismiss'));await act(opener);await act(repair);
    await opener.waitFor({state:'hidden'});
    const end=await page.evaluate(()=>LightingProjectHost.get().layout.wires.filter(w=>[w.from,w.to].includes('lamp:g5:b')).map(w=>[w.from,w.to].find(k=>k!=='lamp:g5:b')));
    assert.deepEqual(end,['box:neutral']);
  }finally{await ctx.close();}
}
async function run(file){
  const models=loadProjectModels(file),browser=await chromium.launch(),results=[];
  try{for(const mobile of [false,true])for(const junction of [false,true]){
    const label=(mobile?'手機':'桌面')+(junction?' 共接點收據與真復原':' 問題清單、定位及修復');
    try{await inspect(browser,file,models,mobile,junction);results.push(true);console.log('PASS 8.13p',label);}
    catch(e){results.push(false);console.error('FAIL 8.13p',label,e.message);}
  }}finally{await browser.close();}
  return reportChecks(results);
}
run(resolve(process.argv[2])).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
