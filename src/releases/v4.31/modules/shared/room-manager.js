(function () {
  'use strict';
  const store = window.LightingProjectHost, model = window.LightingProject;
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const glyph = d => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="'+d+'"/></svg>';
  const icons = {rename:glyph('M4 20h4L19 9l-4-4L4 16z'),remove:glyph('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'),close:glyph('M6 6l12 12M18 6 6 18'),add:glyph('M12 5v14M5 12h14')};
  const modal = document.createElement('dialog'), confirm = document.createElement('dialog');
  modal.dataset.roomManager = '';
  modal.setAttribute('aria-labelledby','room-title');
  modal.innerHTML = '<div class="room-grip" aria-hidden="true"></div><header><h2 id="room-title">房間 <span id="room-count"></span></h2><button type="button" aria-label="關閉" id="room-close">'+icons.close+'</button></header>'+
    '<ul id="room-list"></ul><div class="room-feed"><label for="room-branch"></label><select id="room-branch"></select><small>改了立刻生效並同步到配電盤，可按頁首「復原」撤回。</small>'+
    '<button type="button" data-migration-reopen hidden>處理舊檔分路…</button></div>'+
    '<footer><button type="button" id="room-create">'+icons.add+'新增房間</button><output id="room-feedback" role="status"></output></footer>';
  confirm.dataset.roomDeleteConfirm = '';
  confirm.setAttribute('role','alertdialog');
  confirm.setAttribute('aria-labelledby','room-delete-title');
  confirm.setAttribute('aria-describedby','room-delete-reason');
  confirm.innerHTML = '<h2 id="room-delete-title"></h2><div id="room-delete-reason"><p>這間房裡的東西會一起刪除</p><ul><li data-room-delete-lamps></li><li>房間輪廓、門窗（房間建模）</li><li data-room-delete-branch></li></ul><p>刪除後可以按頁首「復原」救回，重新整理後也可以。</p></div><output id="room-delete-error" role="status"></output><div class="room-confirm-actions"><button type="button" id="room-delete-cancel">取消</button><button type="button" id="room-delete-apply">刪除房間</button></div>';
  document.body.append(modal,confirm);
  const get = id => document.getElementById(id);
  const list = get('room-list'), branch = get('room-branch'), feedback = get('room-feedback');
  const mounted = new WeakSet();
  let opener, editor, deletion, listKey, branchKey;
  const roomById = (p,id) => p.rooms.find(room => room.id === id);
  const sourceBranchName = (room,devices) => room.branchMigration ? '舊檔分路待確認' : (devices.find(d=>d.id === room.branchId)?.name || '尚未指派');
  function summaries(p) {
    const branches = p.panel?.devices || [];
    return model.panelRoomLoads(p).map(({roomId,quantity}) => {
      const room = roomById(p,roomId), layout = room.saved?.layout || p.layout;
      return {id:roomId,name:room.name,quantity,width:layout.room.width,depth:layout.room.depth,branch:sourceBranchName(room,branches)};
    });
  }
  function rowMarkup(r, current, last) {
    const id = esc(r.id), name = esc(r.name);
    const badge = current ? '<span data-room-current>目前</span>' : '';
    if (editor?.id === r.id) return '<li data-room-row="'+id+'" class="room-editing"><input id="room-name" aria-label="房間名稱" aria-describedby="room-message" autocomplete="off" value="'+esc(editor.draft)+'"><button type="button" id="room-rename">完成</button><div id="room-message" aria-live="polite"></div></li>';
    return '<li data-room-row="'+id+'"'+(current?' class="is-current"':'')+'><button type="button" data-select-room="'+id+'" aria-current="'+current+'"><span class="room-dot" aria-hidden="true"></span><span class="room-text"><strong><span data-list-room-name>'+name+'</span>'+badge+'</strong><small>'+r.quantity+' 盞燈・'+r.width+' × '+r.depth+' m・'+esc(r.branch)+'</small></span></button>'+
      '<button type="button" data-rename-room="'+id+'" aria-label="改名「'+name+'」">'+icons.rename+'改名</button>'+
      '<button type="button" data-delete-room="'+id+'" aria-label="刪除「'+name+'」"'+(last?' disabled title="至少要保留一間房"':'')+'>'+icons.remove+'刪除</button></li>';
  }
  function validate(p,changed) {
    const input = get('room-name');
    if (!editor || !input) return;
    const name = editor.draft.trim(), original = roomById(p,editor.id);
    if (!original) return;
    const error = !name ? '名稱不能空白' : p.rooms.some(r=>r.id!==editor.id && r.name.trim()===name) ? '已經有「'+name+'」了，請換一個名稱' : '';
    get('room-rename').disabled = Boolean(error);
    input.setAttribute('aria-invalid',String(Boolean(error)));
    const msg = get('room-message');
    msg.classList.toggle('is-error',Boolean(error));
    msg.textContent = error || (changed ? '按「完成」或 Enter' : editor.added ?
      '已新增並切換到「'+original.name+'」。直接輸入新名稱，例如主臥、書房、走道。' : '輸入新名稱，按「完成」或 Enter。');
  }
  function render(p) {
    if (!modal.open) return;
    const room = roomById(p,p.activeRoomId);
    const editingRoom = editor && roomById(p,editor.id);
    if (editor && (!editingRoom || editingRoom.name!==editor.original || p.id!==editor.projectId || p.resetToken!==editor.resetToken)) editor = null;
    const rows = summaries(p);
    const nextKey = JSON.stringify([rows,p.activeRoomId,editor?.id]);
    if (listKey!==nextKey) {
      const input = get('room-name'), restore = input && input===document.activeElement && editor;
      const selection = restore && [input.selectionStart,input.selectionEnd];
      list.innerHTML = rows.map(r=>rowMarkup(r,r.id===p.activeRoomId,rows.length===1)).join('');
      listKey = nextKey;
      if (restore && get('room-name')) { get('room-name').focus(); get('room-name').setSelectionRange(...selection); }
    }
    if (editor) validate(p,editor.changed);
    get('room-count').textContent = '共 '+rows.length+' 間';
    const devices = (p.panel?.devices || PanelModel.createDefault([]).devices).filter(d=>d.kind==='branch');
    const n = rows.find(r=>r.id===room.id).quantity;
    modal.querySelector('label[for=room-branch]').textContent = '「'+room.name+'」的燈接到哪個照明分路';
    const key = JSON.stringify([p.id,p.resetToken,room.id,room.branchId,room.branchMigration,n,devices.map(d=>[d.id,d.name])]);
    if (key!==branchKey) {
      const opts = [new Option(n?'尚未指派・不亮':'還沒有燈',''),...devices.map(d=>new Option(d.name+(n?'（這間 '+n+' 盞）':''),d.id))];
      if (room.branchMigration) { const pending = new Option('舊檔分路待確認',':pending'); pending.disabled = true; opts.unshift(pending); }
      branch.replaceChildren(...opts);
      branch.value = room.branchMigration ? ':pending' : room.branchId || '';
      branchKey = key;
    }
    modal.querySelector('[data-migration-reopen]').hidden = !p.rooms.some(r=>r.branchMigration);
  }
  function save(mutate,label,{roomId,navigate=false,validateCurrent} = {}) {
    feedback.textContent = '';
    const before = store.get();
    const version = model.revisionKey(before);
    const apply = current => {
      validateCurrent?.(current);
      if (model.revisionKey(current)!==version || current.activeRoomId!==before.activeRoomId)
        throw Error('專案已更新，請核對目前房間再操作。');
      return mutate(current);
    };
    try {
      const view = document.documentElement.dataset.initialView;
      const after = navigate ? store.update(apply) : store.edit({view:'rooms',originView:view,label,roomId},apply);
      const {entries,cursor} = store.getHistory();
      const entry = !navigate && model.revisionKey(after)!==version ? entries[cursor-1] : null;
      if (!store.status.persistent) feedback.textContent = '目前僅保留在此頁，請下載工作台或匯出專案。';
      render(after);
      return {after,entry};
    } catch (e) {
      render(store.get()); feedback.textContent = e.message;
      if (confirm.open) get('room-delete-error').textContent = e.message;
      return null;
    }
  }
  function notify(result, detail) {
    if (result?.entry) window.LightingWorkbenchHistory?.notifyEdit(result.entry.id,detail);
  }
  function editName(id, added) {
    const p = store.get(), r = roomById(p,id);
    if (!r) return;
    editor = {id,added,original:r.name,draft:r.name,projectId:p.id,resetToken:p.resetToken};
    render(p);
    const input = get('room-name'); input.focus(); input.select();
  }
  function cancelName(focus=false) {
    if (!editor) return;
    const id = editor.id;
    editor = null; render(store.get());
    if (focus) list.querySelector('[data-rename-room="'+CSS.escape(id)+'"]')?.focus();
  }
  function finishName() {
    if (!editor || get('room-rename').disabled) return;
    const {id,draft,original} = editor, name = draft.trim();
    if (name===original) { cancelName(true); return; }
    const result = save(p=>model.renameRoom(p,id,name),'將「'+original+'」改名為「'+name+'」',{roomId:id});
    if (result) {
      cancelName();
      list.querySelector('[data-rename-room="'+CSS.escape(id)+'"]')?.focus();
      notify(result);
    }
  }
  function deleteStamp(p,room) {
    return JSON.stringify([room.name,room.branchId,room.branchMigration,model.roomSnapshot(p,room.id)]);
  }
  function prepareDelete(id) {
    const p = store.get(), r = summaries(p).find(r=>r.id===id);
    if (!r || p.rooms.length<2) return;
    const room = roomById(p,id);
    deletion = {id,projectId:p.id,resetToken:p.resetToken,roomStamp:deleteStamp(p,room),
      label:'已刪除「'+r.name+'」（'+r.quantity+' 盞燈）'};
    get('room-delete-title').textContent = '刪除「'+r.name+'」？';
    confirm.querySelector('[data-room-delete-lamps]').textContent = r.quantity+' 盞燈與它們的接線';
    confirm.querySelector('[data-room-delete-branch]').textContent = room.branchMigration ? '這間房待確認的舊檔分路指派' : room.branchId ?
      '配電盤「'+r.branch+'」分路上的這 '+r.quantity+' 盞指派' : '這間房尚未指派照明分路';
    get('room-delete-error').textContent='';
    confirm.showModal(); get('room-delete-cancel').focus();
  }
  function removeRoom() {
    if (!deletion) return;
    const {id,projectId,resetToken,roomStamp,label} = deletion;
    let expired = false;
    // Check the snapshot on the project read by the transaction, after any
    // other tab's committed changes have been adopted from storage.
    const result = save(current=>model.removeRoom(current,id),label,{roomId:id,validateCurrent(current) {
      const room = roomById(current,id);
      if (!room || current.rooms.length < 2 || projectId!==current.id || resetToken!==current.resetToken ||
          deleteStamp(current,room)!==roomStamp) {
        expired = true;
        throw Error('房間資料已更新，請重新確認要刪除的房間。');
      }
    }});
    if (expired) confirm.close();
    if (result) { confirm.close(); modal.close(); notify(result,'按「復原」救回整間房與它的接線、分路指派。'); }
  }
  list.addEventListener('input', e=>{
    if (e.target.id==='room-name' && editor) { editor.draft=e.target.value; editor.changed=true; validate(store.get(),true); }
  });
  list.addEventListener('keydown', e=>{
    if (e.isComposing || e.keyCode===229 || e.target.id!=='room-name') return;
    if (e.key==='Enter') { e.preventDefault(); finishName(); }
    if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); cancelName(true); }
  });
  function clickedBackdrop(event,dialog) {
    if (event.target!==dialog) return false;
    const b=dialog.getBoundingClientRect();
    return event.clientX<b.left || event.clientX>b.right || event.clientY<b.top || event.clientY>b.bottom;
  }
  modal.addEventListener('click', e=>{
    if (clickedBackdrop(e,modal)) { modal.close(); return; }
    const b = e.target.closest('button');
    if (b?.id==='room-rename') { finishName(); return; }
    if (e.target.closest('.room-editing,[data-history-notice]') && !b?.matches('[data-select-room]')) return;
    const pick = b?.dataset.selectRoom, rename = b?.dataset.renameRoom, remove = b?.dataset.deleteRoom;
    if (editor) cancelName();
    if (b?.id==='room-close') { modal.close(); return; }
    if (b?.id==='room-create') {
      const result = save(p=>model.addRoom(p),(_,next)=>'新增房間「'+roomById(next,next.activeRoomId).name+'」');
      if (result) editName(result.after.activeRoomId,true);
    } else if (pick) {
      const result = save(p=>model.switchRoom(p,pick),'切換房間',{navigate:true});
      if (result) {
        modal.close();
        window.LightingWorkbenchHistory?.notifyInfo?.('房間管理','已切換到「'+roomById(result.after,pick).name+'」');
      }
    } else if (rename) editName(rename,false);
    else if (remove && !b.disabled) prepareDelete(remove);
    else if (b?.hasAttribute('data-migration-reopen')) window.LightingBranchMigration.open();
  });
  branch.addEventListener('change',()=>{
    cancelName();
    const p=store.get(), id=p.activeRoomId, selected=branch.value || null;
    const room=roomById(p,id);
    if (selected===':pending' || (selected===room.branchId && !room.branchMigration)) return;
    const result=save(q=>model.assignRoomBranch(q,id,selected),(_,next)=>{
      const name=next.panel?.devices.find(d=>d.id===selected)?.name;
      const loads=model.panelRoomLoads(next).find(r=>r.roomId===id).lamps;
      const count=loads.filter(lamp=>lamp.connection.startsWith('ic')).reduce((sum,lamp)=>sum+lamp.quantity,0);
      if(count) return count+' 盞燈'+(name?'改到「'+name+'」':'解除分路指派');
      return room.name+' 的 IC '+(name?'接到分路「'+name+'」':'解除指派');
    },{roomId:id});
    notify(result);
  });
  get('room-delete-apply').onclick=removeRoom;
  get('room-delete-cancel').onclick=()=>confirm.close();
  confirm.addEventListener('click',e=>{if(clickedBackdrop(e,confirm)) confirm.close();});
  confirm.addEventListener('close',()=>{
    if(modal.open && deletion) list.querySelector('[data-delete-room="'+CSS.escape(deletion.id)+'"]')?.focus();
    deletion=null;
  });
  function anchor() {
    const rect=opener?.contentDocument?.querySelector('[data-open-rooms]')?.getBoundingClientRect();
    if (!rect) return;
    const frame=opener.getBoundingClientRect();
    modal.style.setProperty('--room-anchor-x',Math.round(rect.left+frame.left)+'px');
    modal.style.setProperty('--room-anchor-y',Math.round(rect.bottom+frame.top+4)+'px');
  }
  function open(frame=document.querySelector('iframe:not([hidden])')) {
    opener=frame; editor=null; listKey=null; branchKey=null; feedback.textContent='';
    anchor();
    if (!modal.open) modal.showModal();
    frame?.contentDocument?.querySelector('[data-open-rooms]')?.setAttribute('aria-expanded','true');
    render(store.get());
    list.querySelector('[aria-current=true]')?.focus({preventScroll:true});
  }
  function mount(frame) {
    const doc=frame.contentDocument;
    if (!doc || mounted.has(doc)) return;
    mounted.add(doc);
    if (modal.open && frame===opener) doc.querySelector('[data-open-rooms]')?.setAttribute('aria-expanded','true');
    doc.addEventListener('click',e=>{ if(e.target.closest('[data-open-rooms]')) open(frame); });
  }
  modal.addEventListener('cancel',e=>{if(editor){e.preventDefault();cancelName(true);}});
  modal.addEventListener('close',()=>{
    editor=null;
    const button=opener?.contentDocument?.querySelector('[data-open-rooms]');
    button?.setAttribute('aria-expanded','false'); button?.focus({preventScroll:true});
    window.dispatchEvent(new Event('lighting-room-manager-closed'));
  });
  window.addEventListener('resize',()=>{if(modal.open)anchor();});
  for (const frame of document.querySelectorAll('iframe')) {
    frame.addEventListener('load',()=>mount(frame)); mount(frame);
  }
  store.subscribe(render);
  window.LightingRoomManager=Object.freeze({open});
})();
