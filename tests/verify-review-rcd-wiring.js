// D31: follow one real RCD from the shared panel to the downstream room and the independent room.
const {seedLegacyWorkbench, selectRoom} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {createFixture} = require('./verify-review-rcd-ui');
const {navigate,manager} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function wiringFlow({file,page,mobile,check,save=async()=>{}}) {
  const activate = node => mobile ? node.tap() : node.click();
  const {project,rcd,bypass,downstream} = createFixture(file,{neutral:'bypassed',missingB:true});
  const name='臥室漏電開關';
  project.panel.devices.find(d=>d.id===rcd).name=name;
  await page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await page.evaluate(p=>LightingProjectHost.replace(p),project);
  await navigate(page,'panel',activate);
  const frame = await navigate(page,'simulator',activate);
  const board = frame.locator('#board');
  const status = frame.locator('#circuit-rcd-readout');
  const drawer = frame.locator('#lamp-inline-tools');
  const count = frame.locator('#lamp-count');
  const lamp = id=>board.locator('[data-edit-lamp="' + id + '"]').first();
  async function switchRoom(id) {
    const dialog=await manager(page,activate);
    await selectRoom(dialog,id,activate);
    await page.waitForFunction(id=>LightingProjectHost.get().activeRoomId===id,id);
    await lamp('g1').waitFor();
  }
  function reason(text) {
    assert.ok(text.includes(name),'需要可辨識的漏電斷路器名稱：'+text);
    assert.match(text,/N\s*極/);
    assert.match(text,/跳脫/);
    assert.match(text,/不供電|斷電|失電/);
  }
  const downstreamStatus = async()=>{
    assert.match(await count.innerText(), /^0\s*[／/]\s*2\s*組亮/);
    assert.equal(await board.locator('[data-edit-lamp].lit').count(),0);
    assert.ok(await status.isVisible(),'圖外缺少跳脫原因');
    reason(await status.innerText());
    const header=await status.boundingBox(), canvas=await frame.locator('#board-shell').boundingBox();
    assert.ok(header.y >= 0 && header.y+header.height <= canvas.y+1, '跳脫原因超出上緣或遮到圖面');
    assert.ok(header.x>=0 && header.x+header.width<=page.viewportSize().width+1,'跳脫原因超出畫面寬度');
  };
  await check('從配電盤到接線圖可讀到本房漏電斷路器名稱、N 極原因和雙燈斷電',downstreamStatus);
  await save('trip',downstreamStatus);
  await activate(lamp('g2'));
  const lampDetail = async()=>{
    assert.ok(await drawer.isVisible(),'缺端燈的明細應打開');
    const cause=drawer.locator('[data-lamp-supply-cause]');
    assert.ok(await cause.isVisible(),'照明分路跳脫原因應在選燈詳情可讀');
    reason(await cause.innerText());
    assert.match(await drawer.locator('#lamp-drawer-status,#lamp-drawer-terminals').allInnerTexts().then(s=>s.join(' ')),
      /缺\s*B|B\s*端[^。\n]{0,15}(?:未接|尚未接|沒接)|B\s*端\s*[：:]?\s*空/,'g2 的獨立缺 B 診斷消失');
    assert.equal(await drawer.locator('#lamp-drawer-stages li').count(),3,'三段結果不能被斷電訊息取代');
  };
  await check('燈具二同時保留斷電原因、獨立的 B 端缺接與三段結果',lampDetail);
  await save('detail',lampDetail);
  await activate(drawer.locator('#lamp-inline-dismiss'));
  await switchRoom(bypass);
  const bypassStatus = async()=>{
    assert.match(await count.innerText(),/^2\s*[／/]\s*2\s*組亮/);
    assert.equal(await board.locator('[data-edit-lamp].lit').count(),2);
    assert.ok(!await status.isVisible(),'直通分路不應出現另一顆 IC 的跳脫');
  };
  await check('切到同燈號的直通房間，兩燈保持亮且無錯誤跳脫提示',bypassStatus);
  await save('bypass',bypassStatus);
  await activate(lamp('g2'));
  await check('直通房間的燈具二詳情沒有沿用前房斷電原因',async()=>{
    assert.ok(await drawer.isVisible());
    assert.equal(await drawer.locator('[data-lamp-supply-cause]').count(),0);
    assert.ok(!(await drawer.innerText()).includes(name));
  });
  await activate(drawer.locator('#lamp-inline-dismiss'));
  await switchRoom(downstream);
  await check('回到下游房間，圖外提示和零亮燈摘要重新一致',downstreamStatus);
}

async function run(file) {
  const browser=await chromium.launch(), checks=[];
  try{
    for(const mobile of [true,false]){
      const prefix='8.5W '+(mobile?'手機':'桌面');
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
      try{
        const page=await context.newPage(); page.setDefaultTimeout(12000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await wiringFlow({file,page,mobile,check:async(label,fn)=>{
          try{await fn();checks.push(true);console.log('PASS',prefix,label);}
          catch(e){checks.push(false);console.log('FAIL',prefix,label,'→',e.message);}
        }});
      }catch(e){checks.push(false);console.log('FAIL',prefix,'操作流程 →',e.message);}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={wiringFlow};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;})
  .catch(e=>{console.error(e);process.exitCode=1;});
