// Real two-room, independently fed branches, including duplicate equipment names.
const assert = require('node:assert/strict');
const {resolve,join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {createFixture} = require('./verify-review-rcd-ui');
const {navigate,overview} = require('./verify-review-unassigned');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

async function run(file,out) {
  const {LightingProject:P,PanelModel:M,LayoutModel:L} = loadProjectModels(file);
  const {project,downstream,bypass,rcd} = createFixture(file,{neutral:'unwired'});
  const oldFeed=project.panel.wires.find(w=>[w.from,w.to].includes('d2:in') && [w.from,w.to].includes('d1:out'));
  assert.ok(oldFeed);
  project.panel=M.connect(M.disconnect(project.panel,oldFeed.id),'supply:L','d2:in');
  project.panel=M.rename(M.rename(project.panel,'d2','照明'),'d3','照明');
  const browser=await chromium.launch(),checks=[];
  if(out) mkdirSync(out,{recursive:true});
  try {
    for(const mobile of [false,true]) {
      const size=mobile?'mobile':'desktop',act=node=>mobile?node.tap():node.click();
      async function scenario(label,input,verify) {
        const context=await browser.newContext(contextOptions(mobile));
        try {
          await seedExisting(context,structuredClone(P.toStoredProject(input)));
          const page=await context.newPage(),errors=[];
          page.on('pageerror',e=>errors.push(e.message));
          page.setDefaultTimeout(4500);
          const url=pathToFileURL(resolve(file));url.searchParams.set('view','panel');
          await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:35000});
          const frame=await navigate(page,'panel',act);
          const detail=frame.locator('#panel-inspector');
          async function choose(id) {
            const list=await overview(page,act);
            const card=list.locator((mobile?'[data-mobile-device="':'[data-select-part="')+id+'"]').first();
            if(!mobile || await card.getAttribute('aria-expanded')!=='true') await act(card);
            await detail.locator('#panel-toggle-selected').waitFor();
          }
          async function shot(name) {
            if(out) await page.screenshot({path:join(out,size+'-'+name+'.png'),animations:'disabled'});
          }
          await verify({page,frame,detail,choose,shot});
          assert.deepEqual(errors,[]);
          console.log('PASS 8.14b',size,label);checks.push(true);
        }catch(e) {console.error('FAIL 8.14b',size,label,'→',e.message);checks.push(false);}
        finally{await context.close();}
      }
      const toggle=d=>act(d.locator('#panel-toggle-selected'));
      const lamps=page=>page.evaluate(()=>{const p=LightingProjectHost.get(); return p.rooms.map(r=>
        LightingProject.evaluateLayout(LightingProject.switchRoom(p,r.id)).lamps.filter(l=>l.isOn===true).length);});
      await scenario('總開關下游依實際接線，另一間同名分路獨立供電', project,async({page,frame,detail,choose,shot})=>{
        await choose('d1'); await shot('main-on');
        const body=await detail.innerText();
        assert.match(body,/下游分路/);assert.match(body,/臥室/);assert.doesNotMatch(body,/客廳/);
        assert.match(body,/2\s*盞/);
        assert.equal((await detail.locator('#panel-toggle-selected').innerText()).trim(),'撥到 OFF');
        await toggle(detail);
        assert.deepEqual(await lamps(page),[0,2]);
        await shot('main-off');
        assert.match(await frame.locator('[data-history-notice]:visible').innerText(),/2\s*盞/);
        await act(frame.locator('[data-history-action="undo"]:visible'));
        assert.deepEqual(await lamps(page),[2,2]);
      });
      await scenario('主開關操作狀態可讀，更多內能開啟名稱、端子、位置及移除確認', project,async({frame,detail,choose,shot})=>{
        await choose('d1');
        const status=detail.locator('[data-b2-status]');
        const style=await status.evaluate(n=>[parseFloat(getComputedStyle(n).fontSize),getComputedStyle(n).fontWeight,
          parseFloat(getComputedStyle(n,'::before').width)]);
        assert.deepEqual(style,[18,'700',12]);
        const more=detail.locator('[data-b2-disclosure="more"]');
        assert.equal(await more.evaluate(n=>n.open),!mobile);
        if(mobile) await act(more.locator(':scope > summary'));
        for(const [action,field] of [['rename','#panel-name'],['ports','[data-pick-port="d1:out"]'],['position','#panel-x']]){
          const choice=more.locator('[data-b2-disclosure="'+action+'"]');
          assert.equal(await choice.count(),1,'更多應可選擇 '+action);
          assert.equal(await more.locator(field).isVisible(),false);
          await act(choice.locator(':scope > summary'));
          assert.equal(await more.locator(field).isVisible(),true);
          await act(choice.locator(':scope > summary'));
        }
        await act(more.locator('#panel-delete'));
        const dialog=frame.locator('#panel-confirm[open]');
        assert.match(await dialog.innerText(),/臥室/);assert.doesNotMatch(await dialog.innerText(),/客廳/);
        await shot('remove-main');await act(dialog.locator('#panel-confirm-cancel'));
      });
      await scenario('關分路後三視圖燈熄、接線圖亮燈摘要說明分路關閉',project,async({page,detail,choose,shot})=>{
        await choose('d3');await toggle(detail);
        assert.deepEqual(await lamps(page),[0,2]);
        for(const view of ['layout','space','simulator']) {
          const frame=await navigate(page,view,act);
          if(view==='layout') assert.equal(await frame.locator('#plan [data-item^="lamp:"] [data-lamp-light="halo"]').count(),0);
          if(view==='space') assert.equal(await frame.locator('#space-scene [data-space-lamp][data-lamp-state="on"]').count(),0);
          if(view==='simulator') {
            assert.equal(await frame.locator('#board [data-edit-lamp].lit').count(),0);
            await shot('simulator-branch-off');
            assert.match(await frame.locator('#switch-dock').innerText(),/分路已關閉/);
          }
        }
      });
      const backfed={...project,panel:M.connect(project.panel,'supply:L','d3:out')};
      await scenario('出線被旁路供電時，動作預告及收據不誤報兩盞將熄',backfed,async({page,frame,detail,choose,shot})=>{
        await choose('d3');const before=await detail.locator('.b2-switch p').innerText();
        await toggle(detail);await shot('branch-bypass');
        assert.deepEqual(await lamps(page),[2,2]);
        assert.match(await detail.locator('[data-b2-status]').innerText(),/出線仍帶電/);
        assert.match(before,/旁路|仍(然)?帶電|另有供電/);
        assert.doesNotMatch(await frame.locator('[data-history-notice]:visible').innerText(),/2\s*盞.*不亮/);
      });
      let zero=P.addRoom(project);
      const idle=zero.activeRoomId;
      zero=P.assignRoomBranch(zero,idle,'d3');
      await scenario('拆分路需列出接在它上面的零燈 IC，保留其他房及復原',zero,async({page,frame,detail,choose,shot})=>{
        await choose('d3');
        const more=detail.locator('[data-b2-disclosure="more"]');
        if(!await more.evaluate(n=>n.open)) await act(more.locator('summary').first());
        await act(detail.locator('#panel-delete'));
        const dialog=frame.locator('#panel-confirm[open]');await shot('remove-idle');
        assert.match(await dialog.locator('[data-affected-room="'+idle+'"]').innerText({timeout:1200}),/0\s*盞/);
        assert.match(await dialog.innerText(),/2\s*顆\s*IC/);
        assert.equal(await dialog.locator('[data-unaffected-room="'+bypass+'"]').count(),1);
        await act(dialog.locator('#panel-confirm-apply'));
        const owners=()=>page.evaluate(()=>Object.fromEntries(LightingProjectHost.get().rooms.map(r=>[r.id,r.branchId])));
        assert.deepEqual(await owners(),{[downstream]:null,[bypass]:'d2',[idle]:null});
        await act(frame.locator('#panel-undo'));assert.equal((await owners())[idle],'d3');
        assert.equal((await owners())[downstream],'d3');
      });
      const tripped=createFixture(file,{neutral:'bypassed'});
      const detached=P.assignRoomBranch(project,bypass,null);
      await scenario('同名分路在整顆 IC 的指派選單及歸屬可辨識',detached,async({page,frame,detail,choose,shot})=>{
        const list=await overview(page,act),card=list.locator('[data-unassigned-room="'+bypass+'"]:visible');
        await act(card.locator('summary'));
        const field=card.locator('select[name="branch"]');
        const choices=await field.locator('option').evaluateAll(options=>Object.fromEntries(
          options.filter(option=>option.value).map(option=>[option.value,option.textContent])));
        assert.notEqual(choices.d2,choices.d3,'兩條同名分路的選項需能區分');
        await field.selectOption({label:choices.d2});await act(card.locator('button[type=submit]'));
        assert.equal(await page.evaluate(id=>LightingProjectHost.get().rooms.find(r=>r.id===id).branchId,bypass),'d2');
        assert.ok((await frame.locator('[data-history-notice]:visible').innerText()).includes(choices.d2),'收據應辨明實際目的分路');
        await choose('d3');
        const assign=detail.locator('[data-b2-disclosure="assign"]'),summary=assign.locator(':scope > summary');
        assert.match(await summary.innerText(),/調整指派.*2\s*顆\s*IC/);
        await act(summary);
        const row=assign.locator('label:has([data-b2-assign-room="'+bypass+'"])');
        assert.ok((await row.innerText()).includes(choices.d2));
        await shot('same-name-assignment');
        const bounds=await row.boundingBox(),box=await row.locator('input').boundingBox();
        assert.ok(bounds.height>=48,'整顆 IC 的勾選列至少 48px');
        assert.deepEqual([box.width,box.height],[22,22],'核取方塊視覺尺寸');
        assert.equal((await summary.innerText()).trim(),'收起指派清單');
        await act(row.locator('span'));
        assert.equal(await page.evaluate(id=>LightingProjectHost.get().rooms.find(r=>r.id===id).branchId,bypass),'d3');
        await act(summary);assert.match(await summary.innerText(),/調整指派.*2\s*顆\s*IC/);
      });
      await scenario('漏電復歸到 OFF 與無關燈況',tripped.project,async({page,detail,choose,shot})=>{
        await choose(tripped.rcd);
        assert.match(await detail.locator('#panel-toggle-selected').innerText(),/復歸至 OFF/);
        await toggle(detail);await shot('rcd-reset');
        assert.match(await detail.locator('#panel-toggle-selected').innerText(),/撥到 ON/);
        assert.deepEqual(await lamps(page),[0,2]);
      });
      await scenario('未接線漏電斷路器移除仍可取消、確認、復原',project,async({page,frame,detail,choose,shot})=>{
        await choose(rcd);
        const more=detail.locator('[data-b2-disclosure="more"]');
        if(!await more.evaluate(n=>n.open)) await act(more.locator('summary').first());
        const remove=detail.locator('#panel-delete'),dialog=frame.locator('#panel-confirm[open]');
        const exists=()=>page.evaluate(id=>LightingProjectHost.get().panel.devices.some(d=>d.id===id),rcd);
        await act(remove);
        await dialog.waitFor();await shot('remove-unwired-rcd');
        assert.match(await dialog.innerText(),/不影響.*燈具/);
        const danger=await dialog.locator('#panel-confirm-apply').evaluate(n=>{
          const style=getComputedStyle(n),colors=document.createElement('canvas').getContext('2d');
          colors.fillStyle=style.getPropertyValue('--danger-tint').trim();
          const expected=colors.fillStyle;colors.fillStyle=style.backgroundColor;
          return expected===colors.fillStyle;
        });
        assert.ok(danger,'所有移除確認均需保留警示色');
        await act(dialog.locator('#panel-confirm-cancel'));assert.equal(await exists(),true);
        await act(remove);await act(dialog.locator('#panel-confirm-apply'));assert.equal(await exists(),false);
        await act(frame.locator('#panel-undo'));assert.equal(await exists(),true);
        assert.deepEqual(await lamps(page),[2,2]);
      });
      await scenario('舊案沒建盤仍顯示未指派，唯讀選取不建立盤或假負載',P.fromLayout(L.demoState()),async({page,frame,choose,shot})=>{
        assert.match(await frame.locator('[data-unassigned-controllers]:visible').innerText(),/尚未建立配電盤.*未指派/s);
        await choose('d1');await shot('no-panel');
        assert.equal(await page.evaluate(()=>Boolean(LightingProjectHost.get().panel)),false);
        assert.deepEqual(await lamps(page),[0]);
      });
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
if(require.main===module)run(process.argv[2],process.argv[3]).then(n=>{process.exitCode=n;}).catch(e=>{console.error(e);process.exitCode=1;});
