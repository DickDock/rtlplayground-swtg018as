"use strict";
var policy=null,sourcePort=1,policySeq=0;
function readPolicy(){
  return getJSON("/policy.json").then(function(d){
    if(!d.ports.length||!Number.isInteger(Number(d.priority)))throw Error("policy");
    byPort(d.ports).forEach(function(p,i){
      if(p.portNum!==i+1||!Number.isInteger(p.logPort)||p.logPort<0||p.logPort>8||
        !Number.isInteger(p.allow)||p.allow<0||p.allow>1023)throw Error("port");
      p.level=(Number(d.priority)>>>(3*p.logPort))&7;
    });
    return d;
  });
}
function ingressRead(){
  function show(d){
    S.ports.forEach(function(p){
      var row=d&&d.ports[p.portNum-1],key=row&&["v_ing_all","v_ing_t","v_ing_u"][row.ingress];
      $("ingCurrent"+p.portNum).textContent=key?"当前 · "+t(key):"当前规则未知";
    });
  }
  return readPolicy().then(show).catch(function(){show(null)});
}
function isolationCommand(src,targets,total){
  // The parser reserves physical port 0 for the management CPU.
  if(!(src.allow&512))throw Error("CPU access");
  return "isolate "+src.portNum+(targets.length===total-1?" off":" 0"+(targets.length?" "+targets.join(" "):""));
}
function policyTargets(){
  return policy.ports.filter(function(p){
    return p.portNum!==sourcePort&&$("dest"+p.portNum).checked;
  }).map(function(p){return p.portNum});
}
function policyChanged(){
  var src=policy.ports[sourcePort-1];
  $("isoApply").disabled=!(src.allow&512)||policy.ports.every(function(p){
    return p===src||$("dest"+p.portNum).checked===!!(src.allow&(1<<p.logPort));
  });
  $("qosApply").disabled=Number($("qosLevel").value)===src.level;
}
function policyRender(){
  var src=policy.ports[sourcePort-1];
  $("policyPorts").textContent=$("destinations").textContent="";
  $("policyEditor").hidden=false;
  $("isoSource").textContent="来自端口 "+sourcePort;
  $("policyState").textContent=src.allow&512?"选择下方的转发目标和默认优先级。切换来源端口会重置未应用的选择。":"该端口当前未允许管理 CPU，网页已禁用隔离修改。";
  policy.ports.forEach(function(p){
    var n=p.portNum;
    $("policyPorts").appendChild(h("button",{text:"端口 "+n,"aria-pressed":p===src,onclick:function(){
      if(n!==sourcePort){sourcePort=n;policyRender()}
    }}));
    if(src===p)return;
    var cb=h("input",{id:"dest"+n,type:"checkbox",onchange:policyChanged});
    cb.checked=!!(src.allow&(1<<p.logPort));
    $("destinations").appendChild(h("label",{},[cb,h("span",{text:"端口 "+n})]));
  });
  $("qosLevel").value=String(src.level);
  var w=Number(policy.weights),top=["802.1p","端口","DSCP","ACL","SVLAN"].filter(function(_,i){return ((w>>>(5*i))&31)===16});
  $("qosSource").textContent="优先级来源 · "+(top.length===1&&w===Number(policy.weights2)?top[0]+" 优先":"自定义权重");
  policyChanged();
}
function policyLoad(){
  var seq=++policySeq;
  $("policyEditor").hidden=true;$("policyPorts").textContent="";
  $("policyState").textContent="正在读取端口策略…";
  return readPolicy().then(function(d){
    if(seq!==policySeq)return;
    policy=d;policyRender();
    var sel=$("advPort"),old=sel.value;sel.textContent="";
    d.ports.forEach(function(p){sel.appendChild(h("option",{value:p.portNum,text:"端口 "+p.portNum}))});
    if(old)sel.value=old;
  }).catch(function(){
    if(seq===policySeq)$("policyState").textContent="策略读取失败，请重新读取。";
  });
}
function policyApply(qos){
  var src=policy.ports[sourcePort-1],targets=policyTargets(),level=$("qosLevel").value;
  var cmd=qos?"qos port "+sourcePort+" "+level:isolationCommand(src,targets,policy.ports.length);
  var detail=qos?"将端口 "+sourcePort+" 的默认优先级设为 "+level:
    "端口 "+sourcePort+" 允许转发到 "+(targets.length?"端口 "+rangeStr(targets)+" 和管理 CPU":"管理 CPU，禁止转发到其他端口")+"。可能中断经该端口的连接。";
  (qos?confirmModal:reviewChange)(qos?"修改默认优先级？":"修改转发范围？",detail,function(){
    var panel=$("tab-policy");
    panel.inert=true;
    postCmd(cmd,true).then(readPolicy).then(function(d){
      var actual=d.ports[sourcePort-1];
      var ok=qos?actual.level===Number(level):(actual.allow&512)&&d.ports.every(function(p){
        return p===actual||!!(actual.allow&(1<<p.logPort))===targets.includes(p.portNum);
      });
      policy=d;policyRender();
      if(qos)d.ports.forEach(function(p){if(p!==actual)$("dest"+p.portNum).checked=targets.includes(p.portNum)});
      else $("qosLevel").value=level;
      policyChanged();
      toast(ok?"已应用并回读确认，请保存配置":"回读结果不一致，请检查端口策略",ok?"ok":"err");
    }).catch(function(){toast("未能确认配置，请重新读取","err")}).finally(function(){panel.inert=false});
  });
}
tabHooks.policy={enter:policyLoad};
for(var qLevel=0;qLevel<8;qLevel++)$("qosLevel").appendChild(h("option",{value:qLevel,text:String(qLevel)}));
$("policyRefresh").addEventListener("click",policyLoad);
$("isoAll").addEventListener("click",function(){
  $("destinations").querySelectorAll("input").forEach(function(el){el.checked=true});
  policyChanged();
});
$("qosLevel").addEventListener("change",policyChanged);
$("isoApply").addEventListener("click",function(){policyApply(false)});
$("qosApply").addEventListener("click",function(){policyApply(true)});
