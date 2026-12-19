"use strict";
// VLAN tab: list, editor, ingress filter. Also shared mask/range helpers.
// Part of app.js: files in html/app/ are concatenated in filename order.
function maskToPorts(mask){
  var out=[];
  for(var p=1;p<=S.n;p++)if((mask>>S.physToLog[p-1])&1)out.push(p);
  return out;
}
function rangeStr(list){
  if(!list.length)return"无";
  var parts=[],s=list[0],e=list[0];
  for(var i=1;i<=list.length;i++){
    if(list[i]===e+1){e=list[i];continue}
    parts.push(s===e?String(s):s+"-"+e);
    s=e=list[i];
  }
  return parts.join(", ");
}
var vlanRequest=0,vlanListReady=false;
function vlanDirectory(active){
  var all=[];
  function page(start){
    return getJSON(start===1?"/vlanlist":"/vlanlist?vid="+start).then(function(d){
      if(!active())throw Error("stale");
      all=all.concat(d.vlan||[]);
      if(!d.next){d.vlan=all;return d;}
      if(!Number.isInteger(d.next)||d.next<=start||d.next>4094)throw new Error("VLAN cursor");
      return page(d.next);
    });
  }
  return page(1);
}
var mapRead=0;
function vlanRefresh(){
  var tb=$("vtable").tBodies[0],gen=++mapRead;
  $("vmap").textContent="正在读取端口成员…";
  return vlanDirectory(function(){return gen===mapRead}).then(function(d){
    if(gen!==mapRead)return;
    var mgmt=d.mgmt;
    $("vmap").textContent="";
    var vl=d.vlan||[];
    $("vmgmtcur").textContent=d.mgmt?String(d.mgmt):t("v_mgmt_none");
    $("vempty").style.display=vl.length?"none":"";
    navCount("vlan",vl.length);
    var select=$("vchoice"),old=select.value;
    select.length=1;
    vl.forEach(function(v){
      select.appendChild(h("option",{value:v.id,text:"VLAN "+v.id+(v.name?" · "+v.name:"")}));
    });
    select.value=old;
    if(old&&!select.value)resetVlan();
    vlanListReady=true;
    vlanSummary();
    tb.innerHTML="";
    var p=Promise.resolve();
    vl.forEach(function(v){
      p=p.then(function(){
        if(gen!==mapRead)return;
        return getJSON("/vlan.json?vid="+v.id).catch(function(){return null});
      }).then(function(d){
        if(gen!==mapRead)return;
        addMapRow(v,d,mgmt);
        var tr=tb.insertRow();
        tr.insertCell().appendChild(h("a",{href:"#vlan",text:String(v.id),onclick:function(e){
          e.preventDefault();openPane("vlan-editor");$("vchoice").value=v.id;vlanLoad();window.scrollTo(0,0);
        }}));
        var name=tr.insertCell();name.textContent=v.name||t("c_unnamed");
        if(!v.name)name.className="mut";
        if(!d){var missing=tr.insertCell();missing.colSpan=4;missing.className="mut";missing.textContent=t("pt_failed");}
        else{
          var m=parseInt(d.members,16),mem=m&0x3ff,unt=((m>>10)&0x3ff)&mem;
          var pv=parseInt(d.pvid,16)&0x3ff;
          tr.insertCell().textContent=rangeStr(maskToPorts(mem));
          tr.insertCell().textContent=rangeStr(maskToPorts(mem&~unt));
          tr.insertCell().textContent=rangeStr(maskToPorts(unt));
          tr.insertCell().textContent=rangeStr(maskToPorts(pv));
        }
        var del=tr.insertCell();
        if(v.id!==1)del.appendChild(h("button",{class:"ctl iconb",text:"✕","aria-label":t("v_del_t")+" · VLAN "+v.id,title:t("v_del_t"),onclick:function(){
          reviewChange(t("v_del_q",{n:v.id}),t("v_del_d"),function(){
            postCmd("vlan "+v.id+" d").then(vlanRefresh).catch(function(){});
          });
        }}));
      }).catch(function(){});
    });
    return p;
  }).catch(function(e){
    if(gen!==mapRead)return;
    $("vmap").textContent="无法读取 VLAN 成员";
    throw e;
  });
}
function buildVlanEdit(){
  var tb=$("vedit");
  if(tb.firstChild||!S.n)return;
  $("vhelp").open=!matchMedia("(max-width:1120px)").matches;
  for(var p=1;p<=S.n;p++)(function(p){
    var port=S.ports[p-1],label=t("c_port")+" "+p,head=h("b",{text:label});
    if(port.name||port.isSFP)head.appendChild(h("small",{text:port.name||"SFP+"}));
    var seg=h("span",{class:"seg",id:"vm"+p,role:"group","aria-label":label+" · 发出数据"});
    ["不加入",t("v_untagged"),t("v_tagged")].forEach(function(mode,ix){
      seg.appendChild(h("button",{type:"button",text:mode,"data-v":ix,
        "aria-label":label+" · "+mode,"aria-pressed":ix===0,onclick:function(){
          segSet(p,ix);vlanSummary();
        }}));
    });
    seg.children[0].classList.add("on");
    var box=h("input",{type:"checkbox",id:"vp"+p,"aria-label":label+" · 设为默认 VLAN"});
    tb.appendChild(h("div",{class:"vrow"},[head,seg,h("label",{},[box,h("span",{text:"设为默认"})])]));
    segSet(p,0);
  })(p);
  vlanSummary();
  buildIngress();
}
function buildIngress(){
  $("inghelp").open=$("vhelp").open;
  S.ports.forEach(function(port){
    var num=port.portNum,label=t("c_port")+" "+num,head=h("b",{text:label});
    if(port.name||port.isSFP)head.appendChild(h("small",{text:port.name||"SFP+"}));
    head.appendChild(h("small",{class:"ing-current",id:"ingCurrent"+num,text:"正在读取"}));
    var group=h("div",{class:"ing-options",role:"radiogroup","aria-label":label+" 接收规则"});
    [["","v_unchanged"],["a","v_ing_all"],["u","v_ing_u"],["t","v_ing_t"]].forEach(function(pair){
      var input=h("input",{type:"radio",name:"ing"+num,value:pair[0],onchange:ingressSummary});
      input.checked=!pair[0];
      group.appendChild(h("label",{},[input,h("span",{text:t(pair[1])})]));
    });
    $("ingress").appendChild(h("div",{class:"ing-row"},[head,group]));
  });
}
function segVal(p){
  return Number($("vm"+p).querySelector("button.on").getAttribute("data-v"));
}
function segSet(p,v){
  $("vm"+p).querySelectorAll("button").forEach(function(b,i){
    b.classList.toggle("on",i===v);b.setAttribute("aria-pressed",i===v);
  });
  var box=$("vp"+p);
  box.disabled=box.defaultChecked||!v;
  if(!v&&!box.defaultChecked)box.checked=false;
  box.nextElementSibling.textContent=box.defaultChecked?"当前默认":"设为默认";
}
function vlanSummary(){
  var count=0;
  for(var p=1;p<=S.n;p++)if($("vm"+p)&&segVal(p))count++;
  $("vcount").textContent="已加入 "+count+" / "+S.n;
  var selected=!!$("vchoice").value;
  $("vload").hidden=!selected;
  $("vmgmt").hidden=!selected;
  $("vvid").readOnly=selected;
  $("vapply").disabled=!vlanListReady||!count||$("vedit").inert;
}
function resetVlan(){
  vlanRequest++;
  $("vvid").value=$("vname").value="";
  $("vedit").inert=$("vname").disabled=$("vmgmt").disabled=false;
  for(var p=1;p<=S.n;p++){
    var box=$("vp"+p);
    box.defaultChecked=box.checked=false;
    segSet(p,0);
  }
  vlanSummary();
}
function vlanLoad(){
  resetVlan();
  var vid=Number($("vchoice").value),request=vlanRequest;
  if(!vid)return;
  $("vvid").value=vid;
  $("vedit").inert=$("vname").disabled=$("vmgmt").disabled=true;
  vlanSummary();
  getJSON("/vlan.json?vid="+vid).then(function(d){
    if(request!==vlanRequest)return;
    if(!Number.isFinite(parseInt(d.members,16))||!Number.isFinite(parseInt(d.pvid,16)))throw new Error("VLAN");
    $("vname").value=d.name||"";
    var m=parseInt(d.members,16),mem=m&0x3ff,unt=((m>>10)&0x3ff)&mem;
    var pv=parseInt(d.pvid,16)&0x3ff;
    for(var p=1;p<=S.n;p++){
      var bit=S.physToLog[p-1];
      $("vp"+p).defaultChecked=$("vp"+p).checked=!!((pv>>bit)&1);
      segSet(p,(mem>>bit)&1?(((unt>>bit)&1)?1:2):0);
    }
    $("vedit").inert=$("vname").disabled=$("vmgmt").disabled=false;
    vlanSummary();
  }).catch(function(){if(request===vlanRequest)toast("读取失败，请重新读取 VLAN "+vid,"err")});
}
function vlanApply(){
  var vid=Number($("vvid").value);
  if(!Number.isInteger(vid)||vid<1||vid>4094){toast(t("v_vid_err"),"err");return;}
  if(!$("vchoice").value&&Array.from($("vchoice").options).some(function(o){return Number(o.value)===vid})){
    toast("该 VLAN 已存在，请从列表中选择后编辑","err");return;
  }
  var name=$("vname").value.trim();
  if(name==="mgmt"||(name&&!/^[a-zA-Z]\w*$/.test(name))){toast(t("v_name_err"),"err");return;}
  var cmd="vlan "+vid+(name?" "+name:""),members=0;
  for(var p=1;p<=S.n;p++){
    var v=segVal(p);
    if(v===1){cmd+=" "+p;members++;}
    else if(v===2){cmd+=" "+p+"t";members++;}
  }
  if(!members){toast(t("v_nomember"),"err");return;}
  var cmds=[cmd];
  // Existing defaults are informational. Only send newly requested PVID assignments.
  for(var q=1;q<=S.n;q++){
    var box=$("vp"+q);
    if(box.checked&&!box.defaultChecked)cmds.push("pvid "+q+" "+vid);
  }
  var request=vlanRequest;
  var form=$("vlan-editor").closest(".card");
  var conflicts=[];
  for(var n=1;n<=S.n;n++)if($("vp"+n).defaultChecked&&!segVal(n))conflicts.push(n);
  var note="修改 VLAN "+vid+" 的端口成员及默认 VLAN。";
  if(conflicts.length)note+="端口 "+rangeStr(conflicts)+" 的 PVID 仍为此 VLAN，移除后无标签流量可能中断。";
  if(Number($("vmgmtcur").textContent)===vid)note+="当前为管理 VLAN。";
  return reviewChange("应用 VLAN 配置？",note,function(){
    form.inert=true;
    return postCmds(cmds).then(vlanRefresh).then(function(){
      if(request===vlanRequest&&Number($("vvid").value)===vid){
        $("vchoice").value=vid;
        if($("vchoice").value)vlanLoad();
      }
    }).catch(function(){}).finally(function(){form.inert=false});
  },cmds);
}
function ingressChanges(){
  var ports=[],cmd="ingress";
  for(var p=1;p<=S.n;p++){
    var selected=$("ingress").querySelector('input[name="ing'+p+'"]:checked');
    if(selected&&selected.value){
      ports.push(p);
      cmd+=" "+p+selected.value;
    }
  }
  return {ports:ports,cmd:cmd};
}
function ingressSummary(){
  var ports=ingressChanges().ports,summary=$("ing-summary");
  summary.textContent=ports.length?"":"尚未选择端口";
  if(ports.length){
    summary.appendChild(h("strong",{text:"待修改 "+ports.length+" 个端口"}));
    summary.appendChild(h("span",{text:"端口 "+rangeStr(ports)}));
  }
  $("ingapply").disabled=$("ingreset").disabled=!ports.length;
}
function ingressReset(){
  $("ingress").querySelectorAll('input[value=""]').forEach(function(el){el.checked=true});
  ingressSummary();
}
function ingressApply(){
  var changes=ingressChanges();
  if(!changes.ports.length)return;
  return reviewChange("修改入方向过滤？","端口 "+rangeStr(changes.ports)+" 的接收规则将改变。",function(){
    $("ingress").inert=$("ingapply").disabled=$("ingreset").disabled=true;
    return postCmd(changes.cmd).then(function(){ingressReset();if(typeof ingressRead==="function")return ingressRead()}).catch(ingressSummary).finally(function(){
      $("ingress").inert=false;
    });
  },[changes.cmd]);
}
function vlanMgmt(){
  var vid=parseInt($("vvid").value,10);
  if(!vid){toast(t("v_vid_first"),"err");return;}
  reviewChange(t("v_mgmt_q",{n:vid}),t("v_mgmt_d"),
    function(){postCmd("vlan "+vid+" mgmt").then(vlanRefresh).catch(function(){})});
}
tabHooks.vlan={
  leave:function(){mapRead++},
  enter:function(){needPorts(function(){buildVlanEdit();if(typeof ingressRead==="function")ingressRead();vlanRefresh().catch(function(){toast("无法读取 VLAN 列表，请重新进入页面","err")})})},
};
$("vchoice").addEventListener("change",vlanLoad);
$("vload").addEventListener("click",vlanLoad);
$("vapply").addEventListener("click",vlanApply);
$("ingreset").addEventListener("click",ingressReset);
$("ingapply").addEventListener("click",ingressApply);
$("vmgmt").addEventListener("click",vlanMgmt);
