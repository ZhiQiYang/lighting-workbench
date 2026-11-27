const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const {join,resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {navigate, overview, manager} = require('./verify-review-unassigned');
const {seedExisting} = require('./verify-review-room-journey');
const {createFixture} = require('./verify-review-rcd-ui');

function circuit(file,kind) {
  const fixture = createFixture(file,{neutral:'unwired'}), {project,rcd} = fixture;
  const {PanelModel:M,LightingProject:P} = loadProjectModels(file);
  // Give every quantity in both rooms an explicit rating. The older RCD
  // fixture intentionally supports unfilled lamp ratings as real loads.
  for (const layout of [project.layout,...project.rooms.map(r=>r.saved?.layout)].filter(Boolean)) {
    for (const lamp of layout.lamps) lamp.watts=12;
  }
  let panel=project.panel;
  const unlink=(a,b)=>{
    const w=panel.wires.find(w=>[w.from,w.to].includes(a)&&[w.from,w.to].includes(b));assert.ok(w,a+' → '+b);
    panel=M.disconnect(panel,w.id);
  };
  const link=(a,b)=>{panel=M.connect(panel,a,b);};
  if(kind==='single') {
    unlink('d1:out','d3:in');
    link('d1:out',rcd+':l-in');link(rcd+':l-out','d3:in');
    link('supply:N',rcd+':n-in');
  } else {
    unlink('supply:L','d1:in');unlink('supply:N','d4:1');
    link('supply:L',rcd+(kind==='reversed'?':n-in':':l-in'));
    link('supply:N',rcd+(kind==='reversed'?':l-in':':n-in'));
    link(rcd+':l-out','d1:in');link(rcd+':n-out','d4:1');
    if(kind==='parallel')link('supply:N','d4:2');
  }
  // Start with the two-pole switch explicitly open. The user connects the
  // remaining return and closes the real handle with the normal inspector.
  if(panel.devices.find(d=>d.id===rcd).on)panel=M.toggle(panel,rcd);
  project.panel=panel;
  const stored=structuredClone(P.toStoredProject(project));
  // A persisted panel from before per-branch neutrals, with its physical common bus.
  delete stored.panel.branchReturns;
  assert.ok(stored.panel.wires.some(w=>[w.from,w.to].includes('load:N')));
  return {...fixture,stored};
}

async function run(file,outputDir,only) {
  const browser=await chromium.launch(), totals={passed:0,failed:0};
  if(outputDir)mkdirSync(outputDir,{recursive:true});
  try {
    for(const mobile of [true,false]) {
      const mode=mobile?'mobile':'desktop', act=n=>mobile?n.tap():n.click();
      async function check(id,title,fixture,verify) {
        if(only && only!==id) return;
        const ctx=await browser.newContext(contextOptions(mobile));
        try {
          if(fixture)await seedExisting(ctx,fixture.stored);
          const page=await ctx.newPage(),errors=[];
          page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
          const url=pathToFileURL(resolve(file));
          if(fixture)url.searchParams.set('view','panel');
          await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:45000});
          if(!fixture){
            const welcome=page.locator('[data-workbench-welcome-dialog][open]');
            await act(welcome.locator('[data-start-project="'+(id==='V5'?'demo':'blank')+'"]'));
            await welcome.waitFor({state:'hidden'});
          }
          const frame=await navigate(page,'panel',act),detail=frame.locator('#panel-inspector');
          const pick=async id=>{
            const list=await overview(page,act),button=list.locator(mobile?'[data-mobile-device="'+id+'"]':'[data-select-part="'+id+'"]').first();
            if(!mobile||await button.getAttribute('aria-expanded')!=='true')await act(button);
            await detail.locator('#panel-toggle-selected').waitFor();
          };
          const snap=async name=>{if(outputDir)await page.screenshot({path:join(outputDir,mode+'-'+id+'-'+name+'.png'),animations:'disabled'});};
          await verify({page,frame,detail,pick,snap,act,mobile,url});
          assert.deepEqual(errors,[]);totals.passed++;console.log('PASS 8.18-'+id,mode,title);
        } catch(e){totals.failed++;console.error('FAIL 8.18-'+id,mode,title,e.stack);}
        finally{await ctx.close();}
      }
      for(const kind of ['parallel','reversed','single']){
        const fixture=circuit(file,kind);
        await check('V7',kind,fixture,async({page,frame,detail,pick,snap})=>{
          const {rcd,downstream,bypass}=fixture;
          if(kind==='single'){
            await pick('d3');
            const more=detail.locator('[data-b2-disclosure=more]');
            if(!await more.evaluate(n=>n.open))await act(more.locator(':scope > summary'));
            const ports=detail.locator('[data-b2-disclosure=ports]');
            if(!await ports.evaluate(n=>n.open))await act(ports.locator(':scope > summary'));
            await snap('single-return');
            const field=detail.locator('select[data-branch-return="d3"]');
            assert.equal(await field.count(),1,'分路缺少可操作的負載 N 回線');
            assert.equal(await field.inputValue(),'load:N','舊資料應接原有共用 N 回線');
            await field.selectOption(rcd+':n-out');
            await page.waitForFunction(({rcd})=>PanelModel.branchReturn(LightingProjectHost.get().panel,'d3')===rcd+':n-out',{rcd});
            assert.equal(await page.evaluate(()=>PanelModel.branchReturn(LightingProjectHost.get().panel,'d2')),'load:N');
            await snap('single-connected');
            assert.equal(await frame.locator('#panel-board [data-outlet-conductor="'+rcd+':n-out"] [data-neutral-wire]').count(),1,
              '已接分路的專用 N 應實際畫到所選漏電斷路器端子');
            // A physical disconnect in old data must stay disconnected during migration.
            const restored=await page.evaluate(({rcd})=>{
              const M=PanelModel, panel=LightingProjectHost.get().panel;
              const original=structuredClone(panel);delete original.branchReturns;
              const shared=original.wires.find(w=>[w.from,w.to].includes('load:N'));
              const legacy=M.normalize(M.disconnect(original,shared.id),[]);
              const disconnected=M.setBranchReturn(panel,'d3',null), removed=M.remove(panel,rcd);
              const migrated=M.evaluate(legacy), open=M.evaluate(disconnected);
              return {legacyReturns:[M.branchReturn(legacy,'d2'),M.branchReturn(legacy,'d3')],
                legacyConducts:migrated.branchSupply.d2.powered || migrated.branchSupply.d3.powered,
                isolated:open.branchSupply.d3.powered, neighbor:open.branchSupply.d2.powered,
                removed:M.branchReturn(M.normalize(removed,[]),'d3')};
            },{rcd});
            assert.deepEqual(restored,{legacyReturns:['load:N','load:N'],legacyConducts:false,isolated:false,neighbor:true,removed:null});
            const aggregate=await page.evaluate(rcd=>{
              const P=LightingProject,M=PanelModel,p=LightingProjectHost.get();
              // d3 uses only the L pole; d2 uses only the N pole. Its two 12 W
              // lamps exactly cancel the other room's two 12 W lamps at the core.
              let panel=M.setBranchReturn(p.panel,'d3','load:N');
              panel=M.setBranchReturn(panel,'d2',rcd+':n-out');
              panel=M.toggle(panel,rcd);
              const equal=P.sanitize({...p,panel});
              const larger=structuredClone(equal);
              larger.layout.lamps[0].watts+=4;
              const unequal=P.sanitize(larger);
              const decimal=new Map([['d2',{knownWatts:.1+.2}],['d3',{knownWatts:.3}]]);
              return {equal:M.evaluate(equal.panel).rcdStatus[rcd].state,
                unequal:M.evaluate(unequal.panel).rcdStatus[rcd].state,
                decimal:M.evaluate(panel,decimal).rcdStatus[rcd].state,
                currentsUnknown:M.evaluate(panel,new Set(['d2','d3'])).rcdStatus[rcd].currentUncertain};
            },rcd);
            assert.deepEqual(aggregate,{equal:'on',unequal:'tripped',decimal:'on',currentsUnknown:true});
          }
          await pick(rcd);await act(detail.locator('#panel-toggle-selected'));
          await snap(kind+'-device');
          const output=await detail.innerText();
          const result=await page.evaluate(rcd=>{
            const p=LightingProjectHost.get(),state=PanelModel.evaluate(p.panel);
            return {tripped:Boolean(p.panel.devices.find(d=>d.id===rcd).tripped),status:state.rcdStatus[rcd],
              lights:Object.fromEntries(p.rooms.map(r=>[r.id,LightingProject.evaluateLayout(LightingProject.switchRoom(p,r.id)).lamps.filter(l=>l.isOn===true).length]))};
          },rcd);
          if(kind==='parallel') {
            assert.equal(result.tripped,true,'帶載時並聯 N 會分流，兩極不平衡');
            assert.match(output,/並聯|分流/);
            assert.match(await frame.locator('[data-history-notice]').innerText(),/合閘後立即跳脫/);
            assert.equal(result.lights[downstream],0);assert.equal(result.lights[bypass],0);
          } else {
            assert.equal(result.tripped,false);assert.equal(result.status.state,'on');
            assert.equal(result.lights[downstream],2);assert.equal(result.lights[bypass],2);
            if(kind==='reversed')assert.match(output,/極性接反.*N.*帶電/s);
            if(kind==='single'){
              await act(detail.locator('#panel-toggle-selected'));
              const actual=await page.evaluate(()=>{const p=LightingProjectHost.get();return p.rooms.map(r=>LightingProject.evaluateLayout(LightingProject.switchRoom(p,r.id)).lamps.filter(l=>l.isOn===true).length);});
              assert.deepEqual(actual,[0,2]);await snap('single-off');
              await page.reload();await navigate(page,'panel',act);
              assert.equal(await page.evaluate(()=>PanelModel.branchReturn(LightingProjectHost.get().panel,'d3')),rcd+':n-out');
            }
          }
        });
      }
      await check('V5','一般放大盤面保留頁首',null,async({page,frame,snap})=>{
        const header=frame.locator('[data-workbench-header]');
        const open=frame.locator(mobile?'#panel-mobile-zoom':'#panel-board-expand');
        if(mobile || await open.isVisible())await act(open);
        await snap('zoom');
        for(const key of ['[data-open-rooms]','[data-open-construction]','[data-workbench-file] > summary']){
          const btn=header.locator(key);
          assert.ok(await btn.isVisible(),key+' 應在一般放大後可見');
          assert.ok(await btn.evaluate(n=>{const r=n.getBoundingClientRect();return r.y>=0 && n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),key+' 中心可操作');
        }
        await act(header.locator('[data-open-construction]'));
        await page.locator('[data-construction-viewer][data-view=home]').waitFor();
      });
      await check('V6','預覽不寫入，第一次操作建立真正預接盤',null,async({page,frame,pick,detail,snap})=>{
        const state=()=>page.evaluate(()=>LightingProjectHost.get().panel??null);
        assert.equal(await state(),null);
        await pick('d3');await snap('preview');
        assert.equal(await state(),null);
        await act(detail.locator('#panel-toggle-selected'));
        const wired=await state();
        await snap('created');
        assert.ok(wired && wired.wires.some(w=>[w.from,w.to].includes('supply:L')),'撥動後應建立包含實際進線的配電盤');
        assert.ok(wired.wires.some(w=>[w.from,w.to].includes('load:N')));
        assert.equal(wired.devices.find(d=>d.id==='d3').on,false);
        await act(detail.locator('#panel-toggle-selected'));
        const list=await manager(page,act);await list.locator('#room-branch').selectOption('d3');
        const info=await page.evaluate(()=>{const p=LightingProjectHost.get();const s=PanelModel.evaluate(p.panel);return {branch:p.rooms.find(r=>r.id===p.activeRoomId).branchId,on:s.branchPower.d3,n:s.returnReady};});
        assert.deepEqual(info,{branch:'d3',on:true,n:true});
      });
    }
  }finally{await browser.close();}
  return totals;
}
module.exports={run};
if(require.main===module)run(process.argv[2],process.argv[3],process.argv[4]).then(({passed,failed})=>{console.log(passed+' 項通過，'+failed+' 項未通過');process.exitCode=failed||!passed?1:0;}).catch(e=>{console.error(e);process.exitCode=1;});
