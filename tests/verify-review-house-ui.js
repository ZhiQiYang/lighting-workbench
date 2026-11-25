// B2: count physical lamps per room, including inactive rooms with the same local IDs.
const {seedLegacyWorkbench, selectRoom} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');
const {manager,overview} = require('./verify-review-unassigned');

function houseFixture(grouped) {
  const P=LightingProject, L=LayoutModel;
  function lights(roomName){
    let layout=L.defaultState();
    if(grouped) layout.lamps=layout.lamps.slice(0,3).map((lamp,index)=>({
      ...lamp,quantity:index+1,name:index===1 ? roomName+'壁燈' : lamp.name
    }));
    layout=L.connect(layout,'box:control','ic:red');
    layout=L.connect(layout,'box:neutral','ic:neutral');
    for(const lamp of layout.lamps){
      layout=L.connect(layout,'ic:blue','lamp:'+lamp.id+':a');
      layout=L.connect(layout,'box:neutral','lamp:'+lamp.id+':b');
    }
    return layout;
  }
  let project=P.fromLayout(lights('房間 1'));
  const first=project.activeRoomId;
  project=P.addRoom(project,'臥室');
  const second=project.activeRoomId;
  project=P.replaceLayout(project,lights('臥室'),project.layout);
  project=P.switchRoom(project,first);
  project=P.assignRoomBranch(project,first,'d3');
  project.panel=PanelModel.add(project.panel,'rcd');
  LightingProjectHost.replace(project);
  return {first,second};
}

async function storedAssignments(page,ids) {
  return page.evaluate(({first,second})=>{
    const p=LightingProjectHost.get();
    return [first,second].map(id=>{
      const {layout,assignments}=LightingProject.roomSnapshot(p,id);
      return [...new Set(layout.lamps.map(lamp=>assignments[lamp.id]??null))];
    });
  },ids);
}

async function houseFlow({page,mobile,grouped=true,check,save=async()=>{}}) {
  const activate=locator=>mobile ? locator.tap() : locator.click();
  await page.frameLocator('#layout-frame').locator('#plan [data-item="lamp:g1"]').waitFor();
  const rooms=await page.evaluate(houseFixture,grouped);
  await activate(page.frameLocator('#layout-frame').locator('.studio-nav a:visible').filter({hasText:'配電盤'}).first());
  const panel=page.frameLocator('#panel-frame');
  await panel.locator('.studio-nav:visible').waitFor();
  const inspector=panel.locator('#panel-inspector');
  const phoneCard=id=>panel.locator('[data-mobile-device="'+id+'"]:visible');
  const isPhoneList=async()=>mobile && await phoneCard('d3').count()>0;
  const connections=async()=>page.evaluate(()=>LightingProjectHost.get().panel.wires
    .filter(w=>[w.from,w.to].some(port=>port.startsWith('d3:')))
    .map(w=>[w.id,w.from,w.to]).sort());
  let removedConnections;
  const getOverview=async()=>{
    if (await isPhoneList()) return panel.locator('#panel-mobile-list:visible');
    await overview(page,activate);
    return inspector;
  };
  async function branchDetail() {
    const list=await getOverview();
    const card=phoneCard('d3');
    if (mobile && await card.count()) {
      if (await card.getAttribute('aria-expanded')!=='true') await activate(card);
    }
    else await activate(list.locator('[data-select-part="d3"]').first());
    await inspector.locator('#panel-rename-form').waitFor({state:'attached'});
    return inspector;
  }
  const checkedText=async (element,rx,message)=>{
    assert.ok(await element.count(),message);
    assert.match(await element.first().innerText(),rx,message);
  };
  async function countRows(root,total,roomIds) {
    assert.ok(await root.count(),'缺少全屋燈具明細');
    await checkedText(root.locator('[data-branch-total]'),new RegExp('(?:^|\\D)'+total+'\\s*盞(?:$|\\D)'),'合計實際盞數');
    const rows=root.locator('[data-room-load]');
    assert.equal(await rows.count(),roomIds.length,'每顆 IC 一列');
    for(const rid of roomIds) {
      const row=root.locator('[data-room-load="'+rid+'"]');
      const content=await row.innerText();
      assert.match(content, rid===rooms.first ? /房間 1/ : /臥室/);
      assert.match(content,/WS-5003/);
      assert.match(content,/6\s*盞/);
      assert.match(content,/燈具\s*1/,'應列出該房的實際燈具');
      if (grouped) assert.ok(content.includes((rid===rooms.first?'房間 1':'臥室')+'壁燈'),'重複燈號仍顯示所屬房間的燈名');
    }
  }
  async function counts(expected,owners) {
    const list=await getOverview();
    if (await isPhoneList()) {
      const content=await phoneCard('d3').innerText();
      for (const rid of owners) assert.match(content,new RegExp((rid===rooms.first?'房間 1':'臥室')+'.*?6\\s*盞','s'));
      assert.equal(await phoneCard('d3').locator('[data-card-room]').count(),owners.length);
      if (!owners.includes(rooms.second)) assert.doesNotMatch(content,/臥室/);
      await checkedText(phoneCard('d2'),/沒有接任何 IC.*0\s*盞/s,'沒有 IC 的分路實際顯示零盞');
      await checkedText(list.locator('.mobile-panel-intro'),new RegExp('已接分路\\s*'+expected+'\\s*盞'),'盤面縮圖說明的全屋已指派盞數');
      if (owners.length===1) assert.match(await panel.locator('[data-unassigned-room="'+rooms.second+'"]:visible').innerText(),/6\s*盞/);
      return;
    }
    const circuits=list.locator('[data-branch-overview="d3"]');
    // Also read the old v4.29 row so a failure records the displayed count.
    if (!await circuits.count()) throw Error('目前盤內總覽：'+await list.locator('[data-select-part="d3"]').first().innerText());
    await countRows(circuits,expected,owners);
    const empty=list.locator('[data-branch-overview="d2"]');
    await countRows(empty,0,[]);
    assert.match(await empty.innerText(),/沒有接任何 IC/);
    if (owners.length===1) assert.match(await list.locator('[data-unassigned-room="'+rooms.second+'"]').innerText(),/臥室.*6\s*盞/s);
  }
  async function pictureLabels(board,quantity) {
    const errors=[];
    for(const [id,name,expected] of [['d2','客廳照明',0],['d3','房間照明',quantity]]) {
      const labels=board.locator('[data-part="'+id+'"] text');
      const plaque=(await labels.allTextContents()).find(text=>text.includes(name));
      if (!plaque || !new RegExp('(?:^|\\D)'+expected+'\\s*盞').test(plaque)) {
        errors.push(name+' 應顯示 '+expected+' 盞，實際為「'+(plaque||'無標籤')+'」');
      }
    }
    assert.deepEqual(errors,[]);
  }
  async function diagram(quantity) {
    const zoom=panel.locator('#panel-mobile-zoom:visible');
    if (mobile && await zoom.count()) {
      await activate(zoom);
      const board=panel.locator('#panel-board:visible');
      try {
        await pictureLabels(board,quantity);
        if (quantity===6) await save('zoom',board,()=>pictureLabels(board,quantity));
      }
      finally {await activate(panel.locator('#panel-mobile-done'));}
    } else {
      await pictureLabels(panel.locator('#panel-board:visible'),quantity);
    }
  }
  async function confirmRemoval(owners,perform,shot) {
    await branchDetail();
    const remove=inspector.locator('#panel-delete');
    const extra=remove.locator('xpath=ancestor::details[not(@open)]/summary');
    if (await extra.count()) await activate(extra.first());
    await activate(remove);
    const confirm=panel.locator('#panel-confirm[open]');
    await confirm.waitFor();
    const total=owners.length*6;
    const verify=async()=>{
      const text=await confirm.innerText();
      assert.match(text,new RegExp(owners.length+'\\s*顆\\s*IC'),'對話框全文：'+text);
      const submit=confirm.locator('#panel-confirm-apply');
      assert.match(await submit.innerText(),new RegExp(total+'\\s*盞.*未指派'));
      for(const rid of owners){
        const row=confirm.locator('[data-affected-room="'+rid+'"]');
        await checkedText(row,rid===rooms.first ? /房間 1/ : /臥室/,'列出受影響房間');
        assert.match(await row.innerText(),/WS-5003/);
        assert.match(await row.innerText(),/6\s*盞/);
      }
      if (owners.length===1) await checkedText(confirm.locator('[data-unaffected-room="'+rooms.second+'"]'),/臥室.*沒有接在這條分路.*不受影響/s,'列出未受影響房間');
    };
    await check('移除確認顯示 '+owners.length+' 顆 IC、'+total+' 盞及各房影響',verify);
    await save(shot,confirm,verify);
    removedConnections=await connections();
    assert.ok(removedConnections.length,'測試分路需實際接有導線');
    await activate(confirm.locator(perform?'#panel-confirm-apply':'#panel-confirm-cancel'));
  }
  async function undoRemoval(expected) {
    await check('移除分路後受影響的 IC 已解除指派',async()=>{
      assert.deepEqual(await storedAssignments(page,rooms),[[null],[null]]);
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().panel.devices.some(d=>d.id==='d3')),false);
      assert.deepEqual(await connections(),[]);
    });
    const undo=panel.locator('#panel-undo');
    await activate(undo);
    await check('從頁首復原分路與每一房的原指派',async()=>{
      assert.deepEqual(await storedAssignments(page,rooms),expected);
      assert.equal(await page.evaluate(()=>LightingProjectHost.get().panel.devices.some(d=>d.id==='d3')),true);
      assert.deepEqual(await connections(),removedConnections);
    });
  }
  await check('從已指派房間看全屋總覽仍是六盞，另一條分路零盞',()=>counts(6,[rooms.first]));
  await getOverview();
  const dialog=await manager(page,activate);
  await selectRoom(dialog,rooms.second,activate);
  await check('切到未指派臥室，總數和各 IC 亮燈歸屬保持',async()=>{
    assert.equal(await page.evaluate(()=>LightingProjectHost.get().activeRoomId),rooms.second);
    await counts(6,[rooms.first]);
  });
  if (await isPhoneList()) {
    const summary=panel.locator('.mobile-panel-intro');
    await save('summary',summary,async()=>assert.match(await summary.innerText(),/全屋\s*2\s*間.*2\s*顆 IC.*12\s*盞燈.*已接分路\s*6\s*盞/s));
  }
  await check('未指派房間所見的真實盤面仍標示零盞和六盞',()=>diagram(6));
  await save('overview',await isPhoneList()?phoneCard('d3'):inspector.locator('[data-branch-overview="d3"]'),()=>counts(6,[rooms.first]));
  const detail=await branchDetail();
  const detailRoot=detail.locator('[data-branch-lamps="d3"]');
  await check('未指派臥室仍看得到另一房的分路清單',()=>countRows(detailRoot,6,[rooms.first]));
  await save('detail',detailRoot,()=>countRows(detailRoot,6,[rooms.first]));
  await confirmRemoval([rooms.first],true,'remove-one');
  await undoRemoval([['d3'],[null]]);
  const list=await getOverview();
  const red=list.locator('[data-unassigned-room="'+rooms.second+'"]:visible');
  await activate(red.locator('summary'));
  await red.locator('select[name=branch]').selectOption('d3');
  await activate(red.locator('button[type=submit]'));
  await check('把臥室整顆 IC 接到同一條分路，合計十二盞',()=>counts(12,[rooms.first,rooms.second]));
  await check('兩房合併後，真實盤面分路標籤顯示十二盞',()=>diagram(12));
  await branchDetail();
  await check('合併後分路清單兩房各六盞',()=>countRows(detailRoot,12,[rooms.first,rooms.second]));
  const assign=detail.locator('[data-b2-disclosure="assign"]');
  const bedroom=assign.getByRole('checkbox',{name:/臥室/});
  await check('直接改指派後清單仍展開、焦點保留，兩房燈數及回饋同步更新',async()=>{
    if (!await assign.evaluate(node=>node.open)) await activate(assign.locator('summary'));
    for(const selected of [false,true]){
      await activate(bedroom);
      assert.equal(await assign.evaluate(node=>node.open),true);
      assert.equal(await bedroom.isChecked(),selected);
      assert.equal(await bedroom.evaluate(node=>node.ownerDocument.activeElement===node),true);
      await countRows(detailRoot,selected?12:6,selected?[rooms.first,rooms.second]:[rooms.first]);
      assert.match(await panel.locator('[data-history-notice]:visible').innerText(),selected?/接到分路/:/解除指派/);
    }
  });
  await save('detail-two',detailRoot,()=>countRows(detailRoot,12,[rooms.first,rooms.second]));
  await check('指派提示仍顯示時可讀完整「更多」文字，也可點開並收合',async()=>{
    const more=detail.locator('[data-b2-disclosure="more"]');
    const toggle=more.locator(':scope > summary');
    // Bring the next action into view after assigning. On mobile it can be at
    // the foot of the view; hit testing alone cannot see pointer-events:none overlays.
    await toggle.evaluate(node=>node.scrollIntoView({block:'end',behavior:'instant'}));
    const geometry=await toggle.evaluate(node=>{
      const feedback=document.querySelector('[data-history-notice]');
      const bounds=feedback.getBoundingClientRect();
      const text=document.createRange();
      text.selectNodeContents(node);
      const rects=Array.from(text.getClientRects()).filter(r=>r.width>0 && r.height>0);
      const inView=r=>r.left<innerWidth && r.top<innerHeight && r.right>0 && r.bottom>0;
      const overlap=rects.reduce((area,r)=>area+Math.max(0,Math.min(r.right,bounds.right)-Math.max(r.left,bounds.left))
        *Math.max(0,Math.min(r.bottom,bounds.bottom)-Math.max(r.top,bounds.top)),0);
      return {visibleFeedback:!feedback.hidden && !!feedback.textContent.trim() && inView(bounds),
        visibleText:rects.length>0 && rects.every(inView), overlap:Math.round(overlap)};
    });
    assert.equal(geometry.visibleFeedback,true,'操作必須發生在提示仍出現在畫面時');
    assert.equal(geometry.visibleText,true,'「更多」文字必須位於畫面內');
    const wasOpen=await more.evaluate(node=>node.open);
    await activate(toggle);
    assert.equal(await more.evaluate(node=>node.open),!wasOpen);
    await activate(toggle);
    assert.equal(await more.evaluate(node=>node.open),wasOpen);
    assert.equal(geometry.overlap,0,'指派提示與「更多」文字重疊 '+geometry.overlap+' 平方像素');
  });
  await confirmRemoval([rooms.first,rooms.second],true,'remove-two');
  await undoRemoval([['d3'],['d3']]);
}

async function run(file) {
  const browser=await chromium.launch();
  const checks=[];
  try {
    for(const mobile of [false,true]) {
      const name=mobile?'手機':'桌面';
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        const page=await context.newPage();
        page.setDefaultTimeout(5000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await houseFlow({page,mobile,check:async(title,verify)=>{
          try{await verify();checks.push(true);console.log('PASS 8.3u',name,title);}
          catch(error){checks.push(false);console.log('FAIL 8.3u',name,title,'→',error.message.replace(/\s+/g,' ').slice(0,450));}
        }});
      } catch(error){checks.push(false);console.log('FAIL 8.3u',name,'操作流程 →',error.message);}
      finally{await context.close();}
    }
  } finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={houseFlow};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
