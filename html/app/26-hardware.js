"use strict";
// The mask is in front-panel order. A set bit disables that port's lights.
var lampCurrent=0,lampDraft=null,lampBase=0,lampBusy=false,peerSeq=0;
function lampBits(mask){
  return Array.from({length:9},function(_,i){return (mask>>i)&1}).join("");
}
function lampRender(mask){
  $("lampCustom").hidden=!Number.isInteger(mask);
  if(!Number.isInteger(mask))return;
  lampCurrent=mask;
  var grid=$("lampGrid");
  if(!grid.children.length)for(let i=0;i<9;i++){
    grid.appendChild(h("button",{class:"ctl",onclick:function(){
      if(lampDraft==null)lampBase=lampDraft=lampCurrent;
      lampDraft^=1<<i;
      if(lampDraft===lampCurrent)lampDraft=null;
      lampRender(lampCurrent);
    }},[h("b",{text:"端口 "+(i+1)}),h("small")]));
  }
  var bits=lampBits(lampDraft==null?mask:lampDraft),conflict=lampDraft!=null&&lampBase!==mask;
  Array.from(grid.children).forEach(function(b,i){
    b.disabled=lampBusy;
    b.setAttribute("aria-pressed",bits[i]==="0");
    b.lastElementChild.textContent=bits[i]==="0"?"开启":"关闭";
  });
  $("lampApply").disabled=lampBusy||lampDraft==null||conflict;
  $("lampReset").disabled=lampBusy||lampDraft==null;
  $("lampStatus").textContent=conflict?"设备灯光设置已变化，请撤销选择后重试":lampDraft==null?"":"尚未应用";
}
$("lampReset").onclick=function(){lampDraft=null;lampRender(lampCurrent)};
$("lampApply").onclick=async function(){
  if(lampBusy||lampDraft==null)return;
  lampBusy=true;lampRender(lampCurrent);
  var target=lampDraft;
  try{
    var current=await getJSON("/ops.json");
    if(current.muted!==lampBase)throw Error("灯光状态已变化");
    await postCmd("ops mask "+lampBits(target),true);
    var actual=await getJSON("/ops.json");
    if(actual.muted!==target)throw Error("灯光设置回读不一致");
    lampDraft=null;renderLed(actual);toast("端口灯光设置已生效","ok");
  }catch(e){toast("无法确认灯光设置，请检查设备状态","err")}
  finally{lampBusy=false;lampRender(lampCurrent);opsLoad()}
};
function protectionText(stp){
  if(!stp.on)return "生成树未开启，无法通过生成树判断环路。";
  var warnings=[];
  stp.ports.forEach(function(p){
    var name=p.lag?"聚合组 "+p.lag:"端口 "+p.p;
    if(p.f&STP_PF.TRIP)warnings.push(name+" · BPDU 保护触发");
    else if(p.loop===1)warnings.push(name+" · 检测到环路，暂时阻塞");
  });
  return warnings.join("\n")||"生成树已开启，当前没有环路阻塞或 BPDU 保护记录。";
}
function peerLoad(){
  var seq=++peerSeq,box=$("peerList"),loop=$("loopSummary");
  var bridge=S.info.layout==="bridge";
  if(bridge)box.textContent="桥接版固件不支持 LLDP 邻居接收";
  return Promise.all([bridge?null:getJSON("/neighbors.json").then(function(rows){
    if(seq!==peerSeq)return;
    box.textContent=rows.length?"":"尚未收到有效的 LLDP 通告";
    rows.forEach(function(r){
      box.appendChild(h("article",{},[
        h("span",{class:"badge ok",text:"端口 "+r.port}),
        h("strong",{text:r.name||"未通告设备名"}),
        h("small",{text:r.remote?"对端接口 "+r.remote:"未提供可显示的接口名"}),
        h("small",{class:"mono",text:r.mac}),
        h("small",{text:"剩余有效期 "+r.ttl+" 秒"})
      ]));
    });
  }).catch(function(){if(seq===peerSeq)box.textContent="无法读取 LLDP 邻居，请检查设备固件"}),
    getJSON("/stp.json").then(function(d){
      if(seq!==peerSeq)return;
      loop.textContent=protectionText(d);
      loop.className=d.on&&d.ports.some(function(p){return p.loop===1||(p.f&STP_PF.TRIP)})?"audit-note":"note";
    }).catch(function(){if(seq===peerSeq)loop.textContent="生成树状态读取失败"})
  ]);
}
document.querySelectorAll('[data-jump="ops-peers"]').forEach(function(b){b.addEventListener("click",peerLoad)});
$("peerRefresh").onclick=peerLoad;
$("loopOpen").onclick=function(){showTab("links");$("stp-summary").scrollIntoView({block:"center"})};

// /eee.json orders the bits from 2.5G (MSB) down to 100M (LSB).
var ecoIds=[];
function ecoCandidates(rows,ports){
  return rows.filter(function(r){
    var p=ports.find(function(x){return x.portNum===r.portNum});
    if(!p||p.isSFP||r.isSFP||!p.enabled||r.active!==0||r.eee!=="000"||!/^[01]{3}$/.test(r.eee_lp))return false;
    var bit={2:1,3:2,6:4}[p.link];
    return !!(parseInt(r.eee_lp,2)&bit);
  }).map(function(r){return r.portNum});
}
function ecoRender(rows){
  var active=rows.filter(function(r){return !r.isSFP&&r.active===1}).length;
  ecoIds=ecoCandidates(rows,S.ports);
  $("ecoInfo").textContent="已生效 "+active+" 个电口 · "+(ecoIds.length?"端口 "+rangeStr(ecoIds)+" 的对端支持当前速率下的 EEE":"暂无可建议开启的端口");
  $("ecoPlan").disabled=!ecoIds.length||linkGap;
}
$("ecoPlan").onclick=function(){
  var ids=ecoIds.slice(),cmds=ids.map(function(n){return "eee on "+n});
  if(!ids.length||linkGap)return;
  reviewChange("开启节能以太网？","这些端口的对端已通告支持当前速率下的 EEE。应用时链路可能短暂中断，实际节能取决于流量与对端。",async function(){
    try{
      var data=await Promise.all([getJSON("/eee.json"),getJSON("/status.json")]);
      if(!ids.every(function(n){return ecoCandidates(data[0],data[1]).includes(n)}))return toast("链路状态已变化，请重新预览","err");
      await postCmds(cmds);
    }catch(e){toast("设置未完成，请检查各端口状态","err")}
    finally{eeePoller.tick()}
  },cmds);
};

function watchable(e){
  return !e.stat&&e.pport!=="CPU"&&Number.isInteger(e.pport)&&Number.isInteger(e.vlan)&&
    /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(e.mac)&&!(parseInt(e.mac,16)&1);
}
function watchKey(){return "watch:"+S.info.mac_address}
function watchId(e){return e.mac.toLowerCase()+"@"+e.vlan}
function watchRender(rows){
  var watches=[],box=$("watchList"),changed=0;
  if(S.info.mac_address)try{
    var data=JSON.parse(localRead(watchKey())||"[]");
    if(Array.isArray(data))watches=data.filter(function(r){return r&&typeof r.mac==="string"&&typeof r.where==="string"&&Number.isInteger(r.vlan)});
  }catch(e){toast("关注记录无法读取","err")}
  var current=new Map(rows.filter(watchable).map(function(r){return [watchId(r),r.where]}));
  box.textContent=watches.length?"":"尚未关注设备";
  watches.forEach(function(w){
    var now=current.get(watchId(w)),moved=now&&now!==w.where;
    if(moved)changed++;
    box.appendChild(h("div",{class:"diag-line"},[
      h("span",{text:(deviceNote(w.mac)||w.mac)+" · VLAN "+w.vlan}),
      h("span",{class:"badge "+(moved?"warn":now?"ok":"down"),text:!now?"本次未学到":moved?"位置变化 "+w.where+" → "+now:"位置一致 · "+now}),
      watchButton(w,watches)
    ]));
  });
  $("watchCount").textContent=changed?"位置变化 "+changed+" 台":watches.length+" 条";
  if(changed)$("watchBox").open=true;
  return watches;
}
function watchButton(e,watches){
  var active=watches.some(function(w){return watchId(w)===watchId(e)});
  return h("button",{class:"text-action",text:active?"取消关注":"关注位置",onclick:function(){
    if(l2Message)return toast("请先成功刷新地址表","err");
    if(!S.info.mac_address)return toast("设备信息未就绪，请刷新","err");
    var next=watches.filter(function(w){return watchId(w)!==watchId(e)});
    if(!active)next.push({mac:e.mac,vlan:e.vlan,where:e.where});
    if(localWrite(watchKey(),JSON.stringify(next))){$("watchBox").open=true;l2Render()}
  }});
}
