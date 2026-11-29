// The host owns the first-run dialog, so no iframe can dismiss it by navigating.
function installWorkbenchWelcome(store, controls, currentFrame) {
  const D=document, P=window.LightingProject;
  const styles=D.createElement('style');
  styles.textContent=`
dialog[data-workbench-welcome-dialog]{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(640px,calc(100% - 32px));height:max-content;max-height:calc(100dvh - 32px);overflow:auto;padding:0;border:1px solid #2a4365;border-radius:16px;background:#0f1d2e;color:#f8fafc;box-shadow:0 24px 56px #0008;font:400 14px/1.45 -apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif}
dialog[data-workbench-welcome-dialog]::backdrop,dialog[data-welcome-preview]::backdrop{background:rgba(2,6,12,.6);backdrop-filter:none}
[data-workbench-welcome-dialog] *,dialog[data-welcome-preview] *{box-sizing:border-box}
[data-workbench-welcome-dialog] [hidden]{display:none!important}
[data-workbench-welcome-dialog] button{font:inherit;cursor:pointer;color:inherit}
[data-workbench-welcome-dialog] button:focus-visible,dialog[data-welcome-preview] button:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
[data-workbench-welcome-dialog] .welcome-head{text-align:center;padding:24px 24px 4px}
[data-workbench-welcome-dialog] .welcome-logo{margin:0 auto 10px;width:44px;height:44px;border-radius:6px;border:1px solid #38bdf8;display:grid;place-items:center;color:#38bdf8;background:#0e314b}
[data-workbench-welcome-dialog] svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
[data-workbench-welcome-dialog] .welcome-logo svg{width:24px;height:24px}
[data-workbench-welcome-dialog] h2{margin:0;font-size:22px;color:#f8fafc}
[data-workbench-welcome-dialog] #welcome-project-title:focus{outline:none}
[data-workbench-welcome-dialog] .welcome-head p{margin:4px 0 0;font-size:14px;color:#a8c0d8}
[data-workbench-welcome-dialog] .welcome-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:16px 24px}
[data-workbench-welcome-dialog] .welcome-choice{display:flex;flex-direction:column;gap:6px;width:100%;min-height:180px;padding:16px;border-radius:16px;border:1px solid #2a4365;background:#07111e;text-align:left}
[data-workbench-welcome-dialog] .welcome-choice:hover,[data-workbench-welcome-dialog] [data-start-project=demo]{border-color:#38bdf8}
[data-workbench-welcome-dialog] .welcome-choice strong{display:flex;align-items:center;gap:8px;font-size:18px;font-weight:700}
[data-workbench-welcome-dialog] .welcome-desc{font-size:14px;color:#a8c0d8}
[data-workbench-welcome-dialog] .welcome-loads{display:flex;flex-direction:column;gap:4px;margin-top:4px}
[data-workbench-welcome-dialog] .welcome-loads span{display:flex;align-items:center;gap:6px;font-size:12px}
[data-workbench-welcome-dialog] .welcome-loads i{display:inline-block;width:10px;height:10px;border-radius:50%;background:#facc15;flex:none}
[data-workbench-welcome-dialog] .welcome-loads span+span i{background:#3b82f6}
[data-workbench-welcome-dialog] .welcome-go{margin-top:auto;color:#38bdf8;font-weight:700;font-size:14px}
[data-workbench-welcome-dialog] .welcome-files{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:0 24px 20px;font-size:12px;color:#a8c0d8}
[data-workbench-welcome-dialog] .welcome-files button{min-height:44px;margin:0;padding:0 8px;color:#38bdf8;background:transparent;border:0;font-size:14px;font-weight:700}
[data-workbench-welcome-dialog] [data-welcome-close]{position:absolute;right:8px;top:8px;display:grid;place-items:center;width:44px;height:44px;border:0;border-radius:6px;background:#182b42;color:#f8fafc}
[data-workbench-welcome-dialog] .welcome-confirm{padding:16px 24px 22px}
[data-workbench-welcome-dialog] .welcome-confirm p{margin:0 0 16px;font-size:16px}
[data-workbench-welcome-dialog] .welcome-confirm div{display:flex;justify-content:flex-end;gap:8px}
[data-workbench-welcome-dialog] .welcome-confirm button,dialog[data-welcome-preview] button{min-height:44px;padding:0 14px;border:1px solid #2a4365;background:#182b42;color:#f8fafc;border-radius:6px;font-family:inherit;font-size:14px;font-weight:700;line-height:1.3}
[data-workbench-welcome-dialog] [data-welcome-confirm],dialog[data-welcome-preview] button.primary{background:#38bdf8;color:#041e2e;border-color:#38bdf8}
[data-workbench-welcome-dialog] [role=alert]{padding:0 24px 14px;margin:0;color:#fca5a5}
dialog[data-welcome-preview]{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(1000px,calc(100% - 20px));max-height:calc(100dvh - 20px);padding:16px;overflow:auto;background:#0f1d2e;color:#f8fafc;border:1px solid #2a4365;border-radius:16px;font:400 14px/1.45 -apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif}
dialog[data-welcome-preview] .project-import-heading,dialog[data-welcome-preview] .project-import-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}
dialog[data-welcome-preview] h2{font-size:18px;margin:0}
dialog[data-welcome-preview] .project-import-summaries{display:grid;grid-template-columns:1fr 1fr;gap:12px}
dialog[data-welcome-preview] .project-import-summary{min-width:0;background:#07111e;border:1px solid #2a4365;border-radius:12px;padding:10px}
dialog[data-welcome-preview] .project-import-preview svg{display:block;width:100%;height:auto;max-height:180px}
dialog[data-welcome-preview] .project-import-actions{justify-content:flex-end;flex-wrap:wrap}
dialog[data-welcome-preview] .project-import-error{color:#fca5a5}
@media(max-width:600px){
[data-workbench-welcome-dialog] .welcome-head{padding:20px 16px 0}
[data-workbench-welcome-dialog] .welcome-choices{grid-template-columns:1fr;padding:12px 16px}
[data-workbench-welcome-dialog] .welcome-choice{min-height:0}
[data-workbench-welcome-dialog] .welcome-files{padding:0 16px 16px;flex-direction:column;align-items:stretch}
dialog[data-welcome-preview] .project-import-summaries{grid-template-columns:1fr}
}
`;
  D.head.append(styles);
  const dialog=D.createElement('dialog');
  dialog.setAttribute('data-workbench-welcome-dialog','');
  dialog.setAttribute('aria-labelledby','welcome-project-title');
  const icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
  dialog.innerHTML=`
<button type="button" data-welcome-close aria-label="關閉" hidden>${icon('M6 6l12 12M18 6 6 18')}</button>
<header class="welcome-head"><div class="welcome-logo">${icon('M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10')}</div><h2 id="welcome-project-title" tabindex="-1">天花布局工作台</h2><p>要從哪裡開始？之後隨時可從「檔案」換。</p></header>
<div class="welcome-choices">
<button type="button" class="welcome-choice" data-start-project="blank"><strong>${icon('M12 5v14M5 12h14')}開新專案</strong><span class="welcome-desc">一間空白的「房間 1」（6 × 4 m），還沒有燈、沒有接線。自己畫房間、排燈。</span><span class="welcome-go">開新專案 →</span></button>
<button type="button" class="welcome-choice" data-start-project="demo"><strong>${icon('M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z')}看示範專案</strong><span class="welcome-desc">已排好燈、接好線，可以直接按段位看燈怎麼亮。每間房只用一個分路：</span><span class="welcome-loads"><span><i></i>房間 1：6 盞燈 → 客廳照明</span><span><i></i>臥室：4 盞燈 → 房間照明</span></span><span class="welcome-go">開啟示範 →</span></button>
</div>
<div class="welcome-files"><span>已有專案檔？</span><button type="button" data-welcome-import>匯入專案資料（JSON）</button><input type="file" accept=".json,application/json" data-welcome-file hidden></div>
<section class="welcome-confirm" hidden><p>目前的專案會被換掉，可以按「復原」換回來。</p><div><button type="button" data-welcome-cancel>取消</button><button type="button" data-welcome-confirm>確認更換</button></div></section>
<p role="alert" hidden></p>`;
  D.body.append(dialog);
  const find=sel=>dialog.querySelector(sel);
  const choices=find('.welcome-choices'), files=find('.welcome-files'), confirm=find('.welcome-confirm');
  const error=find('[role=alert]'),close=find('[data-welcome-close]'),file=find('[data-welcome-file]');
  let expected, choice, origin='layout', firstOpening=false, reviewer;
  function showError(e){error.textContent=e.message || String(e);error.hidden=false;}
  function chooseAgain(){
    choice=null;choices.hidden=false;files.hidden=false;confirm.hidden=true;error.hidden=true;
    close.hidden=firstOpening;
  }
  function show(view){
    origin=view || 'layout'; firstOpening=store.status.needsWelcome===true;
    expected=P.revisionKey(store.get());chooseAgain();
    if(!dialog.open)dialog.showModal();
    find('#welcome-project-title').focus();
  }
  function finish(){
    dialog.close();
    const frame=currentFrame();
    frame?.contentDocument?.querySelector('[data-workbench-file] summary')?.focus({preventScroll:true});
  }
  function start(kind){
    try{
      store.startProject(kind,expected,origin);
      finish();
    }catch(e){
      firstOpening=store.status.needsWelcome===true;
      expected=P.revisionKey(store.get());chooseAgain();showError(e);
      find('[data-start-project="'+kind+'"]').focus();
    }
  }
  function handleChoice(kind){
    if(!store.status.needsWelcome && P.hasProjectContent(store.get())){
      choice=kind;choices.hidden=true;files.hidden=true;confirm.hidden=false;error.hidden=true;
      find('[data-welcome-confirm]').textContent=kind==='blank'?'確認開新專案':'確認開啟示範';
      find('[data-welcome-cancel]').focus();
    }else start(kind);
  }
  for(const card of choices.querySelectorAll('[data-start-project]'))card.addEventListener('click',()=>handleChoice(card.dataset.startProject));
  find('[data-welcome-confirm]').addEventListener('click',()=>{if(choice)start(choice);});
  function cancelChoice(){const previous=choice;chooseAgain();find('[data-start-project="'+previous+'"]')?.focus();}
  find('[data-welcome-cancel]').addEventListener('click',cancelChoice);
  close.addEventListener('click',finish);
  dialog.addEventListener('cancel',e=>{
    e.preventDefault();
    if(choice)cancelChoice();
    else if(!firstOpening)finish();
  });
  find('[data-welcome-import]').addEventListener('click',()=>{file.value='';file.click();});
  file.addEventListener('change',async()=>{
    const selected=file.files?.[0];
    if(!selected)return;
    error.hidden=true;
    try{
      // Use the project IO from the loaded workbench. The new dialog belongs to
      // the host so the import preview can sit above the mandatory first choice.
      if(!reviewer){
        const frame=currentFrame() || D.querySelector('iframe:not([hidden])');
        if(!frame)throw new Error('工作頁仍在載入，請稍後再選一次檔案。');
        if(!frame.contentWindow?.ProjectIO){
          await new Promise((resolve,reject)=>{
            const ready=()=>{clearTimeout(timeout);resolve();};
            const timeout=setTimeout(()=>{frame.removeEventListener('load',ready);reject(new Error('匯入工具仍在載入，請再選一次檔案。'));},8000);
            frame.addEventListener('load',ready,{once:true});
          });
        }
        const io=frame.contentWindow?.ProjectIO;
        if(!io)throw new Error('載入匯入工具失敗，請重新開啟工作台。');
        reviewer=io.createImportUI({document:D,getStore:()=>store,onApplied:finish,onError:showError});
        D.querySelector('dialog.project-import-dialog:last-of-type').setAttribute('data-welcome-preview','');
      }
      await reviewer.review(selected);
    }catch(e){showError(e);}
  });
  if(store.status.needsWelcome)show((D.querySelector('iframe:not([hidden])')?.id || 'layout-frame').replace(/-frame$/,''));
  return {open(view){controls.guard(()=>show(view),'開新專案／看示範');}};
}


// Transient cross-view selection. The portable project remains the source of object IDs and assignments.
function createWorkbenchSelection(store) {
  const views = {layout:'燈具布局',simulator:'接線圖',space:'房間建模',panel:'配電盤',rooms:'房間管理'};
  let project = store.get(), selected = null, change = null, sequence = 0;
  const listeners = new Set();
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const byId = (list,id) => list?.find(item => item.id === id);
  const unique = values => [...new Set(values.filter(Boolean))];
  function panelFor(p) { return p.panel || {devices:[], wires:[], assignments:{}}; }
  function wireLamps(wire, layout) {
    // Follow physical junctions and daisy-chained pins. Independent wires that
    // share an IC output or the supply box do not become the same drawn wire.
    const seen = new Set(), lamps = new Set(), queue = [wire.from,wire.to];
    while (queue.length) {
      const port = queue.pop();
      if (seen.has(port)) continue;
      seen.add(port);
      const lamp = /^lamp:([^:]+):[ab]$/.exec(port);
      if (lamp) lamps.add(lamp[1]);
      if (!lamp && !port.startsWith('junction:')) continue;
      for (const w of layout.wires) {
        if (w.from === port) queue.push(w.to);
        if (w.to === port) queue.push(w.from);
      }
    }
    return [...lamps];
  }
  function describe(p, kind, id) {
    if (!id) return null;
    const layout=p.layout, panel=panelFor(p), endpoints=() => LayoutModel.endpoints(layout);
    let label, lampIds=[], branchIds=[], wireIds=[], panelWireIds=[];
    if (kind === 'lamp') {
      const lamp=byId(layout.lamps,id);
      if (!lamp) return null;
      label=window.LampNumbers.label(lamp); lampIds=[id];
    } else if (kind === 'wire') {
      const wire=byId(layout.wires,id);
      if (!wire) return null;
      const ports=endpoints();
      label=(ports[wire.from]?.label || wire.from)+' → '+(ports[wire.to]?.label || wire.to);
      wireIds=[id]; lampIds=wireLamps(wire,layout);
    } else if (kind === 'branch') {
      const branch=byId(panel.devices,id);
      if (branch?.kind !== 'branch') return null;
      label=branch.name; branchIds=[id];
    } else if (kind === 'panel-wire') {
      const wire=byId(panel.wires,id);
      if (!wire) return null;
      const ports=PanelModel.ports(panel);
      label=[wire.from,wire.to].map(key=>{
        const port=ports.find(p=>p.id===key), device=byId(panel.devices,port?.deviceId);
        return port ? [device?.name,port.label].filter(Boolean).join(' ') : key;
      }).join(' → ');
      panelWireIds=[id];
      branchIds=unique([wire.from,wire.to].map(port=>port.split(':')[0]).filter(key=>byId(panel.devices,key)?.kind==='branch'));
    } else return null;
    const branch=byId(p.rooms,p.activeRoomId)?.branchId;
    const connections=window.LightingProject.lampConnections(layout);
    const onController=id=>connections.get(id)?.startsWith('ic');
    if (kind === 'branch' || kind === 'panel-wire') {
      lampIds=branch && branchIds.includes(branch) ? layout.lamps.filter(lamp=>onController(lamp.id)).map(lamp=>lamp.id) : [];
    } else branchIds=branch && lampIds.some(onController) ? [branch] : [];
    return {kind,id,label,lampIds,branchIds,wireIds,panelWireIds};
  }
  function difference(before=[],after=[]) {
    const old=new Map(before.map(item=>[item.id,item])), remaining=new Set(after.map(item=>item.id));
    return [...after.filter(item=>!same(old.get(item.id),item)),...before.filter(item=>!remaining.has(item.id))];
  }
  function electricalChanges(before,after,ids) {
    const signature=lamp=>[lamp.isOn,lamp.status,lamp.reasonCode,lamp.voltageAcross];
    const oldStages=LayoutModel.profileFor(before).stages.length,newStages=LayoutModel.profileFor(after).stages.length;
    for(let index=0;index<Math.max(oldStages,newStages);index++){
      const old=new Map(LayoutModel.evaluate(before,Math.min(index,oldStages-1),true).lamps.map(l=>[l.id,signature(l)]));
      for(const lamp of LayoutModel.evaluate(after,Math.min(index,newStages-1),true).lamps){
        if(!same(old.get(lamp.id),signature(lamp)))ids.add(lamp.id);
      }
    }
  }
  function summarize(prev,next,meta) {
    const oldPanel=panelFor(prev), panel=panelFor(next);
    const devices=difference(oldPanel.devices,panel.devices), panelWires=difference(oldPanel.wires,panel.wires);
    const changedBranches=new Set(devices.filter(d=>d.kind==='branch').map(d=>d.id));
    if (devices.length || panelWires.length) {
      const was=prev.panel && PanelModel.evaluate(prev.panel), now=next.panel && PanelModel.evaluate(next.panel);
      for(const id of unique([...Object.keys(was?.branchPower || {}),...Object.keys(now?.branchPower || {})])) {
        if (was?.branchPower[id]!==now?.branchPower[id]) changedBranches.add(id);
      }
      for(const wire of panelWires) for(const port of [wire.from,wire.to]) {
        const id=port.split(':')[0];
        if (byId(panel.devices,id)?.kind==='branch' || byId(oldPanel.devices,id)?.kind==='branch') changedBranches.add(id);
      }
    }
    const rooms=[], moves=[];
    for(const room of next.rooms) {
      const prior=byId(prev.rooms,room.id);
      if(!prior) continue;
      const before=prior.saved || prev, after=room.saved || next;
      const changedLamps=difference(before.layout.lamps,after.layout.lamps);
      const wires=difference(before.layout.wires,after.layout.wires);
      const ids=new Set(changedLamps.map(l=>l.id));
      const branchMove=prior.branchId!==room.branchId;
      if(branchMove || changedBranches.has(room.branchId) || changedBranches.has(prior.branchId)){
        for(const lamp of after.layout.lamps) ids.add(lamp.id);
      }
      if(branchMove) moves.push({from:prior.branchId,to:room.branchId});
      for(const w of wires) {
        const old=byId(before.layout.wires,w.id), current=byId(after.layout.wires,w.id);
        for(const lamp of [...(old?wireLamps(old,before.layout):[]),...(current?wireLamps(current,after.layout):[])]) ids.add(lamp);
      }
      if(before.layout.profileId!==after.layout.profileId || wires.some(w=>{
        const old=byId(before.layout.wires,w.id), current=byId(after.layout.wires,w.id);
        return old?.from!==current?.from || old?.to!==current?.to;
      }))electricalChanges(before.layout,after.layout,ids);
      const lamps=[...after.layout.lamps,...before.layout.lamps.filter(l=>!byId(after.layout.lamps,l.id))].filter(l=>ids.has(l.id));
      const modelChanged=!same(before.roomModel,after.roomModel);
      if(!lamps.length && !wires.length && !branchMove && !modelChanged && same(before.layout,after.layout)) continue;
      const liveLamps=after.layout.lamps.filter(l=>ids.has(l.id));
      rooms.push({roomId:room.id,roomName:room.name,lamps,lampIds:lamps.map(l=>l.id),liveLampIds:liveLamps.map(l=>l.id),
        liveQuantity:liveLamps.reduce((n,l)=>n+l.quantity,0),
        wireIds:wires.filter(w=>byId(after.layout.wires,w.id)).map(w=>w.id),branchId:room.branchId});
    }
    if(!rooms.length && !devices.length && !panelWires.length) return null;
    const source=meta.view;
    const all=rooms.flatMap(r=>r.lamps.map(l=>({room:r,lamp:l})));
    const quantity=all.reduce((n,item)=>n+item.lamp.quantity,0);
    const names=all.slice(0,3).map(({room,lamp})=>(rooms.length>1?room.roomName+'・':'')+window.LampNumbers.label(lamp)+(lamp.quantity>1?'（'+lamp.quantity+' 盞）':''));
    const compactNames=rooms.length===1 && names.length && names.every(name=>/^燈具 \d+$/.test(name));
    const listed=(compactNames?'燈具 '+names.map(name=>name.slice(3)).join('、'):names.join('、'))+(all.length>3?' 等 '+quantity+' 盞':'');
    let detail=listed;
    const operation=(meta.kind==='undo'?'已復原：':meta.kind==='redo'?'已重做：':'')+meta.label;
    let title=operation || (devices[0]?'已更新'+devices[0].name:all.length===1?'已更新'+names[0]:'已更新'+(quantity?quantity+' 盞燈':'房間設定'));
    let toName='';
    const branchName=(p,id)=>byId(p.devices,id)?.name || '未指派';
    if(moves.length && moves.every(move=>move.to===moves[0].to)){
      toName=branchName(panel,moves[0].to);
      title=quantity+' 盞燈改到「'+toName+'」';
      detail+='（原本：'+unique(moves.map(move=>branchName(oldPanel,move.from))).join('、')+'）';
    }else if(devices.length){
      const deviceNames=devices.map(d=>d.name).join('、');
      title=operation || '已更新'+deviceNames;
      if(!title.includes(deviceNames))title+='「'+deviceNames+'」';
      if(quantity)title+='・影響 '+quantity+' 盞燈';
    }else if(all.length>1){
      title+='・影響 '+quantity+' 盞燈';
    }else if(all.length===1 && !panelWires.length && !rooms.some(r=>r.wireIds.length) &&
      (source==='layout' || source==='simulator')){
      const {room,lamp}=all[0], prior=byId(prev.rooms,room.roomId);
      const old=prior && byId((prior.saved || prev).layout.lamps,lamp.id);
      if(old && old.name!==lamp.name)title='已更新'+window.LampNumbers.label(lamp);
    }else if(!detail && rooms.length) detail=rooms.map(r=>r.roomName).join('、');
    const branchIds=unique([...changedBranches,...moves.flatMap(move=>[move.from,move.to])]).filter(id=>byId(panel.devices,id));
    return {source,title,detail,listed,toName,quantity,rooms,branchIds,panelWireIds:panelWires.filter(w=>byId(panel.wires,w.id)).map(w=>w.id),
      message:(views[source] || '共用專案')+'・'+title+' '+detail};
  }
  function notify() {sequence++; for (const callback of listeners) callback();}
  let located=false;
  function group() {
    const row=change.rooms.find(r=>r.roomId===project.activeRoomId);
    const liveIds=new Set(project.layout.lamps.map(l=>l.id));
    const lampIds=(row?.lampIds || []).filter(id=>liveIds.has(id));
    return {kind:'changes',id:'',label:change.title,lampIds,wireIds:row?.wireIds || [],
      branchIds:unique([...change.branchIds,row?.branchId]),panelWireIds:change.panelWireIds,rooms:change.rooms};
  }
  function snapshot() { return {selection:located && change?group():selected && describe(project,selected.kind,selected.id),source:selected?.source || change?.source,change,located,roomId:project.activeRoomId,sequence,views}; }
  store.subscribe((next,meta) => {
    if(meta?.source==='export') return;
    const prev=project;project=next;
    if(meta?.kind==='load' || prev.id!==next.id || prev.resetToken!==next.resetToken) {selected=null;change=null;located=false;notify();return;}
    if(prev.activeRoomId!==next.activeRoomId) {
      selected=null;
      if(!located || !change?.rooms.some(r=>r.roomId===next.activeRoomId)){change=null;located=false;}
      if(!meta?.view || prev.rooms.length!==next.rooms.length){notify();return;}
    }
    if(!['edit','undo','redo'].includes(meta?.kind) || !meta.view)return;
    if(next.revision===prev.revision && next.updatedAt===prev.updatedAt)return;
    const record=summarize(prev,next,meta);
    if(!record)return;
    record.id=sequence+1;
    change=record;located=false;
    if(selected && !describe(project,selected.kind,selected.id))selected=null;
    if(!selected && record.rooms.length===1 && record.rooms[0].lampIds.length===1 && record.rooms[0].roomId===project.activeRoomId){
      selected={kind:'lamp',id:record.rooms[0].lampIds[0],source:record.source};
    }
    notify();
  });
  return {
    snapshot,
    select(kind,id,source) {
      const target=describe(project,kind,id);
      if (!target)return;
      if(change){
        const affected=group();
        const key={lamp:'lampIds',wire:'wireIds',branch:'branchIds','panel-wire':'panelWireIds'}[kind];
        if(!affected[key]?.includes(id))change=null;
      }
      selected={kind,id,source};located=false;notify();
    },
    locate(roomId) {
      if(!change)return;
      const rooms=change.rooms.filter(r=>r.liveLampIds.length || r.wireIds.length);
      const destination=roomId || (rooms.some(r=>r.roomId===project.activeRoomId)?project.activeRoomId:rooms[0]?.roomId);
      located=true;selected=null;
      if(destination && destination!==project.activeRoomId && rooms.some(r=>r.roomId===destination)){
        store.update(p=>LightingProject.switchRoom(p,destination));
      }
      notify();
    },
    clear() { selected=null;change=null;located=false;notify(); },
    subscribe(fn) {listeners.add(fn);return ()=>listeners.delete(fn);},
  };
}

// The two saves are snapshots of the same project. Only an explicit choice
// may advance it. The store verifies both snapshots again when applying it.
function installSaveConflict(store, onDeferred) {
  if (typeof store.saveConflict !== 'function') return;
  let dialog, heading, cards, notice, rescue, download, shownToken, deferredToken, downloadUrl;
  const formatTime = new Intl.DateTimeFormat('zh-TW', {
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  });

  function mount() {
    dialog = document.createElement('dialog');
    dialog.setAttribute('data-save-conflict', '');
    dialog.setAttribute('aria-labelledby', 'save-conflict-title');
    dialog.setAttribute('aria-describedby', 'save-conflict-description');
    dialog.innerHTML = `<style>
      [data-save-conflict]{box-sizing:border-box;width:min(640px,calc(100% - 32px));max-height:calc(100dvh - 32px);margin:auto;padding:0;overflow:auto;overscroll-behavior:contain;border:1px solid #2a4365;border-radius:16px;background:#0f1d2e;color:#f8fafc;box-shadow:0 24px 56px rgba(0,0,0,.7);color-scheme:dark;font:400 14px/1.5 system-ui,sans-serif}
      [data-save-conflict]::backdrop{background:rgba(2,6,12,.55)}
      [data-save-conflict] header{padding:24px 24px 4px;text-align:center}
      [data-save-conflict] header svg{display:block;box-sizing:border-box;width:44px;height:44px;margin:0 auto 10px;padding:9px;border:1px solid #38bdf8;border-radius:6px;background:#0e314b;color:#38bdf8}
      [data-save-conflict] h2{margin:0;font:700 22px/1.35 system-ui,sans-serif}
      [data-save-conflict] h2:focus{outline:none}
      [data-save-conflict] header p{margin:4px 0 0;color:#a8c0d8}
      [data-conflict-cards]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:16px 24px}
      [data-conflict-choice]{display:flex;flex-direction:column;align-items:stretch;gap:6px;box-sizing:border-box;min-width:0;min-height:180px;padding:16px;border:1px solid #2a4365;border-radius:16px;background:#07111e;color:#f8fafc;font:inherit;text-align:left;overflow-wrap:anywhere;cursor:pointer}
      [data-conflict-choice="legacy"],[data-conflict-choice]:hover{border-color:#38bdf8}
      [data-conflict-choice]:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
      [data-conflict-choice] strong{font-size:18px}
      [data-conflict-choice] [data-conflict-date]{color:#a8c0d8}
      [data-conflict-choice] [data-conflict-action]{margin-top:auto;padding-top:6px;color:#38bdf8;font-weight:700}
      [data-conflict-note],[data-conflict-error]{margin:0;padding:0 24px 20px;color:#a8c0d8;font-size:14px}
      [data-conflict-error]{color:#fca5a5}
      [data-conflict-error]:empty{display:none}
      [data-conflict-rescue]{padding:0 16px 16px}
      [data-conflict-rescue] p{margin:0 0 8px;color:#a8c0d8}
      [data-conflict-rescue] :is(a,button){display:inline-flex;box-sizing:border-box;align-items:center;justify-content:center;min-height:44px;margin:2px;padding:6px 12px;border:1px solid #2a4365;border-radius:6px;background:#182b42;color:#f8fafc;font:inherit;text-decoration:none;cursor:pointer}
      [data-conflict-rescue] :is(a,button):focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
      @media(max-width:600px){[data-save-conflict] header{padding:20px 16px 0}[data-conflict-cards]{grid-template-columns:minmax(0,1fr);padding:12px 16px}[data-conflict-choice]{min-height:44px}[data-conflict-note],[data-conflict-error]{padding:0 16px 16px}}
      </style>
      <header><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2 3 7v10l9 5 9-5V7z M3 7l9 5 9-5 M12 12v10"/></svg>
      <h2 id="save-conflict-title" tabindex="-1"></h2>
      <p id="save-conflict-description">同一個專案有兩份修改。請選擇要繼續使用的存檔。</p></header>
      <div data-conflict-cards></div>
      <p data-conflict-note>載入舊版修改前會先備份新版存檔。兩個選項都會保留舊版原檔。</p>
      <p data-conflict-error role="alert"></p>
      <div data-conflict-rescue hidden><p>這次可以先用新版，下次開啟仍會詢問。</p>
      <a data-conflict-download download="lighting-project.json">下載目前專案資料</a>
      <button type="button" data-conflict-defer>這次先用新版</button></div>`;
    document.body.append(dialog);
    heading = dialog.querySelector('h2');
    cards = dialog.querySelector('[data-conflict-cards]');
    notice = dialog.querySelector('[data-conflict-error]');
    rescue = dialog.querySelector('[data-conflict-rescue]');
    download = rescue.querySelector('a');
    rescue.querySelector('button').onclick = () => {
      const current = store.saveConflict();
      if (current?.token !== shownToken) { sync(); return; }
      deferredToken = shownToken;
      sync();
      onDeferred?.();
    };
    // Like the initial project chooser, Escape or a backdrop click must
    // never silently choose which branch the editor will start writing to.
    dialog.addEventListener('cancel', event => event.preventDefault());
  }

  function clearRescue() {
    if (!rescue) return;
    rescue.hidden = true;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
    download.removeAttribute('href');
  }

  function offerRescue() {
    clearRescue();
    const stored = window.LightingProject.toStoredProject(store.get());
    downloadUrl = URL.createObjectURL(new Blob([JSON.stringify(stored,null,2)], {type:'application/json;charset=utf-8'}));
    download.href = downloadUrl;
    rescue.hidden = false;
    rescue.scrollIntoView({block:'nearest'});
  }

  function card(kind, save, token) {
    const legacy = kind === 'legacy';
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.conflictChoice = kind;
    button.dataset.conflictVersion = kind;
    function line(tag, text) {
      const el = document.createElement(tag);
      el.textContent = text;
      button.append(el);
      return el;
    }
    line('strong', legacy ? '舊版存檔' : '新版存檔');
    line('span', '存檔格式 v' + save.version);
    const date = new Date(save.updatedAt);
    if (save.updatedAt > 0 && Number.isFinite(date.getTime())) {
      const time = line('time','更新於 ' + formatTime.format(date));
      time.dateTime = date.toISOString();
      time.dataset.conflictDate = '';
    } else {
      line('span','未記錄更新時間').dataset.conflictDate = '';
    }
    line('span', '開啟房間：' + save.title);
    line('span', '共 ' + save.roomCount + ' 間房 · ' + save.lampCount + ' 盞燈');
    line('span', legacy ? '載入舊版修改 →' : '繼續使用新版 →').dataset.conflictAction = '';
    button.addEventListener('click', () => {
      try {
        store.resolveSaveConflict(token, kind);
        sync();
      } catch (error) {
        sync();
        if (dialog.open) {
          notice.textContent = error.message;
          if (shownToken === token) offerRescue();
        }
      }
    });
    return button;
  }

  function sync() {
    const conflict = store.saveConflict();
    if (!conflict || conflict.token === deferredToken) {
      if (dialog?.open) dialog.close();
      clearRescue();
      shownToken = undefined;
      if (!conflict) deferredToken = undefined;
      return;
    }
    if (!dialog) mount();
    if (shownToken !== conflict.token) {
      clearRescue();
      deferredToken = undefined;
      shownToken = conflict.token;
      const later = conflict.current.updatedAt > 0 && conflict.legacy.updatedAt > conflict.current.updatedAt;
      heading.textContent = conflict.reason === 'unknown' ? '兩份存檔內容不同' :
        later && conflict.reason !== 'changed' ? '舊版有較新的存檔' : '舊版也有修改';
      dialog.querySelector('#save-conflict-description').textContent = conflict.reason === 'unknown'
        ? '無法判定哪份較新。請選擇要繼續使用的存檔。' : '同一個專案有兩份修改。請選擇要繼續使用的存檔。';
      cards.replaceChildren(card('current', conflict.current, conflict.token), card('legacy', conflict.legacy, conflict.token));
      notice.textContent = '';
      if (dialog.open) heading.focus();
    }
    if (!dialog.open) {
      dialog.showModal();
      heading.focus();
    }
  }
  store.subscribe(sync);
  sync();
  return {isOpen: () => Boolean(dialog?.open)};
}

// The host owns this dialog so a stored project and an import from any view
// use the same decision. Closing the dialog leaves the legacy evidence intact.
function installBranchMigration(store, model, saveChoice) {
  let dialog, list, error, renderedKey, currentIdentity, deferredIdentity;
  function element(tag, text) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function mount() {
    dialog = element('dialog');
    dialog.setAttribute('data-branch-migration', '');
    dialog.setAttribute('aria-labelledby', 'migration-title');
    dialog.setAttribute('aria-describedby', 'migration-description');
    dialog.innerHTML = `<style>
      [data-branch-migration]{box-sizing:border-box;color-scheme:dark;width:min(480px,calc(100% - 32px));max-height:min(86dvh,760px);padding:0;overflow:hidden;border:1px solid #2a4365;border-radius:16px;background:#0f1d2e;color:#f8fafc;font:400 14px/1.5 system-ui,sans-serif}
      [data-branch-migration][open]{display:flex;flex-direction:column}
      [data-branch-migration]::backdrop{background:rgb(7 17 30 / .78)}
      [data-branch-migration] header,[data-branch-migration] footer{padding:14px 16px}
      [data-branch-migration] header{border-bottom:1px solid #2a4365}
      [data-branch-migration] h2,[data-branch-migration] h3{margin:0;font-size:18px}
      [data-branch-migration] h3{font-size:16px}
      [data-branch-migration] p{margin:4px 0 0;color:#a8c0d8}
      [data-migration-list]{min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px 16px}
      [data-migration-room]{padding:12px;background:#07111e;border:1px solid #2a4365;border-radius:12px;overflow-wrap:anywhere}
      [data-migration-room]+[data-migration-room]{margin-top:12px}
      [data-migration-previous]{margin:4px 0 12px;padding-left:1.25em}
      [data-migration-room] label{display:block;color:#a8c0d8}
      [data-branch-migration] :is(select,button){box-sizing:border-box;min-width:44px;min-height:44px;padding:6px 12px;border:1px solid #2a4365;border-radius:6px;background:#182b42;color:#f8fafc;font:inherit}
      [data-branch-migration] select{display:block;width:100%;margin-top:4px;background:#0f1d2e}
      [data-branch-migration] [data-migration-apply]{width:100%;margin-top:8px;background:#38bdf8;border-color:#38bdf8;color:#041e2e;font-weight:700}
      [data-branch-migration] button:disabled{opacity:.45}
      [data-branch-migration] :focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
      [data-branch-migration] footer{border-top:1px solid #2a4365;display:flex;align-items:center;justify-content:space-between;gap:12px}
      [data-branch-migration] footer p{margin:0;font-size:12px}
      [data-migration-later]{flex:none}
      [data-migration-error]:not(:empty){margin:4px 16px 8px;color:#fca5a5}
      @media(max-width:600px){
        [data-branch-migration]{inset:auto 0 0;margin:0;width:100%;max-width:100%;max-height:86dvh;border-radius:16px 16px 0 0}
        [data-branch-migration] footer{padding-bottom:max(12px,env(safe-area-inset-bottom))}
      }
    </style><header><h2 id="migration-title">確認舊專案的 IC 分路</h2>
      <p id="migration-description">舊檔把同一顆 IC 的燈分在不同分路。請選擇每間房的 IC 實際接到哪條分路。確認前，這顆 IC 的燈維持未指派、不亮。</p></header>
      <div data-migration-list></div><p data-migration-error role="alert"></p>
      <footer><p>稍後可點頁首的房間名稱，繼續處理。</p><button type="button" data-migration-later>稍後處理</button></footer>`;
    document.body.append(dialog);
    list = dialog.querySelector('[data-migration-list]');
    error = dialog.querySelector('[data-migration-error]');
    function defer() {
      deferredIdentity = currentIdentity;
      dialog.close();
      list.replaceChildren();
      renderedKey = undefined;
    }
    dialog.querySelector('[data-migration-later]').onclick = defer;
    dialog.addEventListener('cancel', e => { e.preventDefault(); defer(); });
  }
  function roomForm(room, load, branches, rememberedChoice) {
    const form = element('form'), select = element('select'), apply = element('button', '確認分路');
    form.dataset.migrationRoom = room.id;
    form.append(element('h3', room.name), element('p', load.modelLabel + ' · ' + load.quantity + ' 盞燈'));
    const groups = new Map(), lights = new Map(load.lamps.map(lamp => [lamp.id, lamp]));
    const original = JSON.stringify(room.branchMigration.assignments);
    for (const [lamp, branch] of Object.entries(room.branchMigration.assignments)) {
      if (!groups.has(branch)) groups.set(branch, []);
      groups.get(branch).push(lamp);
    }
    const previous = element('ul');
    previous.setAttribute('data-migration-previous', '');
    for (const [branch, lamps] of groups) {
      const name = branches.find(device => device.id === branch)?.name || (branch ? '已移除的分路 ' + branch : '未指派');
      const names = lamps.map(id => lights.has(id) ? window.LampNumbers.label(lights.get(id)) : id + '（已移除）');
      const quantity = lamps.reduce((sum, id) => sum + (lights.get(id)?.quantity || 0), 0);
      previous.append(element('li', name + ' · ' + quantity + ' 盞：' + names.join('、')));
    }
    form.append(element('p', '舊檔的分配'), previous);
    const label = element('label', '整顆 IC 的照明分路');
    select.setAttribute('data-migration-choice', '');
    select.required = true;
    select.add(new Option('請選擇分路', ''));
    select.options[0].disabled = true;
    for (const branch of branches) select.add(new Option(branch.name, branch.id));
    select.add(new Option('未指派・不亮', '__unassigned__'));
    select.value = [...select.options].some(option => option.value === rememberedChoice) ? rememberedChoice : '';
    label.append(select);
    apply.type = 'submit';
    apply.setAttribute('data-migration-apply', '');
    apply.disabled = !select.value;
    select.onchange = () => { apply.disabled = !select.value; };
    form.append(label, apply);
    const expectedIdentity = currentIdentity;
    form.onsubmit = event => {
      event.preventDefault();
      if (!select.value) return;
      const branch = select.value === '__unassigned__' ? null : select.value;
      try {
        store.update(project => {
          const target = project.rooms.find(item => item.id === room.id);
          if (identity(project) !== expectedIdentity || JSON.stringify(target?.branchMigration?.assignments) !== original)
            throw Error('這間房的舊分路已在其他頁面更新，請重新確認。');
          return model.assignRoomBranch(project, room.id, branch);
        });
        if (dialog.open) list.querySelector('select')?.focus();
      } catch (e) { error.textContent = e.message; }
    };
    return form;
  }
  const identity = project => JSON.stringify([project.id, project.resetToken]);
  function sync(project, explicit = false) {
    const pending = project.rooms.filter(room => room.branchMigration);
    if (!pending.length) {
      if (dialog?.open) dialog.close();
      currentIdentity = renderedKey = deferredIdentity = undefined;
      return;
    }
    // Resolve the project first. Its other copy may have different rooms or
    // no pending assignments at all.
    if (saveChoice?.isOpen()) {
      if (dialog?.open) dialog.close();
      return;
    }
    const key = identity(project);
    if (!explicit && deferredIdentity === key && !dialog?.open) return;
    const branches = (project.panel?.devices || []).filter(device => device.kind === 'branch');
    const loads = new Map(model.panelRoomLoads(project).map(load => [load.roomId, load]));
    const signature = JSON.stringify([key, branches.map(b => [b.id,b.name]), pending.map(room =>
      [room.id, room.branchMigration, loads.get(room.id)])]);
    if (!dialog) mount();
    if (signature !== renderedKey) {
      const choices = new Map();
      if (key === currentIdentity) {
        for (const form of list.children) choices.set(form.dataset.migrationRoom, form.querySelector('select').value);
      }
      currentIdentity = key;
      list.replaceChildren(...pending.map(room => roomForm(room, loads.get(room.id), branches, choices.get(room.id))));
      renderedKey = signature;
    }
    error.textContent = '';
    if (!dialog.open) {
      deferredIdentity = undefined;
      dialog.showModal();
      list.querySelector('select').focus();
    }
  }
  store.subscribe(project => sync(project));
  sync(store.get());
  return {open: () => sync(store.get(), true), refresh: () => sync(store.get())};
}

// The host owns the cursor, navigation and lifetime of the actionable notice.
// A newly loaded room gets its own iframe document and keyboard listener.
function installWorkbenchHistory(store, currentView, showView, activeFrame) {
  const names = {layout:'燈具布局', simulator:'接線圖', space:'房間建模', panel:'配電盤', rooms:'房間管理'};
  const mounted = new WeakSet();
  let notice = null, element = null, sizeObserver, timeout, pinned = false, reservedScroller, reservedPlan;
  let replayedChangeId = null;
  const styles = `
    [data-history-notice]{position:fixed;z-index:120;top:var(--history-top);left:50%;transform:translateX(-50%);width:max-content;max-width:min(560px,calc(100% - 24px));box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid #38bdf8;border-radius:12px;background:#0f1d2e;color:#f8fafc;box-shadow:0 6px 18px #07111e66;font:14px/1.4 system-ui,sans-serif;text-align:left}
    /* The drawing owns its receipt. Room controls and open drawers keep their existing layers above it. */
    #space-viewport > [data-history-notice]{z-index:2}
    .phone-circuit-scroll{margin-top:var(--linked-receipt-inset,0px)}
    [data-history-notice] [data-history-copy]{min-width:0;flex:1}
    [data-history-notice] [data-history-source]{display:inline-block;color:#041e2e;background:#38bdf8;border-radius:999px;font-size:12px;line-height:20px;padding:0 8px;margin-right:6px;font-weight:700}
    [data-history-notice] strong,[data-history-notice] small{display:block;overflow-wrap:anywhere}
    [data-history-notice] strong{display:inline;font-size:14px;color:#f8fafc}
    [data-history-notice] small{font-size:12px;color:#a8c0d8}
    [data-history-notice] button{flex:none;display:inline-grid;place-items:center;margin:0;padding:0 12px;min-width:40px;height:40px;border:1px solid #2a4365;border-radius:6px;background:#182b42;color:#f8fafc;font:700 14px system-ui,sans-serif;cursor:pointer}
    [data-history-notice] button[data-history-action]{background:#38bdf8;border-color:#38bdf8;color:#041e2e}
    [data-history-notice] button:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
    @media(max-width:600px){[data-history-notice] [data-history-source]{display:table;margin:0 0 2px}[data-history-notice]{width:calc(100% - 24px);gap:6px;padding:8px}[data-history-notice] button{height:44px;min-width:44px}}
    [data-wiring-receipt]{left:var(--wiring-receipt-center,50%)}
    @media(max-width:430px){[data-wiring-receipt]{left:8px;right:8px;transform:none;width:auto;max-width:none}}
    @media(max-width:430px){#circuit-more-dialog > [data-history-notice]{position:static;transform:none;width:auto;max-width:none;margin:8px 16px 16px}}
    dialog[data-room-manager] > [data-history-notice]{position:static;transform:none;width:100%;max-width:100%;margin:8px 0 0;box-shadow:none}
    @media print{[data-history-notice]{display:none!important}}
  `;
  function nextEntry(action) {
    const h = store.getHistory();
    return h.entries[action === 'undo' ? h.cursor - 1 : h.cursor];
  }
  function removeElement() {
    reservedScroller?.style.removeProperty('--linked-receipt-inset');
    reservedScroller=null;
    reservedPlan?.style.removeProperty('--plan-receipt-inset');
    reservedPlan=null;
    sizeObserver?.disconnect();
    sizeObserver = null;
    element?.remove();
    element = null;
    clearTimeout(timeout);
    pinned = false;
  }
  function dismiss() {
    notice = null;
    removeElement();
  }
  function arm() {
    clearTimeout(timeout);
    if (element && !pinned && !element.contains(element.ownerDocument.activeElement)) {
      timeout = setTimeout(dismiss,element.hasAttribute('data-wiring-receipt')?6000:8000);
    }
  }
  const mobileTopControls = '#linked-selection,#wiring-tools,#panel-mobile-actions,.panel-work-tools,.plan-actions,#space-view-modes,.space-inspect-actions,#space-help-panel';
  const layoutModeControls = '#plan-viewport > .canvas-options,#layout-mode-hint';
  const protectedControls = '#stage-dock,#switch-dock,#circuit-stage-rail,#wiring-tools,.circuit-tool-rail button,[data-legend-toggle],.zoom-tools,.circuit-camera-controls,#panel-mobile-zoom,#panel-drawer-close,#layout-drawer,#lamp-inline-tools,[data-power-bar],.panel-work-tools,.mobile-device-heading,#panel-mobile-tools';
  const protectedParts = '#plan [data-item="ic:ic"] [data-equipment-art="controller"],#plan [data-item="box:box"] > rect:not([data-component-hit]):not([fill="none"]),#plan [data-fixture="trim"],#plan [data-item^="lamp:"] text,#plan [data-room-dimension] text,#panel-board [data-part] [data-component-face],#panel-board [data-panel-device-label],#panel-board [data-port] > :is(g,rect,circle):not([fill="transparent"]):not([fill="none"]),#board [data-edit-lamp],#board .controller-body > rect,#space-scene [data-space-lamp][role="button"],[data-linked-ring="outer"]';
  function clearNoticeTop(doc,preferred,minimum,maximum,card,frameAroundNotice){
    const width=doc.defaultView.innerWidth,left=(width-card.width)/2,right=left+card.width;
    const blocked=[];
    function addNodes(selector,control){
      for(const node of doc.querySelectorAll(selector)){
        const r=node.getBoundingClientRect();
        if(!r.width||!r.height)continue;
        const clip=node.closest('#panel-board-wrap,.phone-circuit-scroll,#plan-viewport,#space-viewport')?.getBoundingClientRect();
        const w=Math.min(right,r.right,clip?.right??right)-Math.max(left,r.left,clip?.left??left);
        const top=Math.max(r.top,clip?.top??r.top),bottom=Math.min(r.bottom,clip?.bottom??r.bottom);
        if(w>0&&bottom>top&&top<maximum+card.height&&bottom>minimum)blocked.push({top,bottom,w,control});
      }
    }
    addNodes(protectedControls+','+layoutModeControls,true);
    if(!frameAroundNotice)addNodes(protectedParts,false);
    // A wide schematic usually has room for its receipt directly below the
    // header. Protect the occupied wire rows as well as lamp bodies and pins.
    // A routed path can contain separated straight runs; its enclosing box
    // would incorrectly rule out every free row between those runs.
    if(notice?.linked && doc.querySelector('.wide-workspace #board-shell > #board')){
      const occupied=new Set();
      for(const path of doc.querySelectorAll('#board path.wire-core,#board path.power-rail,#board path[data-neutral-core],#board path[data-wire-role]')){
        const bounds=path.getBoundingClientRect();
        if(bounds.right<left-5||bounds.left>right+5||bounds.bottom<minimum-6||bounds.top>maximum+card.height+6)continue;
        const matrix=path.getScreenCTM(),length=path.getTotalLength();
        if(!matrix || !length)continue;
        const stride=6/Math.max(.05,Math.hypot(matrix.a,matrix.b),Math.hypot(matrix.c,matrix.d));
        for(let at=0;;at=Math.min(length,at+stride)){
          const point=path.getPointAtLength(at).matrixTransform(matrix);
          if(point.x>=left-6&&point.x<=right+6&&point.y>=minimum-6&&point.y<=maximum+card.height+6)
            occupied.add(Math.floor(point.y/6));
          if(at===length)break;
        }
      }
      for(const row of [...occupied].sort((a,b)=>a-b)){
        const top=row*6-4,bottom=top+14,last=blocked.at(-1);
        if(last?.wire && top<=last.bottom)last.bottom=Math.max(last.bottom,bottom);
        else blocked.push({top,bottom,w:card.width,wire:true,control:false});
      }
    }
    const clamp=y=>Math.max(minimum,Math.min(maximum,y)),ideal=clamp(preferred);
    const rows=[ideal,...blocked.flatMap(b=>[clamp(b.top-card.height-6),clamp(b.bottom+6)])];
    let best=ideal,score;
    for(const y of rows){
      let controls=0,parts=0;
      for(const b of blocked){
        const overlap=b.w*Math.max(0,Math.min(y+card.height,b.bottom)-Math.max(y,b.top));
        if(b.control)controls+=overlap;else parts+=overlap;
      }
      const distance=Math.abs(y-ideal);
      if(!score || controls<score.controls || controls===score.controls && (parts<score.parts || parts===score.parts && distance<score.distance)){
        best=y;score={controls,parts,distance};
      }
      if(!controls && !parts && !distance)break;
    }
    return best;
  }
  function place(frameAroundNotice) {
    if (!element || element.ownerDocument === document) return;
    const doc = element.ownerDocument, win = doc.defaultView;
    // The mobile panel keeps its location receipt in a dedicated row above its controls.
    const panelRow=notice?.located && doc.getElementById('panel-located-notice');
    if(panelRow && (element.parentElement===panelRow || element.parentElement===doc.body)){
      if(win.matchMedia('(max-width:760px)').matches){
        if(element.parentElement!==panelRow)panelRow.append(element);
        return;
      }
      if(element.parentElement===panelRow)doc.body.append(element);
    }
    const head = doc.querySelector('.studio-header')?.getBoundingClientRect();
    const mobile = win.innerWidth <= 600;
    // A nested scroller can bring the page header back under a fixed receipt.
    // Reserve its full visible height even while it scrolls out of this view.
    let base = Math.max(0,head?.bottom || 0,mobile ? head?.height || 0 : 0);
    if (mobile) {
      for (const control of doc.querySelectorAll(mobileTopControls)) {
        const box=control.getBoundingClientRect();
        if(box?.height>0 && box.top>=0 && box.bottom<win.innerHeight/2) base=Math.max(base,box.bottom);
      }
    }
    const wideSchematic=notice?.linked && doc.querySelector('.wide-workspace #board-shell > #board');
    const drawing=element.parentElement===doc.body && !notice?.linked ? doc.querySelector('#plan-viewport') : null;
    const selectionRow=mobile && drawing?.querySelector(':scope > #linked-selection:not([hidden])');
    const planViewport=notice?.source===names.rooms || selectionRow ? drawing : null;
    if(planViewport && mobile)base=Math.max(base,planViewport.getBoundingClientRect().top);
    const preferred=base+(mobile||wideSchematic?8:88),card=element.getBoundingClientRect();
    const maximum=Math.max(8,win.innerHeight-card.height-8),minimum=Math.min(maximum,base+8);
    // Whole-room framing reserves the measured receipt height before drawing
    // the room. Other cameras leave the content fixed and place the receipt.
    const roomReservesReceipt=!notice?.linked && doc.querySelector('#fit-view[aria-pressed="true"]');
    const wiringReceipt=element.hasAttribute('data-wiring-receipt');
    const scroller=(notice?.linked || wiringReceipt) && win.innerWidth<=430 && doc.querySelector('.phone-circuit-scroll');
    let top;
    if(wiringReceipt){
      if(scroller){
        // The row below the tool rail is occupied by the instructions only in wiring mode.
        const tools=doc.querySelector('#board-shell .circuit-tool-rail').getBoundingClientRect();
        const mode=doc.querySelector('#touch-wire-notice')?.getBoundingClientRect();
        top=Math.min(maximum,Math.max(tools.bottom,mode?.bottom||0)+8);
      }else{
        const canvas=doc.querySelector('#board-shell').getBoundingClientRect();
        const drawer=doc.querySelector('#lamp-inline-tools:not([hidden])')?.getBoundingClientRect();
        const right=drawer?.width && drawer.left>canvas.left ? Math.min(canvas.right,drawer.left-16) : canvas.right;
        element.style.setProperty('--wiring-receipt-center',(canvas.left+right)/2+'px');
        top=Math.min(maximum,Math.max(head?.bottom||0,canvas.top)+66);
      }
    }else top=scroller?Math.min(preferred,maximum):clearNoticeTop(doc,preferred,minimum,maximum,card,frameAroundNotice===true || Boolean(roomReservesReceipt || planViewport));
    // Reserve space inside the drawing while a room change is announced. The full-room
    // camera already frames this receipt, including after a user explicitly presses 全圖.
    if(planViewport && (!roomReservesReceipt || selectionRow)){
      reservedPlan=planViewport;
      const inset=Math.max(0,Math.ceil(top+card.height+6-planViewport.getBoundingClientRect().top))+'px';
      if(planViewport.style.getPropertyValue('--plan-receipt-inset')!==inset)planViewport.style.setProperty('--plan-receipt-inset',inset);
    }else if(reservedPlan){
      reservedPlan.style.removeProperty('--plan-receipt-inset');reservedPlan=null;
    }
    if(scroller){
      // The phone schematic scrolls beneath its own toolbar. Reserve only the
      // visible receipt's measured height so even a native swipe cannot place
      // a lamp or its terminal labels underneath the card.
      reservedScroller=scroller;
      const gridTop=scroller.getBoundingClientRect().top-(parseFloat(win.getComputedStyle(scroller).marginTop)||0);
      const inset=Math.max(0,Math.ceil(top+card.height+6-gridTop))+'px';
      if(scroller.style.getPropertyValue('--linked-receipt-inset')!==inset)scroller.style.setProperty('--linked-receipt-inset',inset);
    }else if(reservedScroller){
      reservedScroller.style.removeProperty('--linked-receipt-inset');
      reservedScroller=null;
    }
    const value=Math.round(top)+'px';
    const previous=element.style.getPropertyValue('--history-top');
    if(previous!==value){
      element.style.setProperty('--history-top',value);
      // A fitted plan already follows a newly inserted receipt. If the same
      // receipt moves when a tool opens, update the camera against its new bounds.
      if(previous && roomReservesReceipt) win.dispatchEvent(new win.Event('layout-receipt-moved'));
    }
  }
  function render() {
    if (!notice) return;
    const frame = activeFrame();
    const roomManager = document.querySelector('dialog[data-room-manager]:modal');
    const doc = roomManager?.ownerDocument || frame?.contentDocument;
    if (!doc?.body || (!roomManager && !doc.querySelector('.studio-header'))) return;
    const panelRow=notice.located && doc.defaultView.matchMedia('(max-width:760px)').matches && doc.getElementById('panel-located-notice');
    const container = roomManager || doc.querySelector('dialog:modal') || panelRow || doc.querySelector('#space-viewport') || doc.body;
    if (element?.parentElement === container && element.dataset.noticeId === notice.serial) return;
    removeElement();
    if (!doc.querySelector('style[data-history-style]')) {
      const css=doc.createElement('style');
      css.dataset.historyStyle=''; css.textContent=styles; doc.head.append(css);
    }
    const card = doc.createElement('aside');
    card.dataset.historyNotice=''; card.dataset.noticeId=notice.serial;
    if(notice.wiring && container===doc.body && doc.querySelector('#board-shell'))card.dataset.wiringReceipt='';
    if (notice.linked) card.dataset.linkedNotice='';
    card.setAttribute('aria-label','操作提示');
    const copy = doc.createElement('span'); copy.dataset.historyCopy=''; copy.setAttribute('role','status');
    if (notice.linked) copy.dataset.linkedChange='';
    const tag = doc.createElement('span'); tag.dataset.historySource=''; tag.textContent=notice.source;
    const heading = doc.createElement('strong'); heading.textContent=notice.title;
    copy.append(tag,heading);
    if (notice.detail) {const detail=doc.createElement('small');detail.textContent=notice.detail;copy.append(detail);}
    card.append(copy);
    if (notice.roomOptions?.length>1) {
      const picker=doc.createElement('select');
      picker.setAttribute('aria-label','查看受影響的房間');
      picker.dataset.linkedRoom='';
      for(const row of notice.roomOptions){
        const option=doc.createElement('option');
        option.value=row.roomId;option.textContent=row.roomName;picker.append(option);
      }
      picker.value=store.get().activeRoomId;
      const switchRoom=notice.onLocate;
      picker.addEventListener('change',()=>switchRoom(picker.value));
      copy.append(picker);
    }
    if (notice.action) {
      const action = doc.createElement('button'), {entryId} = notice;
      const kind = notice.action;
      action.type='button'; action.dataset.historyAction=kind;
      if(kind==='locate'){action.dataset.linkedLocate='';action.textContent='定位';action.addEventListener('click',()=>notice?.onLocate?.());}
      else {action.textContent=kind==='undo'?'復原':'重做';action.addEventListener('click',()=>replay(kind,entryId));}
      card.append(action);
    }
    const close = doc.createElement('button');
    close.type='button'; close.setAttribute('aria-label','關閉操作提示'); close.textContent='×';
    if (notice.linked) close.dataset.linkedClose='';
    close.addEventListener('click',()=>{const callback=notice?.onClose;dismiss();callback?.();}); card.append(close);
    card.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch'){pinned=true;arm();}});
    card.addEventListener('pointerleave',()=>{pinned=false;arm();});
    card.addEventListener('focusin',()=>clearTimeout(timeout));
    card.addEventListener('focusout',()=>queueMicrotask(arm));
    element=card;
    container.append(card);
    // The shared selection banner and toolbars can resize on a later frame.
    // Follow their sizes while the receipt is visible, including after room reloads.
    sizeObserver = new doc.defaultView.ResizeObserver(place);
    const wiringAnchors=card.hasAttribute('data-wiring-receipt')?',#board-shell .circuit-tool-rail,#touch-wire-notice,#lamp-inline-tools,#circuit-rcd-readout':'';
    for (const anchor of doc.querySelectorAll(mobileTopControls + ',' + layoutModeControls + ',.studio-header,#board-shell,#space-viewport,#plan-viewport'+wiringAnchors)) {
      sizeObserver.observe(anchor);
    }
    sizeObserver.observe(card);
    place();
    arm();
  }
  let sequence = 0;
  function post(source,title,detail,action,entryId,wiring=false) {
    notice={source,title,detail,action,entryId,wiring,serial:String(++sequence)};
    render();
  }
  function showLinked(snapshot,onLocate,onClose) {
    const c=snapshot.change;
    if(!c || (!snapshot.located && c.id===replayedChangeId) || document.querySelector('dialog[data-room-manager]:modal'))return;
    const located=snapshot.located;
    const liveQuantity=c.rooms.reduce((n,r)=>n+r.liveQuantity,0);
    const canLocate=liveQuantity || c.rooms.some(r=>r.wireIds.length) || c.branchIds.length || c.panelWireIds.length;
    const source=located?'已標出 '+(liveQuantity?liveQuantity+' 盞':'受影響的元件'):names[c.source] || '共用專案';
    const title=located?(c.listed || c.title)+(c.toName?' → '+c.toName:''):c.title;
    const detail=located?'點空白處或按 Esc 取消標示':c.detail;
    notice={source,title,detail,action:!located&&canLocate?'locate':null,linked:true,located,
      onLocate,onClose,roomOptions:located?c.rooms.filter(r=>r.liveLampIds.length || r.wireIds.length):null,serial:String(++sequence)};
    render();
  }
  function dismissLinked() { if(notice?.linked)dismiss(); }
  function notifyEdit(expectedId, detail, title) {
    const entry = nextEntry('undo');
    if (!entry || expectedId && expectedId !== entry.id) return;
    const heading = title || entry.label;
    post(names[entry.view],heading,detail===heading?'':detail,'undo',entry.id,entry.view==='simulator');
  }
  let pendingEdit;
  function observeEdits(sourceStore, run) {
    const before = sourceStore.getHistory();
    const previousId = before.entries[before.cursor - 1]?.id;
    const result = run();
    const after = sourceStore.getHistory();
    const entry = after.entries[after.cursor - 1];
    if (entry && entry.id !== previousId) {
      const pending = {id:entry.id, detail:''};
      pendingEdit = pending;
      queueMicrotask(() => {
        if (pendingEdit !== pending) return;
        pendingEdit = null;
        notifyEdit(pending.id,pending.detail,pending.title);
      });
    }
    return result;
  }
  function editDetail(detail, title) {
    if (!pendingEdit) return false;
    pendingEdit.detail = String(detail ?? '');
    pendingEdit.title = title;
    return true;
  }
  function guard(run,label,historyAction=false) {
    const editor=activeFrame()?.contentWindow;
    if(typeof editor?.LightingGuardWorkbenchAction==='function') editor.LightingGuardWorkbenchAction(run,label,historyAction);
    else run();
  }
  function replay(kind,expectedId) {
    if(kind!=='undo' && kind!=='redo') return;
    if(activeFrame()?.contentWindow?.LightingReplayWiringDemo?.(kind)===true) return;
    const entry=nextEntry(kind), verb=kind==='undo'?'復原':'重做';
    if (!entry || expectedId && entry.id!==expectedId) {dismiss();return;}
    guard(()=>{
      try {
        if(nextEntry(kind)?.id !== entry.id) {dismiss();return false;}
        const destination=entry.view==='rooms'?(entry.originView || 'layout'):entry.view;
        const origin=currentView();
        const editor=origin===destination && entry.view==='panel' ? activeFrame() : null;
        const bookmark=editor?.contentWindow?.LightingPanelAssignmentView?.capture(entry);
        if(destination!==origin) showView(destination);
        let result;
        try {result=store[kind](entry.id);} catch(error){if(destination!==origin)showView(origin);throw error;}
        if(bookmark && result.activeRoomId!==bookmark.roomId) {
          // Changing the active room must reopen the editor with a fresh room-bound store.
          // Restore only this local interaction, after the replacement document is ready.
          const {id,resetToken,activeRoomId,revision}=result;
          editor.addEventListener('load',()=>{
            if(editor.hidden || editor!==activeFrame())return;
            const p=store.get();
            if(p.id===id && p.resetToken===resetToken && p.activeRoomId===activeRoomId && p.revision===revision)
              editor.contentWindow.LightingPanelAssignmentView?.restore(bookmark);
          },{once:true});
        }
        // The redraw of any iframe may offer this same change again on its next
        // animation frame. The replay receipt already represents that revision.
        replayedChangeId=window.LightingSelection?.snapshot().change?.id ?? null;
        const operation = entry.label.replace(/[；，]可復原。?$/,'');
        post('已'+verb,names[entry.view]+'・'+operation,entry.roomName,kind==='undo'?'redo':'undo',entry.id,entry.view==='simulator');
        return true;
      } catch(error) {post('操作紀錄',error.message);return false;}
    },verb,true);
  }
  function attach(doc) {
    if (!doc?.addEventListener || mounted.has(doc)) return;
    mounted.add(doc);
    doc.addEventListener('keydown',event=>{
      if(document.querySelector?.('[data-construction-viewer]')) return;
      if(doc===document && event.key==='Escape' && !event.defaultPrevented && !event.isComposing &&
          (event.target===doc.body || event.target===doc.documentElement || event.target?.tagName==='IFRAME') &&
          !doc.querySelector('dialog:modal') && !activeFrame()?.contentDocument?.querySelector('dialog:modal') &&
          window.LightingSelection?.snapshot().located){
        window.LightingSelection.clear();
        event.preventDefault();
        return;
      }
      if(event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase()!=='z') return;
      const target=event.target;
      if(target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))return;
      if(doc !== document && doc!==activeFrame()?.contentDocument)return;
      event.preventDefault();event.stopImmediatePropagation();
      replay(event.shiftKey?'redo':'undo');
    },true);
    doc.addEventListener('scroll',place,{capture:true,passive:true});
    doc.defaultView?.addEventListener?.('resize',place);
    doc.defaultView?.visualViewport?.addEventListener('resize',place);
  }
  document.addEventListener?.('close',event=>{
    if (event.target.matches?.('dialog[data-room-manager]')) render();
  },true);
  attach(document);
  return Object.freeze({replay,notifyEdit,notifyInfo:post,showLinked,dismissLinked,positionNotice:place,guard,attach,render,dismiss,observeEdits,editDetail});
}

// The entry for an open sheet belongs to the workbench, even if its DOM is in
// a child frame. Editing history and the construction viewer have separate lives.
function installWorkbenchBack(activeFrame,activeView) {
  const attached=new WeakSet();
  let layers=[], retiring=false, queued=false;
  const after=[];
  const enabled=typeof window.history?.pushState==='function' && typeof window.addEventListener==='function';
  function visible(node){return !!node?.getClientRects?.().length && !node.closest('[hidden]');}
  function visibleLayers(){
    const result=[],frame=activeFrame(),doc=frame?.contentDocument,prefix=frame?.id+'/';
    function add(key,node,close){if(visible(node))result.push({key,close});}
    function closeDialog(node){
      // requestClose honors the room editor's native cancel handler for an
      // unfinished name. Closing the editor must leave the room list open.
      if(typeof node.requestClose==='function')node.requestClose();
      else if(node.dispatchEvent(new Event('cancel',{cancelable:true})))node.close();
    }
    if(doc){
      const drawer=doc.querySelector('#layout-drawer:not([hidden]), #space-inspector:not([hidden]), #lamp-inline-tools:not([hidden]), #panel-drawer:not([hidden])');
      if(drawer && !drawer.querySelector('[data-desktop-overview]')){
        const close=drawer.querySelector('#layout-drawer-close,#space-inspector-close,#lamp-inline-dismiss,#panel-drawer-close');
        const card=doc.querySelector('[data-mobile-device][aria-expanded="true"]');
        if(close)add(prefix+'detail',drawer,()=> (visible(card)?card:close).click());
      }
      const full=doc.querySelector('.full-panel-board #panel-mobile-done');
      add(prefix+'full-panel',full,()=>full.click());
      const file=doc.querySelector('[data-workbench-file][open]');
      add(prefix+'file',file,()=>{file.open=false;file.querySelector('summary').focus({preventScroll:true});});
      for(const dialog of doc.querySelectorAll('dialog[open]'))add(prefix+'dialog/'+(dialog.id||dialog.className),dialog,()=>closeDialog(dialog));
    }
    for(const dialog of document.querySelectorAll('dialog[data-room-manager][open],dialog[data-room-delete-confirm][open]')){
      add(dialog.hasAttribute('data-room-manager')?'rooms':'confirm-delete',dialog,()=>closeDialog(dialog));
    }
    return result;
  }
  function put(method,list){
    const next={...window.history.state};
    // A sheet can be retired after its originating editor has been left.
    // Reload must still open the editor the user is actually looking at.
    if(activeView())next.lightingView=activeView();
    if(list.length)next.workbenchLayer=list.map(layer=>layer.key);else delete next.workbenchLayer;
    window.history[method](next,'');
  }
  function flush(){
    if(!enabled || retiring || document.querySelector('[data-construction-viewer]'))return;
    const next=visibleLayers(), overlap=Math.min(next.length,layers.length);
    let shared=0;
    while(shared<overlap && next[shared].key===layers[shared].key)shared++;
    if(next.length<layers.length){
      retiring=true;
      window.history.go(next.length-layers.length);
      return;
    }
    if(shared<layers.length)put('replaceState',next.slice(0,layers.length));
    for(let length=layers.length+1;length<=next.length;length++)put('pushState',next.slice(0,length));
    layers=next;
    if(activeView() && window.history.state?.lightingView!==activeView())put('replaceState',layers);
    for(const fn of after.splice(0))fn();
  }
  function schedule(){
    if(queued || !enabled)return;
    queued=true;queueMicrotask(()=>{queued=false;flush();});
  }
  function attach(doc){
    if(!enabled || !doc || attached.has(doc))return;
    attached.add(doc);
    for(const event of ['click','toggle','close','keyup'])doc.addEventListener(event,schedule,true);
    // Capture listeners can run before the dialog's own close handler. Retire an open layer
    // in the same bubbling click so an external navigation can supersede that traversal.
    doc.addEventListener('click',()=>{if(layers.length)flush();});
    if(typeof MutationObserver==='undefined')return;
    const observer=new MutationObserver(schedule);
    if(doc.getElementById('panel-mobile-done'))observer.observe(doc.body,{attributes:true,attributeFilter:['class']});
    for(const el of doc.querySelectorAll('[data-workbench-file],#layout-drawer,#space-inspector,#lamp-inline-tools,#panel-drawer,[data-room-manager],[data-room-delete-confirm]')){
      observer.observe(el,{attributes:true,attributeFilter:['hidden','open']});
    }
  }
  if(enabled){
    window.addEventListener('popstate',()=>{
      if(window.history.state?.construction || document.querySelector('[data-construction-viewer]'))return;
      const keys=window.history.state?.workbenchLayer||[];
      if(retiring){
        retiring=false;
        layers=visibleLayers().slice(0,keys.length);
        put('replaceState',layers);
      } else {
        const before=layers;
        layers=before.slice(0,keys.length);
        for(const layer of before.slice(layers.length).reverse())layer.close();
      }
      flush();
    });
    attach(document);
  }
  return {attach,refresh:schedule,afterClose(fn){if(!enabled){fn();return;}after.push(fn);flush();}};
}

(function(){
  try {
    const initial=JSON.parse(document.getElementById('project-initial-state').textContent);
    window.LightingProjectHost=window.LightingProject.open({isHost:true,view:'layout',initialProject:document.documentElement.dataset.initialSource==='embedded'?initial:undefined,fallbackProject:initial});
    window.LightingSelection=createWorkbenchSelection(window.LightingProjectHost);
    window.VisibleViewport.attach(window, document);
    const loaded=new Set(), ready=new Set(), generations=new Map();
    let currentView=null, pendingIntent=null, nextGeneration=0;
    const views={layout:'燈具布局',simulator:'IC 接線圖',space:'房間建模',panel:'配電盤'};
    // Store each shared script once in the portable file, then restore the
    // original inline sources before either isolated iframe starts executing.
    const modules=new Map(Object.entries(JSON.parse(document.getElementById('project-modules').textContent)));
    document.querySelectorAll('script[data-project-module]').forEach(script=>modules.set(script.dataset.projectModule,script.textContent));
    function bundledDocument(view){
      return JSON.parse(document.getElementById(view+'-document').textContent).replace(/@@MODULE:([^@]+)@@/g,function(_,name){
        if(!modules.has(name))throw new Error('離線程式不完整：'+name);
        return modules.get(name);
      });
    }
    const activeFrame = () => currentView && ready.has(currentView) ? document.getElementById(currentView+'-frame') : null;
    const controls = installWorkbenchHistory(window.LightingProjectHost,()=>currentView,view=>window.LightingProjectShow(view),activeFrame);
    window.LightingWorkbenchHistory=controls;
    const back=installWorkbenchBack(activeFrame,()=>currentView);
    function openConstruction(trigger) {
      window.LightingConstructionApp?.open({onExit(){
        back.refresh();
        const button=trigger?.isConnected?trigger:activeFrame()?.contentDocument?.querySelector('[data-open-construction]');
        button?.focus({preventScroll:true});
      }});
    }
    function restoreConstruction() {
      if(window.history?.state?.construction?.session && !document.querySelector('[data-construction-viewer]'))openConstruction();
    }
    window.LightingConstruction={
      open(view,trigger) {
        if(!Object.hasOwn(views,view) || currentView!==view) return;
        controls.guard(()=>{
          back.afterClose(()=>{
            if(currentView!==view || document.querySelector('[data-construction-viewer]'))return;
            openConstruction(trigger);
          });
        },'開啟施工圖');
      }
    };
    function activate(view){
      const pending=pendingIntent, frame=document.getElementById(view+'-frame');
      if(!pending||pending.view!==view||currentView!==view||frame.hidden||!ready.has(view))return;
      let child, receiver;
      try{child=frame.contentWindow;receiver=child?.LightingProjectActivate;}catch(_){return;}
      if(typeof receiver!=='function')return;
      // Consume before invoking the controller: load/resize callbacks, or a
      // navigation triggered by the controller itself, must not deliver twice.
      pendingIntent=null;
      receiver.call(child,pending.intent);
    }
    // This listener runs inside the packed child before its navigation is painted.
    // A fully mounted editor owns navigation, including its unsaved-edit dialogs.
    function earlyTabClick(event) {
      if(event.defaultPrevented || event.button!==0)return;
      const link=event.target.closest?.('.studio-nav a[href]');
      const target=link && /^\.\/(layout|simulator|space|panel)\.html$/.exec(link.getAttribute('href'));
      if(!target)return;
      const root=document.documentElement, frame=window.frameElement;
      if(!frame || root.dataset.ready==='live' || root.dataset.ready==='interactive' || root.dataset.appState==='ready')return;
      event.preventDefault();
      if(!frame.hidden && !root.inert && frame.contentDocument===document)parent.LightingProjectShow(target[1]);
    }
    const earlyTabs='<script>window.addEventListener("click",'+earlyTabClick.toString()+');</'+'script>';
    function loadEditor(view) {
      const frame=document.getElementById(view+'-frame');
      const generation=String(++nextGeneration);
      generations.set(view,generation);
      ready.delete(view);
      try {
        frame.srcdoc=bundledDocument(view)
          .replace(/<html(?=[\s>])/i,'<html data-workbench-generation="'+generation+'"')
          .replace(/<head>/i,head=>head+earlyTabs);
      } catch(error) {generations.delete(view);throw error;}
    }
    function isCurrentDocument(view,frame) {
      return generations.has(view) &&
        frame.contentDocument?.documentElement?.dataset.workbenchGeneration===generations.get(view);
    }
    window.LightingProjectShow=function(view,intent){
      if(intent==='construction')return window.LightingConstruction.open(currentView);
      if(!Object.prototype.hasOwnProperty.call(views,view))view='layout';
      // Refresh cross-tab changes without writing a new project revision.
      // The child controller always reads this same canonical host store.
      window.LightingProjectHost.update(project=>project);
      const viewChanged=currentView!==view;
      if(viewChanged){
        if(loaded.has(currentView)){
          const previous=document.getElementById(currentView+'-frame');
          previous.contentWindow?.dispatchEvent?.(new Event('linked-view-leave'));
        }
        controls.dismiss();
      }
      currentView=view;
      // Keep the last view on this history entry. A separately opened snapshot
      // still starts on the view chosen when it was downloaded.
      try {
        if(window.history && window.history.state?.lightingView!==view){
          window.history.replaceState({...window.history.state,lightingView:view},'');
        }
      } catch(_) { /* Navigation still works when the history API is restricted. */ }
      pendingIntent=view==='space'&&intent==='layout'?{view,intent}:null;
      document.documentElement.dataset.initialView=view;
      const frame=document.getElementById(view+'-frame');
      document.getElementById('host-fallback').hidden=true;
      Object.keys(views).forEach(name=>{document.getElementById(name+'-frame').hidden=view!==name;});
      if(viewChanged)back.refresh();
      // A cached frame must publish its selection before its controls can be
      // read or activated. New frames read the current selection at startup.
      if(viewChanged && ready.has(view)){
        try{frame.contentWindow.dispatchEvent(new Event('linked-view-active'));}catch(_){}
      }
      document.title=views[view]+'｜共用專案';
      const loadEvents=typeof frame.addEventListener==='function';
      if(!loaded.has(view)){
        if(loadEvents)frame.addEventListener('load',function(){
          if(!isCurrentDocument(view,frame))return;
          ready.add(view);
          controls.attach(frame.contentDocument);
          back.attach(frame.contentDocument);
          if(view===currentView)back.refresh();
          activate(view);
          if(view===currentView) controls.render();
          // A controller may finish publishing its API on the next frame.
          // This bounded retry also respects any intervening navigation.
          if(pendingIntent&&pendingIntent.view===view)requestAnimationFrame(function(){activate(view);});
        });
        loaded.add(view);
      }
      if(!generations.has(view))loadEditor(view);
      activate(view);
      requestAnimationFrame(function(){
        // Minimal offline/test iframe contracts may not expose load events.
        // A single readiness check avoids polling an absent child forever.
        if(currentView!==view || (loadEvents && !isCurrentDocument(view,frame)))return;
        if(!loadEvents)ready.add(view);
        activate(view);
        try{
          frame.contentWindow.dispatchEvent(new Event('resize'));
        }catch(_){}
      });
    };
    let lastProject=window.LightingProjectHost.get();
    window.LightingProjectHost.subscribe(project=>{
      const before=lastProject;
      lastProject=project;
      if(project.id!==before.id || project.resetToken!==before.resetToken) controls.dismiss();
      if(project.activeRoomId===before.activeRoomId)return;
      controls.dismiss();
      pendingIntent=null;
      for(const view of loaded){
        if(!generations.has(view))continue;
        const frame=document.getElementById(view+'-frame');
        ready.delete(view);
        generations.delete(view);
        const oldRoot=frame.contentDocument?.documentElement;
        if(oldRoot) {oldRoot.inert=true;oldRoot.style.visibility='hidden';}
        // Unload a hidden editor now, but read and render its new room only
        // when the user opens that page. Keep the iframe and its load listener.
        if(view===currentView)loadEditor(view);
        else frame.removeAttribute?.('srcdoc');
      }
    });
    const params=new URLSearchParams(location.search);
    const requestedView=params.get('view');
    let restoredView;
    try { restoredView=window.history?.state?.lightingView; } catch(_) {}
    const entryView=Object.prototype.hasOwnProperty.call(views,restoredView)?restoredView:requestedView;
    window.LightingProjectShow(Object.prototype.hasOwnProperty.call(views,entryView)?entryView:document.documentElement.dataset.initialView);
    restoreConstruction();
    window.addEventListener?.('popstate',restoreConstruction);
    const saveChoice = installSaveConflict(window.LightingProjectHost, () => window.LightingBranchMigration.refresh());
    window.LightingBranchMigration=installBranchMigration(window.LightingProjectHost,window.LightingProject,saveChoice);
    window.LightingWorkbenchWelcome=installWorkbenchWelcome(window.LightingProjectHost,controls,activeFrame);
    if(params.get('download')==='1')window.LightingProjectDownload();
  } catch(error){const box=document.getElementById('host-error');box.hidden=false;box.textContent='互動未啟動：'+error.message;}
})();
