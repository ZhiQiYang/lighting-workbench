const assert = require('node:assert/strict');

async function arrange({open, act, shot, mobile}) {
  const failures = [];
  const check = (value, message) => { if (!value) failures.push(message); };
  const matches = (text, patterns, where) => {
    for (const pattern of patterns) check(pattern.test(text), where + '缺 ' + pattern + '，實際為 ' + text);
  };
  async function start() {
    const page = await open(), frame = page.frameLocator('#layout-frame');
    await frame.locator('html[data-ready="live"] #plan').waitFor({state:'attached'});
    await act(page.locator('[data-workbench-welcome-dialog][open] [data-start-project="demo"]'));
    await frame.locator('#plan [data-item="lamp:g6"]').waitFor();
    await act(frame.locator('#geometry-open'));
    const dialog = frame.locator('#geometry-editor[open]');
    const action = name => dialog.locator('[data-ge-action="'+name+'"]').last();
    const tab = name => act(dialog.locator('[data-ge-tab="'+name+'"]'));
    const chip = name => dialog.locator('[data-ge-chip="'+name+'"]');
    const state = () => page.evaluate(() => {
      const h = LightingProjectHost.getHistory();
      return {layout:LightingProjectHost.get().layout, cursor:h.cursor, label:h.entries[h.cursor-1]?.label};
    });
    await tab('room');
    return {page,frame,dialog,action,tab,chip,state};
  }
  const moved = (a,b) => a.lamps.filter(l => {
    const other=b.lamps.find(x=>x.id===l.id);
    return other && (l.x!==other.x || l.y!==other.y);
  }).length;
  const step = async (t, variant, expected, count) => {
    await act(t.action('apply'));
    await t.dialog.waitFor({state:'hidden'});
    const receipt=t.frame.locator('[data-history-notice]:visible');
    await receipt.waitFor();
    matches(await receipt.innerText(),expected,'套用提示');
    await shot(t.page,variant);
    const after=await t.state();
    matches(after.label,expected,'共用歷程');
    check(after.cursor===count+1,'每次套用是一筆操作');
    return after.layout;
  };
  const l = await start(), before=await l.state();
  await act(l.action('shape-l')); await l.tab('layout');
  await shot(l.page); await shot(l.page,'L型草稿');
  const chips=await l.dialog.locator('[data-ge-chips]').innerText();
  const shapeTerms=[/L\s*型/i,/移除.*燈具\s*6|燈具\s*6.*移除/,/2\s*條.*(?:線|接線)/];
  matches(chips,shapeTerms,'L 型膠囊');
  const wires=before.layout.wires.filter(w=>[w.from,w.to].some(p=>p.startsWith('lamp:g6:')));
  assert.equal(wires.length,2,'案例的燈具 6 必須真的連有兩條線');
  const list=l.dialog.locator('[data-ge-wire-id]');
  if(await list.count()) {
    const rows=await list.evaluateAll(nodes=>Object.fromEntries(nodes.map(n=>[n.dataset.geWireId,n.textContent])));
    const ports=await l.frame.locator('#plan').evaluate(()=>LayoutModel.endpoints(parent.LightingProjectHost.get().layout));
    for (const w of wires) {
      const row=rows[w.id] || '';
      check(row.includes(ports[w.from].label) && row.includes(ports[w.to].label),'接線清單缺 '+w.id+' 的真實兩端');
    }
  } else failures.push('移除清單應列兩條實際導線與端點');
  await act(l.action('review-removal'));
  await l.dialog.locator('[data-ge-field="allowRemove"]').scrollIntoViewIfNeeded();
  await shot(l.page,'移除接線清單');
  assert.ok(await l.dialog.locator('[data-ge-field="allowRemove"]').isChecked(), '確認移除應核准目前列出的燈與接線');
  const result=await step(l,'套用L型',shapeTerms,before.cursor);
  assert.equal(result.room.outline.length,6); assert.equal(result.lamps.length,5);
  assert.ok(wires.every(w=>!result.wires.some(other=>other.id===w.id)));
  check(chips.includes(moved(before.layout,result)+' 盞燈重新排位'),'L 型重新排位數應和實際既有燈位一致');
  if (mobile) {
    await act(l.frame.locator('[data-workbench-file]>summary'));
    await act(l.frame.locator('[data-file-history]'));
  } else await act(l.frame.locator('[data-open-history]'));
  const history=l.frame.locator('dialog[data-history-dialog][open]');
  matches(await history.innerText(),shapeTerms,'畫面上的操作紀錄');
  await shot(l.page,'L型操作紀錄');

  const s=await start(), startSlant=await s.state();
  await act(s.action('shape-custom'));
  await s.dialog.locator('[data-ge-field="selection"]').selectOption('vertex:1');
  await s.dialog.locator('[data-ge-field="vertexX"]').fill('3.5');
  await s.tab('layout');
  const slantPreview=await s.dialog.locator('[data-ge-chips]').innerText();
  await shot(s.page,'斜牆草稿');
  await act(s.dialog.locator('[data-ge-field="allowRemove"]'));
  const slanted=await step(s,'套用斜牆',[/自訂輪廓|斜牆/,/移除/],startSlant.cursor);
  const removed=startSlant.layout.lamps.filter(l=>!slanted.lamps.some(other=>other.id===l.id));
  assert.equal(removed.length,2,'斜牆案實際刪除兩盞');
  for (const lamp of removed) {
    matches(slantPreview,[new RegExp('燈具\\s*'+lamp.number)],'斜牆預覽');
  }

  const a=await start(), old=await a.state();
  await a.tab('layout'); await a.dialog.locator('[data-ge-field="x.count"]').fill('4');
  await shot(a.page,'新增未接燈');
  const addText=await a.dialog.locator('[data-ge-chips]').innerText();
  const addTerms=[/新增\s*2\s*盞/,/未接線/];
  matches(addText,addTerms,'4 × 2 膠囊');
  const keep=a.chip('placement').getByRole('button');
  if(await keep.count()) {
    await act(keep);
    check(await a.chip('added').count()===1 && await a.chip('placement').count()===0,'取消重新排位後應保留新增');
  } else failures.push('重新排位缺獨立取消');
  const added=await step(a,'套用新增', addTerms,old.cursor);
  const newIds=new Set(added.lamps.filter(l=>!old.layout.lamps.some(o=>l.id===o.id)).map(l=>l.id));
  assert.equal(newIds.size,2); assert.deepEqual(added.wires,old.layout.wires);
  check(moved(old.layout,added)===0,'取消排位後既有燈的座標應保留');

  const c=await start(); await c.dialog.locator('[data-ge-field="width"]').fill('7');
  await act(c.action('shape-l')); await c.tab('layout');
  const discard=c.chip('outline').getByRole('button');
  if(await discard.count()) {
    await act(discard);
    check(await c.chip('outline').count()===0 && await c.chip('size').count()===1,'不改輪廓只取消 L 型、保留寬度');
    await shot(c.page,'取消輪廓');
  } else failures.push('輪廓缺獨立取消');
  const d=await start(); await d.tab('layout'); await d.dialog.locator('[data-ge-field="x.count"]').fill('4');
  const noAdd=d.chip('added').getByRole('button');
  if(await noAdd.count()) {
    await act(noAdd); check(await d.chip('added').count()===0 && await d.chip('placement').count()===1,'不新增仍保留既有燈重新排位');
    await shot(d.page,'保留原燈數');
    const before=await d.state(), applied=await step(d,'套用排位',[/重新排位/],before.cursor);
    assert.deepEqual(applied.lamps.map(l=>l.id),before.layout.lamps.map(l=>l.id));assert.ok(moved(before.layout,applied)>0);
  } else failures.push('新增缺獨立取消');
  const r=await start(); await act(r.action('shape-l')); await r.tab('layout');
  const noRemove=r.chip('removed').getByRole('button');
  if(await noRemove.count()) {
    await act(noRemove);
    check(await r.chip('removed').count()===0 && await r.chip('outline').count()===1,'不移除保留輪廓草稿');
    check(await r.dialog.locator('[data-ge-field="allowRemove"]:visible').count()===0,'保留燈時應解除接線刪除確認');
    matches(await r.dialog.innerText(),[/燈具\s*6.*(?:調整|輪廓外)/],'保留現場燈位的預覽警示');
    assert.equal(await r.dialog.locator('[data-ge-retained-warning="g6"]').count(),1,'保留燈具 6 在原安裝點，顯示待調整標記');
    assert.equal(await r.dialog.locator('[data-ge-rejected]').count(),0,'保留原燈後圖面不顯示略過符號');
    assert.match(await r.dialog.locator('[data-ge-retained-key]').innerText(),/保留原燈.*待調整/);
    await shot(r.page,'保留原接線');
    const before=await r.state(), applied=await step(r,'套用保留接線',[/L\s*型/i,/燈具\s*6\s*需調整位置/],before.cursor);
    assert.deepEqual(applied.lamps.map(l=>l.id),before.layout.lamps.map(l=>l.id));assert.deepEqual(applied.wires,before.layout.wires);
  } else failures.push('移除缺獨立取消');
  assert.deepEqual(failures,[]);
}
module.exports.cases=[{id:'S2',title:'個別取消輪廓、排位、增減燈與逐條接線，提示和紀錄對應實作',run:arrange}];
