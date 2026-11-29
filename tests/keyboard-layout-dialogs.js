const assert=require('node:assert/strict');
const {fixture}=require('./verify-header');

// Pick a painted, exposed segment. A path's bounding-box center may lie outside the wire.
async function selectWire(page,frame,mobile){
  const plan=frame.locator('#plan');
  await plan.scrollIntoViewIfNeeded();
  const point=await plan.evaluate(svg=>{
    const doc=svg.ownerDocument;
    for(const path of svg.querySelectorAll('path[data-wire]')){
      const length=path.getTotalLength();
      for(let i=1;i<24;i++){
        const p=path.getPointAtLength(length*i/24).matrixTransform(path.getScreenCTM());
        if(doc.elementFromPoint(p.x,p.y)?.closest('[data-wire]')===path)return {x:p.x,y:p.y};
      }
    }
    return null;
  });
  assert.ok(point,'圖面要有可直接點選的線段');
  const bounds=await page.locator('#layout-frame').boundingBox();
  await (mobile?page.touchscreen.tap(bounds.x+point.x,bounds.y+point.y):page.mouse.click(bounds.x+point.x,bounds.y+point.y));
}

module.exports=async function exercise({page,frame,mobile,act,verifyDialog}){
  const q=s=>frame.locator(s).first();
  const snapshot=()=>page.evaluate(()=>({project:LightingProject.toStoredProject(LightingProjectHost.get()),history:LightingProjectHost.getHistory().cursor}));
  const original=await snapshot();
  const files=q('#file-menu'),more=q('#configuration'),count=q('#lamp-count');
  const summary=el=>el.locator(':scope > summary');
  const openMenu=async el=>{if(!await el.evaluate(e=>e.open))await act(summary(el));};
  const closeMenu=async el=>{if(await el.evaluate(e=>e.open))await act(summary(el));};

  async function reduce(){
    await openMenu(more);
    const num=Number(await count.inputValue());
    await count.fill(String(num-1));await count.press('Enter');
    await verifyDialog(q('#lamp-reduction-dialog'),{name:'減少燈具',restore:count});
    assert.equal(Number(await count.inputValue()),num);
    await closeMenu(more);
  }
  async function batch(){
    if(mobile){await openMenu(more);await act(q('#connect-example'));}
    else{await act(q('#plan-lamps'));await act(q('#batch-lamps'));}
    await verifyDialog(q('#batch-dialog'),{name:'批次接線',restore:mobile?summary(more):q('#batch-lamps')});
  }
  async function wireDetails(){
    await selectWire(page,frame,mobile);
    const wire=q('[data-direct-action=wire-details]');
    await act(wire);await verifyDialog(q('#wire-dialog'),{name:'線路設定',restore:wire});
  }
  async function dirty(){
    const editor=q('#geometry-editor');
    await act(q('#geometry-open'));await act(editor.locator('[data-ge-tab=room]'));
    const width=editor.locator('[data-ge-field=width]'),newWidth=Number(await width.inputValue())+1;
    await width.fill(String(newWidth));await act(editor.locator('.ge-close'));
    await openMenu(files);await act(q('#export-json'));
    await verifyDialog(q('#layout-dirty-dialog'),{name:'未套用房間草稿'});
    await editor.waitFor();await act(editor.locator('[data-ge-tab=room]'));
    assert.equal(Number(await width.inputValue()),newWidth,'Esc 要留下編輯中的尺寸');
    await act(editor.locator('[data-ge-action=discard-draft]'));
  }
  async function welcomeAndImport(){
    await openMenu(files);await act(files.locator('[data-workbench-welcome]'));
    const welcome=page.locator('dialog[data-workbench-welcome-dialog]');
    await act(welcome.locator('[data-start-project=blank]'));
    const confirm=welcome.locator('.welcome-confirm');
    await verifyDialog(confirm,{name:'更換專案確認',restore:welcome.locator('[data-start-project=blank]')});
    const picker=page.waitForEvent('filechooser');
    await act(welcome.locator('[data-welcome-import]'));
    await (await picker).setFiles({name:'待確認.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture()))});
    await verifyDialog(page.locator('dialog.project-import-dialog'),{name:'匯入專案預覽',restore:welcome.locator('[data-welcome-import]')});
    await verifyDialog(welcome,{name:'重新選擇專案',restore:summary(files)});
  }
  const errors=[];
  for(const scenario of [reduce,batch,wireDetails,dirty,welcomeAndImport]){
    try{
      if(scenario!==reduce)await page.reload({waitUntil:'domcontentloaded'});
      await q('[data-workbench-header]').waitFor();
      await scenario();
      assert.deepEqual(await snapshot(),original,'Esc 不能提交、刪除或替換專案');
    }catch(e){errors.push(scenario.name+' '+e.message);}
  }
  assert.deepEqual(errors,[]);
};
