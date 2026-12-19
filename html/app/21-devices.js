"use strict";
// Resolve prefixes locally. Only load the compressed MA-L subset on demand.
var brandTable=null,brandRequest=null;
function parseBrands(raw){
  var table=Object.create(null);
  raw.split("\n").forEach(function(line){
    var split=line.lastIndexOf(" "),prefixes=line.slice(split+1);
    if(split<=0||prefixes.length%6||!/^[A-F0-9]+$/.test(prefixes))return;
    for(var i=0;i<prefixes.length;i+=6)table[prefixes.slice(i,i+6)]=line.slice(0,split);
  });
  return table;
}
function loadBrands(){
  if(!brandRequest)brandRequest=getText("/oui.txt").then(function(raw){
    brandTable=parseBrands(raw);
  }).catch(function(){brandRequest=null});
  return brandRequest;
}
function macKey(mac){return mac.replace(/[:-]/g,"").toUpperCase()}
function deviceBrand(mac){
  var key=macKey(mac);
  if(!/^[A-F0-9]{12}$/.test(key))return "地址未知";
  var n=parseInt(key.slice(0,2),16);
  if(n&1)return "组播地址";
  if(n&2)return "本地管理地址";
  return brandTable?(brandTable[key.slice(0,6)]||"厂商未知"):"厂商未读取";
}
function deviceNote(mac){return localRead("note:"+macKey(mac))}
function deviceButton(mac){
  var note=deviceNote(mac),brand=deviceBrand(mac);
  return h("button",{class:"client-name",title:"编辑设备备注",text:(note?note+" · ":"")+brand+" ✎",onclick:function(){
    var field=h("input",{class:"in",maxlength:"32",placeholder:"例如 客厅电视","aria-label":"设备备注"});
    field.value=note;
    modal("设备备注",h("div",null,[h("p",{class:"mono",text:mac+" · "+brand}),field,
      h("p",{class:"note ops-note",text:"备注仅存于本浏览器，留空删除。厂商按常见 MAC 前缀推测，可能是网卡厂商。"})]),[
      h("button",{class:"ctl",text:"取消",onclick:closeModal}),
      h("button",{class:"ctl pri",text:"保存备注",onclick:function(){
        if(localWrite("note:"+macKey(mac),field.value.trim())){closeModal();l2Render()}
      }})
    ]);
  }});
}
function memberMode(d,bit){
  if(!d||!Number.isFinite(parseInt(d.members,16))||!Number.isFinite(parseInt(d.pvid,16)))return null;
  var m=parseInt(d.members,16),mask=1<<bit;
  return {role:!(m&mask)?0:(m>>10)&mask?1:2,pvid:!!(parseInt(d.pvid,16)&mask)};
}
function roleText(mode){
  return mode?["非成员","不带标签","带标签"][mode.role]+(mode.pvid?" · 默认 VLAN":""):"读取失败";
}
function mapInspect(row,port,v,d){
  var box=row.querySelector(".map-hint"),others=maskToPorts(parseInt(d.members,16)).filter(function(n){return n!==port});
  var role=memberMode(d,S.physToLog[port-1]);
  var same=!box.hidden&&box.dataset.port===String(port);
  box.hidden=same;box.dataset.port=port;
  row.querySelectorAll(".map-ports button").forEach(function(btn,i){
    btn.setAttribute("aria-pressed",!same&&i+1===port);
  });
  box.textContent="端口 "+port+" · "+roleText(role);
  if(role.role)box.textContent+="。"+(others.length?"同属 VLAN "+v.id+" 的其他端口为 "+rangeStr(others)+"。实际互通还受隔离和过滤策略影响。":"此 VLAN 没有其他前面板成员。");
}
function addMapRow(v,d,mgmt){
  var row=h("div",{class:"map-row"}),ports=h("div",{class:"map-ports"});
  row.appendChild(h("button",{class:"text-action",text:"VLAN "+v.id+(v.id===mgmt?" · 管理":"")+(v.name?" · "+v.name:""),onclick:function(){
    openPane("vlan-editor");$("vchoice").value=v.id;vlanLoad();window.scrollTo(0,0);
  }}));
  for(let i=0;i<S.n;i++){
    var mode=memberMode(d,S.physToLog[i]),label="端口 "+(i+1)+" · "+roleText(mode);
    var button=h("button",{type:"button","aria-pressed":"false",class:(mode?"role"+mode.role:"role-err")+(mode&&mode.pvid?" native":""),title:label,"aria-label":label,text:mode?i+1:"?"});
    button.disabled=!mode;
    button.onclick=function(){mapInspect(row,i+1,v,d)};
    ports.appendChild(button);
  }
  row.appendChild(ports);row.appendChild(h("div",{class:"map-hint note",hidden:""}));$("vmap").appendChild(row);
}
$("mapSwitch").onclick=function(e){
  if(e.target.tagName!=="BUTTON")return;
  var list=e.target===this.lastElementChild;
  $("vmap").hidden=$("mapLegend").hidden=list;$("vlist").hidden=!list;
  this.querySelectorAll("button").forEach(function(b){
    b.classList.toggle("on",b===e.target);b.setAttribute("aria-pressed",b===e.target);
  });
};
