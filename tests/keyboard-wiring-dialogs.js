const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync,writeFileSync} = require('node:fs');
const {join} = require('node:path');
const {loadProjectModels} = require('./review-model');

function fixture(file) {
  const {LightingProject:P,LayoutModel:L}=loadProjectModels(file);
  let layout=L.setLampCount(L.demoState(),3);
  const missing=layout.wires.find(w=>[w.from,w.to].includes('lamp:g2:b'));
  layout=L.disconnect(layout,missing.id);
  const p=P.fromLayout(layout);
  return P.toStoredProject(P.assignRoomBranch(p,p.activeRoomId,'d2'));
}

async function exercise({page,mobile,verifyDialog,walk,file,output}) {
  const frame=page.frameLocator('#simulator-frame');
  const focusReturns=[];
  const fileHash=()=>createHash('sha256').update(readFileSync(file)).digest('hex');
  const hash=output?fileHash():null;
  const q=selector=>frame.locator(selector).first(),kb=page.keyboard;
  const readFocus=()=>frame.locator('body').evaluate(n=>{
    const a=n.ownerDocument.activeElement;
    return a.tagName+'#'+a.id+' '+(a.getAttribute('aria-label')||a.textContent).trim().slice(0,45);
  });
  const active=control=>control.evaluate(n=>n.ownerDocument.activeElement===n && n.ownerDocument.hasFocus());
  async function reach(control) {
    await control.waitFor({timeout:4000});
    const max=await control.evaluate(n=>n.ownerDocument.querySelectorAll('a,button,summary,input,select,textarea,[tabindex]').length+20);
    for(let i=0;i<=max;i++){
      if(await active(control))return;
      await kb.press('Tab');
    }
    throw Error('Tab 未抵達 '+control+'，焦點在 '+await readFocus());
  }
  async function press(control){await reach(control);await kb.press('Enter');}
  const opened=id=>q('#'+id+'[open]').waitFor({timeout:3500});
  async function esc(id,restore) {
    await verifyDialog(q('#'+id+'[open]'),{name:id,restore});
    if(output)focusReturns.push({dialog:id,focus:await readFocus()});
  }
  const entry=q('#wiring-tools'),more=q('#circuit-more-dialog');
  const house=()=>page.evaluate(()=>LightingProject.toStoredProject(LightingProjectHost.get()));
  const cases=[
    ['問題燈清單',async()=>{
      const hit=q('#wiring-issues');await press(hit);await opened('wiring-issues-dialog');
      assert.match(await q('#wiring-issue-list').innerText(),/燈具 2/);
      await esc('wiring-issues-dialog',hit);
    }],
    ['補接 N 預覽',async()=>{
      const before=await house(),hit=q('#fill-neutral');await press(hit);await opened('neutral-dialog');
      assert.match(await q('#neutral-preview').innerText(),/1 盞燈補接 N.*燈具 2 B 端/);
      assert.match(await q('#neutral-items').innerText(),/已接到 N：燈具 1、燈具 3/);
      await esc('neutral-dialog',hit);assert.deepEqual((await house()).layout.wires,before.layout.wires);
    }],
    ['換段設定',async()=>{
      await press(entry);await press(more.locator('#switch-settings'));
      await esc('switch-dialog',entry);
    }],
    ['拔線影響確認',async()=>{
      const before=await house();
      await press(entry);await press(more.locator('#circuit-extra-tools'));
      await press(more.locator('#clear-wires'));await opened('confirm-dialog');
      assert.match(await q('#confirm-title').innerText(),/拔除燈具接線/);
      await esc('confirm-dialog',entry);assert.deepEqual((await house()).layout.wires,before.layout.wires);
    }],
    ['IC 功能電路',async()=>{
      const ic=q('#board [data-context-controller]');
      await press(ic);await esc('controller-dialog',ic);
    }],
    ['逐燈逐段亮滅原因',async()=>{
      const main=q('#open-comparison');await press(main);
      const cell=q('#circuit-results-dialog [data-result-lamp=g2][data-result-stage="0"]');
      await press(cell);await opened('comparison-result-dialog');
      assert.match(await q('#comparison-result-reason').innerText(),/B|回路|未接|缺/);
      await esc('comparison-result-dialog',cell);
      await esc('circuit-results-dialog',main);
    }],
    ['燈具未儲存離開',async()=>{
      const bulb=q('#board [data-edit-lamp=g1]');await press(bulb);
      const settings=q('#lamp-inline-details');await press(settings);
      const manual=q('#lamp-manual-wiring');
      if(!await manual.evaluate(el=>el.open))await press(manual.locator(':scope > summary'));
      const extra=q('#lamp-extra-settings');
      if(!await extra.evaluate(el=>el.open))await press(extra.locator(':scope > summary'));
      await walk(q('#lamp-dialog'),'燈具設定／手動接線與名稱負載');
      const name=q('#lamp-name');await reach(name);
      const old=await name.inputValue();
      await kb.press('Control+a');await kb.type('unsaved lamp');
      const close=q('#lamp-close');await press(close);
      await esc('lamp-leave-dialog',close);
      assert.equal(await name.inputValue(),'unsaved lamp','Esc 應回到原燈設定保留草稿');
      await press(close);await press(q('#lamp-leave-discard'));
      await q('#lamp-dialog[open]').waitFor({state:'hidden'});
      assert.equal((await house()).layout.lamps[0].name,old);
      if(await q('#lamp-inline-dismiss').isVisible())await press(q('#lamp-inline-dismiss'));
    }],
    ['真實共接點與選終點',async()=>{
      const add=q('#add-junction'),before=(await house()).layout.junctions;
      await press(add);
      const stored=(await house()).layout.junctions;
      assert.equal(stored.length,before.length+1,'鍵盤操作必須實際新增共接點');
      const choose=q('#open-wire-options');await press(choose);
      await esc('wire-dialog',choose);
      await press(choose);
      const edit=q('#edit-junction');await press(edit);await opened('junction-dialog');
      assert.equal(await q('#junction-name').inputValue(),stored.at(-1).name);
      // Junction details replace the wire dialog. Its visible launcher is now back on the board.
      await esc('junction-dialog',choose);
      assert.deepEqual((await house()).layout.junctions,stored);
    }]
  ];
  const failures=[];
  let reset=false;
  for(const [name,test] of cases) {
    // Successful paths cancel changes; a failed path may leave a draft or a dialog in front.
    if(reset)await page.reload({waitUntil:'domcontentloaded',timeout:35000});
    await q('#board [data-edit-lamp=g1]').waitFor({timeout:8000});
    try {
      await test();reset=false;console.log('PASS 8.16d4 接線圖',mobile?'手機':'桌面',name);
    }catch(e) {
      reset=true;failures.push(name+' '+e.message);
      console.error('FAIL 8.16d4 接線圖',mobile?'手機':'桌面',name,e.message);
    }
  }
  if(output) {
    assert.equal(fileHash(),hash,'鍵盤驗收期間工作台位元不得改變');
    writeFileSync(join(output,(mobile?'mobile':'desktop')+'-focus.json'),JSON.stringify({appSha256:hash,focusReturns,failures},null,2));
  }
  assert.deepEqual(failures,[]);
}

module.exports=exercise;
module.exports.exercise=exercise;
module.exports.fixture=fixture;
if(require.main===module) {
  const [file,out,onlyMode]=process.argv.slice(2);
  require('./verify-review-keyboard-dialogs').run(file,out,'simulator',onlyMode)
    .then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
}
