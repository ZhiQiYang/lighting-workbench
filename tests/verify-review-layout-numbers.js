const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function layoutNumbers({page,file,mobile,check,save=async()=>{}}) {
  const activate=locator=>mobile?locator.tap():locator.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href);
  const layout=page.frameLocator('#layout-frame');
  await layout.locator('#plan').waitFor();
  await page.evaluate(()=>{
    const L=LayoutModel,P=LightingProject;
    let room=L.demoState();
    for (const id of ['g1','g3']) room=L.setLamp(room,id,{name:'主燈'});
    let p=P.fromLayout(room);
    p=P.assignRoomBranch(p,p.activeRoomId,'d2');
    LightingProjectHost.replace(P.replaceLayout(p,L.removeLamp(p.layout,'g2')));
  });
  await layout.locator('#plan [data-lamp-name="g3"]').filter({hasText:'主燈'}).waitFor();
  const identities=[['g1','1 號 主燈'],['g3','3 號 主燈']];
  await check('布局刪除中間燈後，同名燈在圖上可以讀出名字和各自的燈號',async()=>{
    for (const [id,label] of identities) {
      const item=layout.locator('#plan [data-item="lamp:'+id+'"]');
      assert.equal(await item.locator('[data-lamp-name]').textContent(),label);
      assert.ok((await item.getAttribute('aria-label')).includes(label));
    }
  });
  await save('layout');
  await activate(layout.locator('#geometry-open'));
  const geometry=layout.locator('#geometry-editor[open],dialog[open]:has([data-ge-tab="room"])');
  await activate(geometry.locator('[data-ge-tab="room"]'));
  await check('房間輪廓用永久號標出已存在的燈位',async()=>{
    for (const [id,label] of identities) {
      const mark=geometry.locator('[data-ge-lamp="'+id+'"]');
      assert.equal(await mark.count(),1,label);
      assert.equal(await mark.locator('text').textContent(),label.split(' ')[0]);
      assert.equal(await mark.locator('title').textContent(),label);
    }
  });
  await activate(geometry.locator('[data-ge-tab="layout"]'));
  await check('排燈時草稿點不自行編永久號，原有燈位仍能辨識',async()=>{
    const points=geometry.locator('[data-ge-proposed]');
    assert.ok(await points.count()>0);
    assert.equal(await points.locator('text').count(),0);
    assert.equal(await geometry.locator('[data-ge-lamp="g3"] title').textContent(),'3 號 主燈');
  });
  await activate(geometry.locator('.ge-close'));
  const space=await navigate(page,'space',activate);
  for(const mode of ['3d','plan']){
    await activate(space.locator('#space-view-modes [data-space-mode="'+mode+'"]'));
    await check('房間建模 '+mode+' 可見兩盞同名燈，並保留其模型亮滅',async()=>{
      for(const [id,label] of identities) {
        const mark=space.locator('#space-scene [data-space-lamp-name="'+id+'"]');
        assert.equal(await mark.count(),1,label);
        assert.ok(await mark.isVisible());
        assert.equal(await mark.textContent(),label);
        const lamp=space.locator('#space-scene [data-space-lamp="'+id+'"][role=button]');
        assert.ok((await lamp.getAttribute('aria-label')).includes(label));
        assert.equal(await lamp.getAttribute('data-lamp-state'),id==='g1'?'on':'off');
      }
    });
    if(mode==='plan') await check('房間平面上不同名的每個燈也有自己的固定燈號',async()=>{
      for(const n of [4,5,6]) {
        const label=space.locator('#space-scene [data-space-lamp-name="g'+n+'"]');
        assert.equal(await label.count(),1);
        assert.ok(await label.isVisible());
        assert.equal(await label.textContent(),String(n));
      }
    });
    if(mode==='3d') await save('space');
  }
  await activate(space.locator('#space-scene [data-space-lamp="g3"][role="button"]'));
  const dialog=space.locator('#space-downlight-dialog[open]');
  await check('點 3 號可查看其崁燈並切到 1 號，資料 ID、號碼及亮滅一致',async()=>{
    assert.equal(await dialog.locator('#space-downlight-select option:checked').innerText(),'3 號 主燈');
    assert.equal(await dialog.locator('#space-downlight-status').getAttribute('data-state'),'off');
    await dialog.locator('#space-downlight-select').selectOption('g1');
    assert.equal(await dialog.locator('#space-downlight-select option:checked').innerText(),'1 號 主燈');
    assert.equal(await dialog.locator('#space-downlight-status').getAttribute('data-state'),'on');
    assert.ok((await dialog.locator('#space-downlight-preview svg').getAttribute('aria-label')).includes('1 號 主燈'));
  });
}

async function run(file) {
  const browser=await chromium.launch(), results=[];
  try {
    for(const mobile of [true,false]){
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      const device=mobile?'手機':'桌面';
      try {
        const page=await context.newPage();
        page.setDefaultTimeout(5000);
        await layoutNumbers({page,file,mobile,check:async(label,fn)=>{
          try {await fn();results.push(true);console.log('PASS 8.6l',device,label);}
          catch(error){results.push(false);console.error('FAIL 8.6l',device,label,error.message);}
        }});
      } catch(error){results.push(false);console.error('FAIL 8.6l',device,error.message);}
      finally{await context.close();}
    }
  } finally{await browser.close();}
  return reportChecks(results);
}
module.exports={layoutNumbers};
if(require.main===module) run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
