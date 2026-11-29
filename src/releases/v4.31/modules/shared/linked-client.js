// Use client coordinates so rotated SVG faces, strokes and visible controls
// share a coordinate system across the four independent drawing engines.
window.LightingLinkedFit = {
  camera(read,write) {
    let before,framed;
    function forget(){before=framed=undefined;}
    return {
      before(){if(before===undefined)before=structuredClone(read());},
      applied(){if(before!==undefined)framed=structuredClone(read());},
      clear(){
        const restore=framed!==undefined && JSON.stringify(read())===JSON.stringify(framed);
        const previous=before;forget();
        if(restore)write(previous);
        return restore;
      },
      forget
    };
  },
  measure(viewport, nodes) {
    const rects = Array.from(nodes, node=>node.getBoundingClientRect()).filter(r=>r.width || r.height);
    if (!rects.length) return null;
    const source = {left:Math.min(...rects.map(r=>r.left)),right:Math.max(...rects.map(r=>r.right)),
      top:Math.min(...rects.map(r=>r.top)),bottom:Math.max(...rects.map(r=>r.bottom))};
    const r = viewport.getBoundingClientRect();
    const clip = {left:Math.max(0,r.left)+12,right:Math.min(innerWidth,r.right)-12,
      top:Math.max(0,r.top)+12,bottom:Math.min(innerHeight,r.bottom)-12};
    let areas = [clip];
    const overlays = '[data-history-notice],#linked-selection,[data-power-bar],#layout-drawer,#lamp-inline-tools,#space-inspector,.zoom-tools,.plan-zoom,.circuit-camera-controls,.circuit-model-strip,[data-tool-rail],#circuit-power-panel';
    const score = a=>Math.min((a.right-a.left)/Math.max(1,source.right-source.left),(a.bottom-a.top)/Math.max(1,source.bottom-source.top));
    for (const control of document.querySelectorAll(overlays)) {
      const b = control.getBoundingClientRect();
      if (!b.width || !b.height || viewport.contains(control) && control.contains(nodes[0])) continue;
      const next=[];
      for(const a of areas) {
        if(b.left>=a.right || b.right<=a.left || b.top>=a.bottom || b.bottom<=a.top){next.push(a);continue;}
        next.push({...a,right:b.left-8},{...a,left:b.right+8},{...a,bottom:b.top-8},{...a,top:b.bottom+8});
      }
      areas = next.filter(a=>a.right-a.left>=32 && a.bottom-a.top>=32).sort((a,b)=>score(b)-score(a)).slice(0,16);
    }
    if (!areas.length) return null;
    const best=areas[0];
    return {ratio:score(best),sourceX:(source.left+source.right)/2,sourceY:(source.top+source.bottom)/2,
      targetX:(best.left+best.right)/2,targetY:(best.top+best.bottom)/2};
  }
};


(() => {
  'use strict';
  const host=window.parent, bus=host.LightingSelection;
  if (!bus || host===window) return;
  const view=window.frameElement?.id?.replace(/-frame$/,'');
  const drawing=document.getElementById({layout:'plan',simulator:'board',space:'space-scene',panel:'panel-board'}[view]);
  if(!drawing) return;
  const notice=document.createElement('aside');
  notice.id='linked-selection';
  notice.hidden=true;
  notice.setAttribute('aria-label','跨頁連動');
  notice.innerHTML='<div role="status"><strong data-linked-object></strong><span data-linked-change></span></div><button type="button" data-linked-locate>定位</button><button type="button" data-linked-close aria-label="清除跨頁選取">×</button>';
  const canvas=drawing.closest('#plan-viewport,#board-shell,#space-viewport');
  const wide=window.matchMedia('(min-width:1100px)');
  const compact=matchMedia('(max-width:600px)');
  const wiringPhone=matchMedia('(max-width:430px)');
  function placeNotice() {
    const floatLamp=wiringPhone.matches && view==='simulator' && bus.snapshot().selection?.kind==='lamp';
    if (compact.matches && view==='layout' || floatLamp) canvas.append(notice);
    else if (compact.matches) {
      const nav=document.querySelector('.studio-nav');
      (nav.closest('.studio-header') || nav).after(notice);
    } else (wide.matches && canvas ? canvas : document.body).append(notice);
  }
  let noticeSizeFrame=null;
  const noticeSize=new ResizeObserver(()=>{
    if(noticeSizeFrame!==null)return;
    // This height also sizes the observed scrollport. Write after resize delivery.
    noticeSizeFrame=requestAnimationFrame(()=>{
      noticeSizeFrame=null;
      const style=document.documentElement.style, height=notice.offsetHeight+'px';
      if(style.getPropertyValue('--linked-notice-height')!==height)style.setProperty('--linked-notice-height',height);
    });
  });
  noticeSize.observe(notice);
  placeNotice();
  wide.addEventListener('change',placeNotice);
  compact.addEventListener('change',placeNotice);
  if(view==='simulator') wiringPhone.addEventListener('change',placeNotice);
  const title=notice.querySelector('[data-linked-object]'), change=notice.querySelector('[data-linked-change]');
  const locate=notice.querySelector('[data-linked-locate]');
  const clear=notice.querySelector('[data-linked-close]');
  const controls=host.LightingWorkbenchHistory;
  change.removeAttribute('data-linked-change');
  const pulse=document.createElement('style');
  pulse.textContent='svg [data-linked-highlight][data-linked-located]:is([data-item],[data-edit-lamp],[data-space-lamp]){filter:none!important}[data-linked-outline]{pointer-events:none}[data-linked-ring]{fill:none;stroke:#38bdf8;vector-effect:non-scaling-stroke}[data-linked-ring=inner]{stroke-width:3}[data-linked-ring=outer]{stroke-width:1.5;animation:linked-pulse 1.4s ease-in-out infinite}@keyframes linked-pulse{0%,100%{stroke-opacity:1}50%{stroke-opacity:.35}}@media(prefers-reduced-motion:reduce){[data-linked-ring=outer]{animation:none}}';
  document.head.append(pulse);
  let presented='',fitted='';
  let pendingFit=0;
  function releaseFit() {
    cancelAnimationFrame(pendingFit);
    pendingFit=0;
    if(!fitted)return;
    fitted='';
    document.dispatchEvent(new Event('linked-fit-clear'));
    if(!state.located && !window.frameElement.hidden)controls?.dismissLinked();
  }
  let scheduled=false, lastSequence=-1, state=bus.snapshot();
  let returnedSelectionSequence=-1, localWireLampSequence=-1;
  function attr(name,value) { return '['+name+'="'+CSS.escape(value)+'"]'; }
  function paintOutlines(ids) {
    const remaining=new Set(ids),existing=new Map();
    for(const mark of drawing.querySelectorAll('[data-linked-outline]')){
      if(remaining.has(mark.dataset.linkedOutline))existing.set(mark.dataset.linkedOutline,mark);
      else mark.remove();
    }
    const ns='http://www.w3.org/2000/svg';
    for(const id of remaining){
      let face;
      if(view==='layout')face=drawing.querySelector(attr('data-item','lamp:'+id)+' [data-fixture="trim"]');
      if(view==='simulator')face=drawing.querySelector(attr('data-edit-lamp',id)+' .lamp-face');
      if(view==='panel')face=drawing.querySelector(attr('data-part',id)+' > rect[fill="transparent"]');
      if(view==='space'){
        const lamp=attr('data-space-lamp',id);
        face=drawing.querySelector(lamp+' [data-space-part="lamp-plan-trim"],'+lamp+'[data-space-part="lamp-body-top"]') ||
          drawing.querySelector(lamp+'[role="button"]');
      }
      if(!face)continue;
      const box=face.getBBox();
      if(!box.width || !box.height)continue;
      const outline=existing.get(id) || document.createElementNS(ns,'g');
      if(!outline.parentNode){
        outline.dataset.linkedOutline=id;outline.setAttribute('aria-hidden','true');outline.setAttribute('pointer-events','none');
        if(view==='panel')face.parentNode.append(outline);
        else face.after(outline);
      }
      const scale=Math.hypot(face.getScreenCTM()?.a || 1,face.getScreenCTM()?.b || 0);
      for(const [ring,factor,min] of [['inner',view==='layout'?1.9:1.24,8],['outer',view==='layout'?2.38:1.5,11]]){
        const shape=outline.querySelector('[data-linked-ring="'+ring+'"]') || document.createElementNS(ns,view==='panel'?'rect':'ellipse');
        if(view==='panel'){
          const pad=(ring==='inner'?1.5:5)/scale;
          shape.setAttribute('x',box.x-pad);shape.setAttribute('y',box.y-pad);
          shape.setAttribute('width',box.width+2*pad);shape.setAttribute('height',box.height+2*pad);shape.setAttribute('rx',3);
        }else{
          shape.setAttribute('cx',box.x+box.width/2);shape.setAttribute('cy',box.y+box.height/2);
          shape.setAttribute('rx',Math.max(min/scale,box.width*factor/2));shape.setAttribute('ry',Math.max(min/scale,box.height*factor/2));
        }
        if(!shape.parentNode){shape.setAttribute('data-linked-ring',ring);outline.append(shape);}
      }
    }
  }
  function matching(s) {
    const selectors=[];
    for(const id of s.lampIds) {
      if(view==='layout' && (s.kind==='changes' || !s.wireIds.length)) selectors.push(attr('data-item','lamp:'+id));
      if(view==='space') selectors.push(attr('data-space-lamp',id));
      if(view==='simulator' && (s.kind==='changes' || !s.wireIds.length)) selectors.push(attr('data-edit-lamp',id));
    }
    for(const id of s.wireIds) {
      if(view==='layout') selectors.push(attr('data-wire-core',id));
      if(view==='simulator') selectors.push(attr('data-wire-id',id));
    }
    if(view==='panel') {
      for(const id of s.panelWireIds) selectors.push(attr('data-wire',id));
      for(const id of s.branchIds) selectors.push(attr('data-part',id));
    }
    return selectors.length ? Array.from(drawing.querySelectorAll(selectors.join(','))) : [];
  }
  function revealPhoneLamp(selection, force=false) {
    if (!compact.matches || selection?.kind!=='lamp' || (view!=='layout' && view!=='simulator')) return;
    const isWiring=view==='simulator';
    const drawer=document.querySelector(isWiring?'#lamp-inline-tools':'#layout-drawer');
    if (!force && drawer.hidden) return;
    const item=drawing.querySelector(attr(isWiring?'data-edit-lamp':'data-item',isWiring?selection.id:'lamp:'+selection.id));
    if (!item) return;
    const scroller=isWiring ? drawing.closest('.phone-circuit-scroll') : null;
    if (scroller && wiringPhone.matches) {
      document.dispatchEvent(new CustomEvent('wiring-reveal-phone-lamp',{detail:selection.id}));
      return;
    }
    const box=item.getBoundingClientRect();
    const clip=(isWiring ? scroller : canvas)?.getBoundingClientRect();
    const top=Math.max(0, notice.getBoundingClientRect().bottom, clip?.top || 0)+4;
    const bottom=Math.min(innerHeight, drawer.hidden ? innerHeight : drawer.getBoundingClientRect().top,
      clip?.bottom || innerHeight)-4;
    const dy=box.bottom>bottom ? box.bottom-bottom : box.top<top ? box.top-top : 0;
    if(Math.abs(dy)<1 || bottom<=top)return;
    if(isWiring)(scroller || document.scrollingElement).scrollTop+=dy;
    else document.dispatchEvent(new CustomEvent('linked-pan-lamp',{detail:{dy,forDrawer:!force && !drawer.hidden}}));
  }
  const availableArea=new ResizeObserver(()=>revealPhoneLamp(state.selection));
  function locateChange(roomId) {
    controls.guard(()=>{
      bus.locate(roomId);
      const s=bus.snapshot().selection;
      if(view==='panel' && s?.lampIds.length && !s.branchIds.length && !s.panelWireIds.length)host.LightingProjectShow('layout');
    },'定位');
  }
  function paint() {
    scheduled=false;
    const s=state.selection, nodes=s ? matching(s) : [], wanted=new Set(nodes);
    // A physical jumper can be represented by its endpoints in the tidy schematic.
    if(view==='simulator' && s?.kind==='wire' && !nodes.length) {
      for(const id of s.lampIds) {
        const node=drawing.querySelector(attr('data-edit-lamp',id));
        if(node) wanted.add(node);
      }
    }
    for(const node of drawing.querySelectorAll('[data-linked-highlight]')) {
      if(!wanted.has(node)) {node.removeAttribute('data-linked-highlight');node.removeAttribute('data-linked-located');}
    }
    for(const node of wanted) {
      if(!node.hasAttribute('data-linked-highlight'))node.setAttribute('data-linked-highlight','');
      node.toggleAttribute('data-linked-located',Boolean(state.located));
    }
    paintOutlines(state.located && s?(view==='panel'?s.branchIds:s.lampIds):[]);
    const externalChange=state.change && state.change.source!==view;
    const batch=Boolean(externalChange || state.located);
    // The local drawer already identifies the object. On returning from
    // another view the same selection can once again be located or cleared.
    const inLocalDrawer = state.source === view && (
      (view === 'simulator' && s?.kind === 'lamp') ||
      (view === 'layout' && compact.matches && s?.kind === 'lamp' && state.sequence===localWireLampSequence) ||
      (view === 'panel' && (s?.kind === 'branch' || s?.kind === 'panel-wire'))
    );
    notice.hidden = !s || batch || (inLocalDrawer && state.sequence !== returnedSelectionSequence);
    locate.toggleAttribute('data-linked-locate',!batch);
    clear.toggleAttribute('data-linked-close',!batch);
    title.textContent=s?.label || '';
    change.textContent='';
    locate.hidden=!s;
    const home=s?.kind==='wire'?'layout':s?.kind==='branch'||s?.kind==='panel-wire'?'panel':'layout';
    const fallback=Boolean(s && !wanted.size && view!==home);
    locate.dataset.destination=fallback ? home : '';
    locate.textContent=fallback ? '到'+state.views[home]+'定位' : '定位';
    const visible=!window.frameElement.hidden;
    const key=batch ? state.change.id+'-'+state.roomId+'-'+state.located : '';
    const nextFit=visible && state.located && s ? key : '';
    if(fitted && fitted!==nextFit)releaseFit();
    if (visible) {
      if(batch && key!==presented && !host.document.querySelector('dialog[data-room-manager]:modal')) {
        controls?.showLinked(state,locateChange,()=>bus.clear());
        presented=key;
      }else if(!batch && presented){controls?.dismissLinked();presented='';}
      if(nextFit && fitted!==nextFit){
        fitted=nextFit;
        pendingFit=requestAnimationFrame(()=>{
          pendingFit=0;
          if(!state.located || fitted!==nextFit || window.frameElement.hidden)return;
          // First reserve the normal receipt position. The camera frames its
          // targets around that space, then the next paint checks their final bounds.
          controls?.positionNotice?.(true);
          document.dispatchEvent(new CustomEvent('linked-fit-all',{detail:s}));
          schedule();
        });
      }
      if(batch) controls?.positionNotice?.();
    }
    if (!s || window.frameElement.hidden || lastSequence===state.sequence) return;
    lastSequence=state.sequence;
    if (s.kind==='lamp' && compact.matches && (view==='simulator' || view==='layout')) {
      const area=view==='simulator' ? drawing.closest('.phone-circuit-scroll') : document.getElementById('layout-drawer');
      if (area) availableArea.observe(area);
      requestAnimationFrame(()=>revealPhoneLamp(s));
    }
    if (view==='space' && !state.located && s.kind!=='changes' && s.lampIds.length && !nodes.length) {
      document.dispatchEvent(new CustomEvent('linked-reveal',{detail:s}));
    }
  }
  function schedule() { if(!scheduled){scheduled=true;requestAnimationFrame(paint);} }
  const observer=new MutationObserver(schedule);
  observer.observe(drawing,{childList:true,subtree:true});
  const unsubscribe=bus.subscribe(()=>{
    state=bus.snapshot();
    // In phone wiring mode the port chooser already identifies this lamp. Showing its
    // local cross-view banner would move the drawing under the user's next tap.
    if(view==='layout' && compact.matches && state.source===view && state.selection?.kind==='lamp' &&
      document.querySelector('#start-wire[aria-pressed="true"]'))localWireLampSequence=state.sequence;
    if(view==='simulator' && wiringPhone.matches && (state.selection?.kind==='lamp')!==(notice.parentElement===canvas)) placeNotice();
    if(fitted && (!state.located || fitted!==state.change?.id+'-'+state.roomId+'-true'))releaseFit();
    schedule();
  });
  function viewActivated(){
    if(view==='simulator' || view==='panel' || view==='layout') returnedSelectionSequence=state.sequence;
    presented='';schedule();
  }
  window.addEventListener('linked-view-leave',releaseFit);
  window.addEventListener('resize',schedule);
  window.addEventListener('linked-view-active',viewActivated);
  host.addEventListener('lighting-room-manager-closed',schedule);
  window.addEventListener('pagehide',()=>{
    unsubscribe();observer.disconnect();noticeSize.disconnect();availableArea.disconnect();
    if(noticeSizeFrame!==null)cancelAnimationFrame(noticeSizeFrame);
    host.removeEventListener('lighting-room-manager-closed',schedule);
  },{once:true});
  clear.addEventListener('click',()=>bus.clear());
  document.addEventListener('keydown',event=>{
    if(state.located && event.key==='Escape' && !document.querySelector('dialog:modal')){bus.clear();event.preventDefault();}
  });
  drawing.addEventListener('click',event=>{
    if(state.located && !event.target.closest('[data-item],[data-port],[data-space-lamp],[data-edit-lamp],[data-wire],[data-wire-id],[data-wire-core],[data-part]'))bus.clear();
  });
  locate.addEventListener('click',()=>{
    if(!state.selection) return;
    if(locate.dataset.destination){
      const nav=document.querySelector('.studio-nav a[data-view="'+locate.dataset.destination+'"]') ||
        Array.from(document.querySelectorAll('.studio-nav a')).find(a=>a.textContent.trim().includes(state.views[locate.dataset.destination]));
      nav?.click();
      return;
    }
    if(wiringPhone.matches && view==='simulator' && state.selection.kind==='lamp'){
      document.dispatchEvent(new CustomEvent('wiring-open-linked-lamp',{detail:state.selection.id}));
    } else document.dispatchEvent(new CustomEvent('linked-reveal',{detail:state.selection}));
    const node=drawing.querySelector('[data-linked-highlight]');
    if(node && !(compact.matches && view==='layout') && !(wiringPhone.matches && view==='simulator' && state.selection.kind==='lamp')) node.scrollIntoView({block:'nearest',inline:'nearest'});
    requestAnimationFrame(()=>revealPhoneLamp(state.selection,true));
  });
  window.LinkedWorkbench={select:(kind,id)=>bus.select(kind,id,view),clear:()=>bus.clear()};
  // The panel controller already owns the drawer. Paint only the shared
  // highlights and notice here, independently of manual accordion actions.
  if (view==='panel') paint();
  else schedule();
})();
