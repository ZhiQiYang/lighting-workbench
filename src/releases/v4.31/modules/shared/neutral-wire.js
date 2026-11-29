(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NeutralWire = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const geometry = {
    outlineWidth:6.5, coreWidth:2.5, dotRadius:5.5, dotCoreRadius:2.2,
    markerRadius:10, markerFill:'#07111E', markerWidth:2,
    flowColor:'#F8FAFC', flowWidth:1.6
  };
  const palettes = {
    white:Object.freeze({...geometry, outline:'#F8FAFC', core:'#07111E', markerInk:'#F8FAFC'}),
    black:Object.freeze({...geometry, outline:'#A8B5C4', core:'#05080D', markerInk:'#CBD5E1'})
  };
  function style(color = 'white') {
    if (color !== 'white' && color !== 'black') throw new TypeError('N 線色須選擇白色或黑色。');
    return palettes[color];
  }
  const escape = value => String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  function attrs(values) {
    return Object.entries(values).filter(([key,value]) => value != null && /^[\w:-]+$/.test(key) && !/^on/i.test(key))
      .map(([key,value]) => ' '+key+'="'+escape(value)+'"').join('');
  }
  function dot(x, y, {color,scale=1,attrs:extra} = {}) {
    const s = style(color);
    return '<g'+attrs({...extra,'data-neutral-dot':'','pointer-events':'none'})+'>'+
      '<circle'+attrs({cx:x,cy:y,r:s.dotRadius*scale,fill:s.outline})+'/>'+
      '<circle'+attrs({cx:x,cy:y,r:s.dotCoreRadius*scale,fill:s.core})+'/></g>';
  }
  function badge(x, y, {color,scale=1,attrs:extra} = {}) {
    const s = style(color);
    return '<g'+attrs({...extra,'data-n-badge':'','pointer-events':'none'})+'>'+
      '<circle'+attrs({cx:x,cy:y,r:s.markerRadius*scale,fill:s.markerFill,stroke:s.outline,'stroke-width':s.markerWidth*scale})+'/>'+
      '<text'+attrs({x,y:y+4*scale,'text-anchor':'middle','font-size':12*scale,'font-weight':700,
        fill:s.markerInk,stroke:'none',style:'fill:'+s.markerInk})+'>N</text></g>';
  }
  // A caller with multiple connected segments can place one N badge on the
  // trunk, independently of the paths, terminals and hit areas of each span.
  function svg(d, {color='white',scale=1,outlineWidth=geometry.outlineWidth,coreWidth=geometry.coreWidth,
    attrs:extra,outlineAttrs,marker,title,idle=false,lightSurface=false} = {}) {
    const s = style(color);
    const path = {d,fill:'none','stroke-linecap':'round','stroke-linejoin':'round'};
    return '<g'+attrs({'pointer-events':'none',...extra,'data-neutral-wire':color,...(idle ? {opacity:.28} : {})})+'>'+
      (lightSurface && color === 'white' ? '<path'+attrs({...path,stroke:'#07111E','stroke-width':(outlineWidth+3)*scale,'aria-hidden':'true'})+'/>' : '')+
      '<path'+attrs({...outlineAttrs,...path,stroke:s.outline,'stroke-width':outlineWidth*scale,'data-neutral-outline':''})+'>'+
      (title == null ? '' : '<title>'+escape(title)+'</title>')+'</path>'+
      '<path'+attrs({...path,stroke:s.core,'stroke-width':coreWidth*scale,'data-neutral-core':''})+'/>'+
      (marker ? badge(marker.x,marker.y,{color,scale}) : '')+'</g>';
  }
  function legend(color = 'white') {
    return '<span class="neutral-wire-legend"><svg aria-hidden="true" width="50" height="24" viewBox="0 0 50 24">'+
      svg('M3 12H47',{color,marker:{x:25,y:12}})+'</svg> N 線（'+(color === 'black' ? '黑' : '白')+'）</span>';
  }
  return Object.freeze({style,svg,dot,badge,legend});
});
