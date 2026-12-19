"use strict";
// Dashboard tab: front panel, overview chips, the live traffic chart
// (RX/TX/error lines, span selector, crosshair), one DDM card per SFP
// module and the traffic table.
// Part of app.js: files in html/app/ are concatenated in filename order.
// HIST_MAX/HIST_DT (history size and sample period) live in 01-core.js.
function chartSpan(){return S.chartSpan||120}

function dashChips(){
  var c=0,e=0n,n=S.histR.length;
  S.ports.forEach(function(p){
    if(p.enabled&&p.link>0)c++;
    e+=BigInt(p.txB)+BigInt(p.rxB);
  });
  $("dconn").textContent=c+"/"+S.n;
  var ready=n&&S.rates.every(Boolean);
  $("dtotrx").textContent=ready?fmtPps(S.histR[n-1]):"–";
  $("dtottx").textContent=ready?fmtPps(S.histT[n-1]):"–";
  $("derrs").textContent=fmtBig(e);
  $("derrs").title=fmtGroup(e);
  errCell($("derrs"),e);
}
function fmtRel(s){
  if(s<60)return s+" 秒";
  var m=Math.floor(s/60),r=Math.round(s%60);
  if(m<60)return m+" 分"+(r?" "+r+" 秒":"钟");
  return Math.floor(m/60)+"h "+(m%60)+"m";
}
// Draw only real samples, newest on the right. Zoom into the available
// interval until the selected window fills; hover uses the same time scale.
function chartRange(){
  var end=sampleTimes.length-1,lo=end;
  while(lo>0&&sampleTimes[end]-sampleTimes[lo-1]<=chartSpan()*HIST_DT*1000)lo--;
  return {lo:lo,end:end,ms:sampleTimes[end]-sampleTimes[lo]};
}
function chartX(a,i){
  return (a.ms?600*(sampleTimes[i]-sampleTimes[a.lo])/a.ms:600).toFixed(1);
}
function dashChart(){
  var n=S.histR.length;
  $("chartwait").hidden=n>=2;
  if(!n){
    ["rxline","txline","errline","rxarea","txarea"].forEach(function(k){$(k).setAttribute("d","")});
    ["ytop","ymid","chartage"].forEach(function(k){$(k).textContent="–"});
    chartLeave();return;
  }
  var a=chartRange(),i,x,y,m=1,dr="",dt="",de="";
  for(i=a.lo;i<n;i++)m=Math.max(m,S.histR[i],S.histT[i],S.histE[i]);
  m=Math.ceil(m*1.1);
  for(i=a.lo;i<n;i++){
    x=chartX(a,i);
    y=(165-S.histR[i]/m*160).toFixed(1); dr+=(i>a.lo?"L":"M")+x+","+y;
    y=(165-S.histT[i]/m*160).toFixed(1); dt+=(i>a.lo?"L":"M")+x+","+y;
    y=(165-S.histE[i]/m*160).toFixed(1); de+=(i>a.lo?"L":"M")+x+","+y;
  }
  $("chartage").textContent=a.ms?fmtRel(Math.round(a.ms/1000))+t("d_chart_ago"):"";
  $("ytop").textContent=fmtPps(m);
  $("ymid").textContent=fmtPps(m/2);
  $("rxline").setAttribute("d",dr);
  $("txline").setAttribute("d",dt);
  $("errline").setAttribute("d",S.histE.slice(a.lo).some(Boolean)?de:"");
  $("rxarea").setAttribute("d",a.ms?dr+"L600,165L0,165Z":"");
  $("txarea").setAttribute("d",a.ms?dt+"L600,165L0,165Z":"");

}
function chartHover(ev){
  if(S.histR.length<2)return;
  var r=$("chartbox").getBoundingClientRect();
  if(!r.width)return;
  var a=chartRange(),j=a.lo,target=sampleTimes[j]+(ev.clientX-r.left)/r.width*a.ms;
  while(j<a.end&&target>(sampleTimes[j]+sampleTimes[j+1])/2)j++;
  var xv=chartX(a,j);
  var cross=$("xcross"),tip=$("charttip");
  cross.style.display="";
  cross.setAttribute("x1",xv);
  cross.setAttribute("x2",xv);
  var age=Math.round((sampleTimes[a.end]-sampleTimes[j])/1000);
  var rows='<div class="tt">'+(age?fmtRel(age)+t("d_chart_ago"):t("d_chart_now"))+"</div>"
    +'<div><i style="background:var(--ac)"></i>接收 <b>'+fmtPps(S.histR[j])+"</b></div>"
    +'<div><i style="background:var(--tx)"></i>发送 <b>'+fmtPps(S.histT[j])+"</b></div>"
    +'<div><i style="background:var(--err)"></i>'+t("d_errs")+" <b>"+fmtPps(S.histE[j])+"</b></div>";
  tip.innerHTML=rows;
  tip.style.display="";
  var lx=(ev.clientX-r.left)+12;
  if(lx+tip.offsetWidth>r.width-2)lx=(ev.clientX-r.left)-tip.offsetWidth-12;
  tip.style.left=Math.max(0,lx)+"px";
}
function chartLeave(){
  $("xcross").style.display="none";
  $("charttip").style.display="none";
}
function dashSfp(){
  var box=$("dsfpcards");
  box.innerHTML="";
  S.ports.forEach(function(p){
    if(p.isSFP)recordOptics(p);
    if(!p.isSFP||!p.sfp_vendor)return;
    /* not up: dim the DDM tiles, keep the "present" badge full strength */
    var up=p.enabled&&p.link>0;
    var card=h("div",{class:"card"+(up?"":" pdown")});
    var hd=h("div",{style:"display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap"});
    hd.appendChild(h("span",{class:"badge ok",text:t("d_present")}));
    hd.appendChild(h("span",{class:"small mono",text:[p.sfp_vendor,p.sfp_model].filter(Boolean).join(" ")}));
    if(p.sfp_serial)hd.appendChild(h("span",{class:"small mut",text:"S/N "+p.sfp_serial,style:"margin-left:auto"}));
    var g=h("div",{class:"sensgrid"});
    if(p.sfp_options&0x40){
      var tx=calSO(pU16(p.sfp_txpower),p.sfp_txpower_cal)/10000;
      var rx=calRx(pU16(p.sfp_rxpower),p.sfp_rxpower_cal)/10000;
      [["p_temp",ddmFmt(calSO(pI16(p.sfp_temp),p.sfp_temp_cal)/256,1," °C")],
       ["p_vcc",ddmFmt(calSO(pU16(p.sfp_vcc),p.sfp_vcc_cal)/10000,2," V")],
       ["p_txpower",ddmFmt(dBm(tx),1," dBm")],
       ["p_rxpower",ddmFmt(dBm(rx),1," dBm")]].forEach(function(s){
        g.appendChild(h("div",{class:"sens"},[h("div",{class:"sv",text:s[1]}),h("div",{class:"sl",text:t(s[0])})]));
      });
    }
    card.appendChild(h2card(t("d_sfp"),t("c_port")+" "+p.portNum+" · SFP+"+(p.sfp_options&0x40?" DDM":"")));
    card.appendChild(hd);card.appendChild(g);
    var store=opticSamples[p.portNum];
    if(store){
      var panel=h("div",{class:"trend-grid"}),power=h("section"),heat=h("section");
      drawTrend(power,store.list,"optics",120);
      drawTrend(heat,store.list.map(function(r){return {at:r.at,a:r.c}}),"temp",120);
      power.prepend(h("h3",{text:"光功率"}));heat.prepend(h("h3",{text:"模块温度"}));
      panel.appendChild(power);panel.appendChild(heat);card.appendChild(panel);
    }else card.appendChild(h("p",{class:"note",text:"该模块未提供数字诊断数据"}));
    box.appendChild(card);
  });
}
function h2card(label,hint){
  var e=h("h2");
  e.appendChild(h("span",{text:label}));
  if(hint)e.appendChild(h("span",{class:"hint",text:hint}));
  return e;
}
var renderedLinkEvent;
function dashEvents(){
  var top=linkEvents[0],list=$("devents");
  if(!list||top===renderedLinkEvent)return;
  renderedLinkEvent=top;
  $("eventCount").textContent=linkEvents.length?" · "+linkEvents.length:"";
  list.textContent="";
  $("deventempty").hidden=!!top;
  $("deventclear").disabled=!top;
  linkEvents.forEach(function(e){
    var d=new Date(e.time);
    list.appendChild(h("li",null,[
      h("span",{class:"badge "+e.tone,text:t(e.key,e.args)}),
      h("b",{text:t("c_port")+" "+e.port}),
      h("time",{datetime:d.toISOString(),text:d.toLocaleTimeString()})
    ]));
  });
}
function filterTraffic(){
  var mode=$("trafficFilter").value,shown=0;
  var rows=$("traffic").tBodies[0].rows;
  S.ports.forEach(function(p){
    var row=rows[p.portNum-1],up=p.enabled&&p.link>0;
    if(!row)return;
    var match=mode==="up"?up:
      mode==="down"?p.enabled&&!up:
      mode==="disabled"?!p.enabled:
      mode==="errors"?BigInt(p.txB)||BigInt(p.rxB):true;
    row.hidden=!match;
    if(!row.hidden)shown++;
  });
  $("trafficEmpty").hidden=!S.n||shown>0;
}
function dashStatus(){
  var tb=$("traffic").tBodies[0];
  if(tb.rows.length!==S.n){
    tb.innerHTML="";
    for(var i=0;i<S.n;i++){
      var tr=tb.insertRow();
      for(var c=0;c<6;c++)tr.insertCell().className=c>=2?"num":"";
    }
  }
  S.ports.forEach(function(p){
    var r=tb.rows[p.portNum-1];
    if(!r)return;
    var rt=S.rates[p.portNum-1];
    /* port not up: dim the numbers, keep the link badge legible */
    r.className=(p.enabled&&p.link>0)?"":"pdown";
    var link=r.cells[0].firstChild;
    if(!link)link=r.cells[0].appendChild(h("button",{class:"portlink",type:"button",
      title:"查看端口详情",onclick:function(){portDetail(p.portNum-1)}}));
    link.textContent="端口 "+portLabel(p);
    link.setAttribute("aria-label","查看端口 "+portLabel(p)+" 详情");
    r.cells[1].innerHTML=linkBadge(p);
    r.cells[2].textContent=rt?fmtPps(rt.tx):"-";
    r.cells[3].textContent=rt?fmtPps(rt.rx):"-";
    r.cells[4].textContent=BigInt(p.txB).toString();
    r.cells[5].textContent=BigInt(p.rxB).toString();
    /* same error encoding as the port statistics table */
    errCell(r.cells[4],p.txB);
    errCell(r.cells[5],p.rxB);
  });
  filterTraffic();
  dashEvents();
  dashChips();
  dashChart();
  dashSfp();
}
tabHooks.dash={
  enter:function(){
    var cl=$("deventclear");
    if(cl)cl.onclick=function(){linkEvents.length=0;dashEvents()};
    dashEvents();
    if(!S.n)$("dstate").textContent=t("c_loading");
    statusPoller.start();pollInfo().catch(function(){});
  },
  leave:function(){statusPoller.stop();chartLeave()},
  status:dashStatus,
};
