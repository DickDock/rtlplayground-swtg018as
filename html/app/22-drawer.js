"use strict";
// Dashboard details share the page's status poller. Additional requests
// stop with this dialog, including paged MAC and VLAN reads.
var drawer=null;
function diagnosticCounts(words){
  if(!Array.isArray(words)||words.length!==55||words.some(function(w){return !/^0x[\da-f]{1,16}$/i.test(w)}))throw Error("MIB");
  var stats=new Map(decodeCounters(words));
  return [stats.get("RX Ether CRC Align errors"),stats.get("TX Ether CRC Align errors"),
    stats.get("RX MAC Discards"),stats.get("Interface out discards")];
}
function drawerStatus(){
  if(!drawer)return;
  var p=S.ports[drawer.index];
  drawer.state.innerHTML=linkBadge(p);
  drawer.table.textContent="";drawer.table.appendChild(detailTable(p));
}
function drawerEvents(view,d){
  var box=view.events;
  box.textContent="";
  view.locate.hidden=d.dark==null;
  var list=d.events.filter(function(e){return e.port===view.index+1});
  if(!list.length)box.textContent="最近记录中没有该端口的变化";
  list.forEach(function(e){
    var age=Number(e.age),kind=eventKind(e),before=e.before&&e.before!==e.after?LINKS[e.before]+" → ":"";
    box.appendChild(h("div",{class:"diag-line"},[
      h("span",{class:"badge "+(!e.after?"bad":kind==="速率下降"?"warn":"ok"),text:kind}),
      h("span",{text:before+(e.after?LINKS[e.after]:"断开")}),
      h("small",{text:age<60?age+" 秒前":Math.floor(age/60)+" 分钟前"})
    ]));
  });
}
function drawerHealth(view,words){
  var counts=diagnosticCounts(words),box=view.health;
  var prev=view.prevCounts;
  view.prevCounts=counts;
  var changed=prev&&counts.every(function(n,i){return n>=prev[i]})&&counts.some(function(n,i){return n>prev[i]});
  var heading=changed?"计数增加，请检查线缆或队列拥塞":counts.some(function(n){return n>0n})?"存在历史记录，观察是否持续增加":"未记录 CRC 错帧或收发丢弃";
  box.textContent="";
  box.appendChild(h("p",{class:changed?"diag-warn":"note",text:heading}));
  var grid=h("div",{class:"diag-numbers"});
  counts.forEach(function(n,i){
    grid.appendChild(h("div",{},[h("small",{text:["接收 CRC","发送 CRC","接收丢弃","发送丢弃"][i]}),
      h("strong",{text:String(n)})]));
  });
  box.appendChild(grid);
}
function drawerClients(view){
  return Promise.all([l2Load(),getJSON("/lag.json").catch(function(){return null}),loadBrands()]).then(function(r){
    if(drawer!==view)return;
    var list=r[0],lags=r[1],box=view.clients;
    var rows=list.filter(function(e){
      if(!e.lag)return e.pport===view.index+1;
      return lags&&lags.some(function(g){
        return g.lagNum+1===e.lag&&((parseInt(g.members,2)>>S.physToLog[view.index])&1);
      });
    });
    box.textContent=!lags?"聚合关系读取失败，仅显示独立端口记录":!rows.length?"尚未学习到设备地址":"";
    rows.slice(0,8).forEach(function(e){
      box.appendChild(h("div",{class:"diag-line"},[
        h("span",{text:deviceNote(e.mac)||deviceBrand(e.mac)}),
        h("small",{class:"mono",text:e.mac}),
        h("span",{text:e.lag?"LAG "+e.lag+" 共享":"VLAN "+e.vlan})
      ]));
    });
    box.appendChild(h("button",{class:"text-action",text:"查看 MAC 地址表与备注 →",onclick:function(){showTab("l2")}}));
  }).catch(function(){if(drawer===view)view.clients.textContent="设备地址读取失败"});
}
async function drawerVlans(view){
  var box=view.vlans;
  try{
    var dir=await vlanDirectory(function(){return drawer===view}),list=dir.vlan.slice(0,16);
    var misses=0,labels=[];
    for(var v of list){
      if(drawer!==view)return;
      var d=await getJSON("/vlan.json?vid="+v.id).catch(function(){return null});
      var mode=memberMode(d,S.physToLog[view.index]);
      if(!mode)misses++;
      else if(mode.role||mode.pvid)labels.push("VLAN "+v.id+" · "+roleText(mode));
    }
    if(drawer!==view)return;
    box.textContent=labels.join("　")||"已读取的 VLAN 中无成员记录";
    if(misses||list.length<dir.vlan.length)box.appendChild(h("p",{text:"部分 VLAN 未读取，请查看完整端口视图"}));
  }catch(e){box.textContent="VLAN 信息读取失败"}
}
function drawerSample(view){
  var tasks=[],id=view.index+1;
  if(view.round++%3===0){
    tasks.push(getJSON("/ops.json").then(function(d){
      if(drawer===view)drawerEvents(view,d);
    }).catch(function(){view.events.textContent="端口事件读取失败"}));
    tasks.push(getJSON("/counters.json?port="+id).then(function(words){
      if(drawer===view)drawerHealth(view,words);
    }).catch(function(){view.health.textContent="计数器读取失败";view.prevCounts=null}));
  }
  tasks.push(getJSON("/monitor.json").then(function(j){
    if(drawer!==view)return;
    var rates=meterRates(view.prev,j),p=rates.find(function(r){return r.portNum===id});
    view.prev=j;
    recordTraffic(rates,Number(j.uptime));
    view.live.textContent=!p.link?"暂无带宽数据":p.busy==null?"正在采样，约 3 秒后更新":
      "收 "+meterFmt(p.rx)+"　发 "+meterFmt(p.tx)+"　利用率 "+p.busy.toFixed(1)+"%";
    trafficPlot(view.chart,id,120);
  }).catch(function(){view.prev=null;view.live.textContent="带宽读取失败，正在重试"}));
  return Promise.all(tasks);
}
function portDetail(i){
  var p=S.ports[i];
  if(!p)return;
  var root=h("div",{class:"port-inspect"}),view={index:i,round:0};
  function section(key,title){
    root.appendChild(h("h3",{text:title}));
    view[key]=h("div",{text:"正在读取…"});
    root.appendChild(view[key]);
  }
  view.state=h("span");view.live=h("span",{text:"正在采样"});
  root.appendChild(h("div",{class:"hrow"},[view.state,view.live]));
  view.chart=h("div");root.appendChild(view.chart);
  section("health","端口诊断 · 累计帧数");
  section("clients","关联设备");
  section("vlans","VLAN 成员");
  section("events","近期事件");
  view.table=h("div");
  root.appendChild(h("details",null,[h("summary",{text:"接口参数和原始计数"}),view.table]));
  var poll=new Poller(function(){return drawerSample(view)},3000);
  view.locate=h("button",{class:"ctl",text:"定位 15 秒",onclick:function(){
    postCmd("ops led "+(i+1),true).then(function(){toast("已开始定位端口 "+(i+1),"ok")}).catch(function(){});
  }});
  view.locate.hidden=true;
  modal("端口 "+portLabel(p)+" · "+(p.isSFP?"SFP+":"RJ45"),root,[
    view.locate,
    h("button",{class:"ctl",text:"完整计数",onclick:function(){showCounters(i)}}),
    h("button",{class:"ctl pri",text:"配置端口",onclick:function(){editPort(i)}})
  ],function(){
    poll.stop();drawer=null;l2Gen++;$("mback").classList.remove("inspect");
  });
  $("mback").classList.add("inspect");$("mbody").scrollTop=0;
  S.detail=i;drawer=view;drawerStatus();poll.start();
  drawerClients(view);drawerVlans(view);
}
