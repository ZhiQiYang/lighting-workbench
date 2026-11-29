(function (root, factory) {
  'use strict';
  const materials = typeof module === 'object' && module.exports ? require('./materials.js') : root.PanelMaterials;
  const api = factory(materials);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PanelBreakerArt = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (materials) {
  'use strict';

  // The BH is the manufacturer's 25 × 95 mm bolted 1P housing. The other
  // two cases illustrate the existing generic devices, with their original
  // footprints and single switched conductor. Visuals never select a rating.
  const definitions = `<defs>
    <linearGradient id="br-phenolic" x1="0" y1="0" x2=".89" y2="1">
      <stop stop-color="#56545a"/><stop offset=".11" stop-color="#454348"/><stop offset=".38" stop-color="#39373b"/><stop offset=".74" stop-color="#323136"/><stop offset="1" stop-color="#29282a"/>
    </linearGradient>
    <linearGradient id="br-dark-edge" x1="0" y1="0" x2="1" y2=".08">
      <stop stop-color="#27262a"/><stop offset=".15" stop-color="#646267"/><stop offset=".32" stop-color="#434245"/><stop offset=".72" stop-color="#27272a"/><stop offset="1" stop-color="#141518"/>
    </linearGradient>
    <linearGradient id="br-face-label" x2="0" y2="1">
      <stop stop-color="#4779ac"/><stop offset=".21" stop-color="#2461a0"/><stop offset="1" stop-color="#154173"/>
    </linearGradient>
    <linearGradient id="br-rcd-lever" x2="0" y2="1">
      <stop stop-color="#a1a29c"/><stop offset=".47" stop-color="#767872"/><stop offset="1" stop-color="#555851"/>
    </linearGradient>
    <linearGradient id="br-ivory" x1="0" y1="0" x2=".72" y2="1">
      <stop stop-color="#efefea"/><stop offset=".19" stop-color="#e2e1d9"/><stop offset=".62" stop-color="#cdcfc9"/><stop offset="1" stop-color="#b6b9b4"/>
    </linearGradient>
    <linearGradient id="br-ivory-edge" x1="0" y1="0" x2="1" y2=".12">
      <stop stop-color="#abaeaa"/><stop offset=".14" stop-color="#e2e3dc"/><stop offset=".66" stop-color="#b5b8b1"/><stop offset="1" stop-color="#888e88"/>
    </linearGradient>
    <linearGradient id="br-knob-front" x1=".18" y1="0" x2=".65" y2="1">
      <stop stop-color="#656267"/><stop offset=".10" stop-color="#514e53"/><stop offset=".4" stop-color="#3a373c"/><stop offset=".79" stop-color="#29282d"/><stop offset="1" stop-color="#17171b"/>
    </linearGradient>
    <linearGradient id="br-knob-top" x1="0" y1="0" x2=".28" y2="1">
      <stop stop-color="#959196"/><stop offset=".13" stop-color="#656268"/><stop offset=".42" stop-color="#464349"/><stop offset="1" stop-color="#343236"/>
    </linearGradient>
    <linearGradient id="br-slot" x1=".08" y1="0" x2=".68" y2="1">
      <stop stop-color="#07080a"/><stop offset=".57" stop-color="#151518"/><stop offset="1" stop-color="#2c2c30"/>
    </linearGradient>
    <radialGradient id="br-rivet" cx=".34" cy=".26" r=".76">
      <stop stop-color="#d6d5ca"/><stop offset=".45" stop-color="#a09e95"/><stop offset=".81" stop-color="#747674"/><stop offset="1" stop-color="#515356"/>
    </radialGradient>
    <linearGradient id="br-zinc" x1="0" y1="0" x2=".86" y2=".52">
      <stop stop-color="#6b6f67"/><stop offset=".17" stop-color="#c1c3ad"/><stop offset=".46" stop-color="#e1dfc9"/><stop offset=".71" stop-color="#adb1a3"/><stop offset="1" stop-color="#6f786c"/>
    </linearGradient>
    <linearGradient id="br-card" x2=".54" y2="1">
      <stop stop-color="#dddcd5"/><stop offset=".39" stop-color="#d0cec9"/><stop offset="1" stop-color="#b8bbb4"/>
    </linearGradient>
    <linearGradient id="br-lip" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#18181b"/><stop offset=".23" stop-color="#5a5a5d"/><stop offset=".34" stop-color="#464448"/><stop offset=".85" stop-color="#27272b"/><stop offset="1" stop-color="#111215"/>
    </linearGradient>
    <pattern id="br-etch" width="1.8" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(12)">
      <path d="M.17 .1v.82M.98 1.94v.37" stroke="#fff" stroke-opacity=".14" stroke-width=".12"/>
      <path d="M1.15 .52v.67M.34 1.98v.31" stroke="#000" stroke-opacity=".24" stroke-width=".15"/>
    </pattern>
  </defs>`;

  const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
  const stateOf = d => d.tripped ? 'tripped' : d.on ? 'on' : 'off';
  const resin = (path, opacity = .27) => '<path d="'+path+'" fill="url(#panel-resin-grain)" opacity="'+opacity+'"/><path d="'+path+'" fill="url(#br-etch)" opacity=".36"/>';

  function gripTarget(d, area, art) {
    const state = stateOf(d);
    const title = d.name + '手柄，' + ({on:'合閘', off:'分閘', tripped:'已跳脫'})[state];
    const rect = 'x="'+area.x+'" y="'+area.y+'" width="'+area.w+'" height="'+area.h+'" rx="1.8"';
    return '<g data-handle-state="'+state+'" role="img" aria-label="'+esc(title)+'"><title>'+esc(title)+'</title>'+
      art+'<rect '+rect+' fill="transparent"/><rect class="panel-hit-light" '+rect+' fill="none" stroke="#75e7f2" stroke-width="1.2" opacity="0" pointer-events="none"/></g>';
  }

  // Stamped mounting eye with a true slot (the backing plate is visible).
  function mountingEye() {
    return '<path d="M5.9 3V-6.7L7-8h11l1.1 1.3V3z M10.2 -5.5v2.7a2.3 2.3 0 0 0 4.6 0v-2.7a2.3 2.3 0 0 0-4.6 0z" fill-rule="evenodd" fill="url(#br-zinc)" stroke="#696d64" stroke-width=".42"/>'+
      '<path d="M6.5 .2v-6.6l.7-.8h10.4M14.65-5.9v3.1c0 1.4-.96 2.6-2.3 2.6" fill="none" stroke="#e7e7db" stroke-width=".42"/>';
  }

  function bhPocket() {
    // Terminal clamp and captive screw are painted by the real electrical
    // terminal centered at (12.5,11.5). Leave its recess open on both ends.
    return '<path d="M.6 17.8V1l1.1-1h3.5l.3 3.7h14.1l.35-3.7h3.4l1.05 1.4v16.4z" fill="#242326" stroke="#111114" stroke-width=".55"/>'+
      '<path d="M4.5 3.9h15.8v12.5H4.5z" fill="#151416"/>'+
      '<path d="M5.3 5 6.5 6h12.1l1.1-1.2v11H5.3z" fill="url(#br-slot)"/>'+
      '<path d="M.8 1.5 1.9.8h2.5l.06 13.4.65 2.4H1.2z" fill="url(#br-dark-edge)"/>'+
      '<path d="M20.4.9h2.7l.8 1.2v14.4h-3.8l.5-2.2z" fill="url(#br-dark-edge)"/>'+
      '<path d="M1.8 1.2v13.7m19-13v12.7" stroke="#817d81" stroke-width=".36" opacity=".8"/>'+
      '<path d="M3.8 2.5v11.3m18.25-11.5v10.9" stroke="#222025" stroke-width=".62"/>'+
      '<path d="M.7 16.7h23.2v2.5H.7z" fill="url(#br-lip)"/>';
  }

  function bhGrip(d) {
    const state=stateOf(d);
    // The articulated trapezoid changes pitch at the pivot as well as
    // position. Mid travel is the interface's indication of the latched trip.
    const top = {on:38.1, tripped:43.2, off:49.1}[state];
    const cap = {on:4.1, tripped:3.4, off:2.5}[state];
    const shape = 'M6.25 2.6 7.1 .8 17.9 .8 19 2.3 18.45 10.7 17.55 12 6.8 12 5.95 10.9z';
    const grip = '<g transform="translate(0 '+top+')">'+
      '<path d="M6.3 2.3 18.9 1.7 20 .95 19.6 11.9 18.6 14.4H7.4l-1.2-1.9z" fill="#070709" opacity=".83"/>'+
      '<path d="'+shape+'" fill="url(#br-knob-front)" stroke="#151418" stroke-width=".55"/>'+
      resin(shape,.17)+'<path d="M6.31 2.5 7.32 1.14h10.3l1.04 1.09-.67 '+cap+'H6.69z" fill="url(#br-knob-top)"/>'+
      '<path d="M6.98 2.1 7.55 1.52h9.83l.52.43" fill="none" stroke="#a5a2a3" stroke-opacity=".68" stroke-width=".38"/>'+
      '<path d="M6.65 '+(2.2+cap)+'h11.4M6.9 11.2h10.3l.7-.85" fill="none" stroke="#07080a" stroke-width=".65"/>'+
      '<ellipse cx="12.35" cy="8.36" rx="3.16" ry="1.82" fill="none" stroke="#18171a" stroke-width=".4"/>'+
      '<path d="M9.48 8.31c.29-1.3 3.04-1.73 4.61-.98m-4.10 1.52h4.91" fill="none" stroke="#676569" stroke-opacity=".8" stroke-width=".38"/></g>';
    return gripTarget(d,{x:1,y:31,w:23,h:32.5},grip);
  }

  function bhBody(d) {
    const shell='M.4 18.4 1.65 17.4h21.24l1.7 1.3v56.9l-1.34 1.6H1.6L.4 75.9z';
    const crown='M6.0 18.9h15.75l.6.75v55.3l-.54.64H6.0z';
    const casing = '<g pointer-events="none" aria-hidden="true">'+
      '<path d="M2.6 2.6h23.5l1.3 1.1v92.7l-1.8 1.8h-23z" fill="#141517" opacity=".32"/>'+
      mountingEye()+'<g transform="translate(0 95) scale(1 -1)">'+mountingEye()+'</g>'+
      bhPocket()+'<g transform="translate(0 95) scale(1 -1)">'+bhPocket()+'</g>'+
      '<path d="'+shell+'" fill="url(#br-dark-edge)" stroke="#17171a" stroke-width=".64"/>'+
      '<path d="M1.4 19.1h3.7v56.3H1.4z" fill="url(#br-phenolic)"/>'+
      '<path d="'+crown+'" fill="url(#br-phenolic)"/>'+resin(shell)+
      '<path d="M5.33 18.85v56.6m17.05-56.42v56.14M1.1 76.1h22.55" fill="none" stroke="#1c1b20" stroke-width=".75"/>'+
      '<path d="M1.58 18.63h21.08M5.97 19.35v55.81M23.5 19.67v54.85" fill="none" stroke="#807d81" stroke-width=".38"/>'+
      '<path d="M5.28 37.1 6.45 36.14h12.43l1.02 1.02v22.3l-1.14 1.12H6.2l-.98-1.1z" fill="url(#br-slot)" stroke="#232226" stroke-width=".5"/>'+
      '<path d="M5.46 59.95h13.61l.64-.58m-.03-22.38v22.07" fill="none" stroke="#69666b" stroke-width=".43"/>'+
      (d.tripped?'':'<text x="12.5" y="'+(d.on?56.8:42)+'" font-family="Arial,sans-serif" font-size="4.05" font-weight="700" text-anchor="middle" fill="#aaa6a7">'+(d.on?'ON':'OFF')+'</text>')+
      '<g data-art-detail="bh-marking" font-family="Arial,sans-serif" text-anchor="middle">'+
      '<path d="M5.8 63h15.6v9.7H5.8z" fill="url(#br-phenolic)" stroke="#1c1c20" stroke-width=".28"/>'+
      '<text x="12.62" y="69.4" fill="#252429" opacity=".9" font-size="5.8" font-weight="700">20A</text>'+
      '<path d="M6.35 72.3h14.7m-14.25-8.6h13.25" fill="none" stroke="#a7a3a4" stroke-opacity=".55" stroke-width=".22"/>'+
      '<text x="12.5" y="74.5" fill="#b2aeb1" font-size="2.15" font-weight="700" letter-spacing=".27">BH · 1P</text></g>'+
      '</g>';
    return materials.face('bh-1p20',0,-8,25,111,casing) + indicator(d,2.2,24,4,5.2) + bhGrip(d);
  }

  function caseRivet(x,y) {
    return '<g transform="translate('+x+' '+y+')"><circle r="1.8" fill="#555757"/><circle r="1.41" fill="url(#br-rivet)"/><path d="M-.7.5.7-.5" stroke="#454748" stroke-width=".46"/><path d="M-.62.73.78-.27" stroke="#e2dfd3" stroke-width=".18"/></g>';
  }

  // A compact visual cue follows the same mechanical state as the grip.
  // It never modifies the circuit model.
  function indicator(d,x,y,w,h) {
    const state = stateOf(d);
    const fill = {on:'#b34631',off:'#477755',tripped:'#ae7126'}[state];
    const mark = state === 'off' ? `<circle cx="${w/2}" cy="${h/2}" r="${Math.min(w,h)*.24}"/>`
      : `<path d="M${state === 'on' ? w/2 : w*.25} ${h*.27}L${state === 'on' ? w/2 : w*.75} ${h*.73}"/>`;
    return `<g data-mechanical-state="${state}" aria-hidden="true" pointer-events="none" transform="translate(${x} ${y})">
      <rect width="${w}" height="${h}" rx=".7" fill="${fill}" stroke="#282b2d" stroke-width=".6"/>
      <g fill="none" stroke="#fff9ea" stroke-width=".7" stroke-linecap="round">${mark}</g></g>`;
  }

  function moldedGrip(d,w,h) {
    const big=d.kind==='main', x=w/2, pivot=h*(big ? .48 : .47), wide=big?12.4:9.6;
    const tip=pivot+(d.on?-7.9:2.7);
    const seat='M'+(x-wide-1)+' '+(pivot-11)+'l1.9-2.1h'+(2*wide-1.9)+'l1.7 2.1v20l-1.65 2.3h-'+(2*wide-.25)+'l-1.85-2.55z';
    const shape='M'+(-wide+.4)+' 1.5l1.35-1.45h'+(wide*2-3.5)+'l1.63 1.2-.56 7.5-1.2 1.8h-'+(wide*2-3.58)+'l-1.6-1.25z';
    let treads='';
    for(let j=0;j<3;j++) {
      const y=2.45+j*1.52;
      treads+='<path d="M'+(-wide+2.25)+' '+y+'h'+(2*wide-4.5)+'" stroke="#242327" stroke-width=".8"/>'+
        '<path d="M'+(-wide+2.25)+' '+(y-.33)+'h'+(2*wide-4.55)+'" stroke="#8b888b" stroke-opacity=".79" stroke-width=".4"/>';
    }
    const art='<path d="'+seat+'" transform="translate(0 .7)" stroke="'+(big?'#eaebe4':'#666569')+'" stroke-width="1"/>'+
      '<path d="'+seat+'" fill="url(#br-slot)" stroke="'+(big?'#686b68':'#18191c')+'" stroke-width=".8"/>'+
      '<path d="M'+(x-wide+.6)+' '+(pivot-10.7)+'l1.4-1.4h'+(wide*2-2.25)+'" fill="none" stroke="#060709" stroke-width="1.45"/>'+
      '<path d="M'+(x-wide+.3)+' '+(pivot+10.1)+'h'+(2*wide+1)+'" stroke="'+(big?'#e5e4dc':'#68666b')+'" stroke-width=".66"/>'+
      '<text x="'+x+'" y="'+(d.on?pivot+10.08:pivot-6.03)+'" fill="#c6c7c3" font-family="Arial,sans-serif" font-size="3.2" font-weight="700" text-anchor="middle">'+(d.on?'ON':'OFF')+'</text>'+
      '<g transform="translate('+x+' '+tip+')"><path d="'+shape+'" transform="translate(1.4 1.8)" fill="#08090b" opacity=".85"/>'+
      '<path d="'+shape+'" fill="'+(big && d.on?'#833c3b':'url(#br-knob-front)')+'" stroke="#161619" stroke-width=".6"/>'+
      '<path d="M'+(-wide+1.02)+' 1.55l1.0-.95h'+(wide*2-4.27)+'l1.5 1.0-.29 4.6h-'+(wide*2-2.6)+'z" fill="url(#br-knob-top)"/>'+
      treads+(big?'<path d="M-1.65 7.1h3.3" stroke="#ece8dc" stroke-opacity=".76" stroke-width=".84" stroke-linecap="round"/>':'')+'<path d="M'+(-wide+1.9)+' 8.9h'+(2*wide-3.9)+'" stroke="#161619" stroke-width=".8"/></g>';
    return gripTarget(d,{x:x-wide-3,y:pivot-14,w:wide*2+6,h:28},art);
  }

  function genericBody(d,w,h) {
    const main=d.kind==='main', c=w/2;
    const clipped='M0 4 3.4 .4H'+(w-4)+'l3.5 3.4v'+(h-8.3)+'l-3.4 3.8H3.45L0 '+(h-4.25)+'z';
    const crown='M4.2 15.6 6.1 13.7h'+(w-12.2)+'l1.85 1.94v'+(h-30.4)+'l-1.57 1.7H5.93l-1.73-1.6z';
    const terminals='<path d="M'+(c-8)+' .6h16l-.86 7.2-2 2.4h-10.35l-2.1-2.3z" fill="url(#br-slot)" stroke="#353638" stroke-width=".64"/>'+
      '<path d="M'+(c-9.3)+' 1.35h1.33l.95 6.7 1.15 1.52-2.06-.27zM'+(c+9.35)+' 1.12h-1.45l-.84 6.88-1.4 1.5 2.12-.2z" fill="url(#'+(main?'br-ivory-edge':'br-dark-edge')+')"/>';
    let vents='';
    for (let i=0;i<3;i++) {
      const px=4.7+i*2.18;
      const vent='<path d="M'+px+' 2.8v5.7m'+(w-2*px)+'-5.7v5.7" stroke="#272a2b" stroke-width="1.1"/>'+
        '<path d="M'+(px+.54)+' 3.25v4.95m'+(w-2*px)+'-4.95v4.95" stroke="'+(main?'#c3c5bd':'#737176')+'" stroke-width=".45"/>';
      vents+=vent;
    }
    const plateX=main?11:6.3, plateWidth=w-2*plateX;
    const plate = '<g transform="translate('+plateX+' '+(h-23.2)+')"><rect width="'+plateWidth+'" height="8.45" rx=".6" fill="url(#br-card)" stroke="'+(main?'#939791':'#1b1c1f')+'" stroke-width=".4"/>'+
      '<rect width="1.65" height="8.45" fill="'+(main?'#385266':'#576467')+'"/>'+
      '<text x="3.24" y="5.74" fill="#30363a" font-family="Arial,sans-serif" font-size="3.75" letter-spacing=".09" font-weight="700">'+(main?'MAIN':'BRANCH')+'</text>'+
      '<g transform="translate('+(plateWidth-7.65)+' 1.0)" stroke="#474b4e" stroke-width=".5" fill="none"><path d="M2.7 0v1.72M1.06 1.05l1.64 3.1V6.15"/><circle cx="2.7" cy="1.94" r=".42"/></g></g>';
    const shoulders = '<g data-art-detail="molded-shoulder">'+
      '<path d="M3.9 13.6H'+(w-3.9)+'m-'+(w-7.8)+' '+(h-28.4)+'h'+(w-7.8)+'" fill="none" stroke="'+(main?'#f7f8ef':'#978f94')+'" stroke-opacity=".72" stroke-width=".65"/>'+
      '<path d="M3.95 11.95h'+(w-7.9)+'m-'+(w-7.9)+' '+(h-24.2)+'h'+(w-7.9)+'" stroke="#292a2b" opacity=".37" stroke-width=".57"/></g>';
    // The generic main borrows the paired blue panels and raised shoulder
    // from the NF family. It keeps the workbench's own single-line face.
    const ratingPanels = main ? '<g pointer-events="none" fill="url(#br-face-label)" stroke="#6b8aac" stroke-width=".4">'+
      '<rect x="7.2" y="24.2" width="10.3" height="30.7" rx=".45"/><rect x="'+(w-17.5)+'" y="24.2" width="10.3" height="30.7" rx=".45"/>'+
      '<path d="M8.7 29h7m-7 2h5.4m-5.4 7.4h6.9m-6.9 1.8h5m-5 2h6.8m-6.8 2h4.2M'+(w-15.9)+' 29h7m-7 2h5.4m-5.4 9h6.9m-6.9 2h5m-5 2h6.8m-6.8 2h4.2" stroke="#e5eff4" stroke-opacity=".85" stroke-width=".42"/></g>' : '';
    const casing = '<g pointer-events="none" aria-hidden="true"><path d="'+clipped+'" transform="translate(2.5 3.0)" fill="#171a1a" opacity=".18"/>'+
      '<path d="'+clipped+'" transform="translate(1.45 1.8)" fill="#242628" opacity=".47"/>'+
      '<path d="'+clipped+'" fill="url(#'+(main?'br-ivory-edge':'br-dark-edge')+')" stroke="'+(main?'#646b68':'#19191b')+'" stroke-width=".65"/>'+
      '<path d="M'+(w-2.15)+' 2.95l1.5 1.3v'+(h-8.35)+'l-2.7 2.65.76-3.42z" fill="'+(main?'#8f948f':'#262629')+'"/>'+
      '<path d="M2.4 2.2h'+(w-5.7)+'m-1.7 '+(h-4.45)+'H3.1" fill="none" stroke="'+(main?'#edf0e8':'#8a878a')+'" stroke-width=".46"/>'+
      terminals+vents+'<g transform="translate(0 '+h+') scale(1 -1)">'+terminals+vents+'</g>'+
      '<path d="M2.25 11h'+(w-4.5)+'m-'+(w-4.5)+' '+(h-22)+'h'+(w-4.5)+'" fill="none" stroke="'+(main?'#909590':'#1b1b1d')+'" stroke-width=".8"/>'+
      '<path d="'+crown+'" fill="url(#'+(main?'br-ivory':'br-phenolic')+')" stroke="'+(main?'#999e99':'#262529')+'" stroke-width=".64"/>'+
      (main?'<path d="'+crown+'" fill="url(#br-etch)" opacity=".36"/>':resin(crown))+
      '<path d="M4.8 '+(h-16.1)+'V16.1l1.62-1.75h'+(w-13.1)+'" fill="none" stroke="'+(main?'#fbfaf2':'#858188')+'" stroke-width=".75"/>'+
      '<path d="M'+(w-4.9)+' 17v'+(h-33.0)+'l-1.3 1H7.1" fill="none" stroke="'+(main?'#939991':'#1e1f22')+'" stroke-width=".8"/>'+
      caseRivet(5.2,10.35)+caseRivet(w-5.14,h-10.35)+
      (main?'<path d="M6.5 15.4h50.8v4.4H6.5z" fill="#3b4b5d"/><path d="M7.1 16h49.75" stroke="#8796a3" stroke-width=".3"/><text x="8.4" y="18.8" font-family="Arial,sans-serif" font-size="2.6" font-weight="700" letter-spacing=".45" fill="#e7e9e5">MAIN SWITCH</text>':'')+
      shoulders+ratingPanels+plate+'</g>';
    return materials.face(d.kind,0,0,w,h,casing) + indicator(d, w-9, h*.44, 4.8, 9) + moldedGrip(d,w,h);
  }

  // EKL6-100B 2P, manufacturer catalogue p.59. The shell, latch and contact
  // centres share the board's millimetre coordinate system. The TEST key is a
  // detail on the face; the only simulated mechanism is the two-pole handle.
  function rcdBody(device) {
    const casing = `<g font-family="Arial,sans-serif">
      <path d="M4 80h28v3.3l-10.5 3h-7l-10.5-3z" fill="#858781" stroke="#5c615b" stroke-width=".35"/>
      <path data-rcd-case="" d="M.65 0h34.7l.65.7v81.6l-.7.7H.7l-.7-.7V.7z" fill="url(#br-ivory)" stroke="#9c9e96" stroke-width=".4"/>
      <path d="M.75 1h34.4v18.4H.75zm0 63.05h34.4V82H.75z" fill="#edede6"/>
      <path d="M1 1.3h33.9M1.1 65.4h33.7" fill="none" stroke="#fafbf8" stroke-width=".7"/>
      <path d="M.5 19.25h35l-.6 2H1.2zM.5 62h35l-.6 2.25H1.2z" fill="#b4b5ae"/>
      <path d="M.8 21.05h34.4V62H.8z" fill="#f3f2eb"/>
      <path d="M1.2 21.9h33.4M1.1 61.25h33.9" stroke="#fdfdf8" stroke-width=".42"/>
      <path d="M2 22.6h31.6v37.2H2z" fill="url(#br-etch)" opacity=".13"/>
      <g fill="#e3e2da" stroke="#c8c8c0" stroke-width=".3"><circle cx="18" cy="8" r="2.55"/><circle cx="18" cy="75" r="2.55"/></g>
      <g fill="#343935" font-size="3.1" font-weight="700"><text x="7.4" y="17">N</text><text x="7.4" y="69.4">N</text></g>
      <g data-art-detail="test-key">
        <rect x="4.9" y="23.05" width="10.3" height="7.6" rx=".43" fill="#555750" stroke="#434840" stroke-width=".32"/>
        <path d="M5.5 23.74h8.9v6.13H5.5z" fill="url(#br-rcd-lever)"/>
        <path d="M6 24.05h7.9m-8.1 .25v4.6" fill="none" stroke="#b9b9b1" stroke-width=".41"/>
        <text x="10" y="28.85" fill="#272d28" stroke="#a0a199" stroke-width=".13" text-anchor="middle" font-size="5.1" font-weight="700">T</text>
      </g>
      <text x="5" y="33" fill="#343733" font-size="1.35">Test Monthly</text>
      <g fill="#343936"><text x="18.5" y="26.15" fill="#bc6525" font-size="3.95" font-weight="700">ETEK</text>
        <text x="18.6" y="29.4" font-size="2.3" font-weight="700">EKL6-100B</text>
        <text x="18.6" y="32.55" font-size="1.9">RCCB · 2P</text>
        <path d="M19 39.55h12.7m-12.7 1.5h11.6m-11.6 1.5h13" stroke="#676b65" stroke-width=".28"/>
        <rect x="18.7" y="34.9" width="3.6" height="2.5" rx=".3" fill="#b9bcb5" stroke="#92968c" stroke-width=".3"/>
        <path d="M19 35.25h2.95" stroke="#f7f6ef" stroke-width=".32"/>
        <path d="M19.3 47v1.6m0 1.1v3m3.1-5.7v1.6m0 1.1v3m-3.4-3.1 1.2-1.6m1.9 1.6 1.2-1.6" fill="none" stroke="currentColor" stroke-width=".35"/>
        <text x="18.6" y="57" font-size="1.65">Type B</text></g>
      <path d="M3.8 42.65h17.7V56H3.8z" fill="#c7c8c1"/><path d="M4.2 43.1h13.3v18.1H4.2z" fill="#61635e"/>
      </g>`;
    const gripY = device.on ? 42.25 : 50.7;
    const grip = `<g transform="translate(4.4 ${gripY})">
      <path d="M-.1 .7.9 0h11.5l1.1 1.2-.5 8.3.65 2.5-1.1.9H.5l-.7-.85.65-2.4z" fill="url(#br-rcd-lever)" stroke="#393a36" stroke-width=".45"/>
      <path d="M.85 .68h11.2" stroke="#b4b6ae" stroke-width=".4"/>
      <path d="M.75 8.45h11.5v1.4H.75z" fill="#7c7f76"/><path d="M.45 10.2h12l.3 1.7H.1z" fill="#545951"/>
      <text x="6.1" y="6.1" fill="#efeee8" text-anchor="middle" font-family="Arial,sans-serif" font-size="3.05">${device.on ? 'I·ON' : 'O·OFF'}</text></g>`;
    return materials.face('rcd',0,0,36,86.3,casing) + indicator(device,23,36,4.3,2.8)
      + gripTarget(device,{x:3,y:41,w:15.6,h:23},grip);
  }

  function render(device,width,height) {
    if (device.kind === 'rcd') return rcdBody(device);
    return device.model==='bh-1p20' ? bhBody(device) : genericBody(device,width,height);
  }
  return Object.freeze({definitions,render});
});
