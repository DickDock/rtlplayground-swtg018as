"use strict";
// Ports tab: per-port configuration, statistics with the MIB counter
// modal, and energy-efficient ethernet.
// Part of app.js: files in html/app/ are concatenated in filename order.
var SPEEDS=[["auto","c_auto"],["2g5","2.5G"],["1g","1G"],["100m full","100M full"],
  ["100m half","100M half"],["10m full","10M full"],["10m half","10M half"]];
var SFPRATES=[["auto","c_auto"],["10g","10G"],["2g5","2.5G"],["1g","1G"],["100m","100M"]];
var ADVSEL={63:"auto",31:"auto",32:"2g5",16:"1g",8:"100m full",4:"100m half",2:"10m full",1:"10m half"};
function speedLabel(s){
  if(s==="c_auto")return t("c_auto");
  return s.replace(" full"," "+t("c_full")).replace(" half"," "+t("c_half"));
}
function editPort(i){
  showTab("ports");
  openPane("port-settings");
  var input=$("pname"+i);
  if(input){
    input.focus({preventScroll:true});
    input.scrollIntoView({block:"center",inline:"nearest"});
  }
}
function portField(p,key){return t("c_port")+" "+p.portNum+" · "+t(key)}
// Draft state is per control. The global dirty flag means already applied
// changes waiting for flash, not values still being typed in this table.
function portValue(el){return el.type==="checkbox"?el.checked:el.value}
function portDraft(){
  this.pending=portValue(this)!==this.portBase;
  var tr=this.portRow;
  if(!tr)return;
  var active=tr.fields.some(function(el){return el.pending});
  if(tr.classList.contains("draft")===active)return;
  tr.classList.toggle("draft",active);
  var ports=S.ports.filter(function(p){
    return $("prow"+(p.portNum-1)).classList.contains("draft");
  }).map(function(p){return p.portNum});
  $("pdraft").textContent=ports.length?t("pt_draft",{ports:ports.join(", ")}):"";
}
function buildPorts(){
  var tb=$("ptable").tBodies[0];
  if(tb.rows.length||!S.n)return;
  S.ports.forEach(function(p){
    var i=p.portNum-1;
    var spd=h("select",{class:"in",id:"pspd"+i,"aria-label":portField(p,"pt_speed")});
    (p.isSFP?SFPRATES:SPEEDS).forEach(function(o){
      spd.appendChild(h("option",{value:o[0],text:speedLabel(o[1])}));
    });
    var tr=tb.insertRow();tr.setAttribute("id","prow"+i);
    tr.insertCell().textContent=p.portNum+(p.isSFP?" (SFP)":"");
    tr.insertCell().appendChild(h("input",{class:"in",id:"pname"+i,size:"9",maxlength:"15",value:p.name||"",
      placeholder:t("pt_add"),"aria-label":portField(p,"c_name"),spellcheck:"false",autocomplete:"off",
      onfocus:function(){this.placeholder=t("pt_example")},
      onblur:function(){this.placeholder=this.portBase?"请输入名称":t("pt_add")}}));
    var link=tr.insertCell();link.id="plink"+i;link.innerHTML=linkBadge(p);
    if(!p.isSFP)spd.value=ADVSEL[parseInt(p.adv,2)]||"auto";
    var mc=tr.insertCell();mc.id="pmac"+i;mc.className="mono mut";mc.textContent=t("pt_reading");
    tr.insertCell().appendChild(spd);
    var sw=h("label",{class:"switch"},[h("input",{type:"checkbox",id:"pen"+i,"aria-label":portField(p,"c_enabled")}),h("i")]);
    sw.firstChild.checked=!!p.enabled;
    tr.insertCell().appendChild(sw);
    tr.insertCell().appendChild(h("input",{class:"in sm",id:"pmtu"+i,type:"number",min:"64",max:"16383",
      "aria-label":portField(p,"pt_mtu"),placeholder:t("pt_reading")}));
    tr.insertCell().appendChild(h("button",{class:"ctl",id:"papply"+i,text:t("c_apply"),
      "aria-label":portField(p,"c_apply"),onclick:function(){applyPort(i)}}));
    ["c_port","c_name","c_link","pt_conn","pt_speed","c_enabled","pt_mtu",""].forEach(function(k,j){
      tr.cells[j].setAttribute("data-label",k?t(k):"");
    });
    tr.fields=[$("pname"+i),spd,sw.firstChild,$("pmtu"+i)];
    tr.fields.forEach(function(el){
      el.portRow=tr;el.portBase=portValue(el);
      el.addEventListener(el===spd||el===sw.firstChild?"change":"input",portDraft);
    });
  });
  loadMtu();
}
function loadMtu(){
  function render(rows){
    var values={};
    rows.forEach(function(m){values[m.portNum]=parseInt(m.mtu,16)});
    S.ports.forEach(function(p){
      var i=p.portNum-1,el=$("pmtu"+i),value=values[p.portNum];
      var ok=Number.isInteger(value)&&value>=64&&value<=16383;
      if(ok)S.mtu[i]=value;
      else delete S.mtu[i];
      if(!el)return;
      el.placeholder=ok?"64–16383":t("pt_failed");
      el.title=ok?"":t("d_missing");
      if(!el.pending&&document.activeElement!==el){
        el.value=ok?value:"";el.portBase=el.value;
      }
    });
  }
  return getJSON("/mtu.json").then(render).catch(function(){render([])});
}
function portsMacs(){
  return l2Load().then(function(all){
    var by={};
    all.forEach(function(e){
      if(e.pport==="CPU")return;
      var l=by[e.pport]=by[e.pport]||[];
      if(l.indexOf(e.mac)<0)l.push(e.mac);
    });
    S.ports.forEach(function(p){
      var el=$("pmac"+(p.portNum-1));
      if(!el)return;
      var m=by[p.portNum]||[];
      el.classList.toggle("mut",!m.length);
      if(!m.length)el.textContent=t("pt_no_mac");
      else el.innerHTML=m.length===1?badge(m[0],"macb"):badge(m.length+" MAC","accent");
      el.title=m.join("\n");
    });
  }).catch(function(){
    S.ports.forEach(function(p){
      var el=$("pmac"+(p.portNum-1));
      if(el){el.title="";el.textContent=t("pt_failed");el.classList.add("mut")}
    });
  });
}
var _macTick=0;
function portsStatus(){
  buildPorts();
  if(++_macTick%10===0)portsMacs();
  S.ports.forEach(function(p){
    var i=p.portNum-1,el=$("plink"+i);
    if(el)el.innerHTML=linkBadge(p);
    var sel=$("pspd"+i),v=p.isSFP?0:ADVSEL[parseInt(p.adv,2)];
    if(sel&&v&&!sel.pending&&document.activeElement!==sel)sel.value=sel.portBase=v;
  });
  statsStatus();
}
function applyPort(i){
  var p=S.ports[i],cmds=[];
  var name=$("pname"+i).value.trim();
  var en=$("pen"+i).checked;
  var speed=$("pspd"+i),spd=speed.value;
  var input=$("pmtu"+i),mtu=Number(input.value);
  if((input.validity&&input.validity.badInput)||(input.value!==""&&(!Number.isInteger(mtu)||mtu<64||mtu>16383))){
    toast(t("pt_mtu_err"),"err");input.focus();return;
  }
  if(name!==(p.name||"")){
    if(!/^[!-~]{1,15}$/.test(name)||/["\\]/.test(name)){
      toast(t("pt_name_err"),"err");$("pname"+i).focus();return;
    }
    cmds.push("port "+p.portNum+" name "+name);
  }
  if(!en)cmds.push("port "+p.portNum+" off");
  else if(p.isSFP){
    if(!p.enabled)cmds.push("port "+p.portNum+" on");
    cmds.push("sfp "+S.sfpSlot[i]+" "+spd);
  }else cmds.push("port "+p.portNum+" "+spd);
  if(mtu&&mtu!==S.mtu[i])cmds.push("mtu "+p.portNum+" "+mtu);
  var btn=$("papply"+i),fields=$("prow"+i).fields,sent=fields.map(portValue);
  return reviewChange("应用端口设置？","端口 "+p.portNum+" 可能重新协商链路。",function(){
    btn.disabled=true;btn.textContent=t("pt_applying");
    postCmds(cmds).then(function(){
      // Advance only to the submitted values. New edits made in flight survive.
      fields.forEach(function(el,j){
        if(el===speed&&!en)return;
        el.portBase=sent[j];
        portDraft.call(el);
      });
      return loadMtu();
    }).catch(function(){}).then(function(){btn.disabled=false;btn.textContent=t("c_apply")});
  },cmds);
}

var MIB=[
  "Interface in Octets",8,"",0,"Interface out Octets",8,"",0,
  "Interface in Unicast Pkts",8,"",0,"Interface in Multicast Pkts",8,"",0,
  "Interface in Broadcast Pkts",8,"",0,"Interface out Unicast Pkts",8,"",0,
  "Interface out Multicast Pkts",8,"",0,"Interface out Broadcast Pkts",8,"",0,
  "Interface out discards",4,"802.1d Tp Port in discards",4,
  "802.3 Single collision frames",4,"802.3 Multi collision frames",4,
  "802.3 Deferred transmissions",4,"802.3 Late collisions",4,
  "802.3 Excessive collisions",4,"802.3 Symbol errors",4,
  "802.3 Control in unknown opcodes",4,"802.3 In Pause frames",4,
  "802.3 Out Pause frames",4,"Ether drop events",4,
  "TX Ether Broadcast Pkts",4,"TX Ether Multicast Pkts",4,
  "TX Ether CRC Align errors",4,"RX Ether CRC Align errors",4,
  "TX Ether Undersized Pkts",4,"RX Ether Undersized Pkts",4,
  "TX Ether Oversized Pkts",4,"RX Ether Oversized Pkts",4,
  "TX Ether Fragments",4,"RX Ether fragments",4,
  "TX Ether Jabbers",4,"RX Ether Jabbers",4,
  "TX Ether Collisions",4,"TX Ether Pkts 64 Octets",4,"RX Ether Pkts 64 Octets",4,
  "TX Ether 65-127 Octets",4,"RX Ether 65-127 Octets",4,
  "TX Ether Pkts 128-255 Octets",4,"RX Ether Pkts 128-255 Octets",4,
  "TX Ether Pkts 256-511 Octets",4,"RX Ether Pkts 256-511 Octets",4,
  "TX Ether Pkts 512-1023 Octets",4,"RX Ether Pkts 512-1023 Octets",4,
  "TX Ether Pkts 1024-1518 Octets",4,"RX Ether Pkts 1024-1518 Octets",4,
  "",4,"RX Ether Undersized Drop Pkts",4,
  "TX Ether Pkts >1518 Octets",4,"RX Ether Pkts >1518 Octets",4,
  "TX Ether Pkts too large",4,"RX Ether Pkts too large",4,
  "TX Ether Flexible Octets Set 1",4,"RX Ether Flexible Octets Set 1",4,
  "TX Ether Flexible Octets CRC Set 1",4,"RX Ether Flexible Octets CRC Set 1",4,
  "TX Ether Flexible Octets Set 0",4,"RX Ether Flexible Octets Set 0",4,
  "TX Ether Flexible Octets CRC Set 0",4,"RX Ether Flexible Octets CRC Set 0",4,
  "Length Field Errors",4,"False Carriers",4,"Undersized Octets",4,"Framing Errors",4,
  "",4,"RX MAC Discards",4,"RX MAC IPG Short Drop",4,"",4,
  "802.1d TP Learned Entry Discards",4,
  "Egress Queue 7 Dropped Pkts",4,"Egress Queue 6 Dropped Pkts",4,
  "Egress Queue 5 Dropped Pkts",4,"Egress Queue 4 Dropped Pkts",4,
  "Egress Queue 3 Dropped Pkts",4,"Egress Queue 2 Dropped Pkts",4,
  "Egress Queue 1 Dropped Pkts",4,"Egress Queue 0 Dropped Pkts",4,
  "Egress Queue 7 Out Pkts",4,"Egress Queue 6 Out Pkts",4,
  "Egress Queue 5 Out Pkts",4,"Egress Queue 4 Out Pkts",4,
  "Egress Queue 3 Out Pkts",4,"Egress Queue 2 Out Pkts",4,
  "Egress Queue 1 Out Pkts",4,"Egress Queue 0 Out Pkts",4,
  "TX Good Counter",8,"",0,"RX Good Counter",8,"",0,
  "RX Error Counter",4,"TX Error Counter",4,
  "TX Good Counter PHY",8,"",0,"RX Good Counter PHY",8,"",0,
  "RX Error Counter PHY",4,"TX Error Counter PHY",4,
];
/* counters.json returns 64-bit hex words; two 32-bit counters share one word */
function decodeCounters(s){
  var out=[];
  for(var i=0;i<MIB.length;i+=4){
    if(MIB[i]===""&&MIB[i+1]===8)continue;
    var w=BigInt(s[i/4]||"0x0");
    if(MIB[i+1]===8)out.push([MIB[i],w]);
    else{
      if(MIB[i]!=="")out.push([MIB[i],w>>32n]);
      if(MIB[i+2]!=="")out.push([MIB[i+2],w&4294967295n]);
    }
  }
  return out;
}
var ctrPoll=null;
function showCounters(i){
  var body=h("div");
  var bar=h("div",{class:"hrow"});
  var nz=h("input",{type:"checkbox",checked:""});
  var auto=h("input",{type:"checkbox"});
  bar.appendChild(h("label",null,[nz,document.createTextNode(" "+t("st_nonzero"))]));
  bar.appendChild(h("label",null,[auto,document.createTextNode(" "+t("st_autoref"))]));
  var wrap=h("div",{class:"scrollx"});
  body.appendChild(bar);body.appendChild(wrap);
  function load(){
    if(ctrPoll!==poll)return Promise.resolve();
    return getJSON("/counters.json?port="+(i+1)).then(function(s){
      if(ctrPoll!==poll)return;
      var rows=decodeCounters(s);
      var tb=h("table",{class:"t"});
      tb.appendChild(h("tr",null,[h("th",{text:t("st_counter")}),h("th",{class:"num",text:t("st_value")})]));
      rows.forEach(function(r){
        if(nz.checked&&r[1]===0n)return;
        tb.appendChild(h("tr",null,[h("td",{text:r[0]}),h("td",{class:"num mono",text:r[1].toString()})]));
      });
      wrap.innerHTML="";wrap.appendChild(tb);
    });
  }
  nz.addEventListener("change",load);
  var poll=new Poller(function(){return auto.checked?load():Promise.resolve()},2500);
  // modal 先清理旧 owner，再注册并启动此实例，不能通过全局引用误停新实例。
  modal(t("c_port")+" "+(i+1)+": "+t("st_counters"),body,
    [h("button",{class:"ctl",text:t("c_refresh"),onclick:function(){load()}}),
     h("button",{class:"ctl pri",text:t("c_close"),onclick:closeModal})],
    function(){poll.stop();if(ctrPoll===poll)ctrPoll=null});
  ctrPoll=poll;poll.start();
  load().catch(function(){if(ctrPoll===poll)wrap.textContent=t("st_fail")});
}
function statsStatus(){
  var tb=$("stable").tBodies[0];
  if(tb.rows.length!==S.n){
    tb.innerHTML="";
    for(var i=0;i<S.n;i++)(function(i){
      var tr=tb.insertRow();
      for(var c=0;c<7;c++)tr.insertCell().className=c>=3?"num":"";
      tr.insertCell().appendChild(h("button",{class:"ctl",text:t("st_details"),
        "aria-label":portField({portNum:i+1},"st_counters"),onclick:function(){showCounters(i)}}));
    })(i);
  }
  S.ports.forEach(function(p){
    var r=tb.rows[p.portNum-1];
    if(!r)return;
    r.cells[0].textContent=p.portNum;
    r.cells[1].textContent=p.name||t("c_unnamed");
    r.cells[1].classList.toggle("mut",!p.name);
    r.cells[2].innerHTML=linkBadge(p);
    /* compact auto-unit in the cell, exact value in the tooltip */
    r.cells[3].textContent=fmtBig(p.txG);r.cells[3].title=fmtGroup(p.txG);
    r.cells[4].textContent=fmtBig(p.txB);r.cells[4].title=fmtGroup(p.txB);
    r.cells[5].textContent=fmtBig(p.rxG);r.cells[5].title=fmtGroup(p.rxG);
    r.cells[6].textContent=fmtBig(p.rxB);r.cells[6].title=fmtGroup(p.rxB);
    /* error counters stay dim at zero, turn red only when non-zero */
    errCell(r.cells[4],p.txB);
    errCell(r.cells[6],p.rxB);
  });
}

function spDots(bits){
  var b=parseInt(bits,2)||0;
  var w=h("span",{class:"spdots"});
  ["100M","1G","2.5G"].forEach(function(s,i){
    w.appendChild(h("span",{class:(b&(1<<i))?"on":"",text:s}));
  });
  return w;
}
function eeeLoad(){
  return getJSON("/eee.json").then(function(s){
    ecoRender(s);
    var tb=$("etable").tBodies[0];tb.innerHTML="";
    byPort(s).forEach(function(p){
      var tr=tb.insertRow();
      tr.insertCell().textContent=p.portNum+(p.isSFP?" (SFP)":"");
      if(p.isSFP){
        tr.insertCell().appendChild(spDots("0"));
        tr.insertCell().appendChild(spDots("0"));
        var na=tr.insertCell();na.textContent=t("e_na");na.className="mut";na.colSpan=2;
        return;
      }
      tr.insertCell().appendChild(spDots(p.eee));
      tr.insertCell().appendChild(spDots(p.eee_lp));
      tr.insertCell().innerHTML=p.active?badge(t("e_active"),"ok"):badge(t("e_idle"));
      var on=parseInt(p.eee,2)!==0;
      var sw=h("label",{class:"switch"},[
        h("input",{type:"checkbox","aria-label":portField(p,"e_title"),onchange:function(){
          var cmd="eee "+(this.checked?"on":"off")+" "+p.portNum;
          this.checked=on;
          reviewChange("修改端口 "+p.portNum+" 的节能设置？","链路可能短暂中断。",function(){
            postCmd(cmd).then(function(){eeePoller.tick()}).catch(function(){});
          },[cmd]);
        }}),h("i")]);
      sw.firstChild.checked=on;
      tr.insertCell().appendChild(sw);
    });
  });
}
var eeePoller=new Poller(function(){return eeeLoad().catch(function(){
  $("ecoPlan").disabled=true;$("ecoInfo").textContent="节能状态读取失败，正在重试";
})},4000);
tabHooks.ports={
  enter:function(){
    if(!S.n)$("pstate").textContent=t("c_loading");
    statusPoller.start();eeePoller.start();
    needPorts(function(){buildPorts();portsMacs();bulkRender()});
  },
  leave:function(){statusPoller.stop();eeePoller.stop();l2Gen++},
  status:portsStatus,
};
