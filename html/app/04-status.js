"use strict";
// Shared port status: the /status.json poller, the front-panel port strip
// and the system information table.
// Part of app.js: files in html/app/ are concatenated in filename order.
var sampleTimes=[],linkEvents=[],linkGap=true;
function watchLinks(ports,prev,dt,now){
  // Not a device log: don't infer transitions across dropped samples or long gaps.
  if(linkGap||!prev||dt<.2||dt>10||ports.length!==prev.length)return;
  if(ports.some(function(p,i){return p.portNum!==prev[i].portNum||p.logPort!==prev[i].logPort}))return;
  ports.forEach(function(p,i){
    var q=prev[i],key,args={},tone="down";
    if(Boolean(p.enabled)!==Boolean(q.enabled)){
      key=p.enabled?"d_evt_on":"d_evt_off";tone=p.enabled?"accent":"warn";
    }else if(p.enabled&&p.link!==q.link){
      if(!p.link){key="d_evt_down";tone="warn";}
      else if(!q.link){key="d_evt_up";tone="ok";args={speed:LINKS[p.link]||t("p_up")};}
      else{key="d_evt_speed";tone="accent";args={from:LINKS[q.link]||"–",to:LINKS[p.link]||"–"};}
    }
    if(key)linkEvents.unshift({port:portLabel(p),time:now,key:key,args:args,tone:tone});
  });
  if(linkEvents.length>12)linkEvents.length=12;
}
function statusNote(msg,bad){
  ["pstate","dstate"].forEach(function(id){
    var el=$(id);
    if(!el)return;
    if(el.textContent!==msg)el.textContent=msg;
    el.classList.toggle("warning",!!bad);
  });
  $("panel").classList.toggle("stale",!!bad);
  $("chartwait").textContent=t(bad?"d_fail":"d_wait");
}
function pollStatus(){
  return getJSON("/status.json").then(function(s){
    if(!Array.isArray(s)||!s.length||(S.n&&s.length!==S.n))throw new Error("status");
    byPort(s);
    if(s.some(function(p){return p.enabled==null||p.link==null}))throw new Error("port status");
    var now=Date.now(),dt=(now-S.prevT)/1000;
    S.ports=s;
    if(!S.n){
      S.n=s.length;
      var slot=0;
      s.forEach(function(p){
        S.physToLog[p.portNum-1]=p.logPort;
        S.logToPhys[p.logPort]=p.portNum;
        if(p.isSFP){slot++;S.sfpSlot[p.portNum-1]=slot;}
      });
      buildStrip();
      navCount("ports",S.n);
    }
    // Require two readings: no invented zero for first load, reset or long idle.
    if(!S.prev||dt>15||dt<0){
      S.rates=[];S.histR=[];S.histT=[];S.histE=[];sampleTimes=[];
    }else if(dt>0.2){
      var sr=0,sx=0,se=0;
      S.rates=s.map(function(p,i){
        var q=S.prev[i],tx=BigInt(p.txG)-BigInt(q.txG),rx=BigInt(p.rxG)-BigInt(q.rxG);
        var tb=BigInt(p.txB)-BigInt(q.txB),rb=BigInt(p.rxB)-BigInt(q.rxB);
        if(tx<0||rx<0||tb<0||rb<0)return null;
        sx+=Number(tx);sr+=Number(rx);se+=Number(tb+rb);
        return {tx:Number(tx)/dt,rx:Number(rx)/dt,err:Number(tb+rb)/dt};
      });
      if(S.rates.every(Boolean)){
        S.histR.push(sr/dt);S.histT.push(sx/dt);S.histE.push(se/dt);sampleTimes.push(now);
        if(S.histR.length>HIST_MAX){S.histR.shift();S.histT.shift();S.histE.shift();sampleTimes.shift();}
      }else{S.histR=[];S.histT=[];S.histE=[];sampleTimes=[];}
    }
    watchLinks(s,S.prev,dt,now);linkGap=false;
    S.prev=s;S.prevT=now;
    updateStrip();
    var hk=tabHooks[curTab];
    if(hk&&hk.status)hk.status();
  }).catch(function(e){
    linkGap=true;
    statusNote(t(S.n?"d_stale":"d_fail"),true);
    var hk=tabHooks[curTab];
    if(hk&&hk.statusError)hk.statusError();
    throw e;
  });
}
var statusPoller=new Poller(pollStatus,2500);
function needPorts(fn){
  if(S.n)return fn();
  pollStatus().then(fn).catch(function(){});
}
// Fixed artwork only. Device-provided names stay in text nodes and titles.
function portJack(sfp){
  var socket=sfp?
    '<rect x="1" y="5" width="50" height="22" rx="2" fill="currentColor"/>'
    +'<path fill="#0d151e" d="M4 8h44v16H4z"/><path fill="#354253" d="M7 15h38v6H7z"/>'
    +'<path stroke="#cead72" stroke-width="3" stroke-dasharray="1.5 1.5" d="M10 16.5h32"/>'
    +'<path stroke="#c4ccd3" d="M6 9h40M19 26h14"/>':
    '<rect x="3" y="1" width="46" height="30" rx="3" fill="currentColor"/>'
    +'<path fill="#0d151e" d="M7 5h38v17h-9v4h-4v3H20v-3h-4v-4H7z"/>'
    +'<path fill="#253241" d="M10 13h32v6H10z"/>'
    +'<path stroke="#d5b67c" stroke-width="7" stroke-dasharray="2 2" d="M11 8.5h30"/>'
    +'<path stroke="#d9e2ed" stroke-opacity=".65" d="M7 2h38"/>';
  return '<svg viewBox="0 0 52 32" width="100%" height="100%" aria-hidden="true">'+socket+'</svg>';
}
function buildStrip(){
  var st=$("strip");st.innerHTML="";
  for(var i=0;i<S.n;i++)(function(i){
    var p=S.ports[i];
    st.appendChild(h("button",{type:"button",class:"port"+(p.isSFP?" sfp":""),id:"pp"+i,onclick:function(){portDetail(i)}},[
      h("span",{class:"pn",text:p.portNum}),
      h("span",{class:"jack",html:portJack(p.isSFP)}),
      h("span",{class:"ps",id:"ppl"+i,text:"..."}),
    ]));
  })(i);
}
function updateStrip(){
  var down=0,off=0;
  S.ports.forEach(function(p){
    var i=p.portNum-1,el=$("pp"+i),lb=$("ppl"+i);
    if(!el)return;
    el.classList.toggle("dis",!p.enabled);
    var up=p.enabled&&p.link>0;
    el.classList.toggle("up",!!up);
    if(!p.enabled)off++;
    else if(!up)down++;
    if(up)el.style.setProperty("--pc","var("+(LINKC[p.link]||"--s1g")+")");
    lb.textContent=!p.enabled?t("c_off"):(up?(p.link===3?"1G":LINKS[p.link]||t("p_up")):t("c_down"));
    el.setAttribute("aria-label",t("c_port")+" "+portLabel(p)+", "+(p.isSFP?"SFP":"RJ45")+", "+lb.textContent);
    el.title=portRows(p).map(function(r){return r[0]+": "+r[1]}).join("\n");
  });
  var summary=[];
  if(down)summary.push(t("d_idle",{n:down}));
  if(off)summary.push(t("d_disabled",{n:off}));
  statusNote(summary.join(" · ")||t("d_all"));
  if(S.detail!=null){var b=$("mbody");b.innerHTML="";b.appendChild(detailTable(S.ports[S.detail]));}
}
function portDetail(i){
  if(!S.ports[i])return;
  var edit=h("button",{class:"ctl pri",text:t("d_edit",{n:i+1}),onclick:function(){editPort(i)}});
  modal(t("c_port")+" "+portLabel(S.ports[i]),detailTable(S.ports[i]),[
    h("button",{class:"ctl",text:t("c_close"),onclick:closeModal}),edit
  ]);
  S.detail=i;
}
function renderInfo(){
  // Display the release only; keep the full build identifier in S.info.
  var release=/^v?(\d+\.\d+\.\d+)(?:$|[-+~\s])/i.exec(S.info.sw_ver||"");
  var version=release?"V"+release[1]:"";
  $("ddevice").textContent=[S.info.hw_ver,S.info.ip_address].filter(Boolean).join(" · ");
  var m=[["i_host","hostname"],["i_ip","ip_address"],["i_mac","mac_address"],
    ["i_temp","chip_temp"],["i_fw","sw_ver"],["i_mask","ip_netmask"],
    ["i_gw","ip_gateway"],["i_hw","hw_ver"],["i_built","build_date"],
    ["i_flash","flash_size"],["i_syslog","syslog_server"]];
  var tb=$("sysinfo");tb.innerHTML="";
  var more=[];
  m.forEach(function(r,i){
    var v=r[1]==="sw_ver"?version:S.info[r[1]];
    if(v==null||v==="")return;
    var row=h("tr",null,[h("td",{class:"mut",text:t(r[0])}),h("td",{class:"mono",text:String(v)})]);
    if(i>=5)more.push(row);
    tb.appendChild(row);
  });
  if(more.length){
    var btn=h("button",{class:"ctl",onclick:function(){S.moreInfo=!S.moreInfo;toggle()}});
    function toggle(){
      more.forEach(function(row){row.hidden=!S.moreInfo});
      btn.textContent=t(S.moreInfo?"d_less":"d_more");
      btn.setAttribute("aria-expanded",!!S.moreInfo);
    }
    toggle();
    tb.appendChild(h("tr",null,[h("td",{colspan:2},[btn])]));
  }
  if(S.info.hostname){$("brandname").textContent=$("brandname").title=S.info.hostname;document.title=S.info.hostname;}
  $("fver").textContent=version;
}
function pollInfo(){
  var tb=$("sysinfo");
  function note(k){tb.innerHTML="";tb.appendChild(h("tr",null,[h("td",{class:"mut",text:t(k)})]))}
  if(!tb.firstChild)note("c_loading");
  return getJSON("/information.json").then(function(j){
    S.info=j;renderInfo();
    if(!tb.firstChild)note("d_missing");
  }).catch(function(e){$("ddevice").textContent="";note("d_missing");throw e});
}
