
function mountConstruction(root, model, {standalone=false, onExit, downloadedAt}={}) {
  const doc=root.ownerDocument, win=doc.defaultView, history=win.history;
  const previous=history.state?.construction;
  const resumed=typeof previous?.session==='string' && ['home','room','branch',...(standalone?['guard']:[])].includes(previous.v) ? previous : null;
  const session=resumed?.session || win.crypto.randomUUID(), desktop=win.matchMedia('(min-width:960px)');
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const attr=(name,value)=>' '+name+'="'+esc(value)+'"';
  const rooms=new Map(model.rooms.map(room=>[room.id,room]));
  const branches=new Map(model.branches.map(branch=>[branch.id,branch]));
  const dark=model.nColor==='black';
  const neutral=dark?'黑':'白', neutralOuter=dark?'#A8B5C4':'#F8FAFC', neutralCore=dark?'#05080D':'#07111E';
  const palette={blue:['藍線','#3B82F6'],yellow:['黃線','#FACC15'],white:['白線','#F8FAFC'],
    com:['IC 黑線（COM）','#64748B'],red:['IC 紅線 L′','#F43F5E'],
    live:['火線 L','#F43F5E'],unknown:['實接導線','#64748B']};
  const from=standalone?(downloadedAt||model.exportedAt):model.updatedAt;
  const when=from && new Date(from);
  const stamp=when && !Number.isNaN(+when) ? new Intl.DateTimeFormat('zh-TW',{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false
  }).format(when) : '';
  const initial={session,v:'home'}, controller=new AbortController();
  const listen=(node,event,handler,options={})=>node.addEventListener(event,handler,{...options,signal:controller.signal});
  let state=initial, zoom=1, pendingFilter=null, toastTimer,closed=false,backPending=false;
  root.hidden=false;
  root.dataset.constructionViewer='';
  root.toggleAttribute('data-standalone',standalone);
  root.style.setProperty('--n-outer',neutralOuter);root.style.setProperty('--n-core',neutralCore);
  root.style.setProperty('--n-fill',dark?neutralCore:'#F8FAFC');root.style.setProperty('--n-ink',dark?'#F8FAFC':'#07111E');

  const insulationSwatches={black:'#475569',white:'#F8FAFC',blue:'#3B82F6',yellow:'#FACC15',red:'#F43F5E'};
  const swatch=(role,insulation)=>insulationSwatches[insulation]||(palette[role]||palette.unknown)[1];
  function colorChip(role,label,insulation) {
    if(role==='missing')return '<span class="warn-pill">還沒接</span>';
    if(role==='neutral')return '<span class="chip" data-role="neutral"><span class="nmark" aria-hidden="true">N</span>N 線（'+neutral+'）</span>';
    const [title]=palette[role]||palette.unknown,color=swatch(role,insulation);
    return '<span class="chip"'+attr('data-role',role)+' style="background:'+color+';color:'+(['#F8FAFC','#FACC15'].includes(color)?'#07111E':'#fff')+'">'+esc(label||title)+'</span>';
  }
  function number(lamp) {return '<span class="no"'+attr('data-lamp-number',lamp.number)+'>'+esc(lamp.number)+'</span>';}
  function endpoint(section,id,label) {
    const p=/^lamp:(.+):([ab])$/.exec(id);
    if(p) {
      const lamp=section.loads.find(l=>l.id===p[1]) || rooms.get(section.id)?.loads.find(l=>l.id===p[1]);
      if(lamp)return number(lamp)+esc(lamp.name)+' · <b>'+p[2].toUpperCase()+' 端</b>';
    }
    return esc(label||id);
  }
  const dimensions=s=>s.room?.width!=null && s.room?.depth!=null ? s.room.width+' m × '+s.room.depth+' m' : '';
  const subtitle=s=>[dimensions(s),s.quantity+' 盞',[s.modelLabel,s.profileLabel].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const selectedSections=()=>state.v==='room' ? [rooms.get(state.id)] : branches.get(state.id)?.sections || [];
  const lampFor=ref=>ref && selectedSections().find(s=>s.id===ref.roomId)?.loads.find(l=>l.id===ref.id);
  const matches=(ref,room,id)=>ref && ref.roomId===room && ref.id===id;
  const amp=b=>b.ratingAmps!=null ? b.ratingAmps+'A' : '';
  const branchName=b=>(b.example?'範例 · ':'')+b.name;
  const assignedRooms=b=>b.roomIds.map(id=>rooms.get(id)).filter(Boolean);
  function home() {
    function card(kind,item,name,icon,summary,warn) {
      // A feeder fault belongs to the board. Keep it distinct from wires inside the room.
      const feeder=kind==='branch' ? item : branches.get(item.branchId);
      if (feeder?.shortWires?.length) {
        const location=kind==='branch'?'盤內短路接線':'供電分路有盤內短路接線';
        warn=[warn,location+' '+feeder.shortWires.length+' 條'].filter(Boolean).join(' · ');
      }
      return '<button type="button" class="go-card"'+attr('data-go-'+kind,item.id)+attr('data-c-'+kind,item.id)+'><span class="ic">'+esc(icon)+
        '</span><span><span class="t" data-c-name>'+esc(name)+'</span><span class="d">'+esc(summary)+'</span>'+(warn?'<span class="w">'+esc(warn)+'</span>':'')+
        '</span><span class="chev" aria-hidden="true">›</span></button>';
    }
    return (standalone?'<div class="banner"><div><p class="t">這是給師傅的施工圖</p><p class="d">'+(stamp?esc(stamp)+' 下載。':'')+'點下面的房間或分路，看燈位和每條線怎麼接。</p></div></div>':'')+
      '<div class="home-grid"><div><h2 class="sec-title">依房間</h2><div class="card-list">'+model.rooms.map(s=>{
        const missing=s.loads.reduce((n,l)=>n+(l.missing.length ? l.quantity : 0),0);
        const shorts=s.routes.filter(w=>w.shortCircuit).length;
        const warning=[shorts && shorts+' 條短路接線',missing && missing+' 盞還有線沒接'].filter(Boolean).join(' · ');
        return card('room',s,s.name,'房',[dimensions(s),s.quantity+' 盞燈',s.branchName||'未指派'].filter(Boolean).join(' · '),warning?'⚠ '+warning:'');
      }).join('')+'</div><h2 class="sec-title">依配電盤分路</h2><div class="card-list">'+(model.branches.map(b=>card('branch',b,branchName(b),amp(b)||'分',
        (assignedRooms(b).map(s=>s.name).join('、')||'未接房間')+' · '+b.quantity+' 盞燈')).join('')||'<p>尚未建立照明分路。</p>')+
      '</div></div><div><h2 class="sec-title">線色說明（本案）</h2>'+legend()+'</div></div>';
  }
  function legend() {
    function line(role) {
      const second=role==='neutral'?neutralCore:palette[role][1];
      return '<svg width="44" height="14" aria-hidden="true"><path d="M4 7H40" stroke="'+(role==='neutral'?neutralOuter:'#07111E')+
        '" stroke-width="'+(role==='neutral'?6.5:7)+'" stroke-linecap="round"/><path d="M4 7H40" stroke="'+second+'" stroke-width="'+(role==='neutral'?2.5:3.5)+'" stroke-linecap="round"/></svg>';
    }
    return '<div class="legend" data-wire-legend><div class="legend-row">'+line('neutral')+colorChip('neutral')+'<span>燈具中性線</span></div>'+
      '<p class="legend-note">本案 N 線為'+neutral+'色，以雙線和「N」圓標表示。燈上標「B N」表示 B 端接 N，標「A N」則是 A 端接 N。</p><div class="legend-row">'+line('blue')+
      colorChip('blue')+colorChip('yellow')+colorChip('white')+'</div><p class="legend-note">IC 輸出線通常接燈具 A 端，各盞的 A、B 標籤顯示實際接法。</p><div class="legend-row">'+
      line('red')+colorChip('red')+'</div><div class="legend-row">'+line('com')+colorChip('com')+'<span>IC 出廠共用線</span></div><p class="legend-note">綠色只代表接地線，本圖不畫接地。</p></div>';
  }
  const wireGroups=[['power','IC 電源線（接線盒 ↔ 控制器）'],['output','IC 輸出線'],['return','N 線'],['other','其他實接導線']];
  function wireNumbers(section) {
    const ordered=wireGroups.flatMap(([kind])=>section.routes.filter(w=>w.group===kind));
    return new Map(ordered.map((wire,i)=>[wire.id,wire.number??i+1]));
  }
  function table(section) {
    const numbers=wireNumbers(section);
    const filtered=state.only && state.only.roomId!==section.id ? [] : section.routes.filter(w=>!state.only || w.lampIds.includes(state.only.id));
    let html='';
    for(const [group,title] of wireGroups) {
      const found=filtered.filter(w=>w.group===group);
      if(!found.length)continue;
      html+='<h3 class="wgroup">'+title+'</h3>'+found.map(w=>{
        const n=numbers.get(w.id),role=w.role;
        const shortChip=w.shortCircuit?'<strong class="warn-pill">短路接線</strong>':'';
        const showColor=!w.shortCircuit || role!=='unknown' || w.insulationColor;
        return '<button type="button" class="wrow'+(w.shortCircuit?' short-wire':'')+(matches(state.hl,section.id,w.id)?' hl':'')+'"'+attr('data-wire-row',w.id)+attr('data-room-id',section.id)+
          '><span class="stripe"'+attr('data-role',role)+(role==='neutral'?'':' style="background:'+(w.shortCircuit && !showColor?'var(--danger)':swatch(role,w.insulationColor))+'"')+
          '></span><span class="body"><span class="wtop"><span data-c-color>'+shortChip+(showColor?colorChip(role,w.label,w.insulationColor):'')+'</span><span class="widx">第 '+n+
          ' 條 · 圖上看 ›</span></span><span class="wend"><span class="k">從</span><span class="v" data-c-from>'+endpoint(section,w.from,w.fromLabel)+
          '</span></span><span class="wend"><span class="k">到</span><span class="v" data-c-to>'+endpoint(section,w.to,w.toLabel)+'</span></span>'+
          (w.note?'<span class="wnote">'+esc(w.note)+'</span>':'')+'</span></button>';
      }).join('');
    }
    const missing=section.loads.filter(l=>!state.only || matches(state.only,section.id,l.id)).flatMap(l=>l.missing.map(s=>({l,s:s.toLowerCase()})));
    const showCommon=section.commonMissing && !state.only;
    if(missing.length || showCommon)html+='<h3 class="wgroup">還沒接的端子</h3>';
    if(showCommon)html+='<div class="lcard warn"><p><span class="warn-pill">⚠ IC 黑線（COM）未接</span></p></div>';
    html+=missing.map(({l,s})=>'<div class="lcard warn"><p><span class="warn-pill">⚠ '+
      number(l)+esc(l.name)+' · '+s.toUpperCase()+' 端還沒畫線</span></p><p class="ok-text">'+esc(l.pins[s].hint||'請和屋主確認接法後再施工。')+'</p></div>').join('');
    return html||'<p class="ok-text">沒有符合的接線。</p>';
  }
  function loadList(s) {
    return s.loads.map(l=>'<article class="lcard'+(l.missing.length?' warn':'')+'"'+attr('data-load-row',l.id)+attr('data-room-id',s.id)+attr('data-lamp-number',l.number)+
      '><div class="lc-top"><span class="name">'+number(l)+esc(l.name)+'</span><span class="br">分路：'+esc(l.branch||s.branchName||'未指派')+
      '</span></div>'+['a','b'].map(k=>'<div class="lc-row"><span class="k">'+k.toUpperCase()+' 端</span>'+pinChip(l,k)+'</div>').join('')+
      '<div class="lc-row"><span class="k">驗收</span><span class="ok-text">'+esc(l.acceptance)+'</span></div><button type="button" class="lc-btn"'+
      attr('data-open-lamp',l.id)+attr('data-room-id',s.id)+'>在平面圖看這盞</button></article>').join('')||'<p>沒有燈具。</p>';
  }
  function pinChip(l,side) {
    const pin=l.pins[side];
    return pin.role==='missing'?'<span class="warn-pill">⚠ 還沒接'+(pin.expectedRole==='neutral'?'（要接 N）':'')+'</span>':colorChip(pin.role,pin.label,pin.insulationColor);
  }
  function lampCard() {
    const l=lampFor(state.lamp);if(!l)return '';
    const s=selectedSections().find(s=>s.id===state.lamp.roomId);
    return '<div class="scrim" data-back></div><section class="lampcard" role="dialog" aria-modal="true" aria-labelledby="construction-lamp-name" data-lamp-card'+
      attr('data-lamp-number',l.number)+'><div class="grab"></div><header class="lc-head">'+number(l)+'<h2 id="construction-lamp-name">'+esc(l.name)+
      ' <small>· '+esc(s.name)+'</small></h2><button type="button" class="close" data-back aria-label="關閉">×</button></header>'+
      ['a','b'].map(k=>'<div class="end-block"><div class="h">'+k.toUpperCase()+' 端 '+pinChip(l,k)+'</div><ul>'+l.pins[k].peers.map(p=>'<li>'+
        endpoint(s,p.port,p.label)+'</li>').join('')+'</ul></div>').join('')+'<p class="ok-text">分路：'+esc(l.branch||s.branchName||'未指派')+
      ' · 驗收：'+esc(l.acceptance)+'</p><div class="card-actions"><button type="button" class="lc-btn" data-only>接線表只看這盞</button>'+
      '<button type="button" class="lc-btn" data-back>關閉</button></div></section>';
  }

  const openPickers=new Set();
  let pickerFocus=null;
  function numberPicker(section){
    if(!section.symbols.some(s=>s.marker) || !section.loads.length)return '';
    const choices=section.loads.map(l=>'<button type="button"'+attr('data-pick-lamp',l.id)+attr('data-room-id',section.id)+
      attr('aria-label',l.label+'，查看接法')+'>'+esc(l.number)+'</button>').join('');
    return '<details class="plan-picker" data-plan-picker'+attr('data-room-id',section.id)+(openPickers.has(section.id)?' open':'')+
      '><summary>依燈號選取</summary><div class="picker-numbers">'+choices+'</div></details>';
  }
  function detail() {
    const sections=selectedSections(), room=state.v==='room', branch=branches.get(state.id);
    const wires=sections.reduce((sum,s)=>sum+s.routes.length,0), lamps=sections.reduce((sum,s)=>sum+s.quantity,0);
    const active=desktop.matches && state.tab==='plan'?'table':state.tab;
    const tabs=[['plan','平面圖',''],['table','接線表',wires+' 條'],['lamps','燈具',lamps+' 盞']];
    const seg='<div class="seg" role="tablist">'+tabs.map(([id,text,count])=>
      '<button type="button" role="tab"'+attr('data-tab',id)+attr('data-c-tab',id==='table'?'wires':id)+attr('aria-selected',active===id)+
      ' class="'+(active===id?'on':'')+'">'+text+(count?'<span class="n">'+count+'</span>':'')+'</button>').join('')+'</div>';
    const assigned=room?[]:assignedRooms(branch);
    const info=room?'':'<div class="branch-info"><span class="breaker" aria-hidden="true"><i></i></span><div><div class="t">配電盤「'+esc(branchName(branch))+
      '」斷路器'+(amp(branch)?'（'+esc(amp(branch))+'）':'')+'</div><div class="d">'+(assigned.length?'指派房間：'+assigned.map(r=>{
        const s=sections.find(item=>item.id===r.id);
        return esc(r.name)+(s?'（燈 '+s.loads.map(l=>esc(l.number)).join('、')+'）':'（已指派，尚無實接 IC 燈具）');
      }).join('、')+(lamps?'。關掉這個斷路器，下面這些燈都會斷電。':''):'這個分路尚未指派房間。')+'</div></div></div>';
    const boardFaults=room?'':(branch.shortWires||[]).map(w=>'<p class="warn-pill"'+attr('data-panel-short-wire',w.id)+
      '>盤內短路導線 · 第 '+esc(w.number)+' 條 · '+esc(w.fromLabel)+' ↔ '+esc(w.toLabel)+'</p>').join('');
    const heading=s=>room?'':'<h2 class="room-h">'+esc(s.name)+' <small>'+esc([dimensions(s),s.modelLabel].filter(Boolean).join(' · '))+'</small></h2>';
    const plans=sections.map(s=>{
      const wire=state.hl?.roomId===s.id?state.hl.id:null, lamp=state.lamp?.roomId===s.id?state.lamp.id:null;
      const number=wire && wireNumbers(s).get(wire);
      const tag=!number?'':'<div class="hl-chip">只標出：第 '+number+' 條線<button type="button" data-clear-hl aria-label="取消標出">×</button></div>';
      return '<section'+attr('data-sheet-room',s.id)+'>'+heading(s)+tag+'<div class="plan-wrap"><div class="plan-vp sheet-plan" data-vp'+attr('data-room-id',s.id)+'>'+
        constructionPlan(s,{selectedWire:wire,selectedLamp:lamp})+'</div></div>'+numberPicker(s)+'</section>';
    }).join('');
    const hasNumberMarkers=sections.some(s=>s.symbols.some(item=>item.marker));
    const tools='<div class="plan-tools"><button type="button" class="zbtn" data-z="-1" data-c-zoom="out" aria-label="縮小">−</button>'+
      '<span class="zval" data-zoom-value></span><button type="button" class="zbtn" data-z="1" data-c-zoom="in" aria-label="放大">＋</button>'+
      '<button type="button" class="zbtn fit" data-z="0" data-c-zoom="reset">全圖</button><span class="plan-hint">'+(hasNumberMarkers?'密集燈位<br>依燈號選取':'雙指可放大<br>點燈號看怎麼接')+'</span></div>';

    const hasLeaders=sections.some(s=>s.symbols.some(item=>item.marker && (item.marker.dx || item.marker.dy)));
    const description=hasNumberMarkers?(hasLeaders?'細線連接燈號與安裝點。':'燈號標在安裝點。')+
      '展開「依燈號選取」查看 A、B 端接法，也可放大後點選燈號。本案 N 線為'+neutral+'色。':
      '燈上標籤：<b>A藍</b>＝A 端接藍線；<b>B N</b>＝B 端接本案 N 線（'+neutral+'）。圓點是線的落點。';
    const key='<div class="plan-key" data-wire-legend><div>'+description+'</div>'+
      '<div>燈號 ① ② … 和接線表、燈具清單是同一套編號。</div></div>';
    const current=lampFor(state.only), filter=current?'<div class="filter-bar"><span class="hl-chip">只看 燈 '+esc(current.number)+
      ' 的線<button type="button" data-clear-only aria-label="顯示全部">×</button></span></div>':'';
    const list=(kind,s)=>'<section'+attr('data-room-list',s.id)+'>'+heading(s)+(kind==='table'?table(s):loadList(s))+'</section>';
    const side=active==='lamps'?'<div class="pane pane-lamps on">'+sections.map(s=>list('lamps',s)).join('')+'</div>':
      active==='table'?'<div class="pane pane-table on">'+filter+sections.filter(s=>!state.only||s.id===state.only.roomId).map(s=>list('table',s)).join('')+'</div>':'';
    return info+boardFaults+'<div class="room-layout">'+seg+'<div class="pane pane-plan'+(state.tab==='plan'||desktop.matches?' on':'')+'">'+
      plans+(sections.length?tools+key:'')+'</div><div class="side-scroll">'+side+'</div></div>';
  }

  // Dense diagrams have a separate numbered picker. Enable transparent map
  // targets only when a full finger-sized square fits without competing with
  // another number. Recompute from the actual screen scale after pinch/resize.
  function sizeNumberTargets(svg){
    const numbers=[...svg.querySelectorAll('[data-c-lamp] [data-number-touch]')].map(hit=>{
      const badge=hit.parentNode.querySelector('[data-plan-number-marker]').getBoundingClientRect();
      return {hit,x:badge.left+badge.width/2,y:badge.top+badge.height/2};
    });
    for(const point of numbers){
      const {hit,x,y}=point;
      const group=hit.closest('[data-c-lamp]');
      const clear=numbers.every(other=>other===point || Math.abs(x-other.x)>=45 || Math.abs(y-other.y)>=45);
      if(clear){
        const matrix=hit.parentNode.getScreenCTM();
        const side=44/Math.hypot(matrix.a,matrix.b);
        hit.setAttribute('x',-side/2);hit.setAttribute('y',-side/2);
        hit.setAttribute('width',side);hit.setAttribute('height',side);
        hit.removeAttribute('display');
      }else hit.setAttribute('display','none');
      group.setAttribute('tabindex',clear?'0':'-1');
      group.setAttribute('role',clear?'button':'img');
      const label=group.querySelector('title').textContent;
      group.setAttribute('aria-label',clear?label+'，查看接法':label);
    }
  }
  const positions=new Map();
  function applyZoom(target=zoom, anchor) {
    const old=zoom;
    zoom=Math.min(4,Math.max(1,target));
    const firstPlan=root.querySelector('[data-vp]'), tools=root.querySelector('.plan-tools'), key=root.querySelector('.plan-key');
    const drawingTop=firstPlan?firstPlan.getBoundingClientRect().top-root.getBoundingClientRect().top+root.scrollTop:0;
    const footer=(tools?.offsetHeight||44)+(key?.offsetHeight||54)+36;
    for(const vp of root.querySelectorAll('[data-vp]')) {
      const svg=vp.querySelector('svg'), box=svg.viewBox.baseVal;
      if(!vp.clientWidth || !box.width)continue;
      const limit=desktop.matches?Math.max(140,win.innerHeight-220):win.innerHeight*.7;
      const rendered=vp.clientWidth*box.height/box.width*zoom;
      const available=Math.max(180,win.innerHeight-drawingTop-footer);
      vp.style.height=Math.min(limit,zoom===1?rendered:Math.min(available,rendered))+'px';
      const x=anchor?.vp===vp?anchor.x:0, y=anchor?.vp===vp?anchor.y:0;
      const left=vp.scrollLeft+x, top=vp.scrollTop+y;
      svg.style.width=(zoom*100)+'%'; svg.style.height='auto';
      sizeNumberTargets(svg);
      if(old!==zoom) {vp.scrollLeft=left*zoom/old-x;vp.scrollTop=top*zoom/old-y;}
    }
    const value=root.querySelector('[data-zoom-value]');
    if(value)value.textContent=Math.round(zoom*100)+'%';
    const minus=root.querySelector('[data-c-zoom=out]'),plus=root.querySelector('[data-c-zoom=in]');
    if(minus)minus.disabled=zoom<=1;
    if(plus)plus.disabled=zoom>=4;
  }

  const svgBack='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m15 18-6-6 6-6"/></svg>';
  function render(reset=false) {
    const oldTop=root.scrollTop, oldSide=root.querySelector('.side-scroll')?.scrollTop||0;
    for(const vp of root.querySelectorAll('[data-vp]'))if(vp.clientWidth)positions.set(vp.dataset.roomId,[vp.scrollLeft,vp.scrollTop]);
    if(reset){positions.clear();openPickers.clear();zoom=1;}
    else for(const picker of root.querySelectorAll('[data-plan-picker]')){
      if(picker.open)openPickers.add(picker.dataset.roomId);
      else openPickers.delete(picker.dataset.roomId);
    }
    const atHome=state.v==='home', room=rooms.get(state.id), branch=branches.get(state.id);
    const title=atHome?'照明施工圖':state.v==='room'?room.name:branchName(branch);
    const desc=atHome?model.rooms.length+' 個房間 · '+model.rooms.reduce((n,s)=>n+s.quantity,0)+' 盞燈'+(stamp?' · '+stamp+' 版':''):
      state.v==='room'?subtitle(room):['配電盤分路',amp(branch)].filter(Boolean).join(' · ');
    const backButton=atHome&&standalone?'':'<button class="back" type="button" data-back>'+svgBack+(atHome?'工作台':'首頁')+'</button>';
    const dialog=lampCard();
    root.dataset.view=state.v;
    root.innerHTML='<header class="sh-head" data-c-head'+(dialog?' inert':'')+'>'+backButton+
      '<div class="sh-title"><h1 tabindex="-1">'+esc(title)+'</h1><p>'+esc(desc)+'</p></div></header><div class="sh-main"'+(dialog?' inert':'')+'>'+
      (atHome?home():detail())+'</div>'+dialog;
    applyZoom();
    for(const vp of root.querySelectorAll('[data-vp]')){
      const pos=positions.get(vp.dataset.roomId);
      if(pos){vp.scrollLeft=pos[0];vp.scrollTop=pos[1];}
    }
    const side=root.querySelector('.side-scroll');
    if(side&&!reset)side.scrollTop=oldSide;
    root.scrollTop=reset?0:oldTop;
    if(dialog)root.querySelector('[data-lamp-card] .close').focus({preventScroll:true});
    else if(reset)root.querySelector('h1').focus({preventScroll:true});
  }
  function write(next,method,reset=false) {
    state={session,...next};
    history[method]({...history.state,construction:state},'');
    render(reset);
  }
  const replace=next=>write(next,'replaceState');
  function enter(v,id) {
    // Browsing again cancels the previous request to leave the file.
    if(standalone && history.state?.construction?.v==='guard'){
      history.pushState({...history.state,construction:initial},'');
    }else if(state.exitArmed){
      history.replaceState({...history.state,construction:initial},'');
    }
    write({v,id,tab:'plan'},'pushState',true);
  }
  function restored(entry) {
    if(entry.v==='home')return entry;
    const room=entry.v==='room' && rooms.get(entry.id);
    const branch=entry.v==='branch' && branches.get(entry.id);
    if(!room && !branch)return initial;
    const sections=room?[room]:branch.sections;
    const route={...entry};
    for(const key of ['lamp','only','hl']){
      const ref=route[key];
      if(!ref)continue;
      const part=sections.find(s=>s.id===ref.roomId);
      if(!(key==='hl'?part?.routes:part?.loads)?.some(item=>item.id===ref.id))delete route[key];
    }
    if(!['plan','lamps','table'].includes(route.tab))route.tab='plan';
    return route;
  }
  function back() {
    if(!backPending){backPending=true;history.back();}
  }
  function close() {
    if(closed)return;
    closed=true;controller.abort();win.clearTimeout(toastTimer);
    root.hidden=true;root.replaceChildren();
  }
  function say(message) {
    root.querySelector('[role=status]')?.remove();
    const status=doc.createElement('div');
    status.className='toast';status.setAttribute('role','status');status.textContent=message;
    root.append(status);win.clearTimeout(toastTimer);toastTimer=win.setTimeout(()=>status.remove(),3200);
  }
  listen(win,'popstate',event=>{
    const next=event.state?.construction;
    backPending=false;
    if(next?.session!==session) {
      if(standalone){state=initial;render(true);}
      else {close();onExit?.();}
      return;
    }
    if(standalone && next.v==='guard') {
      if(state.exitArmed){history.back();return;}
      write({...initial,exitArmed:true},'pushState',true);
      say('再按一次「返回」會關閉施工圖');return;
    }
    const prev=state,route=restored(next),reset=route.v!==prev.v||route.id!==prev.id;
    state=route;
    if(pendingFilter) {
      const ref=pendingFilter;pendingFilter=null;
      if(lampFor(ref)){replace({...state,only:ref,tab:'table',hl:null,lamp:null});root.scrollTop=0;return;}
    }
    render(reset);
    if(prev.lamp&&!next.lamp&&!reset){
      const lamp=[...root.querySelectorAll('[data-c-lamp]')].find(g=>g.dataset.cLamp===prev.lamp.id&&g.closest('[data-vp]').dataset.roomId===prev.lamp.roomId);
      const fromList=pickerFocus && matches(pickerFocus,prev.lamp.roomId,prev.lamp.id);
      const button=fromList && [...root.querySelectorAll('[data-pick-lamp]')].find(t=>
        t.dataset.roomId===prev.lamp.roomId && t.dataset.pickLamp===prev.lamp.id);
      (button||lamp)?.focus({preventScroll:true});
      pickerFocus=null;
    }
  });
  function selectedLamp(roomId,id) {
    const ref={roomId,id};
    if(!lampFor(ref))return;
    write({...state,lamp:ref},'pushState');
  }
  function scrollToElement(node) {
    if(!node)return;
    node.scrollIntoView({block:'nearest',inline:'nearest'});
    const header=root.querySelector('[data-c-head]').getBoundingClientRect();
    const top=node.getBoundingClientRect().top;
    if(top<header.bottom)root.scrollTop-=header.bottom-top+8;
  }
  function onAction(t) {
    if(t.matches('[data-back]'))return back();
    if(t.dataset.goRoom)return enter('room',t.dataset.goRoom);
    if(t.dataset.goBranch)return enter('branch',t.dataset.goBranch);
    if(t.dataset.tab){replace({...state,tab:t.dataset.tab,hl:null});return;}
    if(t.dataset.z!=null){applyZoom(t.dataset.z==='0'?1:zoom+Number(t.dataset.z)*.5);return;}
    if(t.matches('[data-clear-hl]'))return replace({...state,hl:null});
    if(t.matches('[data-clear-only]'))return replace({...state,only:null});
    if(t.matches('[data-only]')){pendingFilter=state.lamp;back();return;}
    if(t.dataset.pickLamp){
      pickerFocus={roomId:t.dataset.roomId,id:t.dataset.pickLamp};
      selectedLamp(t.dataset.roomId,t.dataset.pickLamp);return;
    }
    if(t.dataset.openLamp){
      replace({...state,tab:'plan'});selectedLamp(t.dataset.roomId,t.dataset.openLamp);return;
    }
    const vp=t.closest('[data-vp]'),roomId=vp?.dataset.roomId||t.dataset.roomId;
    if(t.dataset.cLamp){
      if(t.getAttribute('role')==='button')selectedLamp(roomId,t.dataset.cLamp);
      return;
    }
    if(t.dataset.wireRow){
      replace({...state,tab:'plan',hl:{roomId,id:t.dataset.wireRow},only:null});
      const active=[...root.querySelectorAll('[data-sheet-room]')].find(el=>el.dataset.sheetRoom===roomId);
      scrollToElement(active?.querySelector('[data-clear-hl]'));return;
    }
    if(t.dataset.cWire){
      replace({...state,tab:'table',hl:{roomId,id:t.dataset.cWire},only:null});
      const active=[...root.querySelectorAll('[data-wire-row]')].find(el=>el.dataset.wireRow===t.dataset.cWire && el.dataset.roomId===roomId);
      scrollToElement(active);
    }
  }
  let pinch,ignoreClickUntil=0;
  listen(root,'click',e=>{
    const t=e.target.closest('button,[data-c-lamp],[data-c-wire],[data-back]');
    if(t && (!t.closest('[data-vp]')||Date.now()>ignoreClickUntil))onAction(t);
  });
  listen(win,'keydown',e=>{
    if(e.defaultPrevented)return;
    if(e.key==='Escape'){e.preventDefault();back();return;}
    if(e.key==='Tab'&&state.lamp) {
      const buttons=[...root.querySelectorAll('[data-lamp-card] button')],first=buttons[0],last=buttons.at(-1);
      if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last.focus();}
      if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first.focus();}
    }
    if(e.key==='Enter'||e.key===' '){
      const g=e.target.closest?.('[data-c-lamp],[data-c-wire]');
      if(g&&root.contains(g)){e.preventDefault();onAction(g);}
    }
  });
  function touchDistance(pts){return Math.hypot(pts[0].clientX-pts[1].clientX,pts[0].clientY-pts[1].clientY);}
  listen(root,'touchstart',e=>{
    if(e.touches.length===1)ignoreClickUntil=0;
    if(e.touches.length!==2)return;
    const vp=e.target.closest('[data-vp]'),[a,b]=e.touches;
    if(!vp||!vp.contains(a.target)||!vp.contains(b.target))return;
    pinch={vp,d:touchDistance(e.touches),zoom};e.preventDefault();
  },{passive:false});
  listen(root,'touchmove',e=>{
    if(!pinch||e.touches.length!==2)return;
    const [a,b]=e.touches,r=pinch.vp.getBoundingClientRect();
    e.preventDefault();
    if(pinch.d)applyZoom(pinch.zoom*touchDistance(e.touches)/pinch.d,
      {vp:pinch.vp,x:(a.clientX+b.clientX)/2-r.x,y:(a.clientY+b.clientY)/2-r.y});
  },{passive:false});
  function endPinch(){if(pinch){ignoreClickUntil=Date.now()+350;pinch=null;}}
  listen(root,'touchend',endPinch);listen(root,'touchcancel',endPinch);
  listen(desktop,'change',()=>render());
  listen(win,'resize',()=>applyZoom());
  if(resumed?.v==='guard'){
    // A restored guard is already the last in-file entry. Leave the drawing
    // visible while the browser handles a subsequent Back to its real predecessor.
    state=initial;render(true);say('再按一次「返回」會關閉施工圖');
  }else if(resumed){
    write(restored(resumed),'replaceState',true);
    if(state.exitArmed)say('再按一次「返回」會關閉施工圖');
  }else{
    if(standalone)history.replaceState({...history.state,construction:{session,v:'guard'}},'');
    write(initial,'pushState',true);
  }
  return {close};
}
