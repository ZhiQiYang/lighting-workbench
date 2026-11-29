(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkbenchHeader = factory();
})(globalThis, function () {
  'use strict';
  const release = 'v4.31';
  const pages = {layout:'燈具布局', simulator:'接線圖', wiring:'接線圖', space:'房間建模', panel:'配電盤', rooms:'房間管理', room:'房間管理', project:'專案'};
  const icons = {
    room:'M3 11 12 4l9 7M5 10v10h14V10', caret:'m6 9 6 6 6-6',
    layout:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 9h18M9 21V9',
    circuit:'M14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM7 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm14 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM12 7v5l-6 5m6-5 6 5',
    space:'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10',
    panel:'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM9 8v3m6-3v3m-7 4h8',
    undo:'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',redo:'m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    sheet:'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM9 8h6m-6 4h6m-6 4h4',
    file:'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9ZM14 3v6h6M8 13h8m-8 4h5',
    close:'M6 6l12 12M18 6 6 18'
  };
  const svg = key => '<svg aria-hidden="true" viewBox="0 0 24 24" class="wb-icon"><path d="'+icons[key]+'"/></svg>';
  const css = `
#workbench-header{box-sizing:border-box;position:relative;inset:auto;z-index:40;display:grid;grid-template-columns:auto auto minmax(0,1fr) auto;grid-template-areas:"brand room tabs act";grid-template-rows:1fr;align-items:center;gap:12px;height:56px!important;min-height:56px;max-height:56px;width:100%;margin:0;padding:0 16px;background:#0f1d2e;color:#f8fafc;border:0;border-bottom:1px solid #2a4365;box-shadow:none;overflow:visible;font:400 14px/1.4 -apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif}
.studio-layout.plan-focus #workbench-header{display:none}
#workbench-header *,dialog[data-history-dialog] *{box-sizing:border-box}
#workbench-header .studio-brand{grid-area:brand;display:flex;align-items:center;gap:10px;min-width:0;position:static;font-size:18px;color:#f8fafc;white-space:nowrap}
#workbench-header .studio-brand svg{width:32px;height:32px;padding:3px;color:#38bdf8;background:#0e314b;border:1px solid #38bdf8;border-radius:6px}
#workbench-header .studio-brand strong{display:block;font:inherit;font-weight:700;color:inherit;overflow:visible}
#workbench-header .wb-icon,dialog[data-history-dialog] .wb-icon{display:block;position:static;width:18px;height:18px;min-width:0;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
#workbench-header .wb-room,#workbench-header .wb-control{font:inherit;letter-spacing:normal;box-shadow:none;color:#f8fafc;background:#182b42;border:1px solid #2a4365;cursor:pointer}
#workbench-header .wb-room{grid-area:room;display:flex;align-items:center;gap:8px;width:auto;max-width:260px;min-width:0;height:44px;min-height:0;padding:0 12px 0 10px;border-radius:12px;text-align:left}
#workbench-header .wb-room .wb-icon:first-child{color:#38bdf8}
#workbench-header .wb-room .wb-icon:last-child{margin-left:auto;color:#a8c0d8;width:16px}
#workbench-header .wb-room-text{display:flex;flex-direction:column;line-height:1.2;min-width:0}
#workbench-header [data-room-cap]{font-size:12px;color:#a8c0d8;white-space:nowrap}
#workbench-header [data-room-name]{font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#workbench-header .studio-nav{grid-area:tabs;justify-self:center;align-self:center;display:flex;position:static;transform:none;inset:auto;gap:4px;z-index:auto;width:auto;height:auto;min-height:0;margin:0;padding:4px;background:#07111e;border:1px solid #2a4365;border-radius:12px;box-shadow:none;overflow:visible}
#workbench-header .studio-nav>a,#workbench-header .studio-nav>[aria-current]{display:flex;align-items:center;justify-content:center;gap:6px;flex:none;min-width:0;width:auto;min-height:0;height:36px;padding:0 14px;border-radius:6px;border:0;box-shadow:none;color:#a8c0d8;background:none;text-decoration:none;white-space:nowrap;font:inherit}
#workbench-header .studio-nav>[aria-current]{font-weight:700;color:#041e2e;background:#38bdf8}
#workbench-header .studio-nav [data-ui-icon]:before,#workbench-header .wb-control:before,#workbench-header .wb-control:after{display:none!important}
#workbench-header .wb-actions{grid-area:act;display:flex;align-items:center;justify-self:end;gap:8px}
#workbench-header .wb-control{display:inline-flex;align-items:center;justify-content:center;gap:6px;position:relative;inset:auto;width:auto;min-width:40px;height:40px;min-height:0;padding:0 12px;border-radius:6px;text-align:center;white-space:nowrap}
#workbench-header .wb-control:disabled{opacity:.4;cursor:default}
#workbench-header [data-open-history]{width:40px;padding:0}
#workbench-header .wb-divider{width:1px;height:24px;background:#2a4365;margin:0 2px}
#workbench-header [data-open-construction]{min-width:44px;min-height:44px;background:#38bdf8;color:#041e2e;border-color:#38bdf8;font-weight:700}
#workbench-header :is(.wb-control,.wb-room):hover:not(:disabled){border-color:#38bdf8}
#workbench-header :focus-visible,dialog[data-history-dialog] :focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
#workbench-header [data-workbench-file]{display:block;grid-area:auto;position:relative;inset:auto;width:auto;margin:0;padding:0;min-width:0;z-index:auto}
#workbench-header summary{list-style:none}
#workbench-header summary::-webkit-details-marker{display:none}
#workbench-header [data-workbench-file]:not([open]) .wb-file-items{display:none}
#workbench-header .wb-file-items{position:absolute;inset:calc(100% + 4px) 0 auto auto;display:flex;flex-direction:column;width:300px;max-width:calc(100vw - 16px);max-height:82dvh;overflow:auto;gap:0;padding:8px;background:#0f1d2e;border:1px solid #2a4365;border-radius:12px;box-shadow:0 12px 32px #0007;z-index:2}
#workbench-header .wb-file-items button{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;margin:0;padding:0 12px;background:none;color:inherit;border:0;border-radius:6px;font:inherit;text-align:left;cursor:pointer}
#workbench-header .wb-file-items button:hover{background:#182b42}
#workbench-header .wb-file-items small{color:#a8c0d8;font-size:12px}
#workbench-header .wb-file-version{padding:8px 12px 2px;border-top:1px solid #2a4365}
#workbench-header .wb-file-items [hidden],#workbench-header .wb-file-items [data-file-history]{display:none}
#workbench-header .wb-history-separator{display:none}
#workbench-header:has([data-workbench-file][open]){z-index:130}
#workbench-header [data-workbench-file][open]::before{content:"";position:fixed;inset:0;z-index:0;background:rgba(2,6,12,.6)}
#workbench-header [data-workbench-file][open] summary{z-index:1}
#workbench-header .wb-file-items .wb-separator{display:block;border-top:1px solid #2a4365;margin:6px 4px}
#workbench-header .wb-file-items .wb-history-separator{display:none}
dialog[data-history-dialog]{position:fixed;inset:52px 96px auto auto;width:400px;max-width:calc(100% - 24px);max-height:86dvh;margin:0;padding:0;border:1px solid #2a4365;border-radius:16px;overflow:hidden;color:#f8fafc;background:#0f1d2e;box-shadow:0 12px 32px #0007;font:400 14px/1.4 -apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif}
dialog[data-history-dialog][open]{display:flex;flex-direction:column}
dialog[data-history-dialog]::backdrop{background:rgba(2,6,12,.6);backdrop-filter:none}
dialog[data-history-dialog] .wb-history-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px 8px 16px;border-bottom:1px solid #2a4365}
dialog[data-history-dialog] h2{margin:0;color:#f8fafc;font-size:18px}
dialog[data-history-dialog] button{display:grid;place-items:center;width:40px;height:40px;min-height:0;margin:0;padding:0;border:0;border-radius:6px;color:#f8fafc;background:transparent;cursor:pointer}
dialog[data-history-dialog] ul{display:flex;flex-direction:column;gap:2px;overflow:auto;max-height:420px;min-height:0;padding:8px;margin:0;list-style:none}
dialog[data-history-dialog] ul:empty{display:none}
dialog[data-history-dialog] li{display:grid;grid-template-columns:84px 1fr;gap:10px;align-items:center;min-width:0;margin:0;padding:8px 10px;border:1px solid transparent;border-radius:6px}
dialog[data-history-dialog] [data-history-source]{align-self:center;justify-self:start;padding:0 8px;border:1px solid #2a4365;border-radius:999px;color:#a8c0d8;font-size:12px;font-weight:700;line-height:20px;white-space:nowrap}
dialog[data-history-dialog] [data-history-next]{background:#0e314b;border-color:#38bdf8}
dialog[data-history-dialog] [data-history-next] [data-history-source]{border-color:#38bdf8;color:#38bdf8}
dialog[data-history-dialog] [data-history-undone]{opacity:.5}
dialog[data-history-dialog] [data-history-undone] [data-history-label]{text-decoration:line-through}
dialog[data-history-dialog] [data-history-label]{display:block;font-size:14px;overflow-wrap:anywhere}
dialog[data-history-dialog] small{display:block;font-size:12px;color:#a8c0d8}
dialog[data-history-dialog] .wb-history-note{padding:10px 16px 14px;border-top:1px solid #2a4365;margin:0;font-size:12px;color:#a8c0d8}
dialog[data-history-dialog] .wb-history-empty{margin:0;padding:16px;color:#a8c0d8}
@media(min-width:601px) and (max-width:1100px){#workbench-header{padding:0 8px;gap:6px}#workbench-header .studio-brand strong{display:none}#workbench-header .studio-nav>a,#workbench-header .studio-nav>[aria-current]{padding:0 8px}#workbench-header .wb-actions{gap:4px}#workbench-header .wb-room{max-width:145px}}
@media(min-width:601px) and (max-width:800px){
#workbench-header{padding:0 6px;gap:4px}
#workbench-header .studio-brand svg{width:28px;height:28px}
#workbench-header .wb-control{flex-direction:column;gap:0;padding:0 4px;width:42px;font-size:12px;line-height:1.1}
#workbench-header [data-open-history]{width:40px}
#workbench-header .wb-room{max-width:128px;padding:0 6px;gap:4px}
#workbench-header .wb-room .wb-icon:first-child,#workbench-header .wb-divider{display:none}
#workbench-header .wb-actions{gap:2px}
#workbench-header .studio-nav{gap:0;padding:2px}
#workbench-header .studio-nav>a,#workbench-header .studio-nav>[aria-current]{flex-direction:column;padding:0 5px;gap:0;font-size:12px;line-height:1.1}
#workbench-header .wb-control-text{font-size:12px}
}
@media(max-width:600px){
#workbench-header{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"room act" "tabs tabs";grid-template-rows:48px 49px;gap:8px 6px;height:112px!important;min-height:112px;max-height:112px;padding:6px 12px 0}
#workbench-header .studio-brand,#workbench-header .wb-room>.wb-icon:first-child,#workbench-header .wb-divider,#workbench-header [data-open-history]{display:none}
#workbench-header .wb-room{width:100%;height:48px;max-width:none;padding:0 8px 0 12px}
#workbench-header [data-room-name]{font-size:16px}
#workbench-header .wb-actions{gap:4px}
#workbench-header .wb-control{flex-direction:column;gap:0;width:48px;min-width:0;height:48px;padding:0;font-size:12px;line-height:1.1}
#workbench-header [data-open-construction]{width:56px}
#workbench-header .studio-nav{justify-self:stretch;align-self:stretch;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;margin:0 -12px;padding:0;border:0;border-top:1px solid #2a4365;border-radius:0;background:none}
#workbench-header .studio-nav>a,#workbench-header .studio-nav>[aria-current]{height:48px;padding:0 2px;gap:4px;border:0;border-bottom:3px solid transparent;border-radius:0;font-size:14px}
#workbench-header .studio-nav .wb-icon{width:16px;height:16px}
#workbench-header .studio-nav>[aria-current]{border-bottom-color:#38bdf8;color:#38bdf8;background:#0e314b}

#workbench-header .wb-file-items,dialog[data-history-dialog]{position:fixed;inset:auto 0 0;width:100%;max-width:100%;max-height:86dvh;border-radius:16px 16px 0 0;padding-bottom:max(8px,env(safe-area-inset-bottom))}
#workbench-header .wb-file-items::before,dialog[data-history-dialog][open]::before{content:"";display:block;flex:none;width:40px;height:4px;border-radius:2px;background:#2a4365;margin:8px auto 0}
#workbench-header .wb-file-items [data-file-history]:not([hidden]){display:flex}
#workbench-header .wb-file-items .wb-history-separator{display:block}
dialog[data-history-dialog] button{width:44px;height:44px}
}
`;

  function mount(header, view) {
    const doc = header.ownerDocument, win = doc.defaultView, host = () => win.parent.LightingProjectHost;
    const showRelease = () => doc.querySelectorAll('[data-workbench-version]').forEach(label => { label.textContent=release; });
    if (doc.readyState==='loading') doc.addEventListener('DOMContentLoaded',showRelease,{once:true});
    else showRelease();
    const make = (tag, cls, text) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const btn = (action, icon, label = '') => {
      const el = make('button','wb-control');
      el.type='button'; el.setAttribute(action,''); el.innerHTML=svg(icon);
      if (label) el.append(make('span','wb-control-text',label));
      return el;
    };
    const brand = header.querySelector('.studio-brand'), nav = header.querySelector('.studio-nav');
    const files = header.querySelector('details'), input = header.querySelector('input[type=file]');
    const title = header.querySelector('h1'); title.hidden=true; title.style.display='none';
    const style = make('style'); style.textContent=css; doc.head.append(style);
    const room = make('button','wb-room'); room.type='button'; room.setAttribute('data-open-rooms','');
    room.setAttribute('aria-haspopup','dialog'); room.setAttribute('aria-expanded','false'); room.title='切換、新增、改名、刪除房間';
    room.innerHTML=svg('room')+'<span class="wb-room-text"><span data-room-cap>房間</span><span data-room-name></span></span>'+svg('caret');
    for (const tab of nav.children) tab.insertAdjacentHTML('afterbegin',svg(tab.dataset.uiIcon));
    const actions=make('div','wb-actions'), undo=btn('data-history-undo','undo','復原'), redo=btn('data-history-redo','redo','重做');
    const prefix=(view==='space'||view==='panel')?view+'-':'';
    undo.id=prefix+'undo';redo.id=prefix+'redo';
    const clock=btn('data-open-history','clock');
    clock.setAttribute('aria-label','操作紀錄');clock.title='操作紀錄';clock.setAttribute('aria-haspopup','dialog');
    const sheet=btn('data-open-construction','sheet','施工圖');sheet.title='施工圖（手機檢視）';
    const summary=files.querySelector('summary'); files.setAttribute('data-workbench-file','');
    summary.className='wb-control';summary.removeAttribute('data-ui-icon');summary.setAttribute('aria-label','檔案，儲存與載入專案');
    summary.innerHTML=svg('file')+'<span class="wb-control-text">檔案</span>';
    const menu=files.querySelector('div'); menu.classList.add('wb-file-items');
    const fileButton = (selector, label, hint='') => {
      const el=selector && menu.querySelector(selector) || make('button','file-action');
      el.type='button';el.replaceChildren(make('span','',label));if (hint) el.append(make('small','',hint));return el;
    };
    const fileSheet=fileButton('#open-construction-sheet','施工圖（手機檢視）');
    fileSheet.setAttribute('data-file-construction','');
    const delivery=fileButton(null,'下載給師傅的施工圖檔','HTML');
    delivery.setAttribute('data-download-construction','');
    const download=fileButton('[data-file-primary]','下載整個工作台','HTML');
    const exportFile=fileButton('[id$="export-json"],#panel-export','匯出專案資料','JSON');
    const importFile=fileButton('[id$="import-json"],#panel-import','匯入專案資料…','JSON');
    const historyFile=fileButton(null,'操作紀錄','最近 50 步');historyFile.setAttribute('data-file-history','');
    const others=Array.from(menu.querySelectorAll('[data-panel-restore-import],#panel-status-save,#use-legacy-layout'));
    menu.replaceChildren(fileSheet,delivery,download,make('div','wb-separator'),exportFile,importFile,make('div','wb-separator wb-history-separator'),historyFile,...others);
    actions.append(undo,redo,clock,make('span','wb-divider'),sheet,files);
    header.replaceChildren(brand,room,nav,actions,title,input);
    const dialog=make('dialog','wb-history-dialog');dialog.setAttribute('data-history-dialog','');dialog.setAttribute('aria-labelledby','wb-history-title');
    dialog.innerHTML='<div class="wb-history-heading"><h2 id="wb-history-title">操作紀錄</h2><button type="button" data-history-close aria-label="關閉">'+svg('close')+'</button></div><ul aria-label="專案操作紀錄"></ul><p class="wb-history-empty">目前沒有操作紀錄。</p><p class="wb-history-note">四頁共用最近 50 步操作紀錄，會隨專案存檔。跨房間或頁面復原時，會回到該步操作的位置。</p>';
    doc.body.append(dialog);
    const list=dialog.querySelector('ul'), empty=dialog.querySelector('.wb-history-empty');
    let entries=[],cursor=0,returnTo=clock;
    const snapshot=() => host()?.getHistory?.() || {entries:[],cursor:0};
    function historyTime(date,now){
      const minute=Math.floor((now-date)/60000);
      const clock=date.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
      const days=(day(now)-day(date))/86400000;
      if(days===0 && minute>=0){
        if(minute<1)return '剛剛';
        return minute<60 ? minute+' 分鐘前' : Math.floor(minute/60)+' 小時前';
      }
      if(days===1)return '昨天 '+clock;
      return date.toLocaleDateString('zh-TW',{year:now.getFullYear()!==date.getFullYear()?'numeric':undefined,month:'numeric',day:'numeric'})+' '+clock;
    }
    function drawHistory(){
      const {entries:rows,cursor:at}=snapshot(), fragment=doc.createDocumentFragment(), now=new Date();
      for(let i=rows.length-1;i>=0;i--){
        const row=rows[i],li=make('li'),source=make('span','',pages[row.view] || '專案');
        li.setAttribute('data-history-entry',row.id);source.setAttribute('data-history-source','');
        if(i===at-1)li.setAttribute('data-history-next','');
        if(i>=at)li.setAttribute('data-history-undone','');
        const details=make('div'),label=make('span','',row.label),meta=make('small');
        label.setAttribute('data-history-label','');const date=new Date(row.time);
        meta.textContent=[row.roomName || '全專案',i===at-1?'按「復原」會先撤回這一步':''].filter(Boolean).join('・');
        if(Number.isFinite(date.getTime())){
          const time=make('time','',historyTime(date,now));
          time.dateTime=date.toISOString();time.title=date.toLocaleString('zh-TW');
          meta.append('・',time);
        }
        details.append(label,meta);li.append(source,details);fragment.append(li);
      }
      list.replaceChildren(fragment);empty.hidden=rows.length>0;
    }
    function refresh(){
      ({entries,cursor}=snapshot());
      const demo=win.LightingWiringDemoHistory?.();
      for(const [direction,node,entry] of [['undo',undo,entries[cursor-1]],['redo',redo,entries[cursor]]]){
        const name=direction==='undo'?'復原':'重做';
        node.disabled=demo ? !demo[direction==='undo'?'canUndo':'canRedo'] : !entry;
        const desc=demo ? name+'示範接線' : entry ? name+'：'+(pages[entry.view]||'專案')+'・'+entry.label : name;
        node.setAttribute('aria-label',desc);node.title=desc+'（Ctrl／⌘ '+(direction==='redo'?'Shift ':'')+'Z）';
      }
      const project=host()?.get?.(), rooms=project?.rooms || [], n=rooms.findIndex(r=>r.id===project.activeRoomId);
      if(n>=0){
        room.querySelector('[data-room-cap]').textContent='房間 '+(n+1)+'／'+rooms.length;
        room.querySelector('[data-room-name]').textContent=rooms[n].name;
        room.title=rooms[n].name+'・切換、新增、改名、刪除房間';
        room.setAttribute('aria-label','房間 '+(n+1)+'／'+rooms.length+'，'+rooms[n].name+'，開啟房間管理');
      }
      if(dialog.open)drawHistory();
    }
    function replay(direction){
      const entry=entries[cursor+(direction==='redo'?0:-1)];
      win.parent.LightingWorkbenchHistory?.replay(direction,entry?.id);
    }
    undo.addEventListener('click',()=>replay('undo'));redo.addEventListener('click',()=>replay('redo'));
    function openHistory(origin){returnTo=origin;files.open=false;drawHistory();dialog.showModal();clock.setAttribute('aria-expanded','true');}
    clock.addEventListener('click',()=>openHistory(clock));historyFile.addEventListener('click',()=>openHistory(summary));
    dialog.querySelector('[data-history-close]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{clock.setAttribute('aria-expanded','false');returnTo.focus({preventScroll:true});});
    dialog.addEventListener('click',e=>{
      if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
    });
    function openSheet(event){files.open=false;win.parent.LightingConstruction?.open(view,event.currentTarget===fileSheet?summary:sheet);}
    sheet.addEventListener('click',openSheet);fileSheet.addEventListener('click',openSheet);
    delivery.addEventListener('click',()=>{
      files.open=false;
      win.parent.LightingConstructionApp?.download();
      summary.focus({preventScroll:true});
    });
    const welcomeAction=fileButton(null,'開新專案／看示範…');
    welcomeAction.setAttribute('data-workbench-welcome','');welcomeAction.hidden=true;
    menu.append(welcomeAction,make('small','wb-file-version','工作台版本 '+release));
    files.addEventListener('toggle',()=>{
      welcomeAction.hidden=typeof win.parent.LightingWorkbenchWelcome?.open !== 'function';
    });
    welcomeAction.addEventListener('click',()=>{
      files.open=false;win.parent.LightingWorkbenchWelcome.open(view);
    });
    doc.addEventListener('focusin',e=>{if(files.open && !files.contains(e.target))files.open=false;});
    doc.addEventListener('click',e=>{if(files.open && (!files.contains(e.target)||e.target===files))files.open=false;});
    doc.addEventListener('keydown',event=>{
      if(event.key==='Escape' && files.open){files.open=false;summary.focus();event.preventDefault();return;}
    });
    win.addEventListener('lighting-demo-history',refresh);
    let unsubscribe;
    function connect(){
      if(!unsubscribe && host()?.subscribe)unsubscribe=host().subscribe(refresh);
      refresh();
    }
    connect();doc.addEventListener('DOMContentLoaded',connect,{once:true});
    win.addEventListener('pagehide',()=>{unsubscribe?.();unsubscribe=null;},{once:true});
    win.addEventListener('pageshow',connect);
    return {refresh};
  }
  return {mount};
});
