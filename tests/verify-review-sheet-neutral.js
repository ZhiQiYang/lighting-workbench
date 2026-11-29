const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {join,resolve} = require('node:path');
const {mkdtemp,rm,rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {constructionPage} = require('./construction-page');

function setRoom(color) {
  const P = LightingProject, M = LayoutModel;
  let state = M.setLampCount(M.defaultState(),3);
  state = M.sanitize({...state,room:{width:6,depth:4},box:{x:1,y:.5},ic:{x:4.8,y:.5},
    lamps:state.lamps.map((lamp,i)=>({...lamp,x:[1,3,5][i],y:2.6,name:'主燈'}))});
  for(const [from,to] of [['box:control','ic:red'],['box:neutral','ic:neutral'],
    ['ic:white','lamp:g1:a'],['lamp:g1:a','lamp:g2:a'],['box:neutral','lamp:g1:b'],
    ['lamp:g1:b','lamp:g2:b'],['ic:blue','lamp:g3:a'],['ic:common','box:neutral']]) state = M.connect(state,from,to);
  let p = P.fromLayout(state);
  p = P.assignRoomBranch(p,p.activeRoomId,'d2');
  LightingProjectHost.replace({...p,nColor:color});
}

async function exercise({page,mobile,check,onView=async()=>{},onSavedColor}) {
  const f=page.frameLocator('#layout-frame'),use=el=>mobile?el.tap():el.click();
  await f.locator('html[data-ready="live"] #plan .layout-scene').waitFor({state:'attached'});
  await f.locator('[data-workbench-header] [data-open-construction]').waitFor();
  for(const color of ['white','black']) {
    await page.evaluate(setRoom,color);
    await use(f.locator('[data-workbench-header] [data-open-construction]'));
    const sh=constructionPage(page,use), dialog=sh.root, roomId=await page.evaluate(()=>LightingProjectHost.get().activeRoomId);
    const section=sh.plan(roomId);
    const label=color==='white'?'白':'黑';
    const legend=await sh.home.locator('[data-wire-legend]').innerText();
    for (const byBranch of [false,true]) {
      await sh.choose(byBranch?'branch':'room',byBranch?'d2':roomId);
      await check(label+'色・'+(byBranch?'分路':'房間')+'：N 實線雙軌、圓標、兩端與接線表；白輸出、COM、未接各自分明',async()=>{
        assert.ok(legend.includes('N 線（'+label+'）'),'全案施工圖例未採用實際 N 色');
        await sh.tab('lamps');
        const incomplete=sh.rows(roomId,'load').and(dialog.locator('[data-load-row="g3"]'));
        assert.match(await incomplete.innerText(),/B[^]*?(未接|還沒接)/);
        await sh.tab('wires');
        const table=await sh.rows(roomId,'wire').evaluateAll(rows=>Object.fromEntries(rows.map(r=>[r.dataset.wireRow,r.innerText])));
        await sh.tab('plan');
        for (const [id,role] of [['w2','com'],['w3','white-output'],['w4','white-output'],['w5','neutral'],['w6','neutral'],['w8','com']]) {
          const path=section.locator('path[data-plan-wire="'+id+'"]');
          const row=table[id];
          // A perfectly horizontal SVG path has a zero-height DOMRect even
          // when its painted stroke is visible.
          assert.equal(await path.count(),1,'圖面缺少 '+id);
          assert.ok(await path.evaluate(el=>el.getTotalLength()>0 && getComputedStyle(el).stroke!=='none' &&
            getComputedStyle(el).visibility==='visible' && el.ownerSVGElement.getBoundingClientRect().height>0),'未畫出 '+id);
          const line=await path.evaluate(el=>{
            const group=el.closest('[data-neutral-wire]');
            const stroke=sel=>group?.querySelector(sel)?.getAttribute('stroke')?.toUpperCase();
            return {kind:group?.getAttribute('data-neutral-wire')||null,outer:stroke('[data-neutral-outline]'),inner:stroke('[data-neutral-core]'),
              dashed:el.hasAttribute('stroke-dasharray')};
          });
          if (role==='neutral') {
            assert.equal(line.kind,color,id+' 未依專案 N 色畫雙線');
            assert.equal(line.outer,color==='white'?'#F8FAFC':'#A8B5C4');
            assert.equal(line.inner,color==='white'?'#07111E':'#05080D');
            assert.ok(row.includes('N 線（'+label+'）'));
          } else {
            assert.equal(line.kind,null,role+' 混作 N');
            assert.match(row,role==='com'?/IC 黑線（COM）/:/白線/);
            if(role==='com')assert.match(row,/已接 N/);
          }
          assert.equal(line.dashed,false,'實際導線不能用缺線虛線');
        }
        assert.ok(await section.locator('.sheet-plan [data-n-badge]').count()>0,'實際 N 導線缺圓形 N 標記');
        assert.match(await section.locator('[data-plan-lamp="g1"]').textContent(),/A白/);
        assert.match(await section.locator('[data-plan-lamp="g1"]').textContent(),/B\s*N/);
        assert.match(await section.locator('[data-plan-lamp="g3"]').textContent(),/B未接/);
        assert.equal(await section.evaluate(el=>el.scrollWidth>el.clientWidth),false);
        const geometry=await section.locator('.sheet-plan').evaluate(plan=>{
          const lamps=[...plan.querySelectorAll('[data-plan-lamp]')], wires=[...plan.querySelectorAll('path[data-plan-wire]')];
          const endpoints=[['w3','g1','a'],['w5','g1','b'],['w6','g2','b']].map(([id,lamp,side])=>{
            const wire=wires.find(el=>el.dataset.planWire===id),p=wire.getPointAtLength(wire.getTotalLength()).matrixTransform(wire.getScreenCTM());
            const r=plan.querySelector('[data-plan-lamp="'+lamp+'"] [data-sheet-pin="'+side+'"]').getBoundingClientRect();
            return Math.hypot(p.x-r.x-r.width/2,p.y-r.y-r.height/2);
          });
          const labels=lamps.flatMap(l=>[...l.querySelectorAll('[data-port-label]')]);
          const markers=[...plan.querySelectorAll('[data-sheet-marker-for]')];
          const covered=markers.some(m=>{
            const r=m.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,radius=r.width/2;
            if(labels.some(label=>{const b=label.getBoundingClientRect();return b.left<r.right&&b.right>r.left&&b.top<r.bottom&&b.bottom>r.top;})) return true;
            return wires.some(w=>{
              if(w.dataset.planWire===m.dataset.sheetMarkerFor) return false;
              for(let at=0;at<=w.getTotalLength();at+=3){
                const pt=w.getPointAtLength(at).matrixTransform(w.getScreenCTM());
                if(Math.hypot(pt.x-x,pt.y-y)<radius) return true;
              }
              return false;
            });
          });
          return {endpoints,covered,markers:markers.length,
            minText:Math.min(...labels.map(n=>parseFloat(getComputedStyle(n).fontSize)*n.getScreenCTM().a))};
        });
        assert.ok(geometry.markers>0&&!geometry.covered,'圓 N 擋住其他導線／端子，或沒有標在實線上');
        assert.ok(geometry.minText>=12,'100% 時端子字只能算到 '+geometry.minText+'px');
        assert.ok(geometry.endpoints.every(n=>n<=1),'導線未落在真端點 '+geometry.endpoints);
        if (!byBranch && color==='white') {
          const svg=section.locator('.sheet-plan svg'), zoom=dialog.locator('[data-c-zoom="in"]');
          const original=await svg.boundingBox();
          await use(zoom); await use(zoom);
          try {
            assert.ok((await svg.boundingBox()).width>=original.width*1.99,'縮放沒有放大完整線路');
            const scaled=await svg.locator('[data-port-label]').first().evaluate(n=>parseFloat(getComputedStyle(n).fontSize)*n.getScreenCTM().a);
            assert.ok(scaled>=24,'200% 端子字級 '+scaled);
          } finally {await use(dialog.locator('[data-c-zoom="reset"]'));}
        }
      });
      await onView({color,byBranch,section,dialog});
    }
    await sh.close();
    if (onSavedColor) await check(label+'色・下載後離線重開施工圖，檢查樣式、N 雙線與接線表',
      ()=>onSavedColor(color,roomId));
  }
}

async function savedSheet(page,browser,mobile,color,roomId,folder) {
  const use=el=>mobile?el.tap():el.click();
  const menu=page.frameLocator('#layout-frame').locator('[data-workbench-file]');
  if (!await menu.evaluate(n=>n.open)) await use(menu.locator(':scope > summary'));
  const [download]=await Promise.all([page.waitForEvent('download'),use(menu.locator('[data-download-construction]'))]);
  assert.match(download.suggestedFilename(),/施工圖.*\.html$/i);
  const file=join(folder,(mobile?'手機':'桌面')+'-'+color+'.html');
  try {
    await download.saveAs(file);
    if (await menu.evaluate(n=>n.open)) await use(menu.locator(':scope > summary'));
    const offline=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,offline:true});
    try {
      const reopened=await offline.newPage();
      const url=pathToFileURL(file).href;
      await reopened.goto(url,{waitUntil:'domcontentloaded'});
      const viewer=constructionPage(reopened,use);
      await viewer.home.locator('[data-go-room="'+roomId+'"]').waitFor();
      assert.equal(reopened.url(),url);
      assert.equal(await viewer.home.getAttribute('data-standalone')!==null,true);
      assert.equal(await reopened.evaluate(()=>navigator.onLine),false);
      await viewer.choose('room',roomId);
      const section=viewer.plan(roomId);
      const stroke=section.locator('path[data-plan-wire="w5"]');
      await stroke.waitFor({state:'attached'});
      const rendered=await stroke.evaluate(el=>{
        const neutral=el.closest('[data-neutral-wire]'), vp=el.closest('[data-vp]');
        const paint=selector=>getComputedStyle(neutral.querySelector(selector)).stroke;
        return {color:neutral.dataset.neutralWire,outer:paint('[data-neutral-outline]'),inner:paint('[data-neutral-core]'),
          backdrop:getComputedStyle(vp).backgroundColor,box:vp.getBoundingClientRect().width,
          length:el.getTotalLength(),markers:vp.querySelectorAll('[data-n-badge]').length};
      });
      assert.equal(rendered.color,color);
      assert.equal(rendered.outer,color==='white'?'rgb(248, 250, 252)':'rgb(168, 181, 196)');
      assert.equal(rendered.inner,color==='white'?'rgb(7, 17, 30)':'rgb(5, 8, 13)');
      assert.equal(rendered.backdrop,'rgb(10, 22, 38)','離線平面圖應套用施工圖深色樣式');
      assert.ok(rendered.box>0 && rendered.length>0 && rendered.markers>0,'實際繪出 N 實線與圓標');
      await viewer.tab('wires');
      const label=color==='white'?'白':'黑';
      assert.ok((await viewer.root.locator('[data-wire-row="w5"]:visible').innerText()).includes('N 線（'+label+'）'));
      assert.match(await viewer.root.locator('[data-wire-row="w8"]:visible').innerText(),/IC 黑線（COM）/);
    } finally {await offline.close();}
  } finally {await rm(file,{force:true});}
}

async function run(file){
  const browser=await chromium.launch(),checks=[];
  const folder=await mkdtemp(join(tmpdir(),'workbench-sheet-neutral-'));
  try {
    for(const mobile of [true,false]){
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        const page=await context.newPage();
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded'});
        await exercise({page,mobile,onSavedColor:(color,id)=>savedSheet(page,browser,mobile,color,id,folder),check:async(title,fn)=>{
          try{await fn();console.log('PASS',mobile?'手機':'桌面',title);checks.push(true);}
          catch(error){console.error('FAIL',mobile?'手機':'桌面',title,error.message);checks.push(false);}
        }});
      }finally{await context.close();}
    }
  }finally{await browser.close();await rmdir(folder);}
  return reportChecks(checks);
}
module.exports={setRoom,exercise};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
