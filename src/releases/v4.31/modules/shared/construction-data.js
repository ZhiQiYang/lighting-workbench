
function constructionData(project, sheets) {
  'use strict';
  const P=window.LightingProject, L=window.LayoutModel;
  const nColor=project.nColor==='black'?'black':'white';
  const neutral='N 線（'+(nColor==='black'?'黑':'白')+'）';
  const commonLabel='IC 黑線（COM）',isCommon=pin=>pin==='ic:neutral'||pin==='ic:common';
  const pinLabels={neutral,com:commonLabel,red:'IC 紅線 L′',live:'火線 L',
    white:'白線',blue:'藍線',yellow:'黃線',missing:'還沒接',unknown:'線色待查'};
  const colorNames={black:'黑',red:'紅',white:'白',blue:'藍',yellow:'黃'};
  const functionalName=role=>['white','blue','yellow'].includes(role)?'IC '+colorNames[role]+'輸出':
    role==='unknown'?'用途待查':pinLabels[role];
  const terminals={'box:live':'接線盒 · 火線 L（開關前）','box:control':'接線盒 · 控制線 L′','box:neutral':'接線盒 · N',
    'ic:red':'控制器 IC · 紅線（L′ 輸入）','ic:neutral':commonLabel,'ic:common':commonLabel,
    'ic:blue':'控制器 IC · 藍線輸出','ic:yellow':'控制器 IC · 黃線輸出','ic:white':'控制器 IC · 白線輸出'};
  const choices=sheets.choices(project);
  const devices=(project.panel || window.PanelModel.createDefault([])).devices.filter(d=>d.kind==='branch');
  const names=new Map(),used=new Set(),original=new Set(project.rooms.map(r=>r.name)),nameNotes=[];
  for(const room of project.rooms) {
    let display=room.name, suffix=2;
    if(used.has(display)){
      do {display=room.name+'（'+suffix+++'）';} while(used.has(display)||original.has(display));
      nameNotes.push({roomId:room.id,name:room.name,display});
    }
    names.set(room.id,display);used.add(display);
  }
  const sourceRooms=new Map();
  function roomInfo(id) {
    if(sourceRooms.has(id))return sourceRooms.get(id);
    const state=P.roomSnapshot(project,id).layout;
    const physical=L.evaluate(state,0,false);
    const schedule=L.constructionWireSchedule(state,physical.conductorShorts);
    const condition=project.rooms.find(room=>room.id===id);
    const device=project.panel?.devices.find(d=>d.id===condition.branchId);
    const repairWires=new Set(physical.conductorShorts.map(s=>s.wireId));
    const fieldColors=repairWires.size?window.LayoutPlanning.wireColors({...state,wires:state.wires.filter(w=>!repairWires.has(w.id))},nColor):{};
    const stageResults=L.stageSummary(state);
    const lamps=new Map(state.lamps.map(lamp=>[lamp.id,lamp]));
    const endLabel=pin=>{
      const [kind,id,side]=pin.split(':');
      if(kind==='lamp')return window.LampNumbers.label(lamps.get(id))+' · '+side.toUpperCase()+' 端';
      return terminals[pin] || physical.ports[pin].label;
    };
    const roles=new Map(), byPin=new Map();
    for(const w of state.wires){
      const ends=[w.from,w.to],{anchors,role,short,group,number}=schedule.get(w.id);
      const tied=anchors.length>1 && !anchors.every(pin=>['box:live','box:control'].includes(pin));
      const fault=short?P.shortCircuitCause(short.reasonCode)+(device?.tripReason===short.reasonCode?'，分路已跳脫。':'，此來源帶電時會造成分路跳脫。'):
        tied?'不同來源經導線相連，請核對接線。':'';
      // Only an actual, explicitly recorded field colour can override the
      // inferred colour. Project neutral and factory leads retain their own rules.
      const expectedColor=role==='live'?'red':role;
      const insulationColor=w.color && !['com','neutral'].includes(role) && w.color!==expectedColor?w.color:null;
      const label=insulationColor?colorNames[insulationColor]+'線（'+functionalName(role)+'）':pinLabels[role];
      const paint=fieldColors[w.id] || (short?{kind:role,color:role==='com'?'black':w.color}:null);
      roles.set(w.id,{role,anchors,fault,shortCircuit:Boolean(short),insulationColor,label,group,number,paint});
      for(const [index,pin] of ends.entries()){
        if(!byPin.has(pin))byPin.set(pin,[]);
        byPin.get(pin).push({wireId:w.id,port:ends[1-index],label:endLabel(ends[1-index]),role,insulationColor});
      }
    }
    // The two saved aliases are landing points on one factory lead.
    const commonMissing=!state.wires.some(w=>isCommon(w.from)!==isCommon(w.to));
    const info={commonMissing,state,lamps,profile:L.profileFor(state),physical,roles,byPin,endLabel,connections:P.lampConnections(state),
      stages:stageResults.map(result=>new Map(result.lamps.map(l=>[l.id,l])))};
    sourceRooms.set(id,info);return info;
  }
  function pinInfo(info,pin) {
    const peers=info.byPin.get(pin)||[],roles=new Set(peers.map(peer=>peer.role));
    const role=!peers.length?'missing':roles.size===1?peers[0].role:
      [...roles].every(role=>role==='com'||role==='neutral')?'neutral':'unknown';
    const colors=[...new Set(peers.map(p=>p.insulationColor).filter(Boolean))];
    const insulationColor=colors.length===1 && peers.every(p=>p.insulationColor===colors[0])?colors[0]:null;
    const label=!colors.length?pinLabels[role]:insulationColor?colorNames[insulationColor]+'線（'+functionalName(role)+'）':
      functionalName(role)+'（含'+colors.map(c=>colorNames[c]+'線').join('、')+'）';
    return {role,label,insulationColor,peers,wireIds:peers.map(p=>p.wireId)};
  }
  function completeMissingPinAdvice(pins,side) {
    const pin=pins[side];
    if(pin.role!=='missing') return;
    const other=pins[side==='a'?'b':'a'];
    if(['white','blue','yellow'].includes(other.role)) {
      pin.expectedRole='neutral';
      pin.hint='設計上這一端要接 N 線。請和屋主確認後再施工。';
    } else {
      pin.expectedRole=null;
      pin.hint='這一端還沒畫線，請和屋主確認接法後再施工。';
    }
  }
  function section(base) {
    const info=roomInfo(base.id),owner=project.rooms.find(r=>r.id===base.id),branch=devices.find(d=>d.id===owner.branchId);
    const loads=base.loads.map(original=>{
      const lamp=info.lamps.get(original.id),pins={a:pinInfo(info,'lamp:'+lamp.id+':a'),b:pinInfo(info,'lamp:'+lamp.id+':b')};
      completeMissingPinAdvice(pins,'a');
      completeMissingPinAdvice(pins,'b');
      const missing=['a','b'].filter(side=>pins[side].role==='missing').map(s=>s.toUpperCase());
      const connection=info.connections.get(lamp.id),ratings=info.stages.map(s=>s.get(lamp.id));
      const stages=ratings.every(l=>/^stage-output-(active|inactive)$/.test(l.reasonCode))?
        info.profile.stages.flatMap((outputs,i)=>outputs.includes(ratings[0].source?.split(':')[1])?[i+1]:[]):[];
      let acceptance;
      if(missing.length) acceptance=missing.join('、')+' 端還沒接，請和屋主確認接法後再驗收。';
      else if(stages.length)acceptance=(branch?'':'接妥 IC 分路後，')+'開關切到第 '+stages.join('、')+' 段時這盞會亮。';
      else if(connection==='direct')acceptance='燈具直接供電，請依實際火線與開關接法驗收。';
      else acceptance='接線待確認，請核對燈具兩端及控制器電源後再驗收。';
      return {id:lamp.id,number:lamp.number,name:lamp.name,label:window.LampNumbers.label(lamp),quantity:lamp.quantity||1,watts:lamp.watts,
        branchId:connection.startsWith('ic')?owner.branchId:null,branch:original.branch,connection,
        aRole:pins.a.role,bRole:pins.b.role,pins,missing,stages,acceptance};
    });
    const routes=base.routes.map(w=>{
      const {role,anchors,fault,shortCircuit,label,insulationColor,group,number,paint}=info.roles.get(w.id),ends=[w.from,w.to];
      let note=fault;
      if(role==='com' && !note){
        const other=ends.find(pin=>!isCommon(pin));
        if(other==='box:neutral')note=commonLabel+'已接 N。';
        else if(anchors.length===1 && anchors[0]==='box:neutral')note=commonLabel+'已接 N。此段'+(other?'連到'+info.endLabel(other):'連接同一共用端的兩個既有落點')+'。';
        else if(anchors.some(pin=>pin==='box:live'||pin==='box:control'))note=commonLabel+'接到火線，請核對接法。';
        else note=commonLabel+'尚未接到 N，請核對接法。';
      }
      if(insulationColor)note=[note,'此條線的外皮指定為'+colorNames[insulationColor]+'色。'].filter(Boolean).join(' ');
      const lampIds=[...new Set(ends.filter(p=>p.startsWith('lamp:')).map(p=>p.split(':')[1]))];
      return {id:w.id,from:w.from,to:w.to,fromLabel:info.endLabel(w.from),toLabel:info.endLabel(w.to),
        kind:role==='com'?'com':paint?paint.kind:w.kind,color:role==='com'?'black':paint?paint.color:w.color,role,group,number,label,insulationColor,note,fault,shortCircuit,lampIds,path:w.path,
        points:w.points.map(({x,y})=>({x,y}))};
    });
    const symbols=base.symbols.map(symbol=>symbol.id?{...symbol,ports:symbol.ports.map(p=>({...p,role:pinInfo(info,p.id).role}))}:symbol.key==='ic:ic'?{...symbol,commonMissing:info.commonMissing}:symbol);
    return {id:base.id,name:names.get(base.id),branchId:owner.branchId||null,branchName:branch?.name||'未指派',modelLabel:info.profile.modelLabel,
      profileLabel:info.profile.typeLabel,profileId:info.profile.id,nColor,quantity:loads.reduce((sum,l)=>sum+l.quantity,0),room:base.room,
      width:base.width,height:base.height,units:base.units,roomHeight:base.roomHeight,lampDrop:base.lampDrop,
      outline:base.outline,symbols,loads,routes,commonMissing:info.commonMissing};
  }
  const rooms=choices[0].options.flatMap(({value})=>sheets.build(project,value).rooms.map(section));
  const panelShorts=window.PanelModel.shortWireSchedule(project.panel);
  const panelPorts=panelShorts.length?new Map(window.PanelModel.ports(project.panel).map(p=>[p.id,p])):null;
  function panelEnd(id) {
    const port=panelPorts.get(id);
    const device=project.panel.devices.find(d=>d.id===port.deviceId);
    return (device?.name || (port.deviceId==='supply'?'進線電源':'負載'))+' · '+port.label;
  }
  const branches=choices[1].options.map(({value})=>{
    const branch=sheets.build(project,value),id=value.slice('branch:'.length),d=devices.find(item=>item.id===id);
    const sections=branch.rooms.map(section);
    const roomIds=project.panel?project.rooms.filter(room=>room.branchId===id).map(room=>room.id):[];
    const shortWires=panelShorts.filter(w=>w.branchIds.includes(id)).map(w=>({
      id:w.id,number:w.number,fromLabel:panelEnd(w.from),toLabel:panelEnd(w.to)
    }));
    return {id,name:d.name,shortWires,example:Boolean(branch.example),modelLabel:d.model==='bh-1p20'?'士林 BH 1P 20 A':'照明分路斷路器',
      ratingAmps:d.model==='bh-1p20'?window.PanelProtection.ratedAmps:null,roomIds,
      quantity:sections.reduce((sum,s)=>sum+s.quantity,0),sections};
  });
  const updatedAt=project.updatedAt;
  const timestamp=Number.isFinite(updatedAt) && updatedAt>0 && Number.isFinite(new Date(updatedAt).getTime())?{updatedAt}:{};
  return {name:project.name||'照明施工圖',...timestamp,nColor,hasPanel:Boolean(project.panel),nameNotes,rooms,branches};
}
