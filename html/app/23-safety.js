"use strict";
// Keep the management path recoverable without silently arming a reboot.
var arming=false;
async function beginTrial(stillOpen){
  if(arming||trialTimer)throw Error("试用已开启或正在启动");
  if(S.dirty||cfgEdited())throw Error("请先处理尚未保存的修改");
  arming=true;$("trialStart").disabled=true;
  try{
    var r=await Promise.all([savedConfig(),getText("/cmd_log")]);
    if(!r[0].trim()||!/^@\d+\n/.test(r[1])||hasConfCmd(r[1].split("\0")[0])||S.dirty||cfgEdited())
      throw Error("启动配置为空或仍有未保存的修改，请先检查配置");
    if(stillOpen&&!stillOpen())return;
    try{await postCmd("ops trial",true)}
    catch(e){
      // A lost acknowledgement may still have started the device timer.
      await opsLoad();
      throw Error("试用未能确认，未下发配置。请检查交换机倒计时");
    }
    opsSeq++;trialSync(90);
  }finally{arming=false;$("trialStart").disabled=!!trialTimer}
}
function reviewChange(title,description,apply,commands){
  var body=h("div",{},[h("p",{text:description})]);
  if(commands)body.appendChild(h("pre",{class:"change-list",text:commands.map(cmdLabel).join("\n")}));
  body.appendChild(h("p",{class:"audit-note",text:trialTimer?
    "当前处于配置试用中。请在倒计时结束前确认保留。":
    "此操作可能中断管理连接。建议先试用，超时未确认将重启并恢复已保存的启动配置。请确保该配置可正常联网。"}));
  var buttons=[h("button",{class:"ctl",text:"取消",onclick:closeModal}),
    h("button",{class:"ctl"+(trialTimer?" pri":""),text:trialTimer?"应用修改":"直接应用",onclick:function(){
      if(arming)return;
      closeModal();return apply();
    }})];
  if(!trialTimer)buttons.push(h("button",{class:"ctl pri",text:"试用 90 秒并应用",onclick:async function(){
    if(arming)return;
    buttons.forEach(function(b){b.disabled=true});
    function stillOpen(){return body.isConnected&&$("mback").classList.contains("show")}
    try{await beginTrial(stillOpen)}catch(e){
      buttons.forEach(function(b){b.disabled=false});toast(e.message,"err");return;
    }
    if(!stillOpen())return;
    closeModal();return apply();
  }}));
  modal(title,body,buttons);
}
function auditConfig(text,count){
  var notes=new Set(),vl=new Map(),pvid=new Map(),off=new Set(),isolated=new Set(),ing=new Map(),mgmt=0;
  function port(p){return Number.isInteger(p)&&p>=1&&p<=count}
  text.split(/\r?\n/).forEach(function(raw,i){
    var line=confLine(raw);
    if(!line)return;
    if(!isConfCmd(line)){notes.add("第 "+(i+1)+" 行无法识别");return}
    var a=line.split(" "),id=Number(a[1]);
    if(a[0]==="vlan"){
      if(id>4094||(!id&&a[2]!=="mgmt"))notes.add("第 "+(i+1)+" 行 VLAN ID 超出范围");
      if(a[2]==="mgmt"){mgmt=id;return}
      var members=new Map();
      if(a[2]!=="d")a.slice(2).forEach(function(token){
        if(!/^\d+t?$/.test(token))return;
        var n=parseInt(token,10);
        if(!port(n)&&n!==0)notes.add("VLAN "+id+" 的端口 "+n+" 不存在");
        if(members.has(n))notes.add("VLAN "+id+" 重复指定端口 "+n);
        members.set(n,token.endsWith("t"));
      });
      vl.set(id,members);
    }
    if(a[0]==="pvid")pvid.set(id,Number(a[2]));
    if(a[0]==="port"&&a[2]!=="name"){if(a[2]==="off")off.add(id);else off.delete(id)}
    if(a[0]==="isolate"){
      if(a[2]!=="off"&&!a.slice(2).includes("0"))isolated.add(id);else isolated.delete(id);
    }
    if(a[0]==="ingress")a.slice(1).forEach(function(s){
      if(s.length===1)for(var j=1;j<=count;j++)ing.set(j,s);
      else ing.set(parseInt(s,10),s.slice(-1));
    });
  });
  isolated.forEach(function(n){notes.add("端口 "+n+" 的隔离规则未包含管理 CPU")});
  pvid.forEach(function(v,n){
    if(!port(n)||v<1||v>4094)notes.add("端口 "+n+" 的 PVID 设置超出范围");
    if(vl.has(v)?!vl.get(v).has(n):v!==1)notes.add("端口 "+n+" 未加入其默认 VLAN "+v);
    if(ing.get(n)==="t")notes.add("端口 "+n+" 仅接收带标签流量，普通无标签流量无法使用 PVID");
  });
  if(mgmt){
    var members=vl.get(mgmt);
    if(!members&&mgmt!==1)notes.add("未找到管理 VLAN "+mgmt+" 的成员配置");
    if(members&&!Array.from(members.keys()).some(function(n){return port(n)&&!isolated.has(n)&&!off.has(n)}))
      notes.add("管理 VLAN "+mgmt+" 没有可用的前面板管理端口");
  }
  return Array.from(notes);
}
$("cfgCheck").onclick=function(){
  if(cfgReading||$("cfgwrite").disabled)return toast("请先读取启动配置","err");
  var text=$("cfgedit").value,notes=auditConfig(text,S.n||9);
  if(!text.trim()||new Blob([cfgText(text)]).size>2048||cfgLongLine(text)||invalidPassword(text))notes.unshift("请检查配置长度、空文件和密码格式");
  modal("启动配置检查",h("div",{},[
    h("p",{class:notes.length?"audit-note":"change-list",text:notes.join("\n")||"未发现已知冲突"}),
    h("p",{class:"note",text:"仅检查编辑器中的配置。实际可达性还取决于接线、上游 VLAN 和终端设置。"})
  ]),[h("button",{class:"ctl",text:"关闭",onclick:closeModal})]);
};
