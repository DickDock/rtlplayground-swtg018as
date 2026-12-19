"use strict";
// Subtract as integers first. The absolute octet counters can exceed 2^53.
var meterPrev=null,meterLast=null,meterSeq=0;
function meterRates(prev,next){
  var dt=prev&&next.hz===prev.hz?((Number(next.ticks)-Number(prev.ticks))>>>0)/next.hz:0;
  var valid=dt>=0.25&&dt<=15&&Number(next.uptime)>=Number(prev.uptime);
  return byPort(next.ports).map(function(p,i){
    var old=prev&&prev.ports[i],cap=[0,10,100,1000,500,10000,2500,5000][p.link];
    var r={portNum:p.portNum,link:p.link,busy:null};
    if(!valid||!old||old.portNum!==p.portNum||!cap||p.link!==old.link)return r;
    var rx=BigInt(p.rx)-BigInt(old.rx),tx=BigInt(p.tx)-BigInt(old.tx);
    if(rx<0n||tx<0n)return r;
    r.rx=Number(rx)*8/dt/1e6;r.tx=Number(tx)*8/dt/1e6;
    r.busy=Math.max(r.rx,r.tx)*100/cap;
    return r;
  });
}
function meterFmt(m){
  if(m==null)return "–";
  if(m>=1000)return (m/1000).toFixed(2)+" Gbps";
  if(m>0&&m<1)return (m*1000).toFixed(1)+" Kbps";
  return +m.toFixed(2)+" Mbps";
}
function meterRender(){
  var rows=$("meterRows");rows.textContent="";
  if(!meterLast)return;
  var list=meterLast.slice();
  if($("meterOrder").value==="busy")list.sort(function(a,b){return (b.busy||0)-(a.busy||0)});
  list.forEach(function(p){
    var width=p.busy==null?0:Math.min(100,p.busy);
    rows.appendChild(h("div",{class:"meter-row"},[
      h("button",{class:"text-action",text:"端口 "+p.portNum,onclick:function(){$("trendPort").value=p.portNum;monitorCharts();$("netPlot").scrollIntoView({block:"center"})}}),
      h("span",{html:linkBadge({link:p.link,enabled:true})}),
      h("span",{text:meterFmt(p.rx)}),h("span",{text:meterFmt(p.tx)}),
      h("span",{class:"usage"},[h("i",{},[h("b",{style:"width:"+width+"%"})]),
        h("em",{text:p.busy==null?"–":p.busy.toFixed(1)+"%"})])
    ]));
  });
}
function meterPoll(){
  var gen=meterPoller.gen;
  if(meterSeq++%3===0)getJSON("/information.json").then(function(info){
    if(!meterPoller.on||gen!==meterPoller.gen)return;
    recordTemp(info);monitorCharts();
    $("meterTemp").textContent=info.chip_temp||t("d_missing");
    $("meterGuard").textContent="会话超时参数异常计数 · "+(info.session_timeout_corruptions==null?"未知":info.session_timeout_corruptions)+"　仅统计本次启动以来的记录";
  }).catch(function(){
    if(gen===meterPoller.gen){$("meterTemp").textContent="–";$("meterGuard").textContent="健康信息读取失败"}
  });
  return getJSON("/monitor.json").then(function(j){
    if(!meterPoller.on||gen!==meterPoller.gen)return;
    var rates=meterRates(meterPrev,j),sec=Number(j.uptime);
    meterLast=rates;meterPrev=j;
    recordTraffic(rates,sec);monitorCharts();
    $("meterUp").textContent=(sec>=86400?Math.floor(sec/86400)+" 天 ":"")+[Math.floor(sec/3600)%24,Math.floor(sec/60)%60,sec%60].map(function(v){return ("0"+v).slice(-2)}).join(":");
    var ready=rates.every(function(p){return !p.link||p.busy!=null});
    ["rx","tx"].forEach(function(k,i){
      $(i?"meterTx":"meterRx").textContent=ready?meterFmt(rates.reduce(function(sum,p){return sum+(p[k]||0)},0)):"–";
    });
    $("meterState").textContent=ready?"每 3 秒更新 · "+new Date().toLocaleTimeString():"正在采样，请稍候";
    meterRender();
  }).catch(function(){
    if(gen!==meterPoller.gen)return;
    meterClear();monitorCharts();$("meterState").textContent="读取失败，正在重试";
  });
}
function meterClear(){
  meterPrev=meterLast=null;
  $("meterRx").textContent=$("meterTx").textContent=$("meterUp").textContent="–";
  meterRender();
}
var meterPoller=new Poller(meterPoll,3000);
$("meterOrder").addEventListener("change",meterRender);
tabHooks.monitor={
  enter:function(){
    meterClear();monitorCharts();meterSeq=0;$("meterState").textContent="正在采样";
    $("meterTemp").textContent="–";$("meterGuard").textContent="";
    meterPoller.start();
  },
  leave:function(){meterPoller.stop()}
};
