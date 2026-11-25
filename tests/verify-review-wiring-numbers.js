// A visible lamp number belongs to the fixture, including when another fixture has the same name.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function wiringNumbers({page,mobile,file,check,save=async()=>{}}) {
  const activate = locator => mobile ? locator.tap() : locator.click();
  await seedLegacyWorkbench(page);
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.frameLocator('#layout-frame').locator('#plan').waitFor();
  await page.evaluate(() => {
    const L=LayoutModel, P=LightingProject;
    let layout=L.setLampCount(L.defaultState(),4);
    layout.wires=[];
    layout.lamps[2].id='g40';layout.lamps[3].id='g70';
    layout.lamps[2].name=layout.lamps[3].name='主燈';
    layout.nextLampId=71;
    layout=L.connect(layout,'ic:blue','lamp:g40:a');
    layout=L.connect(layout,'lamp:g40:a','lamp:g70:a');
    layout=L.connect(layout,'box:neutral','lamp:g40:b');
    layout=L.connect(layout,'box:neutral','lamp:g70:b');
    const initial=P.fromLayout(layout);
    LightingProjectHost.replace(initial);
    LightingProjectHost.update(p=>P.replaceLayout(p,L.removeLamp(p.layout,'g2')));
  });
  await page.reload();
  const frame=await navigate(page,'simulator',activate), board=frame.locator('#board');
  const group=id=>board.locator('[data-lamp="'+id+'"]');
  await group('g40').waitFor();
  await check('刪除第 2 號再重開，圖卡與各接腳仍可區分 3、4 號主燈',async()=>{
    for(const [id,number] of [['g40',3],['g70',4]]) {
      const label=number+' 號 主燈';
      const card=group(id).locator('[data-edit-lamp]');
      assert.ok((await card.getAttribute('aria-label')).includes(label));
      const visibleName=(await card.locator('.lamp-name').allTextContents()).join(' ');
      assert.ok(visibleName.includes(number+' 號') && visibleName.includes('主燈'),visibleName);
      for(const pin of ['a','b']) {
        const desc=await group(id).locator('[data-terminal="'+pin+'"]').getAttribute('aria-label');
        assert.ok(desc.includes(label+' '+pin.toUpperCase()+' 端'),desc);
        assert.doesNotMatch(desc,/\bg(?:40|70)\b/);
      }
    }
  });
  await save('board');
  await activate(group('g40').locator('[data-edit-lamp]'));
  await check('點燈後抽屜顯示固定燈號與完整自訂名稱',async()=>{
    assert.equal(await frame.locator('#lamp-drawer-title').textContent(),'3 號 主燈');
  });
  await save('drawer');
  await activate(frame.locator('#lamp-inline-dismiss'));
  const overview=frame.locator('#organize-wires');
  const menu=overview.locator('xpath=ancestor::details[not(@open)]/summary');
  if(await menu.count()) await activate(menu.first());
  await activate(overview);
  const sheet=frame.locator('#wiring-overview-dialog[open]');
  await check('接線表兩端用相同永久號，跳線可以明確辨識另一盞同名燈',async()=>{
    for(const [id,number,otherId,otherNumber] of [['g40',3,'g70',4],['g70',4,'g40',3]]) {
      const row=sheet.locator('[data-overview-lamp="'+id+'"]');
      assert.equal(await row.locator('h3').textContent(),number+' 號 主燈');
      assert.ok((await row.locator('[data-peer-port="lamp:'+otherId+':a"]').innerText()).includes(otherNumber+' 號 主燈 A 端'));
      assert.doesNotMatch(await row.innerText(),/\bg(?:40|70)\b/);
    }
  });
  await save('sheet');
}
async function longNumbers(page) {
  await page.evaluate(() => {
    let layout=LayoutModel.setLampCount(LayoutModel.defaultState(),3);
    layout.wires=[];
    layout.lamps.forEach((lamp,i)=>{lamp.number=8123456789012300+i;lamp.name='主燈';});
    for(const lamp of layout.lamps) layout=LayoutModel.connect(layout,'ic:blue','lamp:'+lamp.id+':a');
    LightingProjectHost.replace(LightingProject.fromLayout(layout));
  });
  await page.reload();
  const frame=await navigate(page,'simulator',button=>button.tap());
  const tidy=frame.locator('#tidy-circuit');
  if(await tidy.getAttribute('aria-pressed')!=='true')await tidy.tap();
  const cards=await frame.locator('#board [data-lamp]').evaluateAll(groups=>groups.map(group=>{
    const card=group.querySelector('.lamp-card').getBoundingClientRect();
    const lines=[...group.querySelectorAll('.lamp-name')].map(text=>text.textContent);
    return {id:group.dataset.lamp,top:card.top,bottom:card.bottom,lines};
  }).sort((a,b)=>a.top-b.top));
  assert.equal(cards.length,3);
  for(let i=1;i<cards.length;i++){
    const gap=cards[i].top-cards[i-1].bottom;
    assert.ok(gap>=0,cards[i-1].id+' 與 '+cards[i].id+' 燈卡垂直間距 '+gap.toFixed(2)+'px');
  }
  for(let i=0;i<cards.length;i++){
    const card=cards[i];
    assert.ok(card.lines.join('').includes(String(8123456789012300+i)),card.lines.join(' / '));
    assert.ok(card.lines.includes('主燈'),card.lines.join(' / '));
  }
}
async function run(file) {
  const browser=await chromium.launch(), results=[];
  try {
    for(const mobile of [true,false]){
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      const which=mobile?'手機':'桌面';
      try{
        const page=await context.newPage();page.setDefaultTimeout(10000);
        const errors=[];page.on('pageerror',e=>errors.push(e.message));
        await wiringNumbers({page,file,mobile,check:async(name,fn)=>{
          try{await fn();results.push(true);console.log('PASS',which,name);}
          catch(e){results.push(false);console.error('FAIL',which,name,e.message);}
        }});
        if(mobile){
          try{await longNumbers(page);results.push(true);console.log('PASS',which,'16 位永久號完整顯示，相鄰整線燈卡無交疊');}
          catch(e){results.push(false);console.error('FAIL',which,'長號整線燈卡',e.message);}
        }
        assert.deepEqual(errors,[]);
      }catch(e){results.push(false);console.error('FAIL',which,e.message);}
      finally{await context.close();}
    }
  }finally{await browser.close();}
  return reportChecks(results);
}
module.exports={wiringNumbers};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
