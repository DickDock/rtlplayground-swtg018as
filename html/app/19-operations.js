"use strict";
// The device owns the deadline. Local ticks only update the banner.
var trialTimer,opsSeq=0,snmpBase;
function trialSync(seconds){
  clearTimeout(trialTimer);
  $("trialBar").hidden=!seconds;
  $("saveBtn").disabled=$("trialStart").disabled=!!seconds;
  if(!seconds){trialTimer=null;return;}
  var end=Date.now()+seconds*1000;
  function tick(){
    var left=Math.max(0,Math.ceil((end-Date.now())/1000));
    $("trialLabel").textContent=left?"配置试用 · "+left+" 秒后重启恢复":"试用已到期，请通过原管理地址重新连接并核对配置";
    $("trialKeep").disabled=!left;
    if(left)trialTimer=setTimeout(tick,1000);
  }
  tick();
}
$("trialStart").onclick=function(){
  if(S.dirty||cfgEdited())return toast("请先处理尚未保存的修改","err");
  confirmModal("开启 90 秒试用？","请确认已保存的启动配置能正常联网。超时会重启交换机，丢弃所有未保存的修改。",function(){
    beginTrial().then(opsLoad).catch(function(e){toast(e.message,"err");opsLoad()});
  });
};
$("trialKeep").onclick=function(){
  $("trialKeep").disabled=true;
  postCmd("ops keep",true).then(function(){
    opsSeq++;trialSync(0);toast("已取消自动重启。请保存配置以便重启后保留。","ok");
  }).catch(opsLoad);
};
function eventKind(e){
  var rate=[0,10,100,1000,500,10000,2500,5000];
  return !e.after?(e.frequent?"频繁掉线":"连接中断"):rate[e.before]>rate[e.after]?"速率下降":"已连接";
}
function opsEvents(events){
  var box=$("opsEvents"),lost=0,flap=0,slow=0;
  box.textContent="";
  events.forEach(function(e){
    var kind=eventKind(e),age=Number(e.age),down=kind==="速率下降";
    if(!e.after)lost++;
    if(e.frequent)flap++;
    if(down)slow++;
    var speed=e.before&&e.before!==e.after?LINKS[e.before]+" → ":"";
    box.appendChild(h("div",{class:"ops-event"},[
      h("span",{class:"badge "+(!e.after?"bad":down?"warn":"ok"),text:kind}),
      h("strong",{text:"端口 "+e.port}),
      h("span",{text:speed+(e.after?LINKS[e.after]:"断开")}),
      h("time",{text:age<60?age+" 秒前":age<3600?Math.floor(age/60)+" 分钟前":Math.floor(age/3600)+" 小时前"})
    ]));
  });
  if(!events.length)box.textContent="暂无端口变化";
  $("lostCount").textContent=lost;$("flapCount").textContent=flap;
  $("slowCount").textContent=slow;$("eventTotal").textContent=events.length;
  navCount("ops",lost+slow);
}
function ledSet(m){
  postCmd("ops led "+m,true).then(function(){
    if(m===0||m==="x")lampDraft=null;
    return opsLoad();
  },opsLoad);
}
$("ledNormal").onclick=function(){ledSet(0)};
$("ledDark").onclick=function(){ledSet("x")};
function renderLed(d){
  $("ledControls").hidden=d.dark==null;
  $("ledState").textContent=d.dark==null?"当前机型不支持":d.locate?"正在定位端口 "+d.locate+" · 剩余 "+d.remaining+" 秒":d.dark?"端口灯已关闭":"正常显示";
  if(d.dark==null)return;
  $("ledDark").disabled=!!d.dark&&!d.locate;
  $("ledNormal").disabled=!d.dark&&!d.muted&&!d.locate;
  if(d.muted&&!d.dark&&!d.locate)$("ledState").textContent="部分端口已关闭灯光";
  lampRender(d.muted);
  var box=$("ledPorts");
  if(!box.children.length)for(let i=1;i<=9;i++)
    box.appendChild(h("button",{class:"ctl",text:"端口 "+i,onclick:function(){ledSet(i)}}));
  Array.from(box.children).forEach(function(b,i){b.classList.toggle("locating",i+1===d.locate)});
}
function renderSnmp(d){
  $("snmpControls").hidden=d.snmp==null;
  $("snmpState").textContent=d.snmp==null?"此固件不支持":d.snmp?"运行中":"已关闭";
  if(d.snmp==null)return;
  if(!snmpBase||(!$("snmpCommunity").value&&$("snmpOn").checked===!!snmpBase.snmp&&
      $("snmpContact").value===snmpBase.contact&&$("snmpLocation").value===snmpBase.location)){
    $("snmpOn").checked=!!d.snmp;
    $("snmpLocation").value=d.location;$("snmpContact").value=d.contact;
    snmpBase=d;
  }
}
function snmpCommands(base,on,key,contact,location){
  var cmds=[];
  if(!on&&base.snmp)cmds.push("snmp off");
  if(on&&!base.snmp&&(!key||key==="public"))throw Error("开启前请设置新的非默认团体字串");
  if(key){
    if(!/^[!-~]{1,16}$/.test(key))throw Error("团体字串须为 1–16 个可打印 ASCII 字符，不含空格");
    cmds.push("snmp community "+key);
  }
  [contact,location].forEach(function(v,i){
    var field=i?"location":"contact";
    v=v.trim().replace(/ +/g," ");
    if(/[^ -~]|["\\]/.test(v)||v.length>23)throw Error("联系人和位置限 23 个可打印 ASCII 字符，不支持双引号和反斜杠");
    if(v!==base[field])cmds.push("snmp "+field+(v?" "+v:""));
  });
  if(on&&!base.snmp)cmds.push("snmp on");
  return cmds;
}
$("snmpApply").onclick=function(){
  var cmds;
  try{cmds=snmpCommands(snmpBase,$("snmpOn").checked,$("snmpCommunity").value,$("snmpContact").value,$("snmpLocation").value)}
  catch(e){return toast(e.message,"err")}
  if(!cmds.length)return toast("没有修改");
  confirmModal("应用 SNMP 设置？","修改立即生效。保存配置后，团体字串将以明文写入启动配置。",function(){
    $("snmpApply").disabled=true;
    postCmds(cmds).catch(function(){toast("部分设置可能已生效，请核对","err")}).then(function(){
      $("snmpCommunity").value="";snmpBase=null;$("snmpApply").disabled=false;opsLoad();
    });
  });
};
function opsLoad(){
  var seq=++opsSeq;
  return getJSON("/ops.json").then(function(d){
    if(seq!==opsSeq)return;
    $("opsError").hidden=true;
    trialSync(d.trial);renderLed(d);renderSnmp(d);opsEvents(d.events);
    $("opsTime").textContent=new Date().toLocaleTimeString()+" 更新";
    if(curTab==="ops"&&!$("ops-peers").closest(".card").hidden)return peerLoad();
  }).catch(function(){if(seq===opsSeq)$("opsError").hidden=false});
}
var opsPoll=new Poller(opsLoad,5000);
tabHooks.ops={enter:function(){opsPoll.start()},leave:function(){
  opsPoll.stop();opsSeq++;peerSeq++;snmpBase=null;$("snmpCommunity").value="";
}};
$("opsRefresh").onclick=opsLoad;
$("goBackup").onclick=function(){showTab("system");openPane("system-config");window.scrollTo(0,0)};

function savedConfig(){return getText("/config").then(function(s){return s.split("\0")[0].replace(/\r\n?/g,"\n")})}
$("cfgExport").onclick=function(){
  confirmModal("下载启动配置？","备份可能包含明文密码和团体字串，请妥善保管。未保存的修改不会导出。",function(){
    savedConfig().then(function(s){
      var a=h("a",{download:"switch-"+new Date().toISOString().slice(0,10)+".txt"});
      a.href=URL.createObjectURL(new Blob([s],{type:"text/plain"}));a.click();
      setTimeout(function(){URL.revokeObjectURL(a.href)},1000);
    }).catch(function(){toast("下载失败","err")});
  });
};
// Keep ordering and duplicates. Trim the shared prefix/suffix of large edits.
function configDiff(before,after){
  var a=cfgText(before).split("\n"),b=cfgText(after).split("\n"),i=0;
  while(i<a.length&&a[i]===b[i])i++;
  if(i===a.length&&i===b.length)return "";
  while(a.length>i&&b.length>i&&a[a.length-1]===b[b.length-1]){a.pop();b.pop()}
  return ["从第 "+(i+1)+" 行开始"].concat(a.slice(i).map(function(l){return "− "+cmdLabel(l)}),
    b.slice(i).map(function(l){return "+ "+cmdLabel(l)})).join("\n");
}
function checkBackup(raw){
  var s=cfgText(raw);
  if(!s.trim()||/[^ -~\n]/.test(s)||new Blob([s]).size>2048||cfgLongLine(s)||invalidPassword(s))
    throw Error("备份为空、格式错误或超限。仅支持 ASCII 文本，最多 2048 字节，每行最多 126 字节。");
  s.split("\n").forEach(function(l,i){
    if(l.trim()&&!isConfCmd(confLine(l)))throw Error("无法识别第 "+(i+1)+" 行，请检查文件");
  });
  return s;
}
function reviewBackup(s,load,version){
  var before=$("cfgedit").value;
  return savedConfig().then(function(base){
    if(version){
      try{s=restoreVersion(s,base)}catch(e){toast(e.message,"err");return}
    }
    var diff=configDiff(base,s),buttons=[h("button",{class:"ctl",text:"关闭",onclick:closeModal})];
    if(load)buttons.push(h("button",{class:"ctl pri",text:"载入编辑器",onclick:function(){
      closeModal();
      if(cfgReading||$("cfgedit").value!==before)return toast("编辑器内容已变化，请重新导入","err");
      $("cfgedit").value=s;cfgBytes(true);
    }}));
    modal("对比已保存的启动配置",h("div",{},[
      h("p",{class:"small",text:"− 已保存片段　+ 新片段　凭据已隐藏。"+(load?"载入将替换编辑器内容，不会写入设备。请核对管理 IP、VLAN 和密码。":"")}),
      h("pre",{class:"cfg",text:diff||"配置一致"})
    ]),buttons);
  }).catch(function(){toast("无法读取启动配置","err")});
}
$("cfgDiff").onclick=function(){reviewBackup($("cfgedit").value,false)};
$("cfgImport").onclick=function(){$("cfgFile").click()};
$("cfgFile").onchange=function(){
  var f=this.files[0];this.value="";
  if(!f)return;
  if(cfgReading||$("cfgwrite").disabled)return toast("请先读取启动配置","err");
  if(f.size>4096)return toast("文件过大","err");
  f.text().then(function(raw){return reviewBackup(checkBackup(raw),true)}).catch(function(e){toast(e.message,"err")});
};
