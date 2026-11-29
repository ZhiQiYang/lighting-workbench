(function (root, factory) {
  'use strict';
  const commonJS = typeof module === 'object' && module.exports;
  const view = factory(commonJS ? require('./layout-model.js') : root.LayoutModel,
    commonJS ? require('../shared/room-geometry.js') : root.RoomGeometry,
    commonJS ? require('../shared/lamp-numbers.js') : root.LampNumbers,
    commonJS ? require('../shared/neutral-wire.js') : root.NeutralWire,
    commonJS ? require('../shared/wire-splice.js') : root.WireSplice);
  if (commonJS) module.exports = view;
  if (root) root.LayoutView = view;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M, Geometry, LampNumbers, NeutralWire, WireSplice) {
  'use strict';

  const INK = '#183249', ACCENT = '#087f8c', MUTED = '#607688', EPS = 0.001;
  const COLORS = { live: '#cd4549', black: '#303b40', control: '#cd4549', red: '#cd4549', neutral: '#303b40', common: '#303b40', white: '#fffdf4', blue: '#347acc', yellow: '#e7ba22' };
  const POTENTIALS = {
    live: { stroke: '#bc6800', halo: '#ffd88c', fill: '#fff0c8', label: '帶電 · 110 V~' },
    neutral: { stroke: '#94a3b8', halo: '#a8b5c4', fill: '#1e293b', label: 'N · 0 V' },
    unknown: { stroke: '#84649b', halo: '#e2d5ed', fill: '#f8f2fb', label: '電位未定', dash: '3 3' },
    'possible-live': { stroke: '#a65a22', halo: '#f4cf9f', fill: '#fff3e6', label: '可能帶電', dash: '3 3' },
    backfeed: { stroke: '#a65a22', halo: '#f4cf9f', fill: '#fff3e6', label: '可能回送', dash: '3 3' },
    fault: { stroke: '#b63737', halo: '#f7b9b9', fill: '#fff0ef', label: '接線衝突', dash: '2 2' }
  };
  const STATUS = { on: '亮', off: '滅', incomplete: '未接齊', 'same-node': '兩端同點', indeterminate: '未判定', fault: '接線衝突' };
  function escape(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
  function n(value) { return Math.round(value * 1000) / 1000; }
  function el(tag, attributes, content) {
    const attrs = Object.entries(attributes || {}).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => ' ' + key + '="' + escape(typeof value === 'number' ? n(value) : value) + '"').join('');
    return '<' + tag + attrs + '>' + (content || '') + '</' + tag + '>';
  }
  function text(x, y, value, attributes) { return el('text', { x, y, fill: INK, 'font-size': 11, 'text-anchor': 'middle', 'pointer-events': 'none', ...attributes }, escape(value)); }
  function line(d, color, width, attributes) { return el('path', { d, fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none', ...attributes }); }
  function circle(x, y, r, attributes) { return el('circle', { cx: x, cy: y, r, ...attributes }); }
  function title(value) { return el('title', {}, escape(value)); }
  // 燈具圖示：從下往上看的崁燈（燈框、反射杯、發光面）。屬性裡寫的是亮色版的顏色，
  // 暗色主題由樣式表依 data-fixture 與 data-fixture-state 覆寫。
  const FIXTURE = {
    off: { trim: '#f4f7f9', edge: '#587186', well: '#8ea0ad', lens: '#dbe3e8', lensEdge: '#6f8494' },
    on: { trim: '#fff6d8', edge: '#bf830e', well: '#f3c458', lens: '#fff0aa', lensEdge: '#bf830e' },
    unknown: { trim: '#f4eef8', edge: '#8e6a9e', well: '#b9a7c6', lens: '#f4eef8', lensEdge: '#8e6a9e' },
    'goal-on': { trim: '#f3ecfc', edge: '#7954ab', well: '#b79fe0', lens: '#e9def9', lensEdge: '#7954ab' },
    'goal-off': { trim: '#f4f7f9', edge: '#7954ab', well: '#8ea0ad', lens: '#dbe3e8', lensEdge: '#6f8494' }
  };
  function fixture(x, y, s, state, attributes) {
    const c = FIXTURE[state] || FIXTURE.off, part = name => ({ 'data-fixture': name, 'data-fixture-state': state });
    return circle(x, y, 14 * s, { fill: c.trim, stroke: c.edge, 'stroke-width': 1.4, ...part('trim'), ...attributes }) +
      circle(x, y, 10.2 * s, { fill: c.well, 'pointer-events': 'none', ...part('well') }) +
      circle(x, y, 6.2 * s, { fill: c.lens, stroke: c.lensEdge, 'stroke-width': 1, 'pointer-events': 'none', 'data-lamp-light': state === 'on' ? 'core' : undefined, ...part('lens') }) +
      line('M' + n(x - 9.9 * s) + ',' + n(y - 7.2 * s) + 'A' + n(12.2 * s) + ',' + n(12.2 * s) + ' 0 0 1 ' + n(x - 4.2 * s) + ',' + n(y - 11.5 * s), '#fdfefe', 1.2, part('glint'));
  }
  function short(value, count = 9) { const chars = Array.from(value); return chars.length <= count ? value : chars.slice(0, count - 1).join('') + '…'; }
  function planLampLabel(lamp, compact) {
    const label = LampNumbers.label(lamp);
    if (label === lamp.name) return label;
    return LampNumbers.label({ ...lamp, name: short(lamp.name, compact ? 5 : 8) });
  }
  // Width in ems. A number or Latin letter normally uses about half the
  // space of a Chinese glyph. Keep the permanent number attached to its name.
  function labelWidth(value) {
    return Array.from(value).reduce((width, c) => width + (/\s/.test(c) ? .3 : c.charCodeAt(0) < 256 ? .62 : 1), 0);
  }
  function lampNameLines(lamp, layout) {
    if (!layout.scaledSymbols) return [planLampLabel(lamp, layout.compact)];
    const label = LampNumbers.label(lamp), lines = [''];
    const limit = layout.nameSpace?.[lamp.id] || {columns:5.6, rows:2};
    for (const ch of label) {
      const index = lines.length - 1;
      if (lines[index] && labelWidth(lines[index] + ch) > limit.columns) {
        if (lines.length === limit.rows) {
          lines[index] = lines[index].trimEnd() + '…';
          break;
        }
        lines.push(ch.trimStart());
      } else lines[index] += ch;
    }
    return lines;
  }
  function drawLampName(item, y, lines, font, lamp, backed) {
    const width=Math.max(...lines.map(line=>labelWidth(line)*font)) + .35*font;
    const backing=backed ? el('rect',{x:item.x-width/2,y:y-1.18*font,width,height:(lines.length+.55)*font,
      rx:.16*font,fill:'#111e2b','pointer-events':'none','data-name-backing':lamp.id}) : '';
    return backing + el('text', {x:item.x, y, fill:INK, 'text-anchor':'middle','pointer-events':'bounding-box',
      'font-size':font, 'font-weight':700, stroke:'#fff','stroke-width':2,'paint-order':'stroke','data-lamp-name':lamp.id},
      lines.length===1 ? escape(lines[0]) : lines.map((name,i)=>el('tspan',{x:item.x,y:y+i*font},escape(name))).join(''));
  }
  function lampCaptionY(nameY, rows, labelScale) {
    return nameY + (rows===1 ? 14 : 12.5+(rows-1)*12) * labelScale;
  }
  function lampLabelTarget(item, lines, font, baseline) {
    // A lamp can be selected by its name or by the space linking that name
    // to the trim. Keep this target within its own painted label width; the
    // real terminal layer stays above it and keeps its wiring gestures.
    const width = Math.max(18 * item.symbolScale, ...lines.map(line=>labelWidth(line)*font));
    return el('rect', {x:item.x-width/2, y:item.y, width, height:baseline-item.y+font*.35,
      fill:'#fff', 'fill-opacity':0, 'data-lamp-label-hit':item.id});
  }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function close(a, b) { return dist(a, b) < EPS; }
  function pstr(p) { return n(p.x) + ',' + n(p.y); }
  function rectAt(x, y, w, h) { return { x: x - w / 2, y: y - h / 2, width: w, height: h }; }
  function inflate(rect, padding) { return { x: rect.x - padding, y: rect.y - padding, width: rect.width + 2 * padding, height: rect.height + 2 * padding }; }
  function inside(point, rect) { return point.x >= rect.x - EPS && point.x <= rect.x + rect.width + EPS && point.y >= rect.y - EPS && point.y <= rect.y + rect.height + EPS; }
  function simplify(points) {
    const out = [];
    for (const point of points) {
      const p = { x: point.x, y: point.y };
      if (out.length && close(out[out.length - 1], p)) continue;
      if (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) < EPS && (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) >= 0) out.pop();
      }
      out.push(p);
    }
    return out;
  }
  function orthogonal(points) {
    const out = [];
    points.forEach(point => {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - point.x) > EPS && Math.abs(last.y - point.y) > EPS) out.push({ x: point.x, y: last.y });
      out.push({ x: point.x, y: point.y });
    });
    return simplify(out);
  }
  function pathOf(points) { return points.length ? 'M' + pstr(points[0]) + points.slice(1).map(point => 'L' + pstr(point)).join('') : ''; }
  function worldToScreen(layout, point) { return { x: layout.roomRect.x + point.x * layout.scale, y: layout.roomRect.y + point.y * layout.scale }; }
  function screenToWorld(layout, point) { return { x: (point.x - layout.roomRect.x) / layout.scale, y: (point.y - layout.roomRect.y) / layout.scale }; }

  function artworkTouches(a,b){
    const clearance=1;
    if(a.x>=b.x+b.width+clearance || b.x>=a.x+a.width+clearance ||
       a.y>=b.y+b.height+clearance || b.y>=a.y+a.height+clearance)return false;
    if(!a.radius && !b.radius)return true;
    const dx=Math.abs(b.x+b.width/2-a.x-a.width/2),dy=Math.abs(b.y+b.height/2-a.y-a.height/2);
    if(a.radius && b.radius)return Math.hypot(dx,dy)<a.radius+b.radius+clearance;
    const r=a.radius?b:a;
    return Math.hypot(Math.max(0,dx-r.width/2),Math.max(0,dy-r.height/2))<(a.radius||b.radius)+clearance;
  }

  function measure(width, state, options = {}) {
    width = Math.max(280, Math.round(Number(width) || 375));
    const viewportWidth = width, compact = width < 640, padding = compact ? 24 : 36;
    const suppliedHeight = Number.isFinite(options.height) && options.height >= 120 ? Math.round(options.height) : null;
    let symbolScale = compact ? Math.max(0.9, Math.min(1, 0.9 + (width - 320) / 700)) : 1.18;
    const margins = { left: padding, right: padding, top: 38, bottom: 36 };
    // These are painted extents, including terminal rings and labels. They
    // must stay separate from body bounds used by the local wire fan-out.
    const extents = [
      { ...state.ic, key: 'ic:ic', left: 53 * symbolScale, right: 53 * symbolScale, top: 39 * symbolScale, bottom: 39 * symbolScale },
      { ...state.box, key: 'box:box', left: (state.box.hasLive ? 51 : 43) * symbolScale, right: (state.box.hasLive ? 51 : 43) * symbolScale, top: 25 * symbolScale, bottom: 30 * symbolScale },
      ...state.lamps.map(lamp => { const halfLabel = Array.from(planLampLabel(lamp, compact)).length * 7.8 * symbolScale + 4; return { ...lamp, key: 'lamp:' + lamp.id, left: Math.max(40 * symbolScale, halfLabel), right: Math.max(40 * symbolScale, halfLabel), top: 26 * symbolScale, bottom: 56 * symbolScale }; }),
      ...state.junctions.map(junction => { const halfLabel = Array.from(short(junction.name, 8)).length * 6 * symbolScale + 4; return { ...junction, key: 'junction:' + junction.id, left: Math.max(19 * symbolScale, halfLabel), right: Math.max(19 * symbolScale, halfLabel), top: 19 * symbolScale, bottom: 34 * symbolScale }; })
    ];
    function fitFrame() {
      let minimumScale = 0.01;
      // Expand one uniform world scale until every pair has a clear horizontal
      // or vertical gap. This includes the IC and box, not only neighbouring
      // lamps. Actual coincident positions remain reported rather than moved.
      for (let a = 0; a < extents.length; a++) for (let b = a + 1; b < extents.length; b++) {
        const first = extents[a], second = extents[b];
        const dx = Math.abs(first.x - second.x), dy = Math.abs(first.y - second.y);
        if (dx < EPS && dy < EPS) continue;
        const horizontal = (first.x < second.x ? first.right + second.left : first.left + second.right) + 8;
        const vertical = (first.y < second.y ? first.bottom + second.top : first.top + second.bottom) + 8;
        minimumScale = Math.max(minimumScale, Math.min(dx > EPS ? horizontal / dx : Infinity, dy > EPS ? vertical / dy : Infinity));
      }
      let scale;
      // Keep the regular room compact, but make room for symbols at an actual
      // boundary. Moving equipment to x=0 must not crop half the IC or its pins.
      for (let pass = 0; pass < 8; pass++) {
        scale = Math.max(0.01, (width - margins.left - margins.right) / state.room.width);
        if (suppliedHeight) scale = Math.min(scale, Math.max(0.01, (suppliedHeight - margins.top - margins.bottom) / state.room.depth));
        scale = Math.max(scale, minimumScale);
        let changed = false;
        extents.forEach(item => {
          const needed = { left: item.left - item.x * scale, right: item.right - (state.room.width - item.x) * scale,
            top: item.top - item.y * scale, bottom: item.bottom - (state.room.depth - item.y) * scale };
          for (const side of ['left', 'right', 'top', 'bottom']) if (needed[side] > margins[side]) { margins[side] = Math.ceil(needed[side]); changed = true; }
        });
        if (!changed) break;
      }
      scale = Math.max(0.01, (width - margins.left - margins.right) / state.room.width);
      if (suppliedHeight) scale = Math.min(scale, Math.max(0.01, (suppliedHeight - margins.top - margins.bottom) / state.room.depth));
      scale = Math.max(scale, minimumScale);
      width = Math.max(width, Math.ceil(state.room.width * scale + margins.left + margins.right));
      const roomRect = { x: margins.left + (width - margins.left - margins.right - state.room.width * scale) / 2, y: margins.top, width: state.room.width * scale, height: state.room.depth * scale };
      // Dense templates need a larger logical drawing even when the browser's
      // viewport is short. The outer SVG fits this entire viewBox; zoom then
      // enlarges distinct equipment instead of magnifying overlapping symbols.
      const height = Math.max(suppliedHeight || 0, Math.ceil(roomRect.y + roomRect.height + margins.bottom));
      const screenScale = Math.min(viewportWidth / width, suppliedHeight ? suppliedHeight / height : Infinity);
      return { width, height, scale, roomRect, screenScale };
    }
    const frame = options.fixedFrame || fitFrame();
    // Measure the room first. Inflating labels before fitting it also inflates
    // the logical viewBox, cancelling the gain when projected onto the phone.
    // The reference drawing uses a 0.26 m lamp label and a 0.42 m trim.
    // Dense rooms need smaller symbols in overview; zoom still enlarges them.
    const scaledSymbols = Boolean(options.encloseEquipment);
    const extentByKey = new Map(extents.map(extent => [extent.key, extent]));
    const nameSpace = Object.create(null);
    if (scaledSymbols) {
      const density = Math.min(1, Math.sqrt(state.room.width * state.room.depth / (3 * Math.max(1,state.lamps.length))));
      const nominal = frame.scale * M.PLAN_UNIT_METRES;
      const projected = frame.screenScale || 1;
      const minimum = (compact ? .72 : 1.0) / projected;
      const next = Math.max(minimum, Math.min(nominal, (compact ? 1.1 : 1.9) / projected)) * density;
      const ratio = next / symbolScale;
      for (const extent of extents) {
        for (const side of ['left','right','top','bottom']) extent[side] *= ratio;
      }
      Object.assign(extentByKey.get('ic:ic'), {left:60*next,right:60*next,top:26*next,bottom:27*next});
      const boxHalf=state.box.hasLive?44:36;
      Object.assign(extentByKey.get('box:box'), {left:boxHalf*next,right:boxHalf*next,top:19*next,bottom:27*next});
      for (const lamp of state.lamps) {
        // Fit names to the neighbouring row and column. A sparse plan has
        // room for the full name over several lines; in a tight cluster the
        // full name stays in the lamp details and accessible description.
        const units = frame.scale / next;
        let spaceAcross = 150, spaceBelow = (state.room.depth - lamp.y) * units;
        for (const other of state.lamps) {
          if (other === lamp) continue;
          const dx = Math.abs(other.x-lamp.x)*units, dy = (other.y-lamp.y)*units;
          if (dx > EPS && Math.abs(dy) < 55) {
            const otherHalfWidth=Math.min(dx/2,labelWidth(LampNumbers.label(other))*9);
            spaceAcross=Math.min(spaceAcross,2*(dx-otherHalfWidth-4));
          }
          if (dy > EPS && dx < 72) spaceBelow = Math.min(spaceBelow,dy-18);
        }
        nameSpace[lamp.id] = {columns:Math.max(3,spaceAcross/18), rows:Math.max(1,Math.min(3,1+Math.floor((spaceBelow-57)/18)))};
        const extent = extentByKey.get('lamp:'+lamp.id), lines = lampNameLines(lamp,{scaledSymbols,compact,nameSpace});
        extent.left = extent.right = Math.max(35, ...lines.map(name=>labelWidth(name)*9+2)) * next;
        extent.top = 15 * next;
        extent.bottom = (lines.length===1 ? 61 : 57 + 18 * (lines.length-1)) * next;
      }
      symbolScale = next;
    }
    const layout = { width: frame.width, height: frame.height, scale: frame.scale, roomRect: frame.roomRect, screenScale: frame.screenScale,
      compact, symbolScale, scaledSymbols, nameSpace, items: {}, ports: {}, overlaps: [] };
    const ceiling=options.encloseEquipment && Geometry.vertices(state.room).map(point=>worldToScreen(layout,point));
    function item(key,type,source,w,h,scale=symbolScale){
      const p=worldToScreen(layout,source),extent=extentByKey.get(key),ratio=scale/symbolScale;
      const value={key,id:source.id||type,type,x:p.x,y:p.y,worldX:source.x,worldY:source.y,symbolScale:scale,
        bounds:rectAt(p.x,p.y,w*scale,h*scale),
        visualBounds:{x:p.x-extent.left*ratio,y:p.y-extent.top*ratio,width:(extent.left+extent.right)*ratio,height:(extent.top+extent.bottom)*ratio}};
      layout.items[key] = value; return value;
    }
    // Keep the controller artwork at its ordinary 100% screen size. Moving
    // the camera or changing the ceiling outline cannot resize its terminals.
    const icScale=scaledSymbols ? Math.max(.814,Math.min(1.831,viewportWidth/640))/(options.equipmentProjection||frame.screenScale||1) : symbolScale;
    const box = item('box:box', 'box', state.box, state.box.hasLive ? 86 : 70, scaledSymbols ? 36 : 42);
    const ic = item('ic:ic', 'ic', state.ic, scaledSymbols ? 102 : 90, scaledSymbols ? 50 : 68,icScale);
    state.lamps.forEach(lamp => item('lamp:' + lamp.id, 'lamp', lamp, 54, 36));
    state.junctions.forEach(junction => item('junction:' + junction.id, 'junction', junction, 28, 28));
    function port(id, owner, dx, dy, nx, ny, label) {
      layout.ports[id] = { id, ownerKey: owner.key, x: owner.x + dx * owner.symbolScale, y: owner.y + dy * owner.symbolScale, worldX: owner.worldX, worldY: owner.worldY, nx, ny, label };
    }
    const boxPinY = scaledSymbols ? 18 : 21;
    if (state.box.hasLive) {
      port('box:live', box, -27, boxPinY, 0, 1, 'L');
      port('box:control', box, 0, boxPinY, 0, 1, 'L′');
      port('box:neutral', box, 27, boxPinY, 0, 1, 'N');
    } else {
      port('box:control', box, -18, boxPinY, 0, 1, 'L′');
      port('box:neutral', box, 18, boxPinY, 0, 1, 'N');
    }
    if (scaledSymbols) {
      port('ic:red', ic, -51, -12, -1, 0, '紅');
      port('ic:neutral', ic, 51, -12, 1, 0, 'COM');
      for (const [id,x,label] of [['common',-32,'COM'],['white',-6,'白'],['blue',15,'藍'],['yellow',37,'黃']]) {
        port('ic:'+id,ic,x,18,0,1,label);
      }
    } else {
      port('ic:red', ic, -45, -18, -1, 0, '紅');
      port('ic:neutral', ic, -45, 18, -1, 0, 'COM');
      ['white', 'blue', 'yellow', 'common'].forEach((side, index) => port('ic:' + side, ic, 45, -27 + 18 * index, 1, 0, { white: '白', blue: '藍', yellow: '黃', common: 'COM' }[side]));
    }
    state.lamps.forEach(lamp => {
      const owner = layout.items['lamp:' + lamp.id];
      port('lamp:' + lamp.id + ':a', owner, -27, 0, -1, 0, 'A');
      port('lamp:' + lamp.id + ':b', owner, 27, 0, 1, 0, 'B');
    });
    state.junctions.forEach(junction => port('junction:' + junction.id, layout.items['junction:' + junction.id], 0, 0, 0, 1, '共接'));
    // Use actual casing, terminal and printed-label regions. Accessibility targets
    // are deliberately larger than the artwork and must not cause collision flags.
    const artwork=new Map();
    function paintedParts(item){
      const {x,y,symbolScale:s}=item,body=item.bounds;
      // Movable captions are placed after routing. Only permanent artwork
      // and port rings can signal a physical overlap at this stage.
      const disc=(cx,cy,radius)=>({...rectAt(cx,cy,2*radius,2*radius),radius});
      const parts=item.type==='lamp' ? [disc(x,y,14*s+.7),rectAt(x,y,54*s,2*s)]
        : item.type==='junction' ? [item.visualBounds] : [body];
      for(const pin of Object.values(layout.ports).filter(pin=>pin.ownerKey===item.key)){
        // The extra potential halo drawn during inspection is selection UI.
        // A lamp's permanent dot is at most the 5.5-unit neutral terminal.
        parts.push(disc(pin.x,pin.y,item.type==='lamp'?5.5*s:8*s+1));
      }
      return parts;
    }
    const values = Object.values(layout.items);
    if(ceiling){
      for(const item of values)artwork.set(item.key,paintedParts(item));
      // The entire symbol, its hit area and all wires share the mount. Near an
      // unchanged wall an older project may need a smaller symbol, never an
      // invented location. Scaling the drawing has no effect on saved positions.
      function resizeArtwork(item,factor){
        for(const r of [item.bounds,item.visualBounds]){
          r.x=item.x+(r.x-item.x)*factor;r.y=item.y+(r.y-item.y)*factor;
          r.width*=factor;r.height*=factor;
        }
        for(const pin of Object.values(layout.ports).filter(pin=>pin.ownerKey===item.key)){
          pin.x=item.x+(pin.x-item.x)*factor;pin.y=item.y+(pin.y-item.y)*factor;
        }
        item.symbolScale*=factor;artwork.set(item.key,paintedParts(item));
      }
      for(const item of [box]){
        const parts=artwork.get(item.key),left=Math.min(...parts.map(r=>r.x)),right=Math.max(...parts.map(r=>r.x+r.width));
        const top=Math.min(...parts.map(r=>r.y)),bottom=Math.max(...parts.map(r=>r.y+r.height));
        const wall=Geometry.wallDistance(state.room,{x:item.worldX,y:item.worldY})*layout.scale;
        function fits(f,margin) {
          const x0=item.x+(left-item.x)*f-margin,x1=item.x+(right-item.x)*f+margin;
          const y0=item.y+(top-item.y)*f-margin,y1=item.y+(bottom-item.y)*f+margin;
          const corners=[{x:x0,y:y0},{x:x1,y:y0},{x:x1,y:y1},{x:x0,y:y1}];
          return corners.every((p,i)=>Geometry.polygonContainsSegment(ceiling,p,corners[(i+1)%4]));
        }
        let factor=1;
        if(Geometry.polygonContainsSegment(ceiling,item,item) && !fits(1,0)) {
          const margin=Math.min(.1*layout.scale,wall*.18);
          let lo=0,hi=1;
          for(let i=0;i<12;i++){const mid=(lo+hi)/2;if(fits(mid,margin))lo=mid;else hi=mid;}
          factor=Math.max(.02,lo);
        }
        if(factor<1)resizeArtwork(item,factor);
      }

    }
    for (let a = 0; a < values.length; a++) for (let b = a + 1; b < values.length; b++) {
      const x = values[a].visualBounds, y = values[b].visualBounds;
      const touches=(u,v)=>u.x<v.x+v.width+1 && u.x+u.width+1>v.x && u.y<v.y+v.height+1 && u.y+u.height+1>v.y;
      const overlap=ceiling ? artwork.get(values[a].key).some(u=>artwork.get(values[b].key).some(v=>artworkTouches(u,v))) : touches(x,y);
      const coincident=Math.hypot(values[a].worldX-values[b].worldX,values[a].worldY-values[b].worldY)<EPS;
      if(coincident || overlap)layout.overlaps.push([values[a].key,values[b].key]);
    }
    return layout;
  }

  function wholeRoomView(layout,width,height,top=0,bottom=0,minimumRoomTop=0) {
    const bounds=[layout.roomRect,...Object.values(layout.items).map(item=>item.visualBounds)];
    const gap=.6*layout.scale;
    const left=Math.min(...bounds.map(r=>r.x))-gap;
    const right=Math.max(...bounds.map(r=>r.x+r.width))+gap;
    const upper=Math.min(...bounds.map(r=>r.y))-gap;
    const lower=Math.max(...bounds.map(r=>r.y+r.height))+gap;
    const usableHeight=Math.max(1,height-top-bottom);
    let scale=Math.min(width/(right-left),usableHeight/(lower-upper));
    let y=(upper+lower-usableHeight/scale)/2-top/scale;
    if(minimumRoomTop>0 && (layout.roomRect.y-y)*scale<minimumRoomTop){
      // Pan only as far as needed to clear the current receipt. If the lower
      // 0.6 m margin would leave the canvas, fit just the remaining height.
      scale=Math.min(scale,Math.max(1,height-minimumRoomTop)/(lower-layout.roomRect.y));
      y=layout.roomRect.y-minimumRoomTop/scale;
    }
    return {width:width/scale,height:height/scale,x:(left+right-width/scale)/2,y};
  }

  function boundaryPoint(a, b, rect) {
    const candidates = [];
    if (Math.abs(a.x - b.x) < EPS) for (const y of [rect.y, rect.y + rect.height]) {
      const t = (y - a.y) / (b.y - a.y);
      if (t >= -EPS && t <= 1 + EPS && a.x >= rect.x - EPS && a.x <= rect.x + rect.width + EPS) candidates.push({ point: { x: a.x, y }, t });
    }
    else if (Math.abs(a.y - b.y) < EPS) for (const x of [rect.x, rect.x + rect.width]) {
      const t = (x - a.x) / (b.x - a.x);
      if (t >= -EPS && t <= 1 + EPS && a.y >= rect.y - EPS && a.y <= rect.y + rect.height + EPS) candidates.push({ point: { x, y: a.y }, t });
    }
    candidates.sort((a, b) => b.t - a.t);
    return candidates.length ? candidates[0].point : null;
  }
  function perimeter(rect, start, end) {
    const w = rect.width, h = rect.height, total = 2 * (w + h);
    function parameter(p) {
      if (Math.abs(p.y - rect.y) < EPS) return p.x - rect.x;
      if (Math.abs(p.x - rect.x - w) < EPS) return w + p.y - rect.y;
      if (Math.abs(p.y - rect.y - h) < EPS) return w + h + rect.x + w - p.x;
      return 2 * w + h + rect.y + h - p.y;
    }
    const corners = [{ t: 0, p: { x: rect.x, y: rect.y } }, { t: w, p: { x: rect.x + w, y: rect.y } }, { t: w + h, p: { x: rect.x + w, y: rect.y + h } }, { t: 2 * w + h, p: { x: rect.x, y: rect.y + h } }];
    function forward(a, b) {
      const from = parameter(a), distance = (parameter(b) - from + total) % total;
      const inner = corners.map(corner => ({ p: corner.p, d: (corner.t - from + total) % total })).filter(corner => corner.d > EPS && corner.d < distance - EPS).sort((a, b) => a.d - b.d);
      return { distance, points: [a, ...inner.map(corner => corner.p), b] };
    }
    const a = forward(start, end), b = forward(end, start);
    return a.distance <= b.distance ? a.points : b.points.reverse();
  }
  // World coordinates describe cable runs; symbols are not drawn to scale.
  // Only the few pixels immediately around each symbol may fan out to its
  // individual terminals. Never invent whole-room lanes or obstacle detours:
  // those must be saved metre bends, so the picture and material lengths agree.
  function terminalEnvelope(owner, port, room) {
    const side = port.id.split(':').at(-1);
    const slot = owner.type === 'ic' ? Math.max(0, ['red', 'neutral', 'white', 'blue', 'yellow', 'common'].indexOf(side))
      : owner.type === 'box' ? Math.max(0, ['live', 'control', 'neutral'].indexOf(side)) : side === 'b' ? 1 : 0;
    const ideal = inflate(owner.bounds, 2 + slot);
    // With a symbol at the edge, its glyph can extend into the outer margin.
    // The actual metre path remains in the room; otherwise keep even its short
    // terminal fan-out inside the room instead of bending above the ceiling.
    const left = Math.max(ideal.x, Math.min(room.x, owner.bounds.x));
    const top = Math.max(ideal.y, Math.min(room.y, owner.bounds.y));
    const right = Math.min(ideal.x + ideal.width, Math.max(room.x + room.width, owner.bounds.x + owner.bounds.width));
    const bottom = Math.min(ideal.y + ideal.height, Math.max(room.y + room.height, owner.bounds.y + owner.bounds.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  function attachTerminal(points, port, owner, room) {
    if (owner.type === 'junction') return points;
    const rect = terminalEnvelope(owner, port, room);
    let join = null, cut = 0;
    for (let index = 0; index < points.length - 1; index++) {
      if (inside(points[index], rect) && !inside(points[index + 1], rect)) {
        join = boundaryPoint(points[index], points[index + 1], rect);
        cut = index + 1; break;
      }
    }
    const escapePoint = { x: port.nx < 0 ? rect.x : port.nx > 0 ? rect.x + rect.width : port.x, y: port.ny < 0 ? rect.y : port.ny > 0 ? rect.y + rect.height : port.y };
    if (join) return simplify([{ x: port.x, y: port.y }, escapePoint, ...perimeter(rect, escapePoint, join).slice(1), ...points.slice(cut)]);
    // Coincident equipment is intentionally not relocated or routed around
    // unrelated objects. The app reports the placement overlap to the user.
    return orthogonal([{ x: port.x, y: port.y }, ...points.slice(1)]);
  }
  function sameSiteConnection(from, to, layout) {
    const a = layout.items[from.ownerKey].bounds, b = layout.items[to.ownerKey].bounds;
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const bounds = { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
    const rect = terminalEnvelope({ type: 'local', bounds }, from, layout.roomRect);
    const exit = port => ({ x: port.nx < 0 ? rect.x : port.nx > 0 ? rect.x + rect.width : port.x, y: port.ny < 0 ? rect.y : port.ny > 0 ? rect.y + rect.height : port.y });
    return simplify([{ x: from.x, y: from.y }, ...perimeter(rect, exit(from), exit(to)), { x: to.x, y: to.y }]);
  }
  function findCrossings(routes, layout) {
    const segments = routes.flatMap((route, ri) => route.points.slice(1).map((b, si) => ({ a: route.points[si], b, ri, si, h: Math.abs(route.points[si].y - b.y) < EPS })));
    routes.forEach(route => { route.crossings = []; });
    for (let a = 0; a < segments.length; a++) for (let b = a + 1; b < segments.length; b++) {
      const first = segments[a], second = segments[b];
      if (first.ri === second.ri || first.h === second.h) continue;
      const h = first.h ? first : second, v = first.h ? second : first, point = { x: v.a.x, y: h.a.y };
      if (point.x <= Math.min(h.a.x, h.b.x) + 5 || point.x >= Math.max(h.a.x, h.b.x) - 5 || point.y <= Math.min(v.a.y, v.b.y) + 5 || point.y >= Math.max(v.a.y, v.b.y) - 5) continue;
      const over = first.ri > second.ri ? first : second, route = routes[over.ri];
      if (route.crossings.some(crossing => crossing.segment === over.si && dist(crossing, point) < 10)) continue;
      const room = layout.roomRect;
      // A bridge is a crossing symbol, not an extra cable bend. Its small arc
      // must not send a boundary run outside the room either.
      const radius = Math.min(4, point.x - room.x, room.x + room.width - point.x, point.y - room.y, room.y + room.height - point.y);
      if (radius < 1) continue;
      route.crossings.push({ ...point, segment: over.si, radius, other: routes[over === first ? second.ri : first.ri].id });
    }
    routes.forEach(route => {
      let d = route.points.length ? 'M' + pstr(route.points[0]) : '';
      for (let index = 1; index < route.points.length; index++) {
        const a = route.points[index - 1], b = route.points[index], horizontal = Math.abs(a.y - b.y) < EPS, direction = horizontal ? Math.sign(b.x - a.x) : Math.sign(b.y - a.y);
        const crosses = route.crossings.filter(crossing => crossing.segment === index - 1).sort((x, y) => dist(a, x) - dist(a, y));
        crosses.forEach(crossing => {
          const r = crossing.radius, before = { x: crossing.x - (horizontal ? direction * r : 0), y: crossing.y - (horizontal ? 0 : direction * r) }, after = { x: crossing.x + (horizontal ? direction * r : 0), y: crossing.y + (horizontal ? 0 : direction * r) };
          const arc = 'A' + r + ',' + r + ' 0 0 ' + (horizontal ? direction > 0 ? 1 : 0 : direction > 0 ? 0 : 1) + ' ' + pstr(after);
          crossing.path = 'M' + pstr(before) + arc;
          d += 'L' + pstr(before) + arc;
        });
        d += 'L' + pstr(b);
      }
      route.path = d;
    });
  }
  function routeWires(state, result, layout) {
    const routes = (result.wires || []).map(wire => {
      const worldPoints = (wire.points || M.wirePoints(state, wire.id)).map(point => ({ x: point.x, y: point.y }));
      const basePoints = simplify(worldPoints.map(point => worldToScreen(layout, point)));
      const from = layout.ports[wire.from], to = layout.ports[wire.to];
      if (!from || !to) return null;
      let points;
      if (basePoints.length < 2) points = sameSiteConnection(from, to, layout);
      else {
        points = attachTerminal(basePoints, from, layout.items[from.ownerKey], layout.roomRect);
        points = attachTerminal(points.slice().reverse(), to, layout.items[to.ownerKey], layout.roomRect).reverse();
      }
      return { ...wire, worldPoints, basePoints, points: simplify(points) };
    }).filter(Boolean);
    findCrossings(routes, layout); return routes;
  }
  function wireColor(wire, result, assignedColors) {
    // Insulation colour is persistent metadata, independent of which IC output
    // is live in this stage. Inferred colours use only physical net membership.
    const assigned = assignedColors && assignedColors[wire.id];
    const explicit = wire.color || (typeof assigned === 'string' ? assigned : assigned && assigned.color);
    if (explicit) return COLORS[explicit] || '#7d6d89';
    if (assigned !== undefined && assigned !== null) return '#7d6d89';
    const ids = [wire.from, wire.to, ...((result.ports[wire.from] || {}).members || [])];
    const candidates = new Set(ids.filter(id => id.startsWith('box:') || id.startsWith('ic:')).map(id => COLORS[id.split(':')[1]]).filter(Boolean));
    return candidates.size === 1 ? [...candidates][0] : '#7d6d89';
  }
  function selectedNet(ctx) {
    if (ctx.selectedPort && ctx.result.ports[ctx.selectedPort]) return ctx.result.ports[ctx.selectedPort].nodeId;
    const wire = ctx.result.wires.find(item => item.id === ctx.selectedWire);
    return wire ? wire.nodeId : null;
  }
  function selectedNets(ctx) {
    const selected = selectedNet(ctx);
    if (selected) return new Set([selected]);
    const lamp = ctx.result.lamps.find(item => ctx.selectedItem === 'lamp:' + item.id);
    if (lamp) return new Set([lamp.aNodeId, lamp.bNodeId]);
    const junction = ctx.result.ports[ctx.selectedItem];
    return new Set(junction ? [junction.nodeId] : []);
  }
  // Locate a conductor path between the sources the model actually found in
  // conflict. Loads are not edges here: their other terminals and unrelated
  // branches must not be presented as the cause of a source-to-source tie.
  function faultDetails(result, fault) {
    const net = fault && result.nets[fault.nodeId];
    if (!net) return null;
    const sourceIds = net.sources.filter(id => result.ports[id]);
    const labels = { 'box:live': '火線 L', 'box:control': '控制線 L′', 'box:neutral': '中性線 N',
      'ic:white': '白輸出', 'ic:blue': '藍輸出', 'ic:yellow': '黃輸出' };
    const adjacency = new Map(net.members.map(id => [id, []]));
    function join(a, b, wireId = null) {
      if (!adjacency.has(a) || !adjacency.has(b)) return;
      adjacency.get(a).push({ to: b, wireId }); adjacency.get(b).push({ to: a, wireId });
    }
    result.wires.forEach(wire => join(wire.from, wire.to, wire.id));
    // These are the existing internal conductors in LayoutModel.topology(),
    // not extra drawn/purchased wires or assumptions that floating COM is N.
    join('ic:neutral', 'ic:common');
    if (result.powerOn) join('box:live', 'box:control');
    const wireIds = new Set(), portIds = new Set(sourceIds), start = sourceIds[0];
    const visited = new Map(start ? [[start, null]] : []), queue = start ? [start] : [];
    for (let index = 0; index < queue.length; index++) {
      const from = queue[index];
      for (const edge of adjacency.get(from)) if (!visited.has(edge.to)) {
        visited.set(edge.to, { from, wireId: edge.wireId }); queue.push(edge.to);
      }
    }
    for (const target of sourceIds.slice(1)) {
      let current = target;
      while (visited.get(current)) {
        const edge = visited.get(current); portIds.add(current); portIds.add(edge.from);
        if (edge.wireId) wireIds.add(edge.wireId);
        current = edge.from;
      }
    }
    const installed=result.conductorShorts.filter(short=>sourceIds.includes(short.source) && sourceIds.includes('box:neutral'));
    const tripped=installed.find(short=>result.panelShortTrip && short.reasonCode===result.panelShortReason);
    const active=installed.find(short=>short.enabled);
    let message=sourceIds.map(id=>labels[id] || result.ports[id].label).join('、')+
      (fault.type==='short-circuit'?'經導線短接':'經導線併接');
    if(tripped) message=result.panelMessage;
    else if(active) message=M.shortCircuitCause(active.reasonCode)+'。';
    else if(installed.length) message=M.dormantShortMessage(installed[0].reasonCode);
    return {nodeId:fault.nodeId,sourceIds,wireIds:[...wireIds],portIds:[...portIds],message};
  }
  function traceFocus(ctx) {
    const fault = ctx.faultFocus;
    if (fault && ctx.result.faults.some(item => item.nodeId === fault.nodeId)) {
      // Re-derive after each model update so stale wire IDs cannot highlight
      // a different route following undo, import or a change in another view.
      const current = faultDetails(ctx.result, ctx.result.faults.find(item => item.nodeId === fault.nodeId));
      return { active: true, fault: true, wires: new Set(current.wireIds), ports: new Set(current.portIds), nodes: new Set() };
    }
    const nodes = selectedNets(ctx);
    return { active: nodes.size > 0, fault: false, nodes };
  }

  function renderRoom(ctx) {
    const { layout, state } = ctx;
    const r = layout.roomRect, grid = [], step = layout.scale >= 45 ? 0.5 : layout.scale >= 22 ? 1 : layout.scale >= 10 ? 2 : 5;
    for (let x = step; x < state.room.width - EPS; x += step) grid.push('M' + pstr(worldToScreen(layout, { x, y: 0 })) + 'v' + n(r.height));
    for (let y = step; y < state.room.depth - EPS; y += step) grid.push('M' + pstr(worldToScreen(layout, { x: 0, y })) + 'h' + n(r.width));
    const scale = screenScale(ctx), minimum = Math.ceil(44 / scale * 1000) / 1000;
    const occupied = ctx.captionBounds.slice();
    for (const item of Object.values(layout.items)) {
      occupied.push(item.type==='lamp' ? rectAt(item.x,item.y,34*item.symbolScale,34*item.symbolScale) : item.bounds);
    }
    for (const pin of Object.values(layout.ports)) {
      const radius=8*layout.items[pin.ownerKey].symbolScale;
      occupied.push(rectAt(pin.x,pin.y,2*radius,2*radius));
    }
    // Choose a position along the real edge first. When the adjacent strip is
    // full, use its nearest free side and keep a witness line back to that wall.
    const view=ctx.handleViewport, fitView=view && view.width>=r.width && view.height>=r.height;
    const gutter=.6*layout.scale;
    const bounds=fitView ? view : {x:r.x-gutter,y:r.y-gutter,width:r.width+2*gutter,height:r.height+2*gutter};
    function placeBadge(a,b,anchor,width,height,outer=false) {
      const length=dist(a,b)||1, dx=(b.x-a.x)/length,dy=(b.y-a.y)/length;
      const pad=2/scale, left=bounds.x+width/2+pad, right=bounds.x+bounds.width-width/2-pad;
      const top=bounds.y+height/2+pad, bottom=bounds.y+bounds.height-height/2-pad;
      const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
      let best,bestOverlap=Infinity,bestDistance=Infinity;
      const offsets=outer ? [0] : [0,10,-10,18,-18,30,-30,44,-44];
      for(const offset of offsets) for(const f of [0,-.125,.125,-.25,.25,-.375,.375,-.45,.45]){
        const x=clamp(anchor.x+f*length*dx-offset*dy/scale,left,right);
        const y=clamp(anchor.y+f*length*dy+offset*dx/scale,top,bottom);
        const badge=rectAt(x,y,width,height);
        let overlap=0;
        for(const q of occupied){
          const w=Math.min(badge.x+width,q.x+q.width+pad)-Math.max(badge.x,q.x-pad);
          const h=Math.min(badge.y+height,q.y+q.height+pad)-Math.max(badge.y,q.y-pad);
          if(w>0&&h>0)overlap+=w*h;
        }
        const distance=Math.hypot(x-anchor.x,y-anchor.y)+Math.abs(offset)/scale;
        if(overlap<bestOverlap || (overlap===bestOverlap && distance<bestDistance)){
          best={x,y,badge};bestOverlap=overlap;bestDistance=distance;
        }
        if(!overlap&&!distance)break;
      }
      // A short wall at an inside corner can miss every sampled offset. Find
      // the nearest free rectangle in the viewport and keep its wall leader.
      if(!outer && bestOverlap>0 && left<=right && top<=bottom){
        const blocked=occupied.map(q=>({
          left:q.x-width/2-pad, right:q.x+q.width+width/2+pad,
          top:q.y-height/2-pad, bottom:q.y+q.height+height/2+pad
        })).sort((p,q)=>p.top-q.top);
        const columns=new Set([clamp(anchor.x,left,right),left,right]);
        for(const q of blocked){
          if(q.left>left && q.left<right)columns.add(q.left);
          if(q.right>left && q.right<right)columns.add(q.right);
        }
        let nearest=Infinity;
        for(const x of columns){
          if(Math.abs(x-anchor.x)>=nearest)continue;
          let freeFrom=top;
          const consider=end=>{
            if(end<freeFrom)return;
            const y=clamp(anchor.y,freeFrom,end),distance=Math.hypot(x-anchor.x,y-anchor.y);
            if(distance<nearest){nearest=distance;best={x,y,badge:rectAt(x,y,width,height)};}
          };
          for(const q of blocked){
            if(x<=q.left || x>=q.right || q.bottom<=freeFrom)continue;
            if(q.top>=bottom)break;
            consider(q.top);
            freeFrom=Math.max(freeFrom,q.bottom);
            if(freeFrom>bottom)break;
          }
          consider(bottom);
        }
      }
      occupied.push(best.badge);
      return best;
    }
    function dimension(axis) {
      const horizontal = axis === 'width', value = n(state.room[axis]), label = (state.room.outline ? '外框 ' : '') + value + ' m';
      const length = Math.max(minimum, (label.length * 7 + 12) / scale);
      const width = horizontal ? length : minimum, height = horizontal ? minimum : length;
      const x = Math.max(width / 2, Math.min(layout.width - width / 2, horizontal ? r.x + r.width / 2 : r.x - 12));
      const y = Math.max(height / 2, Math.min(layout.height - height / 2, horizontal ? r.y - 20 : r.y + r.height / 2));
      const visualWidth=length-2/scale,visualHeight=24/scale;
      const visual=el('rect',{...rectAt(0,0,visualWidth,visualHeight),rx:5/scale,
        fill:'#f2fafb',stroke:ACCENT,'stroke-width':.9/scale})+
        text(0,4/scale,label,{'font-size':12/scale,'font-weight':600,fill:ACCENT});
      const labelY=horizontal && layout.scaledSymbols ? Math.min(y,r.y-15/scale) : y;
      const a={x:r.x,y:r.y}, b=horizontal ? {x:r.x+r.width,y:r.y} : {x:r.x,y:r.y+r.height};
      const p=placeBadge(a,b,{x,y:labelY},horizontal?visualWidth:visualHeight,horizontal?visualHeight:visualWidth,true);
      return el('g',{'data-room-dimension':ctx.goalPlan?undefined:axis,role:ctx.goalPlan?'img':'button',
        tabindex:ctx.goalPlan?undefined:0,cursor:ctx.goalPlan?undefined:'pointer','pointer-events':ctx.goalPlan?'none':undefined,
        'aria-label':'修改房間'+(horizontal?'寬度':'深度')+'，現在'+value+'公尺'},
        el('rect',{...rectAt(x,y,width,height),fill:'#fff','fill-opacity':0,'pointer-events':'all','data-dimension-hit':axis})+
        el('g',{transform:'translate('+n(p.x)+' '+n(p.y)+')'+(horizontal?'':' rotate(-90)'),
          'pointer-events':ctx.goalPlan?'none':'all'},visual));
    }
    const vertices = Geometry.vertices(state.room), points = vertices.map(point => worldToScreen(layout, point));
    const path = pathOf(points) + 'Z', clipId = 'ceiling-room-clip-' + Math.round(layout.width) + '-' + Math.round(layout.height);
    const boundary = el('path', { d: path, fill: '#fff', stroke: '#8297a7', 'stroke-width': 1.8, 'data-room': 'true' });
    const clippedGrid = el('defs', {}, el('clipPath', { id: clipId }, el('path', { d: path }))) +
      el('g', { 'clip-path': 'url(#' + clipId + ')' }, line(grid.join(''), '#d6e1e8', 0.7));
    const obstacles = (state.room.obstacles || []).map(obstacle => {
      const corners = Geometry.obstaclePolygon(obstacle).map(point => worldToScreen(layout, point));
      const center = worldToScreen(layout, { x: obstacle.x + obstacle.width / 2, y: obstacle.y + obstacle.depth / 2 });
      return el('g', { 'data-geometry-obstacle': obstacle.id, role: ctx.goalPlan ? 'img' : 'button', tabindex: ctx.goalPlan ? undefined : 0,
        'aria-label': obstacle.name + '，避開區域，點選編輯', cursor: 'pointer', 'pointer-events': ctx.goalPlan ? 'none' : undefined },
        title(obstacle.name + ' · 避開區域') + el('path', { d: pathOf(corners) + 'Z', fill: '#fff1d9', stroke: '#b87525', 'stroke-width': 1.4, 'stroke-dasharray': '5 3' }) +
        text(center.x, center.y + 4 / scale, short(obstacle.name, 8), { 'font-size': 11 / scale, fill: '#8a541b', stroke: '#fff1d9', 'stroke-width': 3 / scale, 'paint-order': 'stroke' }));
    }).join('');
    const dimensions=dimension('width')+dimension('depth');
    const wallHitPaths=[];
    const wallLabels = state.room.outline && !ctx.goalPlan ? points.map((point,index)=>{
      const next=points[(index+1)%points.length], length=dist(vertices[index],vertices[(index+1)%vertices.length]);
      const label=n(length)+' m',anchor={x:(point.x+next.x)/2,y:(point.y+next.y)/2};
      const hitPath=el('path',{d:pathOf([point,next]),stroke:'transparent','stroke-width':18/scale,
        'pointer-events':'stroke',fill:'none',cursor:'pointer','data-geometry-wall-hit':index,'aria-hidden':'true'});
      let content='';
      if(points.length<=12){
        // Paint all the broad wall targets first. A dimension at a corner
        // must receive the touch before the neighbouring wall or axis target.
        wallHitPaths.push(hitPath);
        const w=Math.max(36,labelWidth(label)*12+14)/scale,h=24/scale;
        const p=placeBadge(point,next,anchor,w,h);
        const dx=next.x-point.x,dy=next.y-point.y;
        const t=Math.max(0,Math.min(1,((p.x-point.x)*dx+(p.y-point.y)*dy)/(dx*dx+dy*dy||1)));
        const witness={x:point.x+t*dx,y:point.y+t*dy};
        if(Math.abs(witness.x-p.x)>w/2+1/scale || Math.abs(witness.y-p.y)>h/2+1/scale){
          content+=line(pathOf([witness,p]),'#8da6ba',1/scale,{'pointer-events':'none','stroke-dasharray':(2/scale)+' '+(2/scale)});
        }
        content+=el('rect',{...p.badge,rx:5/scale,fill:'#f2fafb',stroke:'#a8cbd2','stroke-width':.8/scale})+
          text(p.x,p.y+4/scale,label,{'font-size':12/scale,fill:ACCENT});
      } else content=hitPath;
      return el('g',{'data-geometry-wall':index,role:'button',tabindex:0,cursor:'pointer',
        'aria-label':'編輯第 '+(index+1)+' 面牆，長 '+n(length)+' 公尺'},content);
    }).join('') : '';
    return el('g',{class:'room-plane'},boundary+clippedGrid+obstacles+wallHitPaths.join('')+dimensions+wallLabels);
  }
  function neutralMarkers(ctx, routes, captions=null) {
    const markers = new Map(), scale = Math.max(1, 1/screenScale(ctx)), radius = 11*scale;
    const blocked = Object.values(ctx.layout.items).map(item => {
      const b=inflate(item.bounds,radius);
      if(item.type==='lamp') b.height+=32*scale;
      return b;
    });
    if(captions){
      blocked.length=0;
      for(const item of Object.values(ctx.layout.items))blocked.push(inflate(item.type==='lamp'?rectAt(item.x,item.y,28*item.symbolScale,28*item.symbolScale):item.bounds,radius));
      for(const port of Object.values(ctx.layout.ports)){
        const owner=ctx.layout.items[port.ownerKey],diameter=(owner.type==='lamp'?11:16)*owner.symbolScale;
        blocked.push(inflate(rectAt(port.x,port.y,diameter,diameter),radius));
      }
      blocked.push(...captions.map(b=>inflate(b,radius)));
    }
    const spans=[];
    for(const route of routes) {
      if(ctx.wireColors[route.id]?.kind!=='neutral') continue;
      route.points.slice(1).forEach((b,index)=>{
        const a=route.points[index];
        spans.push({route,a,b,length:dist(a,b)});
      });
    }
    spans.sort((a,b)=>b.length-a.length);
    for(const {route,a,b,length} of spans) {
      if(markers.has(route.id)||length<(captions?2:3)*radius) continue;
      for(const fraction of (captions?Array.from({length:Math.max(1,Math.ceil(length/scale))},(_,i)=>.5+((i%2?1:-1)*Math.ceil(i/2)*scale/length)):[.5,.3,.7])){
        const p={x:a.x+(b.x-a.x)*fraction,y:a.y+(b.y-a.y)*fraction};
        if(blocked.some(bounds=>inside(p,bounds))||[...markers.values()].some(other=>dist(p,other)<radius*8)) continue;
        if(route.crossings.some(cross=>dist(p,cross)<radius+cross.radius)) continue;
        markers.set(route.id,p);break;
      }
    }
    if(captions && !markers.size && spans.length){
      // A compact shared neutral can run between two fixture trims with
      // less than one badge diameter to spare. Use a short annotation leader
      // to its actual neutral segment and keep the terminals accessible.
      const keepOut=captions.concat(Object.values(ctx.layout.items).map(item=>item.type==='lamp'?rectAt(item.x,item.y,28*item.symbolScale,28*item.symbolScale):item.bounds));
      for(const p of Object.values(ctx.layout.ports)){
        const o=ctx.layout.items[p.ownerKey],d=(o.type==='lamp'?11:16)*o.symbolScale;
        keepOut.push(rectAt(p.x,p.y,d,d));
      }
      const wireSpans=routes.flatMap(route=>route.points.slice(1).map((b,i)=>{
        const a=route.points[i];return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y),route:route.id};
      }));
      const gap=(p,b)=>Math.hypot(Math.max(0,b.x-p.x,p.x-b.x-b.width),Math.max(0,b.y-p.y,p.y-b.y-b.height));
      const room=ctx.layout.roomRect;
      find:for(const offset of [14,18,22,27,33])for(const {route,a,b,length} of spans){
        const dx=(b.x-a.x)/length,dy=(b.y-a.y)/length;
        for(let along=length/2%scale;along<length;along+=2*scale){
          const anchor={x:a.x+dx*along,y:a.y+dy*along};
          if(keepOut.some(box=>gap(anchor,box)<1.2*scale))continue;
          for(const sign of [-1,1]){
            const p={x:anchor.x-sign*dy*offset*scale,y:anchor.y+sign*dx*offset*scale};
            if(p.x-radius<room.x||p.x+radius>room.x+room.width||p.y-radius<room.y||p.y+radius>room.y+room.height)continue;
            if(keepOut.some(box=>gap(p,box)<radius+scale)||wireSpans.some(box=>gap(p,box)<radius+1.4*scale))continue;
            const middle={x:(anchor.x+p.x)/2,y:(anchor.y+p.y)/2};
            if(keepOut.some(box=>gap(middle,box)<1.4*scale))continue;
            if(route.crossings.some(c=>dist(anchor,c)<c.radius+scale))continue;
            markers.set(route.id,{...p,anchor});break find;
          }
        }
      }
    }
    return markers;
  }
  function renderWires(ctx, routes) {
    const markers = ctx.neutralMarkers;
    const focus = traceFocus(ctx), underlays = [], cores = [], bridges = [], hits = [];
    const goalChanges = ctx.goalPlan && ctx.goalPlan.mode === 'preview' ? ctx.goalPlan.changes || {} : {};
    const added = new Set((goalChanges.added || []).map(wire => typeof wire === 'string' ? wire : wire.id));
    const changed = new Set((goalChanges.changed || []).map(wire => typeof wire === 'string' ? wire : wire.id));
    const highlighted = route => focus.fault ? focus.wires.has(route.id) : focus.nodes.has(route.nodeId);
    const ordered = routes.slice().sort((a, b) => Number(highlighted(a)) - Number(highlighted(b)) || Number(ctx.selectedWire === a.id) - Number(ctx.selectedWire === b.id));
    ordered.forEach(route => {
      const selected = ctx.selectedWire === route.id, sameNet = highlighted(route), potential = POTENTIALS[route.potential] || POTENTIALS.unknown;
      const kind = ctx.wireColors[route.id]?.kind, neutral = kind === 'neutral';
      const color = kind === 'com' ? '#64748B' : wireColor(route, ctx.result, ctx.wireColors), white = color === COLORS.white;
      const neutralOptions = {color:ctx.nColor, outlineWidth:[route.from,route.to].some(id=>id.startsWith('lamp:'))?6:6.5, coreWidth:1.6};
      const name = ctx.result.ports[route.from].label + ' → ' + ctx.result.ports[route.to].label;
      const dimmed = focus.active && !sameNet ? 0.32 : undefined;
      const outlineWidth = white ? sameNet ? 5.2 : 4.5 : selected || sameNet ? 4 : 3;
      const coreWidth = white ? sameNet ? 3.4 : 2.7 : selected || sameNet ? 3 : 2.4;
      let content = title(name + '；平面估長 ' + route.lengthM.toFixed(2) + ' m；' + potential.label);
      if (added.has(route.id) || changed.has(route.id)) underlays.push(line(route.path, '#7954ab', 10, {
        'stroke-dasharray': '7 5', 'data-goal-wire-change': added.has(route.id) ? 'added' : 'changed', 'data-goal-wire': route.id
      }));
      underlays.push(line(route.path, '#fff', 7, { opacity: dimmed }));
      if (sameNet) underlays.push(line(route.path, focus.fault ? '#b63737' : '#40515a', 10,
        { class: 'same-node-highlight', opacity: focus.fault ? 0.8 : 0.24, 'data-trace-wire': route.id }));
      if (ctx.showPotential !== false && route.potential === 'live') underlays.push(line(route.path, potential.halo, 6, { class: 'wire-potential', 'data-potential': route.potential, opacity: dimmed }));
      if (ctx.showPotential !== false && ['possible-live', 'backfeed', 'fault'].includes(route.potential)) underlays.push(line(route.path, potential.stroke, 6, { class: 'wire-potential', 'stroke-dasharray': potential.dash, opacity: dimmed ? 0.55 * dimmed : 0.55, 'data-potential': route.potential }));
      const recent = ctx.wireReceipt?.id === route.id;
      if (selected || recent) underlays.push(line(route.path, ACCENT, 6.5, { class: 'selected-wire-halo', 'data-selected-wire': selected ? route.id : undefined, 'data-recent-wire': recent ? route.id : undefined, 'pointer-events': 'none' }));
      const jacket = { opacity: .42, 'pointer-events': 'none', transform: 'translate(0,-.45)' };
      if (neutral) {
        content += NeutralWire.svg(route.path,{...neutralOptions,outlineAttrs:{'data-wire-core':route.id}});
      } else {
        content += line(route.path, white ? '#81988d' : color, outlineWidth, { class: 'wire-outline' });
        content += line(route.path, color, coreWidth, { 'data-wire-core': route.id });
        if(kind!=='com' && kind!=='white-output') content += line(route.path, '#d3e0e9', .7, { ...jacket, 'data-wire-jacket': route.id });
      }
      if (!ctx.goalPlan) hits.push(line(route.path, '#000', 12, { 'stroke-opacity': 0, 'pointer-events': 'stroke', 'data-wire': route.id, class: 'wire-hit', role: 'button', tabindex: 0, 'aria-label': name + '，平面估長 ' + route.lengthM.toFixed(2) + ' 公尺，點選查看路徑', 'aria-pressed': selected ? 'true' : 'false' }));
      route.crossings.forEach(crossing => {
        content += el('desc', { 'data-crossing': route.id + ':' + crossing.other, 'data-connected': 'false' }, '跨線橋，交叉處不相接');
        let bridge = line(crossing.path, '#fff', 7);
        if (ctx.showPotential !== false && route.potential === 'live') bridge += line(crossing.path, potential.halo, 6);
        if(neutral) bridge += NeutralWire.svg(crossing.path,neutralOptions);
        else {
          bridge += line(crossing.path, white ? '#81988d' : color, outlineWidth) + line(crossing.path, color, coreWidth);
          if(kind!=='com' && kind!=='white-output') bridge += line(crossing.path, '#d3e0e9', .7, jacket);
        }
        bridges.push(el('g', { class: 'crossing-bridge', 'pointer-events': 'none', opacity: dimmed }, bridge));
      });
      cores.push(el('g', { 'data-wire-group': route.id, 'data-node': route.nodeId, 'data-wire-kind':kind,
        class: sameNet ? 'wire net-focus' + (focus.fault ? ' fault-focus' : '') : 'wire', opacity: dimmed }, content));
    });
    // Paint physical cores together: a neighbouring cable's white clearance
    // must never erase another conductor on a narrow, parallel escape lane.
    // Labels must remain legible where multiple conductors share a surveyed route.
    const markerScale=Math.max(1,1/screenScale(ctx));
    const labels=ordered.filter(route=>markers.has(route.id)).map(route=>{
      const p=markers.get(route.id);
      const leader=p.anchor?line('M'+pstr(p.anchor)+'L'+pstr(p),'#8da6ba',1.1*markerScale,{'stroke-dasharray':2*markerScale+' '+2*markerScale,'pointer-events':'none'}):'';
      return leader+NeutralWire.badge(p.x,p.y,{color:ctx.nColor,scale:markerScale,attrs:{'data-neutral-label-for':route.id,
        opacity:focus.active&&!highlighted(route)?0.32:undefined}});
    }).join('');
    return el('g', { class: 'plan-wires', opacity: ctx.goalPlan?.mode === 'targets' ? 0.22 : undefined, 'pointer-events': ctx.goalPlan ? 'none' : undefined }, el('g', { class: 'wire-underlays' }, underlays.join('')) + el('g', { class: 'wire-cores' }, cores.join('')) + el('g', { class: 'wire-bridges' }, bridges.join('')) + el('g',{class:'wire-labels','pointer-events':'none'},labels) + el('g', { class: 'wire-hit-targets' }, hits.join('')));
  }
  function itemAttributes(key, ctx, movable, label) {
    if (ctx.goalPlan) return { 'data-item': key, role: 'img', 'aria-label': label, 'pointer-events': 'none' };
    return { 'data-item': key, 'data-move': movable ? key : undefined, role: 'button', tabindex: 0, 'aria-label': label + (movable ? '，可拖曳移動' : key === 'box:box' ? '，位置固定，點選設定' : '，模板燈位，點選查看'), 'aria-pressed': ctx.selectedItem === key ? 'true' : 'false' };
  }
  function screenScale(ctx) {
    const supplied = Number(ctx.screenScale);
    return Number.isFinite(supplied) && supplied > 0 ? supplied : ctx.layout.screenScale || 1;
  }
  function readableLabelScale(ctx) {
    const scale = ctx.layout.symbolScale || 1;
    if (ctx.layout.scaledSymbols) return Math.max(scale * 1.5, 1.002 / screenScale(ctx));
    // Compensate for a modest fit reduction, while keeping dense whole-room
    // views bounded. Zoom enlarges the drawing instead of growing its labels.
    return Math.min(scale * 1.3, Math.max(scale, 1 / screenScale(ctx)));
  }
  function componentTargets(ctx) {
    const minimum = Math.ceil(44 / screenScale(ctx) * 1000) / 1000, items = Object.values(ctx.layout.items), candidates = {}, tight = {};
    const interactive = ctx.goalPlan ? items.filter(item => item.type === 'lamp') : items;
    items.forEach(item => {
      candidates[item.key] = rectAt(item.x, item.y, Math.max(item.bounds.width + 8, minimum), Math.max(item.bounds.height + 8, minimum));
      tight[item.key] = rectAt(item.x, item.y, Math.max(item.bounds.width, minimum), Math.max(item.bounds.height, minimum));
    });
    const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const result = {};
    items.forEach(item => {
      if (ctx.goalPlan && item.type !== 'lamp') { result[item.key] = item.bounds; return; }
      const wanted = candidates[item.key];
      const crowded = interactive.some(other => other.key !== item.key && intersects(wanted, candidates[other.key]));
      // Do not put oversized transparent rectangles over neighbouring objects.
      // In a dense field the toolbar's component list remains the large entry.
      result[item.key] = !crowded ? wanted : interactive.some(other => other.key !== item.key && intersects(tight[item.key], tight[other.key])) ? item.bounds : tight[item.key];
    });
    return result;
  }
  function portTargets(ctx) {
    const scale = screenScale(ctx), radius = Math.ceil(22 / scale * 1000) / 1000, clearance = 2 / scale;
    const ports = Object.values(ctx.layout.ports), denseOwners = new Set(), targets = {}, componentHits = componentTargets(ctx);
    function meetsRect(p, rect) {
      const x = Math.max(rect.x, Math.min(rect.x + rect.width, p.x));
      const y = Math.max(rect.y, Math.min(rect.y + rect.height, p.y));
      return Math.hypot(p.x - x, p.y - y) < radius + clearance;
    }
    for (const port of ports) {
      const nearPort = ports.some(other => other.id !== port.id && dist(port, other) < 2 * radius + clearance);
      const nearComponent = Object.values(ctx.layout.items).some(item => item.key !== port.ownerKey && meetsRect(port, componentHits[item.key]));
      const clipped = port.x < radius || port.y < radius || port.x + radius > ctx.layout.width || port.y + radius > ctx.layout.height;
      if (nearPort || nearComponent || clipped) denseOwners.add(port.ownerKey);
    }
    const items = Object.values(ctx.layout.items), dotRadius = 8 * (ctx.layout.symbolScale || 1);
    for (const port of ports) {
      const direct = !denseOwners.has(port.ownerKey);
      let hitRadius = radius;
      if (!direct) {
        // Use the space around this dot while leaving the centre of each device available for selection.
        for (const other of ports) if (other !== port) hitRadius = Math.min(hitRadius, (dist(port, other) - clearance) / 2);
        for (const item of items) hitRadius = Math.min(hitRadius, dist(port, item) - 9 / scale);
        hitRadius = Math.max(dotRadius, hitRadius);
      }
      targets[port.id] = { direct, radius: hitRadius, screenDiameter: direct ? 44 : hitRadius * 2 * scale, ownerKey: port.ownerKey };
    }
    return targets;
  }
  function renderGoalLamp(ctx, lamp, item, electrical, hitRect) {
    const goal = ctx.goalPlan, targetMode = goal.mode === 'targets', s = ctx.layout.symbolScale || 1, labelScale = readableLabelScale(ctx);
    const row = (goal.rows || []).find(value => value.id === lamp.id);
    const targetOn = goal.targets?.[lamp.id]?.[goal.stageIndex] === true;
    const isOn = targetMode ? targetOn : electrical.isOn === true;
    const unknown = !targetMode && electrical.isOn === null;
    const actualStatus = STATUS[electrical.status] || '未判定';
    const status = targetMode ? '目標' + (targetOn ? '亮' : '滅') : '預覽' + actualStatus;
    const sourceNames = { blue: '藍', yellow: '黃', white: '白', switchedLive: 'L′', live: 'L' };
    const blocked = row?.possible === false;
    const proposal = blocked ? '無法達成' : row?.changed ? (row.source === null ? '斷供電' : '接' + (sourceNames[row.source] || row.label || '待確認')) : '';
    const reason = row?.reason || '';
    const label = LampNumbers.label(lamp) + '，第 ' + (goal.stageIndex + 1) + ' 段' + status +
      (proposal ? '，' + proposal : '') + (reason ? '；' + reason : '') +
      (targetMode ? '；目前接線：' + actualStatus + '。點選切換亮燈目標，尚未改接。' : '；尚未套用。' + (electrical.reason || '') + '點選查看接法與未達成原因。');
    const smallHit = hitRect.width * screenScale(ctx) < 43.999 || hitRect.height * screenScale(ctx) < 43.999;
    let content = title(label) + el('rect', { ...hitRect, rx: 6, fill: '#fff', 'fill-opacity': 0,
      'data-component-hit': item.key, 'data-goal-hit-small': smallHit ? lamp.id : undefined,
      'pointer-events': 'all' });
    if (blocked || row?.changed) content += el('rect', { ...inflate(item.bounds, 5), rx: 8, fill: 'none',
      stroke: blocked ? '#b63737' : '#7954ab', 'stroke-width': 1.7, 'stroke-dasharray': blocked ? '3 3' : '6 4',
      'data-goal-lamp-change': lamp.id, 'pointer-events': 'none' });
    if (!targetMode && goal.focusedLamp === lamp.id) content += el('rect', { ...inflate(item.bounds, 8), rx: 9, fill: 'none',
      stroke: '#6542a0', 'stroke-width': 2.2, 'data-goal-lamp-selected': lamp.id, 'pointer-events': 'none' });
    content += line('M' + n(item.x - 27 * s) + ',' + n(item.y) + 'H' + n(item.x + 27 * s), '#91a3b0', 1.8);
    if (isOn) content += circle(item.x, item.y, 20 * s, { 'data-lamp-light': targetMode ? undefined : 'halo', fill: targetMode ? '#e4d5fa' : '#ffecac', opacity: 0.75, 'pointer-events': 'none' });
    const stroke = targetMode ? '#7954ab' : isOn ? '#bf830e' : unknown ? '#8e6a9e' : '#587186';
    content += fixture(item.x, item.y, s, targetMode ? (isOn ? 'goal-on' : 'goal-off') : isOn ? 'on' : unknown ? 'unknown' : 'off', { 'data-goal-lamp-state': status, 'pointer-events': 'none' });
    const nameY = item.y + Math.max(29 * s, 17 * s + 12 * labelScale);
    const caption = blocked ? proposal : (targetMode ? status : actualStatus) + (proposal ? ' · ' + proposal : '');
    const nameLines = lampNameLines(lamp, ctx.layout);
    const captionY = lampCaptionY(nameY,nameLines.length,labelScale);
    if (ctx.layout.scaledSymbols) content += lampLabelTarget(item,nameLines,12*labelScale,captionY);
    content += drawLampName(item,nameY,nameLines,12*labelScale,lamp,ctx.layout.scaledSymbols);
    content += text(item.x, captionY, caption, { 'font-size': 11 * labelScale, 'font-weight': 650,
      fill: blocked ? '#a23030' : targetMode ? '#7954ab' : stroke, stroke: '#fff', 'stroke-width': 3, 'paint-order': 'stroke',
      'data-goal-proposal': proposal ? lamp.id : undefined, 'data-lamp-status': lamp.id });
    return el('g', { 'data-item': item.key, 'data-goal-lamp': targetMode ? lamp.id : undefined,
      'data-goal-preview-lamp': targetMode ? undefined : lamp.id, role: 'button',
      tabindex: 0, 'aria-label': label, 'aria-pressed': String(targetMode ? targetOn : goal.focusedLamp === lamp.id),
      cursor: 'pointer' }, content);
  }
  // Group the fixture name and the electrical description in the same clear
  // patch of ceiling. Their individual centres must both identify this lamp.
  const measuredRows=new Map();
  function printedLine(value,font,weight,unit){
    const size=font/unit,key=[value,size.toFixed(2),weight].join('|');
    if(!measuredRows.has(key)){
      let m;
      if(typeof document!=='undefined' && document.body){
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),t=document.createElementNS(ns,'text');
        svg.style.cssText='position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none';
        t.setAttribute('text-anchor','middle');t.setAttribute('font-family','-apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif');
        t.setAttribute('font-weight',weight);t.setAttribute('font-size',size);t.setAttribute('word-spacing','-.22em');t.textContent=value;
        svg.append(t);document.body.append(svg);
        try{const b=t.getBBox();m={x:b.x,y:b.y,w:b.width,h:b.height};}finally{svg.remove();}
      }else{
        const em=Array.from(value).reduce((s,c)=>s+(/[^\x00-\xff]/.test(c)?1:/\s/.test(c)?.12:c==='·'?.33:/\d/.test(c)?.62:.70),0);
        m={x:-em*size/2,y:-1.16*size,w:em*size,h:1.43*size};
      }
      if(measuredRows.size>512)measuredRows.clear();
      measuredRows.set(key,m);
    }
    const m=measuredRows.get(key);
    return {x:m.x*unit,y:m.y*unit,width:m.w*unit,height:m.h*unit};
  }
  function fitSeparateRows(item,formats,scene,compactPrint=true){
    const {unit,room,lamps,equipment}=scene, others=lamps.filter(l=>l!==item);
    const pitch=Math.min(...others.map(l=>dist(l,item))),forms=formats.flat(),kind=new Map();
    // Only the smallest complete print is a fallback to the ordinary local card.
    for(const shape of forms)for(const {row:r} of shape.cells){
      if(compactPrint===true && r.f>12.2*unit)continue;
      if(typeof compactPrint==='number' && (r.role==='name'?r.f!==compactPrint:r.f>12.2*unit))continue;
      const key=r.role+'|'+r.texts.join('|');
      if(!kind.has(key))kind.set(key,r);
    }
    const zones=scene.blocks.filter(b=>!b.floatingNeutral && Math.hypot(Math.max(b.x-item.x,item.x-b.x-b.width,0),Math.max(b.y-item.y,item.y-b.y-b.height,0))<114*unit);
    const cables=scene.wires.filter(b=>Math.hypot(Math.max(b.x-item.x,item.x-b.x-b.width,0),Math.max(b.y-item.y,item.y-b.y-b.height,0))<114*unit);
    const touch=(a,b,g=0)=>a.x<b.x+b.width+g && a.x+a.width>b.x-g && a.y<b.y+b.height+g && a.y+a.height>b.y-g;
    function sites(r){
      const lines=r.texts.map(t=>printedLine(t,r.f,r.role==='name'?700:650,unit));
      const textWidth=Math.max(...lines.map(b=>b.width)),width=textWidth+.64*unit;
      const top=Math.min(0,...lines.map((b,i)=>r.baseline+b.y+i*r.leading));
      const bottom=Math.max(r.height,...lines.map((b,i)=>r.baseline+b.y+b.height+i*r.leading));
      const reach=Math.min(111*unit,.55*pitch+Math.min(30.8*unit,textWidth*.50));
      const sites=[];
      const x0=Math.max(item.x-reach-width/2,room.x+.6*unit),x1=Math.min(item.x+reach-width/2,room.x+room.width-width-.6*unit);
      const y0=Math.max(item.y-reach-r.height/2,room.y-top+.55*unit),y1=Math.min(item.y+reach-r.height/2,room.y+room.height-bottom-.55*unit);
      for(let y=y0;y<=y1;y+=.75*unit)for(let x=x0;x<=x1;x+=.75*unit){
        const box={x,y:y+top,width,height:bottom-top};
        if(zones.some(b=>touch(box,b,.35*unit))||cables.some(b=>touch(box,b,.26*unit)))continue;
        const printed=lines.map((b,i)=>({x:x+width/2+b.x,y:y+r.baseline-.91*r.f+i*r.leading,width:b.width,height:.95*r.f}));
        const anchors=printed.map(b=>({x:b.x+b.width/2,y:b.y+b.height/2,inkWidth:b.width}));
        let score=0,valid=true;
        for(const c of anchors){
          const own=dist(item,c),limit=Math.min(111*unit,.55*pitch+Math.min(30.8*unit,c.inkWidth*.50));
          if(own>limit+.15*unit || others.some(l=>dist(c,l)-own<Math.min(12*unit,.15*pitch))) {valid=false;break;}
          for(const b of equipment)if(segmentInRectangle(item,c,b)){valid=false;break;}
          if(!valid)break;
          score+=own*own/anchors.length;
        }
        if(valid)sites.push({x,y,box,printed,anchors,score,row:{...r,width}});
      }
      return sites.sort((a,b)=>a.score-b.score);
    }
    function segmentInRectangle(a,b,r){
      let lo=0,hi=1;
      for(const axis of ['x','y']){
        const d=b[axis]-a[axis],start=r[axis],end=start+(axis==='x'?r.width:r.height);
        if(Math.abs(d)<EPS){if(a[axis]<start||a[axis]>end)return false;continue;}
        const p=(start-a[axis])/d,q=(end-a[axis])/d;
        lo=Math.max(lo,Math.min(p,q));hi=Math.min(hi,Math.max(p,q));
      }
      return lo<hi && hi>0 && lo<1;
    }
    function card(entries,cost){
      const x=Math.min(...entries.map(r=>r.x)),y=Math.min(...entries.map(r=>r.y));
      const cells=entries.map(r=>({x:r.x-x,y:r.y-y,row:r.row}));
      const anchors=entries.flatMap(r=>r.anchors.map(a=>({...a,x:a.x-x,y:a.y-y})));
      const w=Math.max(...cells.map(c=>c.x+c.row.width)),h=Math.max(...cells.map(c=>c.y+c.row.height));
      return {x,y,width:w,height:h,shape:{width:w,height:h,cells,anchors,tight:true},cost,clearWires:true};
    }
    const rows=[...kind.values()],titles=rows.filter(r=>r.role==='name').flatMap(sites).sort((a,b)=>a.score-b.score);
    const notes=rows.filter(r=>r.role==='detail').flatMap(sites).sort((a,b)=>a.score-b.score);
    let best=null;
    for(const a of titles){
      if(best && a.score>=best.cost)break;
      for(const b of notes){
        const score=a.score+b.score;
        if(best && score>=best.cost)break;
        if(touch(a.box,b.box,.4*unit))continue;
        if(a.anchors.some(c=>b.anchors.some(d=>segmentInRectangle(c,d,rectAt(item.x,item.y,12.5*item.symbolScale,12.5*item.symbolScale)))))continue;
        if(!a.printed.some(c=>b.printed.some(d=>{
          const dx=Math.max(0,c.x-d.x-d.width,d.x-c.x-c.width),dy=Math.max(0,c.y-d.y-d.height,d.y-c.y-c.height);
          const spacing=compactPrint===true?9.8*unit:Math.max(10*unit,1.08*Math.min(c.height,d.height));
          return Math.hypot(dx,dy)<=spacing;
        })))continue;
        best=card([a,b],score);
      }
    }
    return best || (!notes.length && titles.length?card([titles[0]],titles[0].score):null);
  }

  function findLampCaption(item, formats, scene) {
    const {blocks,wires,polygon,room,lamps,equipment,unit,zoom}=scene;
    const peers=lamps.filter(l=>l!==item);
    const pitch=Math.min(Infinity,...peers.map(l=>dist(l,item)));
    const advantage=Math.min(15*unit,.185*pitch);
    function sightBlocked(p,b) {
      let enter=0,leave=1;
      for(const [a,d,lo,hi] of [[item.x,p.x-item.x,b.x,b.x+b.width],[item.y,p.y-item.y,b.y,b.y+b.height]]) {
        if(Math.abs(d)<EPS){if(a<lo || a>hi)return false;continue;}
        const t0=(lo-a)/d,t1=(hi-a)/d;
        enter=Math.max(enter,Math.min(t0,t1));leave=Math.min(leave,Math.max(t0,t1));
        if(enter>=leave)return false;
      }
      return leave>Math.max(0,enter)+EPS && enter<1;
    }
    function inRoom(x,y,w,h) {
      if(!polygon)return true;
      const corners=[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
      return corners.every((p,i)=>Geometry.polygonContainsSegment(polygon,p,corners[(i+1)%4]));
    }
    function place(shape,avoidWires) {
      const {width:w,height:h,anchors}=shape;
      const reach=Math.min(110*unit*zoom,.53*pitch+Math.min(30*unit,Math.max(w,h)/2));
      const pad=.9*unit;
      const xlo=Math.max(room.x+pad,item.x-reach-w/2), xhi=Math.min(room.x+room.width-w-pad,item.x+reach-w/2);
      // The SVG text box includes the font's ascent and descent beyond the
      // visible glyphs. Keep that footprint inside the room at the top/bottom.
      const above=Math.max(0,...shape.cells.map(({y,row:r})=>(r.edgeAscent || 1.075)*r.f-r.baseline-y));
      const below=Math.max(0,...shape.cells.map(({y,row:r})=>y+r.baseline+(r.texts.length-1)*r.leading+.29*r.f-h));
      const ylo=Math.max(room.y+pad+above,item.y-reach-h/2), yhi=Math.min(room.y+room.height-h-pad-below,item.y+reach-h/2);
      if(xlo>xhi || ylo>yhi)return null;
      const avoid=[];
      const all=avoidWires?blocks.concat(wires):blocks;
      for(const b of all)for(const cell of shape.cells){
        const clearance=(b.caption?2.9:.9)*unit,r=cell.row;
        const cable=b.conductor;
        const top=cable?Math.min(cell.y,cell.y+r.baseline-1.19*r.f):cell.y;
        const bottom=cable?Math.max(cell.y+r.height,cell.y+r.baseline+(r.texts.length-1)*r.leading+.43*r.f):cell.y+r.height;
        const wing=cable?.13*r.f:0;
        const hit={l:b.x-cell.x-r.width-clearance-wing,r:b.x+b.width-cell.x+clearance+wing,
          t:b.y-bottom-clearance,b:b.y+b.height-top+clearance};
        if(hit.r>xlo && hit.l<xhi && hit.b>ylo && hit.t<yhi)avoid.push(hit);
      }
      avoid.sort((a,b)=>a.l-b.l);
      const ys=new Set([ylo,yhi,Math.max(ylo,Math.min(yhi,item.y-h/2))]);
      for(const b of avoid){if(b.t>=ylo && b.t<=yhi)ys.add(b.t);if(b.b>=ylo && b.b<=yhi)ys.add(b.b);}
      const step=(scene.clear?2:3.5)*unit;
      for(let y=ylo+step;y<yhi;y+=step)ys.add(y);
      const centres=anchors.map(a=>({...a,reach:Math.min(106*unit*zoom,.51*pitch+Math.min(28*unit*zoom,.43*a.inkWidth))}));
      const mx=centres.reduce((n,a)=>n+a.x,0)/centres.length;
      const my=centres.reduce((n,a)=>n+a.y,0)/centres.length;
      const idealX=item.x-mx,idealY=item.y-my;
      const spread=centres.reduce((sum,c)=>sum+(c.x-mx)**2+(c.y-my)**2,0)/centres.length;
      let best=null;
      function trySeat(x,y,costY) {
        const cost=(x-idealX)**2+costY+spread+(y+h/2<item.y?3*unit*unit:0);
        if(best && cost>=best.cost)return false;
        for(const c of centres){
          const point={x:x+c.x,y:y+c.y},own=dist(point,item);
          if(own>c.reach || peers.some(l=>dist(point,l)<own+advantage) || equipment.some(b=>sightBlocked(point,b)))return false;
        }
        if(centres.length>1){
          const a=centres[0],b=centres[centres.length-1];
          const dot=(x+a.x-item.x)*(x+b.x-item.x)+(y+a.y-item.y)*(y+b.y-item.y);
          if(dot<0)return false;
        }
        if(!inRoom(x,y,w,h) || (scene.clear && !scene.clear(x,y,shape)))return false;
        best={x,y,width:w,height:h,shape,cost};
        return true;
      }
      const ordered=[...ys].sort((a,b)=>Math.abs(a-idealY)-Math.abs(b-idealY));
      for(const y of ordered){
        const costY=(y-idealY)**2;
        if(best && costY>=best.cost)break;
        let free=xlo,rightLimit=xhi;
        for(const c of centres){
          const h2=c.reach**2-(y+c.y-item.y)**2;
          if(h2<0){free=Infinity;break;}
          const dx=Math.sqrt(h2);
          free=Math.max(free,item.x-c.x-dx);
          rightLimit=Math.min(rightLimit,item.x-c.x+dx);
        }
        if(free>rightLimit)continue;
        function span(right) {
          if(right<free)return;
          const closest=Math.max(free,Math.min(right,idealX));
          if(best && (closest-idealX)**2+costY>=best.cost || trySeat(closest,y,costY))return;
          trySeat(free,y,costY);
          if(right>free+unit)trySeat(right,y,costY);
          for(let x=free+step;x<right;x+=step)trySeat(x,y,costY);
        }
        for(const b of avoid){
          if(y<=b.t || y>=b.b || b.r<=free)continue;
          if(b.l>rightLimit)break;
          span(Math.min(b.l,rightLimit));free=Math.max(free,b.r);
          if(free>rightLimit)break;
        }
        span(rightLimit);
      }
      return best;
    }
    for(const avoidWires of [true,false]){
      for(const group of formats) {
        let best=null;
        for(const shape of group) {
          const placed=place(shape,avoidWires);
          if(placed && (!best || placed.cost<best.cost))best=placed;
          if(best && group.length>4)break;
        }
        if(best){best.clearWires=avoidWires;return best;}
      }
    }
    return null;
  }

  // A local card has a name and one electrical description. Both retain their
  // original SVG semantics, selection targets and circuit colour.
  function groupedLampCaption(ctx, place, item, lamp, nameLines, status, assignment, pins, compact) {
    const unit=1/screenScale(ctx), nominal=12*readableLabelScale(ctx);

    const note=pins || (assignment && assignment.label && assignment.label!=='未接'
      ? short(String(assignment.label),3)+' '+status : assignment?.label==='未接' && status==='未接齊'?'未接線':status);
    const defaultDetail=pins?10/12:11/12;
    const baseName=nominal,baseDetail=Math.max(defaultDetail*nominal,12.04*unit);
    const minName=12.08*unit,minDetail=12.04*unit;
    const sizes=(compact?[0]:[1,.86,.72,0]).flatMap(f=>{
      const size=[Math.max(minName,baseName*f),Math.max(minDetail,baseDetail*f)];
      return f===1?[[...size,false],[...size,true]]:[[...size,true]];
    });
    const built=[],laneShapes=[];let fallback=null;
    const nearest=Math.min(...Object.values(ctx.layout.items).filter(l=>l.type==='lamp' && l!==item).map(l=>dist(l,item)));
    for(const [font,small,condensed] of sizes){
      if(built.some(v=>Math.abs(v.font-font)<.02 && Math.abs(v.small-small)<.02 && v.condensed===condensed))continue;
      const tight=condensed || font<baseName-.1 || nearest<120*unit;
      function row(texts,f,role) {
        const em=texts.map(t=>labelWidth(t)-(tight?.22:0)*(t.match(/\s/g)||[]).length);
        const leading=f*1.18;
        const width=Math.max(...em)*f+(compact?1.2*unit:Math.max(.30*f,1.8*unit));
        const height=(texts.length-1)*leading+(compact?1.06:tight?1.11:1.4)*f;
        return {texts,f,role,width,height,leading,isBadge:role==='detail' && !!pins,baseline:(tight?.88:.99)*f};
      }
      function form(a,b,beside,offset=0,extra=0) {
        const gap=(tight?1.15*unit:1.8*unit)+extra;
        const cells=beside?[{x:0,y:offset,row:a},{x:a.width+gap,y:0,row:b}]:
          [{x:offset,y:0,row:a},{x:0,y:a.height+gap,row:b}];
        if(beside)cells[0].y+=(b.height-a.height)/2;
        else cells[0].x+=(b.width-a.width)/2;
        const ox=Math.min(0,cells[0].x),oy=Math.min(0,cells[0].y);
        for(const c of cells){c.x-=ox;c.y-=oy;}
        const width=Math.max(...cells.map(c=>c.x+c.row.width)),height=Math.max(...cells.map(c=>c.y+c.row.height));
        const anchors=cells.flatMap(({x,y,row:r})=>r.texts.map((t,i)=>({x:x+r.width/2,
          y:y+r.baseline-.37*r.f+i*r.leading,inkWidth:labelWidth(t)*r.f})));
        return {width,height,cells,anchors,tight};
      }
      const a=row(compact?[String(lamp.number)]:nameLines,font,'name'),b=row([note],small,'detail');
      const one=r=>({width:r.width,height:r.height,cells:[{x:0,y:0,row:r}],anchors:r.texts.map((t,i)=>({x:r.width/2,y:r.baseline-.37*r.f+i*r.leading,inkWidth:labelWidth(t)*r.f})),tight});
      if(compact){built.push({font,small,condensed,options:[one(a)]});break;}
      const options=[form(a,b,false),form(a,b,true)];
      if(pins && pins.includes(' · ')){
        const terminals=row(pins.split(' · ').map((s,i)=>i?' · '+s:s),small,'detail');
        options.push(form(a,terminals,true),form(a,terminals,false));
      }
      const arrangements=[];
      // Fold a standard name at its word break, or shift neighbouring rows
      // along a cable. The two labels can share an L-shaped pocket while the
      // wire remains entirely outside their printed footprints.
      const words=nameLines.length===1 && nameLines[0].match(/^(.*?\s+)(\S+)$/);
      const names=words?[a,row(words.slice(1),font,'name')]:[a];
      const details=pins && pins.includes(' · ')?[b,row(pins.split(' · ').map((s,i)=>i?' · '+s:s),small,'detail')]:[b];
      for(const title of names)for(const description of details){
        const offset=.4*Math.min(title.width,description.width),h=.38*Math.min(title.height,description.height);
        for(const d of [-1,0,1]){
          arrangements.push(form(title,description,false,d*offset,3*unit),form(title,description,true,d*h,3*unit));
        }
      }
      built.push({font,small,condensed,options,arrangements});
      if(!ctx.crowdedElectricalRows && ctx.layout.compact && !ctx.selectedItem && !ctx.selectedPort && !ctx.state.room.outline && font===minName){
        // Around a cable the title can lie on either side of its A/B block.
        // Keep the same anchors, full text and font; stagger adjacent short
        // rows over the unused corner instead of covering a conductor.
        const reversedNote=pins && pins.includes(' · ')?row(pins.split(' · ').map((t,i)=>i?t:t+' · '),small,'detail'):null;
        const ds=reversedNote?[...details,reversedNote]:details;
        for(const title of names)for(const description of ds){
          for(const [first,last] of [[title,description],[description,title]]){
            for(const sign of [0,-.65,.65,-.92,.92]){
              laneShapes.push(form(first,last,false,sign*Math.min(first.width,last.width),.3*unit));
              laneShapes.push(form(first,last,true,sign*Math.min(first.height,last.height),.3*unit));
            }
          }
        }
      }
      if(font===minName && !compact && ctx.layout.compact && ctx.state.room.width/ctx.state.room.depth>2){
        // In a shallow room the strip between the top wall and a downlight
        // can fit two printed lines if their unused vertical padding is removed.
        const trim=r=>({...r,height:r.height-.14*r.f,edgeAscent:1.18});
        built.push({font,small,condensed,options:[form(trim(a),trim(b),false),form(trim(a),trim(b),true)]});
        fallback=one(a);
      }
    }
    // A roomy drawing retains its reference typography when fitted and zoomed.
    // A short mobile rewire surface needs compact type to show every connection.
    const spacious=!ctx.layout.compact && nearest>120*unit && nearest>5*nominal;
    const fullSize=spacious && place.group(item,built.filter(f=>Math.abs(f.font-baseName)<.05).flatMap(f=>[f.options,f.arrangements]),false);
    const seat=fullSize || place.group(item,[...built.flatMap(f=>f.arrangements?[f.options,f.arrangements]:[f.options]),laneShapes],compact) || (fallback && place.group(item,[[fallback]],true));
    if(!seat)return null;
    const ink=seat.shape.cells.map(({x,y,row:r})=>{
      const left=seat.x+x,top=seat.y+y,cx=left+r.width/2,first=top+r.baseline;
      const nameRow=r.role==='name';
      const attrs=nameRow?{'data-lamp-name':lamp.id}:{...(pins?{'data-lamp-pins':lamp.id,'data-lamp-assignment':lamp.id}:{'data-lamp-status':lamp.id})};
      const background=nameRow?{'data-name-backing':lamp.id}:{'data-feed-badge':lamp.id};
      const showBacking=nameRow || !!pins;
      const target=el('rect',{x:left,y:top,width:r.width,height:r.height,'data-lamp-label-hit':lamp.id,
        rx:2*unit,fill:nameRow?'#111e2b':showBacking?'#102033':'transparent',
        stroke:!nameRow && pins?assignment?.color || MUTED:undefined,'stroke-width':unit,...(showBacking?background:{})});
      return target+el('text',{x:cx,y:first,'text-anchor':'middle','font-size':r.f,'font-weight':nameRow?700:650,
        'word-spacing':seat.shape.tight?'-.22em':undefined,'pointer-events':'bounding-box',fill:nameRow?INK:MUTED,...attrs},
        r.texts.length===1?escape(r.texts[0]):r.texts.map((t,i)=>el('tspan',{x:cx,y:first+i*r.leading},escape(t))).join(''));
    }).join('');
    return el('g',{'data-fixture-caption':lamp.id},ink);
  }
  function captionPlacement(ctx,routes) {
    const {layout}=ctx, px=1/screenScale(ctx), room=layout.roomRect;
    const lamps=Object.values(layout.items).filter(item=>item.type==='lamp');
    const polygon=ctx.state.room.outline && Geometry.vertices(ctx.state.room).map(p=>worldToScreen(layout,p));
    const obstacles=[...ctx.captionBounds,...(ctx.overlayBounds || [])];
    for(const item of Object.values(layout.items)){
      if(item.type==='lamp'){
        obstacles.push({...rectAt(item.x,item.y,29*item.symbolScale,29*item.symbolScale),owner:item.key});
        obstacles.push({...rectAt(item.x,item.y,59*item.symbolScale,7*item.symbolScale),owner:item.key});
      }else obstacles.push(item.bounds);
    }
    for(const port of Object.values(layout.ports)){
      const owner=layout.items[port.ownerKey];
      const d=(owner.type==='lamp'?11:16)*owner.symbolScale;
      obstacles.push({...rectAt(port.x,port.y,d,d),owner:owner.key});
    }
    const activeWire=ctx.result.wires.find(w=>w.id===ctx.selectedWire);
    const terminalSize=Math.max(11*readableLabelScale(ctx),12.025*px);
    for(const item of lamps){
      if(ctx.selectedPort || ctx.editingWire || ctx.selectedItem===item.key ||
        (activeWire && [activeWire.from,activeWire.to].some(id=>id.startsWith(item.key+':')))){
        for(const side of ['a','b']){
          const pin=layout.ports[item.key+':'+side];
          obstacles.push(rectAt(pin.x,item.y-13*item.symbolScale-.37*terminalSize,.83*terminalSize,1.47*terminalSize));
        }
      }
    }
    for(const p of ctx.neutralMarkers.values()){
      const size=22*Math.max(1,px);
      obstacles.push({...rectAt(p.x,p.y,size,size),floatingNeutral:true});
    }
    const cables=[],wireInk=[];
    const halfStroke=ctx.selectedWire || ctx.selectedPort || ctx.selectedItem ? 5 : 3.5;
    for(const route of routes)for(let i=1;i<route.points.length;i++){
      const a=route.points[i-1],b=route.points[i];
      const segment={x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),
        width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
      // General cards leave extra visual space between neighbouring marks.
      // A compact name may occupy that gap, while clearing the full wire stroke.
      wireInk.push({...inflate(segment,halfStroke),conductor:true});
      cables.push(inflate(segment,Math.max(halfStroke,2.5*layout.symbolScale,2.8*px)));
    }
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    function fitsPolygon(x,y,w,h){
      if(!polygon)return true;
      const corners=[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
      return corners.every((p,i)=>Geometry.polygonContainsSegment(polygon,p,corners[(i+1)%4]));
    }
    function position(item,annotation,{allowWire=false,stamp=false,collect=false,rowsOfText=[]}={}) {
      // Number badges have a measured solid backing. In a narrow row the
      // full text-card padding would reserve more space than the badge paints.
      const box=inflate(annotation,(stamp ? .35 : 1.8)*px);
      const minX=room.x+px,maxX=room.x+room.width-box.width-px;
      const minY=room.y+px,maxY=room.y+room.height-box.height-px;
      if(maxX<minX || maxY<minY)return collect?[]:null;
      const peers=lamps.filter(l=>l!==item).map(l=>({dx:l.x-item.x,dy:l.y-item.y,
        mx:(l.x+item.x)/2,my:(l.y+item.y)/2}));
      const samples=[];
      function find(withWires){
        const blocks=(withWires?obstacles.concat(stamp?wireInk:cables):obstacles).filter(r=>!stamp || r.owner!==item.key).map(r=>{
          const gap=(stamp?(r.caption?1:.6):(r.caption?3.2:1.1))*px;
          return {left:r.x-box.width-gap,right:r.x+r.width+gap,top:r.y-box.height-gap,bottom:r.y+r.height+gap};
        }).filter(r=>r.right>=minX && r.left<=maxX && r.bottom>=minY && r.top<=maxY)
          .sort((a,b)=>a.left-b.left);
        const printOffsets=rowsOfText.map(centre=>centre-(box.y+box.height/2));
        const lowRow=Math.min(0,...printOffsets), highRow=Math.max(0,...printOffsets);
        const rows=new Set([minY,maxY,clamp(box.y,minY,maxY),clamp(item.y-box.height/2,minY,maxY)]);
        // A compact label may share its lamp's transparent terminal target,
        // but must leave a clear pixel outside the actual circular trim.
        const trimRadius=stamp?14*item.symbolScale+1.25*px:0;
        if(trimRadius) {
          rows.add(clamp(item.y-trimRadius-box.height,minY,maxY));
          rows.add(clamp(item.y+trimRadius,minY,maxY));
        }
        for(const r of blocks){
          if(r.top>=minY && r.top<=maxY)rows.add(r.top);
          if(r.bottom>=minY && r.bottom<=maxY)rows.add(r.bottom);
        }
        // Sampling the sloping bisectors and walls between obstacle edges also
        // finds narrow, diagonal lanes in a non-rectangular room.
        const step=Math.max(4*px,(maxY-minY)/80);
        for(let y=minY+step;y<maxY;y+=step)rows.add(y);
        let best=null,score=Infinity;
        for(const y of rows){
          const cy=y+box.height/2,costY=(cy-item.y)**2;
          if(costY>score)continue;
          let lo=minX,hi=maxX;
          // Every printed row and the complete plate must identify this lamp.
          // The margins cover the different ascenders of CJK and Latin text.
          const tolerance=1.5*px;
          for(const p of stamp==='callout'?[]:peers){
            const residual=p.dy*(cy-p.my)+Math.max(p.dy*lowRow,p.dy*highRow)+tolerance*(Math.abs(p.dx)+Math.abs(p.dy));
            if(Math.abs(p.dx)<EPS){if(residual>0){lo=Infinity;break;}}
            else {
              const edge=p.mx-residual/p.dx-box.width/2;
              if(p.dx>0)hi=Math.min(hi,edge);else lo=Math.max(lo,edge);
            }
          }
          if(lo>hi)continue;
          const dy=Math.max(0,item.y-y-box.height,y-item.y);
          const halfTrim=dy<trimRadius ? Math.sqrt(trimRadius**2-dy**2) : 0;
          function consider(a,b){
            if(!halfTrim){considerFree(a,b);return;}
            considerFree(a,Math.min(b,item.x-halfTrim-box.width));
            considerFree(Math.max(a,item.x+halfTrim),b);
          }
          function considerFree(a,b){
            if(a>b)return;
            const ideal=clamp(item.x-box.width/2,a,b);
            function tryX(x){
              const dx=x+box.width/2-item.x;
              const cost=dx*dx+costY+(cy<item.y?4*px*px:0);
              if(collect){samples.push({x,y,cost});return;}
              if(cost<score && fitsPolygon(x,y,box.width,box.height)){
                best={x:x-box.x,y:y-box.y};score=cost;
              }
            }
            tryX(ideal);
            if(collect || polygon){
              tryX(a);tryX(b);
              const stride=collect?Math.max(step,Math.min(box.width,box.height)/3):step;
              for(let x=a+stride;x<b;x+=stride)tryX(x);
            }
          }
          for(const r of blocks){
            if(y<=r.top || y>=r.bottom || r.right<=lo)continue;
            if(r.left>=hi)break;
            consider(lo,Math.min(hi,r.left));lo=Math.max(lo,r.right);
            if(lo>hi)break;
          }
          consider(lo,hi);
        }
        return best;
      }
      const shift=find(true) || (allowWire?find(false):null);
      if(collect){
        // Keep different parts of each clear lane, not dozens of samples of
        // the same pixel. Both halves can now be paired without rescanning.
        const cells=new Set(),seats=[];
        samples.sort((a,b)=>a.cost-b.cost);
        for(const seat of samples){
          const key=Math.round(seat.x/(2*px))+','+Math.round(seat.y/(2*px));
          if(cells.has(key) || !fitsPolygon(seat.x,seat.y,box.width,box.height))continue;
          cells.add(key);seats.push({...seat,width:box.width,height:box.height,dx:seat.x-box.x,dy:seat.y-box.y});
          if(seats.length>=180)break;
        }
        return seats;
      }
      if(shift)obstacles.push({...box,x:box.x+shift.x,y:box.y+shift.y,caption:true});
      return shift;
    }
    const equipment=Object.values(layout.items).filter(item=>item.type!=='lamp').map(item=>item.bounds);
    // On a row with several closely spaced fixtures the connection captions
    // compete for the same horizontal lane. Less crowded rows can retain
    // their local groups with room for the terminal-letter callouts.
    const wired=lamps.filter(p=>ctx.feedLabels.has(p.key+':a') || ctx.feedLabels.has(p.key+':b')).length;
    const mixed= wired>0 && wired<lamps.length;
    const crowdedRow=mixed || lamps.some(p=>lamps.filter(q=>Math.abs(q.y-p.y)<14*Math.max(p.symbolScale,q.symbolScale)).length>=4);
    ctx.crowdedElectricalRows=crowdedRow;
    const printedRows=[],capsules=[];
    function footprints(x,y,shape){
      return shape.cells.map(({x:dx,y:dy,row})=>{
        const left=x+dx,top=y+dy, font=row.f;
        // SVG includes font ascent/descent and whitespace beside the first
        // and last glyph. Account for the complete text across all tspans.
        const body={x:left,y:top,width:row.width,height:row.height};
        const ink={x:left-.12*font,y:top+row.baseline-1.19*font,
          width:row.width+.24*font,height:1.62*font+(row.texts.length-1)*row.leading};
        return {body,ink,badge:row.isBadge};
      });
    }
    function touches(a,b,gap){
      return a.x<b.x+b.width+gap && a.x+a.width>b.x-gap &&
        a.y<b.y+b.height+gap && a.y+a.height>b.y-gap;
    }
    function clearFootprints(x,y,shape){
      return footprints(x,y,shape).every(({body,ink,badge})=>{
        if(printedRows.some(r=>touches(ink,r,1.55*px)) ||
          (badge && capsules.some(r=>touches(body,r,6.12*px))))return false;
        return lamps.every(lamp=>[body,ink].every(r=>{
          const dx=Math.max(0,r.x-lamp.x,lamp.x-r.x-r.width);
          const dy=Math.max(0,r.y-lamp.y,lamp.y-r.y-r.height);
          return Math.hypot(dx,dy)>=14*lamp.symbolScale+1.15*px;
        }));
      });
    }
    position.group=(item,formats,compact)=>{
      const scene={blocks:obstacles,wires:wireInk,polygon,room,lamps,equipment,unit:px,zoom:Math.max(1,ctx.viewZoom || 1)};
      let seat=findLampCaption(item,formats,scene);
      const freeLanes=!crowdedRow && layout.compact && !ctx.selectedItem && !ctx.selectedPort && !ctx.state.room.outline;
      if(freeLanes && !compact){
        const full=formats[0]?.[0]?.cells.find(c=>c.row.role==='name')?.row.f;
        const current=seat?.shape.cells.find(c=>c.row.role==='name')?.row.f;
        const pitch=Math.min(...lamps.filter(l=>l!==item).map(l=>dist(l,item)));
        // A wide lane can hold full-sized text even when the two rows need
        // different horizontal offsets to avoid a return or its N marker.
        if(full>12.2*px && pitch>5*full && (!seat?.clearWires || current<full-.01*px)){
          const natural=formats.filter(g=>g[0]?.cells.some(c=>c.row.role==='name' && c.row.f===full));
          let proposal=fitSeparateRows(item,natural,scene,false);
          if(!proposal?.shape.cells.some(c=>c.row.role==='detail'))proposal=fitSeparateRows(item,formats,scene,full);
          if(proposal?.shape.cells.some(c=>c.row.role==='detail')){seat=proposal;ctx.moveNeutralCaptions=true;}
        }
      }
      if(freeLanes && !seat?.clearWires){
        const fitted=fitSeparateRows(item,formats,scene);
        if(fitted){seat=fitted;ctx.moveNeutralCaptions=true;}
        else if(!compact && ctx.state.room.width/ctx.state.room.depth>2)seat=null;
      }
      if(!seat && compact){
        // The fixture's 59-unit transparent port bar is wider than its actual trim.
        const realInk=obstacles.filter(b=>b.owner!==item.key || b.height>12*item.symbolScale);
        seat=findLampCaption(item,formats,{...scene,blocks:realInk});
      }
      if(seat){
        // Prefer moving a card whose actual print would touch a fixture or
        // its neighbour. Retain a complete local card in a severely crowded
        // viewport if every alternate arrangement is even less legible.
        if(crowdedRow && !clearFootprints(seat.x,seat.y,seat.shape)){
          const better=findLampCaption(item,formats,{...scene,clear:clearFootprints});
          if(better)seat=better;
        }
        for(const {body,ink,badge} of footprints(seat.x,seat.y,seat.shape)){
          printedRows.push(ink);
          if(badge)capsules.push(body);
        }
        const box={x:seat.x,y:seat.y,width:seat.width,height:seat.height,caption:true};
        obstacles.push(box);ctx.captionBounds.push(inflate(box,1.8*px));
      }
      return seat;
    };
    position.split=(item,parts,pinRows=null)=>{
      for(const stamp of [false,true]){
        const names=position(item,parts[0],{stamp,collect:true});
        if(!names.length)continue;
        const details=position(item,parts[1],{stamp,collect:true,rowsOfText:pinRows||[]});
        const gap=(stamp?1:3.2)*px;
        let best=null,score=Infinity;
        for(const name of names)for(const detail of details){
          const distance=name.cost+detail.cost;
          if(distance>=score)break;
          if(name.x<detail.x+detail.width+gap && detail.x<name.x+name.width+gap &&
             name.y<detail.y+detail.height+gap && detail.y<name.y+name.height+gap)continue;
          const x=(Math.min(name.x,detail.x)+Math.max(name.x+name.width,detail.x+detail.width))/2;
          const y=(Math.min(name.y,detail.y)+Math.max(name.y+name.height,detail.y+detail.height))/2;
          const own=Math.hypot(x-item.x,y-item.y);
          if(lamps.some(l=>l!==item && Math.hypot(x-l.x,y-l.y)<own+2*px))continue;
          const across=Math.hypot(name.x+name.width/2-detail.x-detail.width/2,name.y+name.height/2-detail.y-detail.height/2);
          const weight=distance+.35*across*across;
          if(weight<score){best=[name,detail];score=weight;}
        }
        if(best){
          for(const seat of best)obstacles.push({...seat,caption:true});
          return best.map(s=>({x:s.dx,y:s.dy}));
        }
      }
      return null;
    };
    return position;
  }
  function renderItems(ctx,routes) {
    const { state, layout, result } = ctx;
    const profile = M.profileFor(state), stages = M.stagesFor(state);
    const fragments = [], overlap = new Set(layout.overlaps.flat()), s = layout.symbolScale || 1, componentHits = componentTargets(ctx);
    const labelScale = readableLabelScale(ctx);
    const locationIssues = ctx.locationIssues || Geometry.placementIssues(state.room, state.lamps);
    const selectedConnection = result.wires.find(wire => wire.id === ctx.selectedWire);
    function hit(item) {
      return el('rect', { ...componentHits[item.key], rx: 6, fill: '#fff', 'fill-opacity': 0, 'data-component-hit': item.key });
    }
    function outline(key, rect) { return el('rect', { ...inflate(rect, 5), rx: 8, fill: 'none', stroke: ctx.selectedItem === key ? ACCENT : '#b96a29', 'stroke-width': 1.7, 'stroke-dasharray': ctx.selectedItem === key ? undefined : '3 3', 'pointer-events': 'none' }); }
    const box = layout.items['box:box'];
    const overviewUnit = layout.scaledSymbols ? 1.002/screenScale(ctx) : 0;
    const boxSize=box.symbolScale, boxLabel=layout.scaledSymbols ? Math.max(1.25*boxSize,overviewUnit) : labelScale*boxSize/s;
    let boxContent = title('固定接線盒 · ' + (state.box.hasLive ? '火線 L、' : '') + '控制線 L′ 與中性線 N') + hit(box) + (ctx.selectedItem === box.key || overlap.has(box.key) ? outline(box.key, box.bounds) : '') + el('rect', { ...box.bounds, rx: 6, fill: '#f5f8fb', stroke: '#60788b', 'stroke-width': 1.6 }) + text(box.x, box.y - 7 * boxSize, '接線盒', { 'font-size': layout.scaledSymbols?Math.max(12*boxLabel,12.02/screenScale(ctx)):12*boxLabel, 'font-weight': 650 });
    ['box:live', 'box:control', 'box:neutral'].forEach(id => {
      const port = layout.ports[id];
      if (!port) return;
      if (id==='box:neutral') {
        const badgeScale=layout.scaledSymbols?Math.max(.82*boxSize,overviewUnit):boxSize;
        const extra=layout.scaledSymbols?Math.max(0,badgeScale-.82*boxSize):0;
        // Keep a screen-sized N ring beside the printed junction-box name.
        let badgeX=extra>0 ? Math.max(port.x+8*boxSize,box.x+18.8*boxLabel+11*badgeScale+overviewUnit)
          : layout.scaledSymbols?port.x+8*boxSize:port.x;
        let badgeY=port.y-(layout.scaledSymbols?11:18)*boxSize-11*extra;
        if(layout.scaledSymbols){
          const radius=11*badgeScale+overviewUnit, font=12*boxLabel;
          const obstacles=[rectAt(box.x,box.y-7*boxSize-.32*font,3.16*font,1.22*font)];
          for(const item of Object.values(layout.items)){
            if(item!==box)obstacles.push(item.bounds);
          }
          for(const p of Object.values(layout.ports)){
            const diameter=16*layout.items[p.ownerKey].symbolScale;
            obstacles.push(rectAt(p.x,p.y,diameter,diameter));
            if(p.ownerKey===box.key && p!==port)obstacles.push(rectAt(p.x,p.y-10*boxSize-.32*font,(labelWidth(p.label)+.12)*font,1.22*font));
          }
          for(const route of routes){
            if(ctx.wireColors[route.id]?.kind==='neutral')continue;
            for(let i=1;i<route.points.length;i++){
              const a=route.points[i-1],b=route.points[i];
              obstacles.push(inflate({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),
                width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)},1.5*overviewUnit));
            }
          }
          const intrusion=(x,y)=>obstacles.reduce((total,r)=>{
            const dx=Math.max(r.x-x,0,x-r.x-r.width),dy=Math.max(r.y-y,0,y-r.y-r.height);
            return total+Math.max(0,radius-Math.hypot(dx,dy))**2;
          },0);
          let least=intrusion(badgeX,badgeY);
          if(least>0){
            const ideal={x:badgeX,y:badgeY}, gap=radius+8*boxSize+overviewUnit;
            let distance=Infinity;
            for(const reach of [gap,gap+6*overviewUnit,gap+12*overviewUnit,gap+20*overviewUnit]){
              for(let i=0;i<16;i++){
                const x=port.x+reach*Math.cos(i*Math.PI/8), y=port.y+reach*Math.sin(i*Math.PI/8);
                const view=ctx.handleViewport;
                if(view && (x-radius<view.x || x+radius>view.x+view.width || y-radius<view.y || y+radius>view.y+view.height))continue;
                const collision=intrusion(x,y), d=Math.hypot(x-ideal.x,y-ideal.y);
                if(collision<least || (collision===least && d<distance)){
                  badgeX=x;badgeY=y;least=collision;distance=d;
                }
              }
            }
          }
          const dx=badgeX-port.x,dy=badgeY-port.y,distance=Math.hypot(dx,dy);
          if(distance>radius+8*boxSize+4*overviewUnit){
            const pointAt=t=>({x:port.x+dx*t/distance,y:port.y+dy*t/distance});
            boxContent+=line(pathOf([pointAt(8*boxSize),pointAt(distance-11*badgeScale)]),'#8da6ba',overviewUnit,
              {'data-box-label-leader':'neutral','pointer-events':'none'});
          }
          ctx.captionBounds.push(rectAt(badgeX,badgeY,22*badgeScale,22*badgeScale));
        }
        boxContent += NeutralWire.badge(badgeX,badgeY,{color:ctx.nColor,scale:badgeScale,attrs:{'data-box-neutral-label':''}});
      } else {
        boxContent += text(port.x,port.y-10*boxSize,port.label,{'font-size':12*boxLabel,fill:COLORS[id.split(':')[1]],'font-weight':700});
      }
    });
    fragments.push(el('g', itemAttributes(box.key, ctx, false, '固定接線盒'), boxContent));
    const ic = layout.items['ic:ic'];
    const icSize=ic.symbolScale;
    const icTypeSize=icSize;
    const icLabel=layout.scaledSymbols?Math.max(1.15*icSize,12.05/(11*screenScale(ctx))):labelScale*icSize/s;
    const powerStatus = result.controllerPowered === true ? '第 ' + (state.stageIndex + 1) + ' 段' : result.controllerPowered === null ? '供電未判定' : '未供電';
    let icContent = title(profile.name + '；' + stages.length + ' 段功能模型；' + powerStatus + '；紅線是輸入，IC 黑線（COM）是共用線，白、藍、黃是三個輸出') + hit(ic) + (ctx.selectedItem === ic.key || overlap.has(ic.key) ? outline(ic.key, ic.bounds) : '') + el('rect', { ...ic.bounds, rx:6, fill: '#f1f7f9', stroke: '#40677d', 'stroke-width': 1.6, style: layout.scaledSymbols?'fill:#17293d;stroke:#8da6ba':undefined, 'data-equipment-art': layout.scaledSymbols?'controller':undefined });
    if (!layout.scaledSymbols) icContent += el('image', { ...ic.bounds, preserveAspectRatio: 'none', 'pointer-events': 'none',
      'aria-hidden': 'true', 'data-equipment-art': 'controller', href: WiringComponentArt.controller });
    if (layout.scaledSymbols) {
      // The workbench lettering occupies the center. Paint the case edge
      // separately from the model's true housing bounds and terminal targets.
      const {x,y,width,height}=ic.bounds;
      icContent += el('g', {'aria-hidden':'true','pointer-events':'none','data-art-detail':'controller-shell',
        transform:'translate('+x+' '+y+') scale('+(width/300)+' '+(height/108)+')'},
        el('path', {d:'M10 4H290Q295 4 295 9V12H5V9Q5 4 10 4Z', fill:'#a4a9a8', opacity:.52})+
        el('path', {d:'M5 13V97Q5 104 12 104H288Q295 104 295 97V13', fill:'none', stroke:'#949a9a', opacity:.69, 'stroke-width':2.7})+
        el('path', {d:'M11 15V91M16 15V91M284 15V91M289 15V91', fill:'none', stroke:'#b1b6b5', opacity:.32, 'stroke-width':1.4}));
    }
    const typeSize=icTypeSize,leadSize=icLabel;
    // Keep the printed title in the free upper-row space between red and COM.
    const titleX=layout.scaledSymbols?ic.x-10*icSize:ic.x;
    const titleY=ic.y+(layout.scaledSymbols?-9.5:4)*icSize;
    function printedRect(x,y,value,font,anchor='middle'){
      const width=(labelWidth(value)+.2)*font;
      return {x:anchor==='start'?x:anchor==='end'?x-width:x-width/2,y:y-1.28*font,width,height:1.76*font};
    }
    const titleFont=(layout.scaledSymbols?16.5:18) * typeSize;
    let labels = text(titleX, titleY, 'IC', { 'font-size': titleFont, 'font-weight': 750, 'data-model-label': profile.id });
    if(layout.scaledSymbols)ctx.captionBounds.push(printedRect(titleX,titleY,'IC',titleFont));
    ['ic:red', 'ic:neutral', 'ic:white', 'ic:blue', 'ic:yellow', 'ic:common'].forEach(id => {
      const port = layout.ports[id];
      const x=port.x-port.nx*10*icSize;
      const y=port.y+(port.ny?-9:4)*icSize;
          const pinInk={red:'#fb7185',neutral:'#cbd5e1',common:'#cbd5e1',white:'#f8fafc',blue:'#60a5fa',yellow:'#facc15'};
      const font=(id === 'ic:common' ? 11 : 12) * leadSize, anchor=port.ny?'middle':port.nx<0?'start':'end';
      labels += text(x, y, port.label, { 'font-size': font, 'text-anchor': anchor, fill: COLORS[id.split(':')[1]] === COLORS.white ? MUTED : COLORS[id.split(':')[1]], style:layout.scaledSymbols?'fill:'+pinInk[id.split(':')[1]]:undefined, 'data-pin-label': id });
      if(layout.scaledSymbols)ctx.captionBounds.push(printedRect(x,y,port.label,font,anchor));
    });

    icContent+=el('g',{'data-equipment-caption':'ic','pointer-events':'none'},labels);
    fragments.push(el('g', itemAttributes(ic.key, ctx, true, profile.name + '；' + profile.typeLabel + '；' + powerStatus), icContent));
    const placeCaption=layout.scaledSymbols && !ctx.goalPlan ? captionPlacement(ctx,routes) : null;
    // A full two-line label, its lamp and the two terminal rings all need
    // space. Zooming in restores the two-line presentation automatically.
    const cellArea=layout.roomRect.width*layout.roomRect.height*screenScale(ctx)**2 / Math.max(1,state.lamps.length);
    const compactOverview=placeCaption && cellArea<64*48;
    const cards=new Map(),compactLamps=new Set();
    if(placeCaption){
      const bodies=Object.values(layout.items).filter(item=>item.type!=='lamp').map(item=>item.bounds);
      const pointGap=(item,r)=>Math.hypot(Math.max(r.x-item.x,item.x-r.x-r.width,0),Math.max(r.y-item.y,item.y-r.y-r.height,0));
      const clearance=lamp=>{
        const item=layout.items['lamp:'+lamp.id],r=layout.roomRect;
        return Math.min(item.x-r.x,r.x+r.width-item.x,item.y-r.y,r.y+r.height-item.y,...bodies.map(b=>pointGap(item,b)));
      };
      // Reserve the narrow lanes by the controller first. Render in the
      // original lamp order below so keyboard navigation remains unchanged.
      const tightPitch=new Set(layout.compact?state.lamps.filter(lamp=>state.lamps.some(other=>other!==lamp &&
        dist(layout.items['lamp:'+lamp.id],layout.items['lamp:'+other.id])*screenScale(ctx)<36)).map(l=>l.id):[]);
      const order=state.lamps.map(lamp=>({lamp,gap:clearance(lamp)})).sort((a,b)=>a.gap-b.gap);
      for(const {lamp} of order){
        const item=layout.items['lamp:'+lamp.id],electrical=result.lamps.find(v=>v.id===lamp.id);
        const status=STATUS[electrical.status] || '未判定';
        const a='lamp:'+lamp.id+':a',b='lamp:'+lamp.id+':b';
        const aFeed=ctx.feedLabels.get(a),bFeed=ctx.feedLabels.get(b);
        const pins=aFeed && ctx.neutralPorts.has(b)?'A'+aFeed+' · B N':bFeed && ctx.neutralPorts.has(a)?'A N · B'+bFeed:'';
        const note=pins && electrical.isOn!==true && electrical.status!=='off'?pins+'　'+status:pins;
        // An elongated grid can have generous area per lamp but less than
        // one short name's width between neighbouring installation points.
        const crowdedRow=tightPitch.size>state.lamps.length/2 && tightPitch.has(lamp.id);
        const small=compactOverview || crowdedRow;
        if(small)compactLamps.add(lamp.id);
        const card=groupedLampCaption(ctx,placeCaption,item,lamp,lampNameLines(lamp,layout),status,ctx.lampAssignments?.[lamp.id],note,small);
        if(card)cards.set(lamp.id,card);
      }
    }
    state.lamps.forEach((lamp, lampIndex) => {
      const item = layout.items['lamp:' + lamp.id], electrical = result.lamps.find(value => value.id === lamp.id), isOn = electrical.isOn === true, unknown = electrical.isOn === null;
      if (ctx.goalPlan) {
        fragments.push(renderGoalLamp(ctx, lamp, item, electrical, componentHits[item.key]));
        return;
      }
      const status = STATUS[electrical.status] || '未判定';
      let content = title(LampNumbers.label(lamp) + ' · ' + status + '；' + electrical.reason) + hit(item) + (ctx.selectedItem === item.key || overlap.has(item.key) ? outline(item.key, item.bounds) : '');
      const placementIssue = locationIssues[lampIndex];
      if (placementIssue) content += title(placementIssue.message) + circle(item.x, item.y, 23 * s, { fill: 'none', stroke: '#c24836', 'stroke-width': 2.2, 'stroke-dasharray': '5 3', 'pointer-events': 'none', 'data-placement-issue': lamp.id });
      const fixtureScale=item.symbolScale;
      content += line('M' + n(item.x - 27 * fixtureScale) + ',' + n(item.y) + 'H' + n(item.x + 27 * fixtureScale), '#718899', 1.8);
      if (isOn) content += circle(item.x, item.y, 20 * fixtureScale, { 'data-lamp-light': 'halo', fill: '#ffecac', opacity: 0.7, 'pointer-events': 'none' });
      content += fixture(item.x, item.y, fixtureScale, isOn ? 'on' : unknown ? 'unknown' : 'off');
      const plannedCard=cards.get(lamp.id);
      if(plannedCard){
        content+=plannedCard;
      }else{
        const nameY = item.y + Math.max(29 * s, 17 * s + 12 * labelScale);
        const nameLines = lampNameLines(lamp, layout);
        const statusY = lampCaptionY(nameY,nameLines.length,labelScale);

        const namePlate = drawLampName(item,nameY,nameLines,12*labelScale,lamp,layout.scaledSymbols);
        let caption = namePlate;
        const nameWidth=(Math.max(...nameLines.map(labelWidth))+.35)*12*labelScale;
        let captionWidth=nameWidth,detailWidth=0,detailFont=12*labelScale,stackedPins=null;
        const assignment = ctx.lampAssignments && ctx.lampAssignments[lamp.id];
        const aNeutral = ctx.neutralPorts.has('lamp:'+lamp.id+':a'), bNeutral = ctx.neutralPorts.has('lamp:'+lamp.id+':b');
        const aFeed=ctx.feedLabels.get('lamp:'+lamp.id+':a'), bFeed=ctx.feedLabels.get('lamp:'+lamp.id+':b');
        if ((aFeed && bNeutral) || (aNeutral && bFeed)) {
          const pins = aFeed ? 'A'+aFeed+' · B N' : 'A N · B'+bFeed;
          const textValue = layout.scaledSymbols && (isOn || electrical.status === 'off') ? pins : pins+'　'+status;
          const pinFont = Math.max((layout.scaledSymbols?10:12)*labelScale,12*overviewUnit);
          detailFont=pinFont;
          if(layout.scaledSymbols) {
            const color=assignment?.color || MUTED;
            const width=(labelWidth(textValue)+.45)*pinFont;
            detailWidth=width;
            if(textValue===pins){
              const first=aFeed?'A'+aFeed:'A N',second=aFeed?'B N':'B'+bFeed;
              const w=(Math.max(labelWidth(first),labelWidth(second))+.22)*pinFont, leading=1.08*pinFont;
              const bounds={x:item.x-w/2,y:statusY-1.15*pinFont,width:w,height:1.52*pinFont+leading};
              const markup=el('rect',{...bounds,rx:3*s,fill:'#102033',stroke:color,'stroke-width':1.2*s,
                'pointer-events':'none','data-feed-badge':lamp.id})+
                el('text',{x:item.x,y:statusY,'text-anchor':'middle','font-size':pinFont,'font-weight':650,
                  'data-lamp-pins':lamp.id,'data-lamp-assignment':lamp.id,'aria-label':pins},
                  el('tspan',{x:item.x},escape(first))+
                  el('tspan',{x:item.x,y:statusY+leading},' '+escape(second)));
              stackedPins={bounds,markup,rows:[statusY-.4*pinFont,statusY+leading-.4*pinFont]};
            }
            captionWidth=Math.max(captionWidth,width);
            caption+=el('rect',{x:item.x-width/2,y:statusY-1.18*pinFont,
              width,height:1.64*pinFont,rx:3*s,
              fill:'#102033',stroke:color,'stroke-width':1.2*s,'pointer-events':'none','data-feed-badge':lamp.id});
          }
          caption += text(item.x,statusY,textValue,{ 'data-lamp-assignment':lamp.id,'data-lamp-pins':lamp.id,'font-size':pinFont,
            'font-weight':650,stroke:'#fff','stroke-width':3,'paint-order':'stroke' });
        } else if (assignment && assignment.label && assignment.label !== '未接') {
          const label = short(String(assignment.label), 3), labelChars = Array.from(label).length, statusChars = Array.from(status).length;
          const font = Math.max(Math.min(11, 58 / (labelChars + statusChars + 1)) * labelScale,12*overviewUnit);
          const badgeWidth = (labelChars + 0.7) * font, gap = 4 * s, statusWidth = statusChars * font;
          const left = item.x - (badgeWidth + gap + statusWidth) / 2;
          detailFont=font;detailWidth=badgeWidth+gap+statusWidth;
          const color = /^#[\da-f]{3,8}$/i.test(assignment.color || '') ? assignment.color : '#6b8074';
          captionWidth=Math.max(captionWidth,badgeWidth+gap+statusWidth);
          caption += el('g', { 'data-lamp-assignment': lamp.id, 'pointer-events': 'none', 'aria-label': '接' + assignment.label },
            el('rect', { x: left, y: statusY - 11 * labelScale, width: badgeWidth, height: 15 * labelScale, rx: 3 * s, fill: '#fff', stroke: '#a8b9c5', 'stroke-width': 0.7 }) +
            line('M' + n(left + 3 * s) + ',' + n(statusY + 2 * labelScale) + 'H' + n(left + badgeWidth - 3 * s), color, 2.2 * s) +
            text(left + badgeWidth / 2, statusY, label, { 'font-size': font, 'font-weight': 650 }) +
            text(left + badgeWidth + gap + statusWidth / 2, statusY, status, { 'font-size': font, fill: isOn ? '#9d6c0b' : unknown ? '#84649b' : MUTED, stroke: '#fff', 'stroke-width': 3, 'paint-order': 'stroke' }));
        } else {
          const description=assignment?.label==='未接' && electrical.status==='incomplete'?'未接線':status;
          const font=Math.max(11*labelScale,12*overviewUnit);
          detailFont=font;detailWidth=(labelWidth(description)+.35)*font;
          captionWidth=Math.max(captionWidth,(labelWidth(description)+.35)*font);
          caption+=text(item.x,statusY,description,{'font-size':font,fill:isOn?'#9d6c0b':unknown?'#84649b':MUTED,stroke:'#fff','stroke-width':3,'paint-order':'stroke','data-lamp-status':lamp.id});
        }
        const compactOverview=compactLamps.has(lamp.id);
        const top=nameY-1.28*12*labelScale;
        const box={x:item.x-captionWidth/2,y:top,width:captionWidth,height:statusY+5.5*labelScale-top};
        const nameCentre=nameY+((nameLines.length-1)/2-.4)*12*labelScale;
        const textCentres=[nameCentre,statusY-.4*detailFont];
        let shift=compactOverview?null:placeCaption?.(item,box,{rowsOfText:textCentres}), split=false;
        if(placeCaption && !shift){
          const nameFont=12*labelScale;
          const parts=[{x:item.x-nameWidth/2,y:top,width:nameWidth,height:(nameLines.length+.72)*nameFont},
            {x:item.x-detailWidth/2,y:statusY-1.28*detailFont,width:detailWidth,height:1.76*detailFont}];
          let writtenName=namePlate, writtenPins=caption.slice(namePlate.length);
          let offsets=compactOverview?null:placeCaption.split(item,parts);
          if(!compactOverview && !offsets && stackedPins){
            const stacked=[parts[0],stackedPins.bounds];
            offsets=placeCaption.split(item,stacked,stackedPins.rows);
            if(offsets){parts[1]=stackedPins.bounds;writtenPins=stackedPins.markup;}
            if(!offsets && nameLines.length===1 && nameLines[0]==='燈具 '+lamp.number){
              // A standard fixture name can tighten its separating space while
              // retaining the room's full type size and every printed character.
              const width=(2+.62*String(lamp.number).length)*nameFont+1/screenScale(ctx);
              const tightName={x:item.x-width/2,y:nameY-1.12*nameFont,width,height:1.48*nameFont};
              for(const pins of [parts[1],stackedPins.bounds]){
                const twoLines=pins===stackedPins.bounds;
                offsets=placeCaption.split(item,[tightName,pins],twoLines?stackedPins.rows:null);
                if(!offsets)continue;
                parts[0]=tightName;parts[1]=pins;
                writtenName=el('rect',{...tightName,rx:.16*nameFont,fill:'#111e2b','pointer-events':'none','data-name-backing':lamp.id})+
                  el('text',{x:item.x,y:tightName.y+tightName.height/2,'dominant-baseline':'central','text-anchor':'middle',
                    'font-size':nameFont,'font-weight':700,'word-spacing':'-.24em','data-lamp-name':lamp.id,'pointer-events':'bounding-box'},escape(nameLines[0]));
                if(twoLines)writtenPins=stackedPins.markup;
                break;
              }
            }
            if(!offsets && nameLines.length===1 && /\s/.test(nameLines[0])){
              const words=nameLines[0].match(/^(.*?\s)(\S+)$/);
              if(words){
                const wraps=[words.slice(1)];
                if(nameLines[0]==='燈具 '+lamp.number)wraps.push(['燈','具 '+lamp.number]);
                for(const lines of wraps){
                  const w=(Math.max(...lines.map(labelWidth))+.35)*nameFont;
                  const narrowName={x:item.x-w/2,y:top,width:w,height:2.72*nameFont};
                  for(const narrowPins of [true,false]){
                    const shapes=[narrowName,narrowPins?stackedPins.bounds:parts[1]];
                    offsets=placeCaption.split(item,shapes,narrowPins?stackedPins.rows:null);
                    if(offsets){
                      parts[0]=narrowName;parts[1]=shapes[1];
                      writtenName=drawLampName(item,nameY,lines,nameFont,lamp,true);
                      if(narrowPins)writtenPins=stackedPins.markup;
                      break;
                    }
                  }
                  if(offsets)break;
                }
              }
            }
          }
          if(offsets){
            caption=[writtenName,writtenPins].map((markup,i)=>{
              const {x,y}=offsets[i],r=parts[i];
              ctx.captionBounds.push({...r,x:r.x+x,y:r.y+y});
              const target=el('rect',{...r,fill:'transparent','data-lamp-label-hit':item.id});
              return el('g',{transform:'translate('+n(x)+' '+n(y)+')'},target+markup);
            }).join('');
            split=true;
          }else {
            if(!shift){
              // Where there is no room for two full lines, identify the
              // installation on the plan. Its full name and terminals remain
              // in the accessible item description and the lamp inspector.
              const unit=1/screenScale(ctx);
              let font=Math.max(12*overviewUnit,12*labelScale),compactSpace=false, badgeLines=null;
              let number=LampNumbers.label(lamp);
              let width=(labelWidth(number)+.45)*font, height=1.7*font;
              let tag=placeCaption(item,rectAt(item.x,item.y,width,height));
              // Keep the full standard name in narrow lanes. Only its separating
              // space tightens; the CJK glyphs and number retain their normal width.
              if(!tag && !compactOverview && number==='燈具 '+lamp.number){
                const smallFont=12.02*unit;
                const w=(2+.58*String(lamp.number).length)*smallFont+.55*unit,h=1.57*smallFont;
                const seat=placeCaption(item,rectAt(item.x,item.y,w,h),{stamp:true});
                if(seat){font=smallFont;width=w;height=h;tag=seat;compactSpace=true;}
                else {
                  for(const lines of [['燈具 ',String(lamp.number)],['燈','具 ',String(lamp.number)]]) {
                    const lineWidth=Math.max(...lines.map(t=>labelWidth(t.trimEnd())))*smallFont+1.05*unit;
                    const linesHeight=(1.44+(lines.length-1)*.98)*smallFont;
                    const seat=placeCaption(item,rectAt(item.x,item.y,lineWidth,linesHeight),{stamp:true});
                    if(seat){font=smallFont;width=lineWidth;height=linesHeight;tag=seat;badgeLines=lines;compactSpace=true;break;}
                  }
                }
              }
              if(!tag){
                number=String(lamp.number);width=(labelWidth(number)+.18)*font;height=1.52*font;
                const bounds=rectAt(item.x,item.y,width,height);
                tag=placeCaption(item,bounds) || placeCaption(item,bounds,{stamp:true}) ||
                  placeCaption(item,bounds,{allowWire:true,stamp:true}) || placeCaption(item,bounds,{allowWire:true,stamp:'callout'});
              }
              caption='';
              if(tag){
                const x=item.x+tag.x,y=item.y+tag.y,r=rectAt(x,y,width,height);
                ctx.captionBounds.push(r);
                const tip={x:Math.max(r.x,Math.min(item.x,r.x+r.width)),y:Math.max(r.y,Math.min(item.y,r.y+r.height))};
                if(dist(item,tip)>19*unit)content+=line(pathOf([item,tip]),'#8da6ba',unit,{'data-caption-leader':lamp.id});
                caption=el('rect',{...r,rx:4*unit,fill:'#102033',stroke:'#7192ad',
                  'stroke-width':unit,'data-name-backing':lamp.id})+
                  el('text',{x,y:y+.32*font,'text-anchor':'middle','font-size':font,'font-weight':700,fill:INK,
                    'dominant-baseline':badgeLines?'central':undefined,
                    'word-spacing':compactSpace?'-.24em':undefined,'data-lamp-name':lamp.id,'pointer-events':'bounding-box'},
                    badgeLines ? badgeLines.map((word,i)=>el('tspan',{x,y:y+(i-(badgeLines.length-1)/2)*.98*font},escape(word))).join('') : escape(number));
              }
              split=true;
            }
          }
        }
        if(!split)ctx.captionBounds.push({...box,x:box.x+(shift?.x||0),y:box.y+(shift?.y||0)});
        if(layout.scaledSymbols && !split){
          const far=shift && Math.hypot(shift.x,shift.y)>Math.max(15*s,13/screenScale(ctx));
          if(far){
            const placed=ctx.captionBounds.at(-1);
            const tip={x:Math.max(placed.x,Math.min(placed.x+placed.width,item.x)),y:Math.max(placed.y,Math.min(placed.y+placed.height,item.y))};
            const dx=tip.x-item.x,dy=tip.y-item.y,distance=Math.hypot(dx,dy);
            if(distance>17*s)content+=line(pathOf([{x:item.x+dx*16*s/distance,y:item.y+dy*16*s/distance},tip]),'#8da6ba',1/screenScale(ctx),
              {'stroke-dasharray':(2/screenScale(ctx))+' '+(2/screenScale(ctx)),'data-caption-leader':lamp.id});
            caption=el('rect',{x:item.x-captionWidth/2,y:top,width:captionWidth,height:statusY+5.5*labelScale-top,
              fill:'#fff','fill-opacity':0,'data-lamp-label-hit':item.id})+caption;
          }else content+=lampLabelTarget(item,nameLines,12*labelScale,statusY);
        }
        content+=shift && (shift.x || shift.y) ? el('g',{transform:'translate('+n(shift.x)+' '+n(shift.y)+')'},caption) : caption;
      }
      const showTerminals = ctx.selectedPort || ctx.editingWire || ctx.selectedItem === item.key || selectedConnection && [selectedConnection.from, selectedConnection.to].some(id => id.startsWith('lamp:' + lamp.id + ':'));
      const terminalFont=Math.max(11*labelScale,12*overviewUnit);
      if (showTerminals) content += text(layout.ports['lamp:'+lamp.id+':a'].x, item.y - 13 * fixtureScale, 'A', { 'font-size': terminalFont, fill: MUTED, 'data-terminal-label': lamp.id + ':a' }) + text(layout.ports['lamp:'+lamp.id+':b'].x, item.y - 13 * fixtureScale, 'B', { 'font-size': terminalFont, fill: MUTED, 'data-terminal-label': lamp.id + ':b' });
      fragments.push(el('g', itemAttributes(item.key, ctx, state.layoutType === 'custom', LampNumbers.label(lamp)+'，'+status), content));
    });
    state.junctions.forEach(junction => {
      const item = layout.items['junction:' + junction.id];
      fragments.push(el('g', itemAttributes(item.key, ctx, true, junction.name + '共接點'), title(junction.name + '；接在這個實心接點的導線才相連') + hit(item) + (ctx.selectedItem === item.key || overlap.has(item.key) ? outline(item.key, item.bounds) : '') + circle(item.x, item.y, 15 * s, { fill: '#fff', 'fill-opacity': 0, stroke: '#91a9b9', 'stroke-dasharray': '2 2' }) + text(item.x, item.y + 30 * s, short(junction.name, 8), { 'font-size': 12 * s })));
    });
    return el('g', { class: 'plan-items' }, fragments.join(''));
  }
  function renderPorts(ctx) {
    const focus = traceFocus(ctx), attached = new Set(ctx.state.wires.flatMap(wire => [wire.from, wire.to])), targets = portTargets(ctx);
    // Trace the entire conductor network, but place selection frames only at
    // the user's terminals and its origins. Repeating frames on every lamp's
    // common return obscures the wiring rather than explaining the selection.
    const tracePorts = new Set();
    if (!focus.fault) {
      if (ctx.selectedPort) tracePorts.add(ctx.selectedPort);
      const wire = ctx.result.wires.find(item => item.id === ctx.selectedWire);
      if (wire) { tracePorts.add(wire.from); tracePorts.add(wire.to); }
      const lamp = ctx.result.lamps.find(item => ctx.selectedItem === 'lamp:' + item.id);
      if (lamp && !ctx.selectedPort && !wire) {
        tracePorts.add('lamp:' + lamp.id + ':a'); tracePorts.add('lamp:' + lamp.id + ':b');
      }
      if (!ctx.selectedPort && !wire && ctx.selectedItem?.startsWith('junction:')) tracePorts.add(ctx.selectedItem);
      for (const node of focus.nodes) (ctx.result.nets[node]?.sources || []).forEach(id => tracePorts.add(id));
      if (attached.has('ic:common') && focus.nodes.has(ctx.result.ports['ic:common']?.nodeId)) tracePorts.add('ic:common');
    }
    return el('g', { class: 'plan-ports' }, Object.entries(ctx.layout.ports).map(([id, p]) => {
      const s=ctx.layout.items[p.ownerKey].symbolScale;
      const electrical = ctx.result.ports[id];
      if (!electrical) return '';
      const potential = POTENTIALS[electrical.potential] || POTENTIALS.unknown;
      const selected = ctx.selectedPort === id, highlighted = focus.fault ? focus.ports.has(id) : tracePorts.has(id);
      let content = title(electrical.label + '；' + electrical.potentialLabel + '；' + electrical.detail);
      const target = targets[id];
      if (!ctx.goalPlan) {
        const wide=ctx.layout.compact && id.startsWith('ic:');
        const unit=1/screenScale(ctx),radius=wide?Math.max(target.radius,22.01*unit):target.radius;
        let clip;
        if(wide){
          const cut=[];
          const preserve=(q,r)=>{
            const distance=dist(p,q);
            if(distance<.01||distance>radius+r)return;
            r=Math.min(r,distance*.43);
            cut.push('M'+n(q.x-r)+' '+n(q.y)+'a'+n(r)+' '+n(r)+' 0 1 0 '+n(2*r)+' 0a'+n(r)+' '+n(r)+' 0 1 0 '+n(-2*r)+' 0z');
          };
          for(const other of Object.values(ctx.layout.ports))if(other.id!==id)preserve(other,7*unit);
          for(const obj of Object.values(ctx.layout.items))preserve(obj,7*unit);
          if(cut.length){
            const name='terminal-pad-'+id.replace(':','-');
            const edge=radius+1;
            const boundary='M'+n(p.x-edge)+' '+n(p.y-edge)+'h'+n(edge*2)+'v'+n(edge*2)+'h'+n(-edge*2)+'z';
            content+=el('defs',{},el('clipPath',{id:name},el('path',{d:boundary+cut.join(''),'clip-rule':'evenodd'})));
            clip='url(#'+name+')';
          }
        }
        content+=circle(p.x,p.y,radius,{fill:'#fff','fill-opacity':0,'clip-path':clip,
          'data-port-hit':target.direct?id:undefined,'data-picker-port-hit':target.direct?undefined:id,'data-screen-diameter':wide||target.direct?44:undefined});
      }
      const available = ctx.wireTargets?.has(id);
      if (available) content += circle(p.x, p.y, 10.5 * s, { class: 'wire-target-halo', 'pointer-events': 'none' });
      if (ctx.wireReceipt?.from === id || ctx.wireReceipt?.to === id) content += circle(p.x, p.y, 11.5 * s, { class: 'recent-port-halo', 'data-recent-port': id, 'pointer-events': 'none' });
      if (highlighted) content += el('rect', { ...rectAt(p.x, p.y, 23 * s, 23 * s), rx: 4 * s, fill: 'none',
        stroke: focus.fault ? '#b63737' : '#40515a', 'stroke-width': selected || focus.fault ? 2 : 1.5,
        class: 'same-node-highlight', 'data-trace-port': id, 'pointer-events': 'none' });
      let face = '';
      if (ctx.showPotential !== false) face += circle(p.x, p.y, 8 * s, { fill: potential.fill, stroke: potential.stroke, 'stroke-width': electrical.potential === 'live' ? 2.2 : 1.5, 'stroke-dasharray': potential.dash, class: 'potential-ring', 'data-potential': electrical.potential, 'pointer-events': 'none' });
      const color = ['ic:neutral','ic:common'].includes(id) ? '#64748B' : id.startsWith('box:') || id.startsWith('ic:') ? COLORS[id.split(':')[1]] : '#8192a5';
      const isNeutral = ctx.neutralPorts.has(id);
      if(isNeutral) face += NeutralWire.dot(p.x,p.y,{color:ctx.nColor,scale:s,attrs:{'data-connection-dot':attached.has(id)?id:undefined}});
      else face += circle(p.x, p.y, (id.startsWith('junction:') ? 4.6 : 4) * s, { fill: attached.has(id) || id.startsWith('box:') || id.startsWith('ic:') ? color : '#fff', stroke: color === COLORS.white ? '#94a3b8' : color, 'stroke-width': 1.2, 'data-connection-dot': attached.has(id) ? id : undefined, 'pointer-events': 'none' });
      const quietLamp = id.startsWith('lamp:') && !ctx.goalPlan && !ctx.inspectPorts && !ctx.selectedPort && !ctx.editingWire && ctx.selectedItem !== p.ownerKey && !highlighted;
      if (quietLamp) {
        content += isNeutral ? NeutralWire.dot(p.x,p.y,{color:ctx.nColor,scale:s,attrs:{class:'lamp-pin-marker'}}) : circle(p.x, p.y, Math.min(3 * s, 3 / screenScale(ctx)), { class: 'lamp-pin-marker', fill: 'none', stroke: 'var(--line-strong)', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' });
        content += el('g', { class: 'lamp-pin-detail', visibility: 'hidden' }, face);
      } else content += face;
      if (ctx.goalPlan) return el('g', { 'data-port-ref': id, 'data-node': electrical.nodeId,
        'pointer-events': 'none', opacity: ctx.goalPlan.mode === 'targets' ? 0.3 : undefined,
        'aria-label': electrical.label + '，' + electrical.potentialLabel + '；' + (ctx.goalPlan.mode === 'targets' ? '目前接線' : '套用後預覽') }, content);
      return el('g', { 'data-port': id, 'data-port-ref': id, 'data-owner': p.ownerKey, 'data-node': electrical.nodeId, 'data-port-neutral':isNeutral?'true':undefined, 'data-port-mode': target.direct ? 'direct' : 'compact', 'data-wire-target': available ? 'available' : undefined, role: 'button', tabindex: 0, 'aria-label': electrical.label + '，' + electrical.potentialLabel + (available ? '，可接到此端' : '，點選或拖曳接線'), 'aria-pressed': selected ? 'true' : 'false' }, content);
    }).join(''));
  }
  function renderLampHandle(ctx) {
    const item = ctx.layout.items[ctx.selectedItem];
    if (!ctx.showLampHandle || !item || item.type !== 'lamp' || ctx.selectedPort || ctx.goalPlan) return '';
    const unit = 1 / screenScale(ctx), half = 22 * unit, gap = 3 * unit;
    const viewport = ctx.handleViewport || { x: 0, y: 0, width: ctx.layout.width, height: ctx.layout.height };
    // Reserve the full port hit radius above A/B, including at fit-to-room zoom.
    const above = item.y - half * 2 - gap;
    const y = above >= viewport.y + half ? above : Math.min(viewport.y + viewport.height - half, item.visualBounds.y + item.visualBounds.height + half + gap);
    const x = Math.max(viewport.x + half, Math.min(viewport.x + viewport.width - half, item.x));
    const lamp = ctx.state.lamps.find(value => value.id === item.id);
    const label = '移動' + LampNumbers.label(lamp) + '，可拖曳或用方向鍵微調，Enter 確定，Esc 取消';
    return el('g', { 'data-lamp-handle': item.key, 'data-move': item.key, role: 'button', tabindex: 0, 'aria-label': label,
      cursor: 'grab', transform: 'translate(' + n(x) + ' ' + n(y) + ') scale(' + unit + ')' },
      title(label) + el('rect', { x: -22, y: -22, width: 44, height: 44, fill: '#fff', 'fill-opacity': 0 }) +
      el('rect', { x: -15, y: -15, width: 30, height: 30, rx: 6, fill: '#17363b', stroke: '#55d1c8', 'stroke-width': 1.5 }) +
      el('path', { d: 'M0 -8V8M-8 0H8M-3 -5L0 -8L3 -5M-3 5L0 8L3 5M-5 -3L-8 0L-5 3M5 -3L8 0L5 3', fill: 'none', stroke: '#e5fffa', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }
  function renderBends(ctx) {
    if (ctx.goalPlan) return '';
    const wire = ctx.state.wires.find(value => value.id === ctx.selectedWire);
    if (!wire) return '';
    const handles = wire.bends.map((bend, index) => {
      const p = worldToScreen(ctx.layout, bend);
      return el('g', { 'data-bend': wire.id + ':' + index, role: 'button', tabindex: 0, 'aria-label': '轉折點 ' + (index + 1) + '，' + n(bend.x) + '、' + n(bend.y) + ' 公尺，可拖曳調整' }, circle(p.x, p.y, 11, { fill: '#fff', 'fill-opacity': 0 }) + circle(p.x, p.y, 5, { fill: '#fff', stroke: ACCENT, 'stroke-width': 2 }));
    });
    return el('g', { class: 'manual-bends' }, handles.join(''));
  }
  function renderPending(ctx) {
    if (ctx.goalPlan) return '';
    if (!ctx.selectedPort || !ctx.layout.ports[ctx.selectedPort] || !(ctx.pendingPoints || []).length) return '';
    const start = ctx.layout.ports[ctx.selectedPort], points = orthogonal([start, ...ctx.pendingPoints.map(point => worldToScreen(ctx.layout, point))]);
    const neutral = ctx.neutralPorts.has(ctx.selectedPort), color = neutral ? NeutralWire.style(ctx.nColor).outline : '#38BDF8';
    return el('g', { class: 'pending-wire', 'pointer-events': 'none', 'data-pending-neutral':neutral?'true':undefined }, line(pathOf(points), color, 2.6, { 'stroke-dasharray': '6 4' }) + ctx.pendingPoints.map(point => { const p = worldToScreen(ctx.layout, point); return circle(p.x, p.y, 3.5, { fill: '#fff', stroke: color, 'stroke-width': 1.4 }); }).join(''));
  }
  function renderLength(ctx, routes) {
    const route = routes.find(value => value.id === ctx.selectedWire);
    if (!route || route.points.length < 2) return '';
    const edges = route.points.slice(1).map((b, index) => ({ a: route.points[index], b, length: dist(route.points[index], b) })).sort((a, b) => b.length - a.length), longest = edges[0];
    const x = Math.max(34, Math.min(ctx.layout.width - 34, (longest.a.x + longest.b.x) / 2)), y = Math.max(17, (longest.a.y + longest.b.y) / 2 - 11);
    return el('g', { class: 'selected-wire-length', 'pointer-events': 'none' }, el('rect', { x: x - 31, y: y - 11, width: 62, height: 19, rx: 5, fill: '#eff9fa', stroke: '#7ebbc4' }) + text(x, y + 2, route.lengthM.toFixed(2) + ' m', { 'font-size': 11, 'font-weight': 700 }));
  }
  function render(ctx) {
    const nColor=ctx.nColor||'white';
    const wireColors=ctx.wireColors||WireSplice.colors(ctx.state,M.endpoints(ctx.state),nColor);
    const neutralPorts=new Set(['box:neutral']), feedLabels=new Map();
    const sources={'ic:white':'白','ic:blue':'藍','ic:yellow':'黃','box:control':'L′','box:live':'L'};
    for(const wire of ctx.state.wires) {
      const color=wireColors[wire.id];
      if(color?.kind==='neutral') {neutralPorts.add(wire.from);neutralPorts.add(wire.to);}
      const label=sources[color?.sourcePort];
      if(label) {feedLabels.set(wire.from,label);feedLabels.set(wire.to,label);}
    }
    ctx={...ctx,nColor,wireColors,neutralPorts,feedLabels,captionBounds:[]};
    const routes = routeWires(ctx.state, ctx.result, ctx.layout);
    const font = ctx.layout.scaledSymbols ? '-apple-system,BlinkMacSystemFont,"Noto Sans TC","Microsoft JhengHei",sans-serif' : 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.neutralMarkers=neutralMarkers(ctx,routes);
    const items=renderItems(ctx,routes);
    if(ctx.moveNeutralCaptions)ctx.neutralMarkers=neutralMarkers(ctx,routes,ctx.captionBounds);
    return el('g', { class: 'layout-scene', 'font-family': font }, renderRoom(ctx) + renderWires(ctx, routes) + renderPending(ctx) + items + renderLength(ctx, routes) + renderBends(ctx) + renderLampHandle(ctx) + renderPorts(ctx));
  }
  return Object.freeze({ measure, wholeRoomView, render, worldToScreen, screenToWorld, routeWires, findCrossings, selectedNet, selectedNets, faultDetails, portTargets, POTENTIALS });
});
