// 用實際接線、跨燈跳線、同名燈具及不同分路核對施工圖。
const {seedLegacyWorkbench} = require('./existing-workbench');
const {constructionPage} = require('./construction-page');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {reportChecks} = require('./suite-result');

async function fixture(page, initialProject) {
  return page.evaluate(initial=>{
    const P=window.LightingProject;
    let p=initial || window.LightingProjectHost.get();
    const first=p.activeRoomId;
    p=P.renameRoom(p,first,'東側房');
    const eastFeeds=[['ic:blue','lamp:g1:a'],['lamp:g1:a','lamp:g2:a']];
    const westFeeds=[['ic:yellow','lamp:g1:a']];
    const pairs=[['box:control','ic:red'],['box:neutral','ic:neutral'],...eastFeeds,['box:neutral','lamp:g1:b']];
    const all=p.layout.lamps.map(lamp=>lamp.id);
    function seed(project,edges,name) {
      const l=project.layout;
      l.lamps[0].name=name;
      l.wires=edges.map(([from,to],i)=>({id:'w'+(i+1),from,to,color:null,bends:[],routeOrigin:'manual'}));
      l.nextWireId=edges.length+1;
      return project;
    }
    p=seed(p,pairs,'玄關主燈');
    p=P.assignRoomBranch(p,first,'d3');
    p=P.addRoom(p,'西側房');
    const second=p.activeRoomId;
    // All default lamps share local IDs with the first room, but use different wiring.
    seed(p,[...westFeeds,['box:neutral','lamp:g1:b']],'玄關主燈');
    p=P.assignRoomBranch(p,second,'d3');
    window.LightingProjectHost.replace(p);
    const fed=edges=>edges.map(([,terminal])=>terminal.split(':')[1]);
    return {first,second,all,eastLoads:fed(eastFeeds),westLoads:fed(westFeeds)};
  },initialProject);
}

async function run(filename) {
  const browser = await chromium.launch();
  const runs = [];
  async function check(id, name, fn) {
    try { await fn(); console.log('PASS',id,name); runs.push(true); }
    catch(e) { console.log('FAIL',id,name,'→',e.message.replace(/\s+/g,' ').slice(0,240)); runs.push(false); }
  }
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(10000);
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(resolve(filename)).href);
    const layout=page.frameLocator('#layout-frame');
    await layout.locator('.studio-nav').waitFor();
    const initialProject=await page.evaluate(()=>window.LightingProjectHost.get());
    const viewer=constructionPage(page,control=>control.tap());
    const open=async()=>{
      await viewer.close();
      const btn=layout.locator('[data-open-construction]');
      assert.equal(await btn.count(),1,'缺少施工圖入口');
      await btn.tap();
      await viewer.home.waitFor();
    };
    await check('C1','房間圖按實際燈位和兩端顯示每條線，包含跨燈跳線與缺線提示',async()=>{
      await open();
      const example=viewer.home.locator('[data-c-branch=d2]');
      assert.ok(await example.count(),'新專案少了配電盤預設分路');
      assert.match(await example.innerText(),/範例/);
      await viewer.choose('branch','d2');
      assert.match(await viewer.root.innerText(),/範例/);
      assert.equal(await page.evaluate(()=>window.LightingProjectHost.get().panel == null),true,'預覽不應建立配電盤');
      const ids=await fixture(page,initialProject);
      // Reopen to pick up the newly saved project.
      await open();
      await viewer.choose('room',ids.first);
      const room=viewer.plan(ids.first);
      assert.match(await viewer.root.locator('[data-c-head]').innerText(),/東側房/);
      assert.equal(await room.locator('svg path[data-plan-wire]').count(),5);
      assert.equal(await room.locator('svg [data-plan-lamp]').count(),6);
      const coords=await room.locator('[data-plan-lamp]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('transform')));
      assert.ok(new Set(coords).size>=6,'六盞燈被畫到相同位置');
      await viewer.tab('wires');
      const rows=viewer.rows(ids.first,'wire');
      assert.equal(await rows.count(),5);
      const jump=rows.filter({hasText:'玄關主燈'});
      assert.ok(await jump.filter({hasText:/燈具 2.*A 端/s}).count(),'缺少跨燈 A 端跳線');
      await viewer.tab('lamps');
      assert.match(await viewer.root.locator('[data-load-row="g2"]').innerText(),/B 端\s*(⚠\s*)?(未接|還沒接)/);
      await viewer.close();
    });
    await check('C2','分路施工圖跨房間列出該分路燈具，保留經由其他燈端的真實線段',async()=>{
      const expected=await fixture(page,initialProject);
      const p=await page.evaluate(()=>window.LightingProjectHost.get());
      await open(); await viewer.choose('branch','d3');
      const rooms=viewer.root.locator('[data-sheet-room]');
      assert.equal(await rooms.count(),2);
      for(const [rid,loads] of [[expected.first,expected.eastLoads],[expected.second,expected.westLoads]]){
        assert.deepEqual(await viewer.plan(rid).locator('[data-context-lamp]').evaluateAll(ns=>ns.map(n=>n.dataset.contextLamp)),
          expected.all.filter(id=>!loads.includes(id)),'房間內其他燈保留淡輪廓');
      }
      await viewer.tab('lamps');
      for(const [rid,loads] of [[expected.first,expected.eastLoads],[expected.second,expected.westLoads]]){
        assert.deepEqual(await viewer.rows(rid,'load').evaluateAll(ns=>ns.map(n=>n.dataset.loadRow)),loads);
      }
      await viewer.tab('wires');
      const wire=(id,w)=>viewer.root.locator('[data-room-id="'+id+'"][data-wire-row="'+w+'"]');
      assert.match(await wire(expected.first,'w4').innerText(),/藍線.*玄關主燈\s*·\s*A 端.*燈具 2\s*·\s*A 端/s);
      assert.match(await wire(expected.second,'w1').innerText(),/黃線.*黃線輸出.*玄關主燈\s*·\s*A 端/s);
      assert.equal(await viewer.root.locator('[data-wire-row="w1"]').count(),2,'兩間房的 w1 必須分列');
      await viewer.choose('branch','d2');
      assert.equal(await viewer.root.locator('[data-sheet-room]').count(),0,'空分路重複列出另一分路的房間');
      await viewer.tab('wires');
      assert.equal(await viewer.root.locator('[data-wire-row]').count(),0,'空分路重複列出另一分路的線材');
      assert.equal(await page.evaluate(()=>window.LightingProjectHost.get().activeRoomId),p.activeRoomId,'預覽不應更動目前工作房間');
      await viewer.close();
    });
    await check('C3','390px 手機可閱讀接線表末列，長名稱不會造成整份圖面橫向溢出',async()=>{
      await fixture(page,initialProject);
      const p=await page.evaluate(()=>{
        const p=window.LightingProjectHost.get(), M=window.LayoutModel;
        p.layout=M.setLampCount(p.layout,20);
        p.layout.lamps[0].name='沿西側長廊逐段檢修用長名稱燈具定位測量與端點辨識測試第一組';
        const edges=[['box:control','ic:red'],['box:neutral','ic:neutral']];
        for(const lamp of p.layout.lamps) edges.push(['ic:blue','lamp:'+lamp.id+':a'],['box:neutral','lamp:'+lamp.id+':b']);
        p.layout.wires=edges.map(([from,to],i)=>({id:'w'+(i+1),from,to,color:null,bends:[],routeOrigin:'manual'}));
        p.layout.nextWireId=edges.length+1;
        window.LightingProjectHost.replace(p);
        return p;
      });
      await open();
      const roomCard=await viewer.home.locator('[data-c-room="'+p.activeRoomId+'"]').boundingBox();
      assert.ok(roomCard.width>=100 && roomCard.height>=44,'手機房間選擇項目太小');
      await viewer.choose('room',p.activeRoomId);
      const dialog=viewer.root, zoom=dialog.locator('[data-c-zoom=in]');
      for (const control of [dialog.locator('[data-c-head] [data-back]'),zoom,...await dialog.locator('[data-c-tab]:visible').all()])
        assert.ok((await control.boundingBox()).height >= 44,'手機控制項觸控高度不足');
      const drawing=viewer.plan(p.activeRoomId).locator('svg').first();
      const before=await drawing.evaluate(el=>el.getScreenCTM().a);
      await zoom.tap();
      assert.ok(await drawing.evaluate(el=>el.getScreenCTM().a)>before,'放大後圖面比例必須增大');
      await viewer.tab('wires');
      const rows=viewer.rows(p.activeRoomId,'wire');
      assert.equal(await rows.count(),42);
      assert.match(await rows.filter({hasText:'沿西側長廊'}).first().innerText(),/沿西側長廊逐段檢修用長名稱燈具定位測量與端點辨識測試第一組/);
      const last=rows.last();
      assert.equal(await last.getAttribute('data-wire-row'),'w42');
      await last.scrollIntoViewIfNeeded();
      assert.ok(await last.isVisible());
      assert.ok(await last.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.top>=0 && r.bottom<=innerHeight+1 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }),'末列應完整進入手機視窗且可觸控');
      const dimensions=await dialog.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,window:innerWidth,
        font:parseFloat(getComputedStyle(el.querySelector('[data-wire-row] [data-c-to]')).fontSize)}));
      await viewer.close();
      assert.ok(dimensions.scroll<=dimensions.width+1 && dimensions.width<=dimensions.window && dimensions.font>=14,JSON.stringify(dimensions));
    });
    await check('C4','同 IC 的分岔和跨燈接線完整，同名線號按分路區隔，浮接與短路診斷保留',async()=>{
      await fixture(page,initialProject);
      const roomId=await page.evaluate(()=>{
        const P=window.LightingProject,M=window.LayoutModel;
        let p=window.LightingProjectHost.get();
        p=P.assignRoomBranch(p,p.activeRoomId,'d2');
        p=P.switchRoom(p,p.rooms[0].id);
        for (let i=0;i<2;i++) p.layout=M.addJunction(p.layout,{x:1+i,y:2},'接點 '+(i+1));
        const pairs=[['ic:blue','junction:j1'],['junction:j1','lamp:g2:a'],['junction:j1','junction:j2'],['junction:j2','lamp:g1:a'],
          ['lamp:g1:b','lamp:g3:b'],['box:control','box:neutral']];
        p.layout.wires=pairs.map(([from,to],i) => ({id:'w'+(i+1),from,to,color:null,bends:[],routeOrigin:'manual'}));
        p.layout.nextWireId=pairs.length+1;
        window.LightingProjectHost.replace(p);
        return p.activeRoomId;
      });
      await open();
      await viewer.choose('room',roomId);
      await viewer.tab('wires');
      assert.match(await viewer.root.locator('[data-wire-row=w5]').innerText(),/線色待查/);
      assert.match(await viewer.root.locator('[data-wire-row=w6]').innerText(),/短路/);
      await viewer.choose('branch','d3');
      await viewer.tab('wires');
      assert.deepEqual(await viewer.rows(roomId,'wire').evaluateAll(nodes=>nodes.map(n=>n.dataset.wireRow)),['w1','w2','w3','w4','w5']);
      await viewer.choose('branch','d2');
      assert.equal(await viewer.plan(roomId).count(),0,'東側 IC 的接線不屬於西側分路');
      await viewer.tab('wires');
      assert.equal(await viewer.rows(roomId,'wire').count(),0);
      const westId=await page.evaluate(()=>LightingProjectHost.get().rooms.find(r=>r.name==='西側房').id);
      assert.deepEqual(await viewer.rows(westId,'wire').evaluateAll(nodes=>nodes.map(n=>n.dataset.wireRow)),['w1','w2']);
      await viewer.close();
    });
    await check('C5','舊檔同房 IC 有兩個舊分路時，保留房間圖，待選定才把全部接線列入一份分路圖',async()=>{
      const {first,second,all,eastLoads,westLoads}=await fixture(page,initialProject);
      const outcomes=await layout.locator('body').evaluate((_,first)=>{
        const P=LightingProject, S=LightingConstructionSheets;
        const legacy=parent.LightingProjectHost.get();
        legacy.schemaVersion=6; // v4.29 multi-room save, with per-lamp assignments.
        const east=legacy.rooms.find(r=>r.id===first);
        delete east.branchId;
        east.saved.assignments=Object.fromEntries(east.saved.layout.lamps.map(l=>[l.id,l.id==='g2'?'d3':'d2']));
        const pending=P.sanitize(legacy);
        function from(project,choice) {
          return S.build(project,choice).rooms.map(r=>({
            id:r.id,loads:r.loads.map(l=>l.id),wires:r.routes.map(w=>w.id)
          }));
        }
        const assigned=P.assignRoomBranch(pending,first,'d2');
        return {
          room:from(pending,'room:'+first),
          before:[from(pending,'branch:d2'),from(pending,'branch:d3')],
          after:[from(assigned,'branch:d2'),from(assigned,'branch:d3')]
        };
      },first);
      const east={id:first,loads:eastLoads,wires:['w1','w2','w3','w4','w5']};
      const west={id:second,loads:westLoads,wires:['w1','w2']};
      assert.deepEqual(outcomes.room,[{...east,loads:all}],'舊接線與房間中的所有燈始終存在於房間圖');
      assert.deepEqual(outcomes.before,[[],[west]],'待確認 IC 不得同時列入兩份施工圖');
      assert.deepEqual(outcomes.after,[[east],[west]],'使用者選定後 IC 實際接的燈與線只列入選定分路');
    });
  } finally { await browser.close(); }
  process.exitCode = reportChecks(runs);
}
module.exports = {fixture};
if (require.main === module) run(process.argv[2]).catch(e=>{console.error('FAIL RUN',e.message);process.exitCode=1;});
