const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

function seedMissingReturn() {
  const P = LightingProject, L = LayoutModel;
  let layout = L.setLampCount(L.defaultState(), 1);
  layout.wires = [];
  layout.lamps[0].name = '玄關燈';
  for (const [from,to] of [['box:control','ic:red'],['box:neutral','ic:neutral'],['ic:white','lamp:g1:a']]) {
    layout = L.connect(layout,from,to);
  }
  const project = P.fromLayout(layout);
  LightingProjectHost.replace(P.assignRoomBranch(project,project.activeRoomId,'d2'));
}

async function wiringHistory({page,file,mobile,check,onNotice=async()=>{}}) {
  const use = locator => mobile ? locator.tap() : locator.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await page.evaluate(seedMissingReturn);
  await page.reload();
  const frame = await navigate(page,'simulator',use);
  const history = () => page.evaluate(()=>LightingProjectHost.getHistory());
  const returnWire = () => page.evaluate(()=>LightingProjectHost.get().layout.wires.find(w=>[w.from,w.to].includes('lamp:g1:b')) || null);
  const colour = () => page.evaluate(()=>LightingProjectHost.get().nColor);
  const openMore = async () => {
    await use(frame.locator('#wiring-tools'));
    const dialog = frame.locator('#circuit-more-dialog[open]');
    await dialog.waitFor();
    return dialog;
  };
  const closeMore = dialog => use(dialog.getByRole('button',{name:'關閉',exact:true}));
  const initial = await history();
  const notice = frame.locator('[data-history-notice]');
  let oldButton;
  await check('8.9 接線圖快修提示可當場復原與重做同一條實體導線',async()=>{
    assert.equal(await returnWire(),null);
    await use(frame.locator('#board [data-edit-lamp="g1"]').first());
    await use(frame.locator('#lamp-repair-b'));
    await notice.waitFor();
    const after = await history(), entry = after.entries[after.cursor-1], wire = await returnWire();
    assert.ok(wire);
    assert.equal(after.cursor,initial.cursor+1);
    assert.equal(entry.view,'simulator');
    assert.match(entry.label,/玄關燈.*B.*N/);
    assert.equal(await notice.locator('[data-history-source]').textContent(),'接線圖');
    assert.match(await notice.innerText(),/玄關燈.*B.*N/);
    await onNotice(frame,notice);
    await use(notice.locator('[data-history-action="undo"]'));
    assert.equal(await returnWire(),null);
    await use(notice.locator('[data-history-action="redo"]'));
    assert.deepEqual(await returnWire(),wire);
    oldButton = await notice.locator('[data-history-action="undo"]').elementHandle();
  });
  await check('8.9 過期快修提示不能復原下一筆真實操作',async()=>{
    assert.ok(oldButton);
    const previous = await history();
    const dialog = await openMore();
    await use(dialog.locator('[data-ncolor="black"]'));
    const updated = await history();
    assert.equal(updated.cursor,previous.cursor+1);
    assert.equal(await colour(),'black');
    // Re-deliver the original button's click after a newer edit, as can
    // happen when a queued input event outlives the notification it targeted.
    await oldButton.evaluate(button=>button.click());
    assert.equal(await colour(),'black');
    assert.ok(await returnWire());
    assert.deepEqual(await history(),updated);
    await closeMore(dialog);
    await oldButton.dispose();
  });
  await check('8.9 示範編輯、鍵盤復原與重做只操作示範，返回後保留正式紀錄',async()=>{
    const original = await history(), originalWire = await returnWire();
    const settings = await openMore();
    await use(settings.locator('#sample-wiring'));
    await frame.locator('#demo-notice').waitFor();
    const demo = await openMore();
    await use(demo.locator('[data-ncolor="white"]'));
    assert.equal(await demo.locator('[data-ncolor="white"]').getAttribute('aria-pressed'),'true');
    await closeMore(demo);
    assert.deepEqual(await history(),original);
    assert.equal(await colour(),'black');
    await frame.locator('#undo').focus();
    await page.keyboard.press('Control+z');
    const reverted = await openMore();
    assert.equal(await reverted.locator('[data-ncolor="black"]').getAttribute('aria-pressed'),'true');
    await closeMore(reverted);
    await use(frame.locator('#redo'));
    const reapplied = await openMore();
    assert.equal(await reapplied.locator('[data-ncolor="white"]').getAttribute('aria-pressed'),'true');
    await closeMore(reapplied);
    await use(frame.locator('#demo-undo'));
    await frame.locator('#demo-notice').waitFor({state:'hidden'});
    assert.equal(await colour(),'black');
    assert.deepEqual(await returnWire(),originalWire);
    assert.deepEqual(await history(),original);
  });
  await check('8.9 跨房復原遇到未套用的換段時限或共接點名稱時保留輸入',async()=>{
    const ids=await page.evaluate(()=>{
      const P=LightingProject, L=LayoutModel;
      const first=LightingProjectHost.get().activeRoomId;
      let second, junction;
      LightingProjectHost.update(p=>{
        const next=P.addRoom(p,'工具間');
        second=next.activeRoomId;
        const layout=L.addJunction(next.layout,{x:1.2,y:1.4},'測試接點');
        junction=layout.junctions.at(-1).id;
        return P.switchRoom(P.replaceLayout(next,layout,next.layout),first);
      });
      return {first,second,junction};
    });
    const more=await openMore();
    await use(more.locator('[data-ncolor="white"]'));
    await closeMore(more);
    const previous=await history();
    assert.equal(previous.entries[previous.cursor-1].roomId,ids.first);
    await page.evaluate(room=>LightingProjectHost.update(p=>LightingProject.switchRoom(p,room)),ids.second);
    const junction=frame.locator('#board .port[data-junction="'+ids.junction+'"]');
    await junction.waitFor({state:'attached'});
    const setting=await openMore();
    await use(setting.locator('#switch-settings'));
    const time=frame.locator('#switch-window'), oldTime=await time.inputValue();
    const draft=oldTime==='8'?'9':'8';
    await time.fill(draft);
    await frame.locator('#switch-save').focus();
    await page.keyboard.press('Control+z');
    const alert=frame.locator('#switch-settings-error');
    await alert.waitFor();
    assert.match(await alert.textContent(),/套用模擬設定.*關閉/);
    assert.equal(await time.inputValue(),draft);
    assert.ok(await time.evaluate(input=>input.ownerDocument.activeElement===input));
    assert.deepEqual(await history(),previous);
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),ids.second);
    await use(frame.locator('#switch-settings-close'));
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().switching.windowMs),Number(oldTime)*1000);

    const wiresBefore=await page.evaluate(()=>LightingProjectHost.get().layout.wires);
    if(!mobile) {
      const board=await frame.locator('#board').boundingBox(), pin=await junction.boundingBox();
      if(pin.y<board.y || pin.y+pin.height>board.y+board.height) {
        // At actual size the last junction may lie below the diagram viewport.
        const centerY=board.y+board.height/2;
        await page.mouse.move(board.x+board.width/2,centerY);
        await page.mouse.wheel(0,pin.y+pin.height/2-centerY);
      }
    }
    await use(junction);
    if(mobile) {
      assert.equal(await frame.locator('#touch-wiring-mode').getAttribute('aria-pressed'),'false');
      const more=await openMore();
      await use(more.getByRole('button',{name:'進階',exact:true}));
      assert.match(await more.locator('#circuit-selection-name').innerText(),/測試接點/);
    }
    await use(frame.locator('#open-wire-options'));
    await use(frame.locator('#edit-junction'));
    const name=frame.locator('#junction-name'), newName='工具間迴路接點';
    assert.equal(await name.inputValue(),'測試接點');
    assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.wires),wiresBefore);
    assert.deepEqual(await history(),previous);
    await name.fill(newName);
    await frame.locator('#junction-save').focus();
    await page.keyboard.press('Control+z');
    const detail=frame.locator('#junction-error');
    await detail.waitFor();
    assert.match(await detail.textContent(),/儲存名稱.*關閉/);
    assert.equal(await name.inputValue(),newName);
    assert.ok(await name.evaluate(input=>input.ownerDocument.activeElement===input));
    assert.deepEqual(await history(),previous);
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),ids.second);
    await use(frame.locator('#junction-save'));
    assert.equal(await page.evaluate(id=>LightingProjectHost.get().layout.junctions.find(j=>j.id===id).name,ids.junction),newName);
    if(mobile) await closeMore(frame.locator('#circuit-more-dialog[open]'));
    await use(frame.locator('#undo'));
    assert.deepEqual((await history()).cursor,previous.cursor);
    assert.equal(await page.evaluate(id=>LightingProjectHost.get().layout.junctions.find(j=>j.id===id).name,ids.junction),'測試接點');
    assert.deepEqual(await page.evaluate(()=>LightingProjectHost.get().layout.wires),wiresBefore);
    await use(frame.locator('#undo'));
    await page.waitForFunction(room=>LightingProjectHost.get().activeRoomId===room,ids.first);
    assert.equal(await colour(),'black');
  });
}

async function run(file) {
  const browser=await chromium.launch(),results=[];
  try {
    for(const mobile of [true,false]) {
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try {
        const page=await context.newPage();
        page.setDefaultTimeout(4500);
        await wiringHistory({page,file,mobile,check:async(name,fn)=>{
          try {await fn();console.log('PASS',mobile?'手機':'桌面',name);results.push(true);}
          catch(error) {console.error('FAIL',mobile?'手機':'桌面',name,error.message);results.push(false);}
        }});
      } finally {await context.close();}
    }
  } finally {await browser.close();}
  return reportChecks(results);
}
module.exports={wiringHistory};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
