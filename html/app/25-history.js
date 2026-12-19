"use strict";
// Snapshots omit credentials. Reinsert only credentials from the freshly
// read startup file and keep their order relative to SNMP enablement.
function splitVersion(txt){
  var safe=[],secrets=[];
  checkBackup(txt).split("\n").forEach(function(line){
    if(!line.trim())return;
    if(/^\s*(?:passwd|snmp\s+community)\b/i.test(line))secrets.push(line);
    else safe.push(line);
  });
  return {body:safe.join("\n"),credentials:secrets};
}
function restoreVersion(snapshot,current){
  var saved=splitVersion(snapshot),now=splitVersion(current);
  if(saved.credentials.length)throw Error("本地版本包含凭据，拒绝载入");
  return checkBackup(now.credentials.concat(saved.body).join("\n"));
}
function historyDialog(){
  if(cfgReading||$("cfgwrite").disabled)return toast("请先读取启动配置","err");
  var key="versions:"+S.info.mac_address,versions=[];
  if(!S.info.mac_address)return toast("暂时无法识别交换机，请刷新后重试","err");
  try{
    versions=JSON.parse(localRead(key)||"[]");
    if(!Array.isArray(versions)||versions.some(function(r){return !r||typeof r.body!=="string"||!Number.isFinite(r.at)}))throw Error();
  }catch(e){return toast("本地版本数据无法读取","err")}
  var body=h("div",{},[h("p",{class:"note ops-note",text:"在本浏览器保留最多 5 份已保存的启动配置，超出后移除最旧版本。保留网络地址和端口名称，排除管理员密码和 SNMP 团体字串。载入时沿用当前启动配置的凭据。仅在可信设备上使用。"})]);
  if(!versions.length)body.appendChild(h("p",{text:"尚未创建版本"}));
  versions.forEach(function(v,i){
    body.appendChild(h("div",{class:"history-row"},[
      h("strong",{},[document.createTextNode(new Date(v.at).toLocaleString()),h("small",{text:v.body.split("\n").length+" 条配置"})]),
      h("button",{class:"ctl",text:"对比并载入",onclick:function(){
        reviewBackup(v.body,true,true);
      }}),
      h("button",{class:"ctl",text:"删除",onclick:function(){
        confirmModal("删除这个本地版本？","不会修改交换机。",function(){
          versions.splice(i,1);if(localWrite(key,JSON.stringify(versions)))historyDialog();
        });
      }})
    ]));
  });
  modal("本地版本",body,[
    h("button",{class:"ctl",text:"关闭",onclick:closeModal}),
    h("button",{class:"ctl pri",text:"保存当前启动版本",onclick:async function(){
      this.disabled=true;
      try{
        var snapshot=splitVersion(await savedConfig()).body;
        if(!snapshot)throw Error("没有可保存的非凭据配置");
        if(versions[0]&&versions[0].body===snapshot)throw Error("与最新版本一致");
        if(!body.isConnected||!$("mback").classList.contains("show"))return;
        var next=[{at:Date.now(),body:snapshot}].concat(versions).slice(0,5);
        if(localWrite(key,JSON.stringify(next)))historyDialog();
      }catch(e){toast(e.message,"err")}finally{this.disabled=false}
    }})
  ]);
}
$("cfgHistory").onclick=historyDialog;
// Never serialize a raw API object. New fields remain private by default.
function reportData(info,ports,ops,monitor){
  return {
    generated:new Date().toISOString(),model:info.hw_ver,version:info.sw_ver,build:info.build_id,layout:info.layout,
    temperatureC:parseFloat(info.chip_temp),uptimeSeconds:Number(monitor.uptime),
    guardResets:info.session_timeout_corruptions,trialSeconds:ops.trial,
    ports:ports.map(function(p){
      return {port:p.portNum,enabled:!!p.enabled,sfp:!!p.isSFP,speed:LINKS[p.link],
        rxErrors:BigInt(p.rxB).toString(),txErrors:BigInt(p.txB).toString()};
    }),
    events:ops.events.map(function(e){
      return {port:e.port,before:LINKS[e.before],after:LINKS[e.after],ageSeconds:Number(e.age),frequent:!!e.frequent};
    })
  };
}
$("reportGet").onclick=async function(){
  var output=$("reportState");
  this.disabled=true;output.textContent="正在读取运行状态…";
  try{
    var data=await Promise.all(["/information.json","/status.json","/ops.json","/monitor.json"].map(getJSON));
    var report=reportData.apply(null,data);
    var a=h("a",{download:"switch-diagnostics-"+Date.now()+".json"});
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));
    a.click();setTimeout(function(){URL.revokeObjectURL(a.href)},1000);
    output.textContent="已生成 "+report.ports.length+" 个端口的报告";
  }catch(e){output.textContent="状态读取不完整，未生成报告"}finally{this.disabled=false}
};
