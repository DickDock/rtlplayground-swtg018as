"use strict";
var profiles={pc:["auto","on",""],nas:["auto","off",""],ap:["auto","off","4"],wan:["auto","off","5"]};
function bulkEligible(p){
  var tr=$("prow"+(p.portNum-1));
  return !p.isSFP&&!!p.enabled&&tr&&!tr.classList.contains("draft");
}
function bulkRender(){
  var box=$("bulkPorts"),selected=bulkSelection();
  box.textContent="";
  S.ports.filter(function(p){return !p.isSFP}).forEach(function(p){
    var cb=h("input",{type:"checkbox",value:p.portNum});
    cb.disabled=!bulkEligible(p);cb.checked=!cb.disabled&&selected.includes(p.portNum);
    box.appendChild(h("label",{},[cb,h("b",{text:"端口 "+p.portNum}),
      h("small",{text:!p.enabled?"已禁用":cb.disabled?"有草稿":p.link?LINKS[p.link]:"未连接"})]));
  });
}
function bulkSelection(){
  return Array.from($("bulkPorts").querySelectorAll("input:checked")).map(function(el){return Number(el.value)});
}
function bulkCommands(ids,speed,eee,mtu,prio){
  if(!ids.length)throw Error("请先选择端口");
  if(!["","auto","2g5","1g","100m full"].includes(speed)||!["","on","off"].includes(eee)||
    !/^([0-7])?$/.test(prio))throw Error("端口参数无效");
  if(mtu!==""&&(!Number.isInteger(+mtu)||+mtu<64||+mtu>16383))throw Error("MTU 需在 64–16383 之间");
  var cmds=[];
  ids.forEach(function(id){
    if(!Number.isInteger(id)||id<1||id>9)throw Error("端口无效");
    if(mtu!=="")cmds.push("mtu "+id+" "+Number(mtu));
    if(prio!=="")cmds.push("qos port "+id+" "+prio);
    if(eee)cmds.push("eee "+eee+" "+id);
    if(speed)cmds.push("port "+id+" "+speed);
  });
  if(!cmds.length)throw Error("请选择要修改的参数");
  return cmds;
}
$("bulkKind").onchange=function(){
  var profile=profiles[this.value]||["","",""];
  $("bulkSpeed").value=profile[0];$("bulkEee").value=profile[1];$("bulkPrio").value=profile[2];$("bulkMtu").value="";
};
["bulkSpeed","bulkEee","bulkPrio","bulkMtu"].forEach(function(id){
  $(id).oninput=function(){$("bulkKind").value=""};
});
$("bulkAll").onclick=function(){
  var list=Array.from($("bulkPorts").querySelectorAll("input:enabled")),all=list.every(function(x){return x.checked});
  list.forEach(function(x){x.checked=!all});
};
$("bulkApply").onclick=function(){
  var ids=bulkSelection(),cmds,status=$("bulkStatus");
  if(!$("bulkMtu").checkValidity())return $("bulkMtu").reportValidity();
  try{cmds=bulkCommands(ids,$("bulkSpeed").value,$("bulkEee").value,$("bulkMtu").value,$("bulkPrio").value)}
  catch(e){return toast(e.message,"err")}
  function valid(){return ids.every(function(id){return S.ports[id-1]&&bulkEligible(S.ports[id-1])})}
  if(!valid()){bulkRender();return toast("端口状态已变化，请重新选择","err")}
  reviewChange("批量修改 "+ids.length+" 个端口","端口 "+rangeStr(ids)+" · "+cmds.length+" 条命令。按顺序执行，失败后停止，已执行的修改仍然有效。",async function(){
    if(!valid())return toast("端口状态已变化，请重新选择","err");
    var done=0;
    $("port-batch").closest(".card").inert=true;
    try{
      for(var cmd of cmds){
        status.textContent="正在执行 "+(done+1)+" / "+cmds.length;
        await postCmd(cmd,true);done++;
      }
      status.textContent="已执行 "+done+" 条命令，请检查链路后保存";
    }catch(e){status.textContent="已确认 "+done+" 条，请核对失败位置及端口状态 · "+cmds[done]}
    finally{
      $("port-batch").closest(".card").inert=false;
      loadMtu();statusPoller.tick();eeePoller.tick();
    }
  },cmds);
};
function fillLevels(sel,max){
  sel.textContent="";
  for(var i=0;i<=max;i++)sel.appendChild(h("option",{value:i,text:String(i)}));
}
function qosRule(kind,key,target,port,weight){
  function number(v,min,max){
    if(!/^\d+$/.test(String(v))||Number(v)<min||Number(v)>max)throw Error("数值超出范围");
    return Number(v);
  }
  if(kind==="trust"&&["1p","dscp","port"].includes(target))return "qos trust "+target;
  if(kind==="sched"&&["strict","weight"].includes(target))
    return "qos sched "+number(port,1,9)+" "+number(key,0,7)+" "+(target==="strict"?"strict":number(weight,1,127));
  if(!["1p","dscp","queue"].includes(kind))throw Error("请选择有效的规则");
  return "qos "+kind+" "+number(key,0,kind==="dscp"?63:7)+" "+number(target,0,7);
}
function advForm(){
  var k=$("advKind").value,sel=$("advValue");
  if(!k)return;
  $("advPortRow").hidden=k!=="sched";$("advKeyRow").hidden=k==="trust";
  $("advLabel").textContent=({dscp:"DSCP 值", "1p":"802.1p PCP",queue:"内部优先级",sched:"出口队列"})[k]||"";
  $("advTarget").textContent=({trust:"优先采用",sched:"调度方式",queue:"目标队列"})[k]||"映射到内部优先级";
  fillLevels($("advKey"),k==="dscp"?63:7);
  if(k==="trust"||k==="sched"){
    sel.textContent="";
    (k==="trust"?[["dscp","DSCP"],["1p","802.1p"],["port","端口"]]:[["strict","严格优先"],["weight","加权"]]).forEach(function(o){
      sel.appendChild(h("option",{value:o[0],text:o[1]}));
    });
  }else fillLevels(sel,7);
  $("advHint").textContent=k==="sched"?"仅影响所选端口。严格优先可能使其他队列长时间等待。":"全局规则，影响所有端口。修改优先级来源会同时覆盖两张权重表。";
  $("advWeightRow").hidden=true;
}
$("advKind").onchange=advForm;
$("advValue").onchange=function(){$("advWeightRow").hidden=this.value!=="weight"};
$("advRead").onclick=async function(){
  var out=$("advOutput");out.hidden=false;out.textContent="正在读取…";
  try{
    var r=await api("/cmd",{method:"POST",body:"qos show"});
    if(!r.ok||!r.body.includes("DSCP -> priority"))throw Error();
    out.textContent="硬件映射 · 不包含具体加权值\n"+r.body;
  }catch(e){out.textContent="硬件映射读取失败"}
};
$("advApply").onclick=function(){
  var cmd;
  try{cmd=qosRule($("advKind").value,$("advKey").value,$("advValue").value,$("advPort").value,$("advWeight").value)}
  catch(e){return toast(e.message,"err")}
  confirmModal("应用 QoS 规则？",$("advHint").textContent+" 将执行 "+cmd,function(){
    $("advApply").disabled=true;
    postCmd(cmd).then(function(){
      $("advOutput").hidden=true;
      return policyLoad();
    }).catch(function(){}).finally(function(){$("advApply").disabled=false});
  });
};
for(var level=0;level<=7;level++)$("bulkPrio").appendChild(h("option",{value:level,text:String(level)}));
document.querySelectorAll('[data-jump="port-batch"]').forEach(function(b){b.addEventListener("click",bulkRender)});
advForm();
