"use strict";
// Time is local to this page. Device uptime prevents joins across restarts.
var trafficSamples=[],tempSamples=[],opticSamples={},lastUptime=null;
function remember(list,point){
  list.push(point);
  while(list.length>400||point.at-list[0].at>900000)list.shift();
}
function trendSlice(list,span,now){
  return list.filter(function(r){return now-r.at<=span*1000&&r.at<=now});
}
function trafficPoint(sample,num){
  if(num){
    var p=sample.rows.find(function(x){return x.portNum===num});
    return {at:sample.at,a:p&&p.rx,b:p&&p.tx};
  }
  var a=0,b=0;
  for(var i=0;i<sample.rows.length;i++){
    var r=sample.rows[i];
    if(!r.link)continue;
    if(r.rx==null||r.tx==null)return {at:sample.at};
    a+=r.rx;b+=r.tx;
  }
  return {at:sample.at,a:a,b:b};
}
function recordTraffic(rates,uptime){
  if(lastUptime!=null&&uptime<lastUptime){
    trafficSamples=[];tempSamples=[];opticSamples={};
  }
  lastUptime=uptime;
  remember(trafficSamples,{at:Date.now(),rows:rates});
}
function recordTemp(info){
  var value=parseFloat(info.chip_temp);
  remember(tempSamples,{at:Date.now(),a:Number.isFinite(value)?value:null});
}
function recordOptics(p){
  var id=[p.sfp_vendor,p.sfp_model,p.sfp_serial].join("|"),key=p.portNum;
  if(!p.sfp_vendor||!(p.sfp_options&64)){delete opticSamples[key];return}
  var store=opticSamples[key];
  if(!store||store.id!==id)store=opticSamples[key]={id:id,list:[]};
  var tx=calSO(pU16(p.sfp_txpower),p.sfp_txpower_cal)/10000;
  var rx=calRx(pU16(p.sfp_rxpower),p.sfp_rxpower_cal)/10000;
  remember(store.list,{at:Date.now(),a:rx>0?dBm(rx):null,b:tx>0?dBm(tx):null,
    c:calSO(pI16(p.sfp_temp),p.sfp_temp_cal)/256});
}
function drawTrend(box,points,mode,span){
  var temp=mode==="temp",net=mode==="net",keys=temp?["a"]:["a","b"];
  var fmt=net?meterFmt:function(n){return n==null?"–":n.toFixed(temp?1:2)+(temp?" °C":" dBm")};
  var now=Date.now(),rows=trendSlice(points,span,now);
  var values=[],top=[],gap=temp?30000:10000;
  keys.forEach(function(k){
    var a=rows.map(function(p){return p[k]}).filter(Number.isFinite);
    values=values.concat(a);top.push(a.length?Math.max.apply(null,a):null);
  });
  box.textContent="";
  if(!values.length){
    box.appendChild(h("div",{class:"trend-blank",text:net?"等待有效带宽样本":"暂无有效传感器读数"}));
    return;
  }
  var lo=net?0:Math.floor(Math.min.apply(null,values))-1;
  var hi=net?Math.max(0.001,Math.max.apply(null,values)*1.08):Math.ceil(Math.max.apply(null,values))+1;
  var head=h("div",{class:"trend-key"}),html="";
  keys.forEach(function(k,i){
    var label=temp?"最高":i?"发送峰值":"接收峰值";
    head.appendChild(h("span",{text:label+" "+fmt(top[i])}));
    var path="",prev=null;
    rows.forEach(function(p){
      if(!Number.isFinite(p[k])){prev=null;return}
      var x=(600-(now-p.at)*0.6/span).toFixed(2),y=(116-(p[k]-lo)*112/(hi-lo)).toFixed(2);
      path+=(!prev||p.at-prev.at>gap?"M":"L")+x+" "+y+"l0.01 0";
      prev=p;
    });
    html+='<path class="ln" stroke="var(--'+(i?"tx":"ac")+')" d="'+path+'"/>';
  });
  box.appendChild(head);
  var plot=h("div",{class:"trend-plot"});
  plot.innerHTML='<svg viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden="true">'+html+'</svg>';
  var tip=h("span",{class:"trend-tip"});tip.hidden=true;plot.appendChild(tip);
  plot.onpointermove=function(e){
    var b=plot.getBoundingClientRect(),frac=(e.clientX-b.left)/b.width,time=now-(1-frac)*span*1000;
    var row=rows.reduce(function(a,p){return Math.abs(time-p.at)<Math.abs(time-a.at)?p:a});
    tip.hidden=Math.abs(row.at-time)>gap;
    tip.style.left=(frac>0.5?"0":"auto");tip.style.right=(frac>0.5?"auto":"0");
    tip.textContent=new Date(row.at).toLocaleTimeString()+" · "+keys.map(function(k,i){
      return (temp?"":i?"发 ":"收 ")+fmt(Number.isFinite(row[k])?row[k]:null);
    }).join(" / ");
  };
  plot.onpointerleave=function(){tip.hidden=true};
  box.appendChild(plot);
  box.appendChild(h("div",{class:"trend-axis"},[
    h("span",{text:span/60+" 分钟前"}),h("span",{text:fmt(lo)+" – "+fmt(hi)}),h("span",{text:"现在"})
  ]));
}
function trafficPlot(box,num,span){
  drawTrend(box,trafficSamples.map(function(s){return trafficPoint(s,num)}),"net",span);
}
function localRead(key){
  try{return localStorage.getItem("rtl:"+key)||""}catch(e){return ""}
}
function localWrite(key,value){
  try{
    if(value)localStorage.setItem("rtl:"+key,value);else localStorage.removeItem("rtl:"+key);
    return true;
  }catch(e){toast("浏览器不允许本地存储，修改未保存","err");return false}
}
function monitorCharts(){
  var sel=$("trendPort"),span=Number($("trendSpan").value)||120;
  if(meterLast&&sel.options.length===1)meterLast.forEach(function(p){
    sel.appendChild(h("option",{value:p.portNum,text:"端口 "+p.portNum}));
  });
  trafficPlot($("netPlot"),Number(sel.value),span);
  drawTrend($("tempPlot"),tempSamples,"temp",span);
  var limit=Number(localRead("temperature")),recent=tempSamples[tempSamples.length-1];
  $("tempLimit").textContent=limit?"提醒 ≥ "+limit+" °C":"设置提醒";
  $("tempAlert").hidden=!(limit&&recent&&Date.now()-recent.at<30000&&recent.a>=limit);
  $("tempAlert").textContent="芯片温度已达到设置的 "+limit+" °C，请检查通风和散热。";
}
$("trendPort").onchange=$("trendSpan").onchange=monitorCharts;
$("tempLimit").onclick=function(){
  var field=h("input",{class:"in",type:"number",min:1,max:150,placeholder:"留空关闭提醒","aria-label":"摄氏度"});
  field.value=localRead("temperature");
  modal("芯片温度提醒",h("div",null,[field,h("p",{class:"note ops-note",text:"单位为 °C。仅在当前浏览器打开带宽与健康页时显示。留空可关闭。"})]),[
    h("button",{class:"ctl pri",text:"保存",onclick:function(){
      if(!field.checkValidity())return field.reportValidity();
      if(localWrite("temperature",field.value)){closeModal();monitorCharts()}
    }})
  ]);
};
