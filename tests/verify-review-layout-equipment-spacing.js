const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {reportChecks}=require('./suite-result');

async function exercise(page,file,mobile){
  const act=el=>mobile?el.tap():el.click();
  await page.goto(pathToFileURL(resolve(file)).href,{waitUntil:'domcontentloaded',timeout:45000});
  const frame=page.frameLocator('#layout-frame');
  await act(page.locator('dialog[open] [data-start-project="demo"]'));
  await frame.locator('#plan [data-item="lamp:g1"]').waitFor();
  const anchors=()=>page.evaluate(()=>{const {ic,box}=LightingProjectHost.get().layout;return {ic,box};});
  const before=await anchors();
  await act(frame.locator('#geometry-open'));
  const ed=frame.locator('#geometry-editor[open]');
  await act(ed.locator('[data-ge-tab="room"]'));
  await ed.locator('[data-ge-field="width"]').fill('5');
  await act(ed.locator('[data-ge-tab="layout"]'));
  await act(ed.locator('[data-ge-action="apply"]'));
  await ed.waitFor({state:'hidden'});
  const after=await anchors();
  const output=await frame.locator('#plan').evaluate(svg=>{
    const rect=n=>n.getBoundingClientRect();
    const asCircle=n=>{const r=rect(n);return {x:r.x+r.width/2,y:r.y+r.height/2,r:r.width/2};};
    const getPort=id=>svg.querySelector('[data-port="'+CSS.escape(id)+'"] .potential-ring');
    const ic=rect(svg.querySelector('[data-equipment-art="controller"]'));
    const inputs=[...svg.querySelectorAll('[data-port^="ic:"] .potential-ring')].map(asCircle);
    const circles=[getPort('lamp:g3:a'),getPort('lamp:g3:b'),svg.querySelector('[data-item="lamp:g3"] [data-fixture="trim"]')].map(asCircle);
    let gap=Infinity;
    for(const p of circles){
      gap=Math.min(gap,Math.hypot(Math.max(ic.left-p.x,0,p.x-ic.right),Math.max(ic.top-p.y,0,p.y-ic.bottom))-p.r);
      for(const pin of inputs)gap=Math.min(gap,Math.hypot(pin.x-p.x,pin.y-p.y)-pin.r-p.r);
    }
    // Each painted cable must still end at the two ports from the saved physical connection.
    let error=0;
    for(const wire of parent.LightingProjectHost.get().layout.wires){
      const path=svg.querySelector('[data-wire-core="'+CSS.escape(wire.id)+'"]');
      const m=path.getScreenCTM();
      for(const [id,dist] of [[wire.from,0],[wire.to,path.getTotalLength()]]){
        const p=path.getPointAtLength(dist).matrixTransform(m),q=asCircle(getPort(id));
        error=Math.max(error,Math.hypot(p.x-q.x,p.y-q.y));
      }
    }
    const boxName=[...svg.querySelectorAll('[data-item="box:box"] text')].find(el=>el.textContent.trim()==='接線盒');
    const badge=svg.querySelector('[data-room-dimension="width"]');
    const a=rect(boxName),b=rect(badge.querySelector(':scope > g > rect'));
    const wall=rect(svg.querySelector('[data-room]')),hit=rect(badge.querySelector('[data-dimension-hit]'));
    const receipt=svg.ownerDocument.querySelector('[data-history-notice]:not([hidden])');
    const notice=receipt && receipt.getBoundingClientRect();
    const noticeGap=!notice || !notice.width || !notice.height || notice.bottom<b.top || b.bottom<notice.top || notice.right<b.left || b.right<notice.left;
    const dimensionGap=Math.max(b.top-a.bottom,a.top-b.bottom,b.left-a.right,a.left-b.right);
    const lamp=circles[2];
    return {gap,error,dimensionGap,wallGap:wall.top-b.bottom,noticeGap,hitHeight:hit.height,aboveLamp:ic.bottom<lamp.y-lamp.r};
  });
  console.log(mobile?'手機':'桌面',JSON.stringify({before,after,...output}));
  assert.deepEqual(after,before,'套用燈位時應保留原有的設備安裝點');
  assert.ok(output.aboveLamp,'上方可容納設備時，應將 IC 留在原上方燈列旁');
  assert.ok(output.wallGap>1,'房寬膠囊應完整位在牆外框上方');
  assert.ok(output.hitHeight>=43.9,'尺寸原有的 44px 觸控區要保留');
  assert.ok(output.noticeGap,'操作提示應避開房寬膠囊');
  assert.ok(output.dimensionGap>0,'房間尺寸文字應與接線盒名稱分開');
  assert.ok(output.gap>=1,'IC 與第3燈具/端子的實際可見邊緣間距 '+output.gap.toFixed(2)+' px');
  assert.ok(output.error<0.2,'導線末端與實際端子相差 '+output.error.toFixed(2)+' px');
  const widthBadge=frame.locator('#plan [data-room-dimension="width"] > g > rect');
  await act(widthBadge);
  await ed.waitFor();
  assert.equal(await ed.locator('[data-ge-field="width"]').inputValue(),'5','點可見的房寬膠囊要能編輯尺寸');
}
(async()=>{
  const browser=await chromium.launch();const results=[];
  try{
    for(const mobile of [true,false]){
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{await exercise(await ctx.newPage(),process.argv[2],mobile);results.push(true);console.log('PASS 8.11s',mobile?'手機':'桌面','示範房縮窄後設備和燈具接點保持可辨');}
      catch(e){results.push(false);console.error('FAIL 8.11s',mobile?'手機':'桌面',e.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  process.exitCode=reportChecks(results);
})().catch(e=>{console.error(e);process.exitCode=1;});
