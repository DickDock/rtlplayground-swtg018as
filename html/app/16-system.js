"use strict";
// System tab: network, services, password, console, display, startup
// configuration, firmware update and maintenance.
// Part of app.js: files in html/app/ are concatenated in filename order.
var IPRE=/^(\d{1,3}\.){3}\d{1,3}$/;
function okIp(s){
  if(!IPRE.test(s))return false;
  return s.split(".").every(function(o){return+o<=255});
}
function sysLoad(){
  pollInfo().then(function(){
    $("sy-ip").value=S.info.ip_address||"";
    $("sy-mask").value=S.info.ip_netmask||"";
    $("sy-gw").value=S.info.ip_gateway||"";
    $("sy-host").value=S.info.hostname||"";
    var sl=(S.info.syslog_server||"").split(":");
    if(sl[0]&&sl[0]!=="0.0.0.0")$("sy-sysip").value=sl[0];
    if(sl[1])$("sy-sysport").value=sl[1];
    if(S.info.session_timeout)$("sy-sesstmo").value=S.info.session_timeout;
  }).catch(function(){});
  if(!cfgEdited())cfgReload();
}
function cfgParseKnown(txt){
  var igmp=false,syslog=false;
  txt.split(/\r?\n/).forEach(function(l){
    l=l.trim();
    if(/^igmp on$/.test(l))igmp=true;
    if(/^igmp off$/.test(l))igmp=false;
    if(/^syslog on$/.test(l))syslog=true;
    if(/^syslog off$/.test(l))syslog=false;
  });
  $("sy-igmp").checked=igmp;
  $("sy-syslog").checked=syslog;
}
var cfgBase="",cfgReading=false;
function cfgEdited(){return $("cfgedit").value!==cfgBase;}
function cfgReload(){
  if(cfgReading)return;
  var ed=$("cfgedit"),state=$("cfgstate"),before=ed.value;
  cfgReading=$("cfgreload").disabled=$("cfgImport").disabled=$("cfgDiff").disabled=$("cfgwrite").disabled=true;
  if(state)state.hidden=true;
  return getText("/config").then(function(x){
    x=x.replace(/\0[\s\S]*$/,"");
    if(ed.value===before){
      ed.value=x;
      cfgBytes();
    }else cfgBase=x.replace(/\r\n?/g,"\n");
    cfgParseKnown(x);
    $("cfgImport").disabled=$("cfgDiff").disabled=$("cfgwrite").disabled=false;
  }).catch(function(){
    if(state){state.textContent=t("cfg_read_err");state.hidden=false;}
    else toast(t("cfg_read_err"),"err");
  }).then(function(){cfgReading=$("cfgreload").disabled=false;});
}
function cfgBytes(event){
  var v=$("cfgedit").value,n=new Blob([v]).size;
  // Only a load or verified write calls this without an input event.
  if(!event)cfgBase=v;
  var el=$("cfgbytes");
  el.textContent=n+" / 2048 "+t("sy_bytes");
  el.style.color=(n>2048||cfgLongLine(v))?"var(--bad)":"";
  return n;
}
function netApply(){
  var ip=$("sy-ip").value.trim(),mask=$("sy-mask").value.trim(),gw=$("sy-gw").value.trim();
  if(!okIp(ip)||!okIp(mask)||!okIp(gw)){toast(t("sy_ip_err"),"err");return;}
  var cmds=[];
  var hn=$("sy-host").value.trim();
  if(hn&&hn!==S.info.hostname){
    if(!/^[\x21-\x7e]{1,23}$/.test(hn)||/["\\]/.test(hn)){toast(t("sy_host_err"),"err");return;}
    cmds.push("hostname "+hn);
  }
  cmds.push("ip "+ip+"\nnetmask "+mask+"\ngw "+gw);
  var changingIp=ip!==S.info.ip_address;
  reviewChange(t("sy_net_q"),changingIp?t("sy_net_d",{ip:ip}):"",function(){
    postCmds(cmds).then(function(){
      if(changingIp)toast(t("sy_ip_changed",{ip:ip}),"ok");
      else sysLoad();
    }).catch(function(){});
  });
}
function dhcpUse(){
  reviewChange(t("sy_dhcp_q"),t("sy_dhcp_d"),function(){postCmd("ip dhcp").catch(function(){})});
}
function pwApply(){
  var a=$("sy-pw1").value,b=$("sy-pw2").value;
  if(!a||new Blob([a]).size>20){toast(t("sy_pw_len"),"err");return;}
  if(/\s/.test(a)){toast(t("sy_pw_space"),"err");return;}
  if(a!==b){toast(t("sy_pw_match"),"err");return;}
  confirmModal(t("sy_pw_q"),t("sy_pw_d"),function(){
    postCmd("passwd "+a).then(function(){
      $("sy-pw1").value=$("sy-pw2").value="";
    }).catch(function(){});
  });
}
function sysConsole(){
  var c=$("sy-cmd").value.trim();
  if(!c)return;
  var out=$("sy-cout"),label=cmdLabel(c);
  api("/cmd",{method:"POST",body:c}).then(function(r){
    var body=label===c?r.body.replace(/\s+$/,""):"";
    out.textContent+="> "+label+"\n";
    if(body)out.textContent+=body+"\n";
    else out.textContent+=(r.ok?"OK":"ERROR "+r.status)+"\n";
    if(out.textContent.length>20000)out.textContent=out.textContent.slice(-16000);
    out.scrollTop=out.scrollHeight;
    if(r.ok&&hasConfCmd(c))setDirty(true);
  }).catch(function(e){out.textContent+="> "+label+"\n"+(label===c?e:t("t_failed",{c:label}))+"\n"});
  $("sy-cmd").value="";
}
function rebootAsk(){
  confirmModal(t("sy_reboot_q"),S.dirty?t("sy_reboot_d"):"",function(){
    api("/reset").catch(function(){});
    toast(t("sy_rebooting"),"ok");
  });
}
$("sy-apply").addEventListener("click",netApply);
$("sy-dhcp").addEventListener("click",dhcpUse);
$("sy-igmp").addEventListener("change",function(){
  var el=this;
  postCmd("igmp "+(el.checked?"on":"off")).catch(function(){el.checked=!el.checked});
});
$("sy-syslog").addEventListener("change",function(){
  var cmds=[],el=this;
  if(el.checked){
    var sip=$("sy-sysip").value.trim(),sp=$("sy-sysport").value.trim();
    if(sip&&!okIp(sip)){toast(t("sy_sysip_err"),"err");el.checked=false;return;}
    if(sp&&!(+sp>=1&&+sp<=65535)){toast(t("sy_sysport_err"),"err");el.checked=false;return;}
    if(sip)cmds.push("syslog ip "+sip);
    if(sp)cmds.push("syslog port "+sp);
    cmds.push("syslog on");
  }else cmds.push("syslog off");
  postCmds(cmds).catch(function(){});
});
$("sy-sesstmo").addEventListener("change",function(){
  var v=+this.value;
  if(!(v>=1&&v<=65535)){toast(t("sy_sesstmo_err"),"err");sysLoad();return;}
  postCmd("session "+v).catch(function(){sysLoad()});
});
$("sy-pwapply").addEventListener("click",pwApply);
$("sy-send").addEventListener("click",sysConsole);
$("sy-cmd").addEventListener("keydown",function(e){if(e.key==="Enter")sysConsole()});
$("cfgedit").addEventListener("input",cfgBytes);
$("cfgreload").addEventListener("click",function(){
  if(cfgEdited())confirmModal(t("cfg_discard"),"",cfgReload);
  else cfgReload();
});
$("cfgwrite").addEventListener("click",function(){
  if(typeof trialTimer!=="undefined"&&!$("trialBar").hidden)return toast("请先结束配置试用","err");
  writeConfig($("cfgedit").value,t("cw_title"));
});
$("sy-reboot").addEventListener("click",rebootAsk);

var fwBuf=null;
function firmwareIdentity(u,target){
  var bridge=u.length===524288,start=bridge?0x40000:0xb0000;
  var record=String.fromCharCode.apply(null,u.subarray(start,start+64));
  var name=record.split("\0")[0],build=record.slice(52);
  if(!target)return {error:"尚未读取设备型号，请刷新页面后重试"};
  if(!/^RTLP1[FB]:/.test(name)||!/^[a-f0-9]{12}$/.test(build))
    return {error:"缺少固件标识，旧版镜像需用新版工具重新构建"};
  if(name!=="RTLP1"+(bridge?"B":"F")+":"+target)
    return {error:"型号或布局不符，当前设备为 "+target};
  return {build:build};
}
function fwImageSizeOK(size){
  return size===1048576||(size===524288&&S.info.layout==="bridge");
}
$("fwfile").addEventListener("change",function(){
  var f=this.files[0];
  fwBuf=null;
  $("fwup").disabled=true;
  $("fwinfo").textContent="";
  $("fwstat").textContent="";
  if(!f)return;
  var info=$("fwinfo");
  var file=f.name+" · "+f.size+" "+t("sy_bytes");
  function result(msg,ok){
    info.textContent=file+" · "+msg;
    info.style.color=ok?"var(--ok)":"var(--bad)";
  }
  var size=S.info.layout==="bridge"?"524288 / 1048576":"1048576";
  if(!fwImageSizeOK(f.size)){result(t("fw_size_err",{n:f.size,size:size}));return;}
  info.style.color="";
  info.textContent=t("fw_checking",{f:f.name,n:f.size});
  Promise.resolve().then(function(){return f.arrayBuffer()}).then(function(buf){
    if($("fwfile").files[0]!==f)return;
    var u=new Uint8Array(buf),msg=null;
    if(!fwImageSizeOK(u.length))msg=t("fw_size_err",{n:u.length,size:size});
    else if(u[0]!==0x00||u[1]!==0x40||u[2]!==0x02)msg=t("fw_magic_err");
    else{
      var identity=firmwareIdentity(u,S.info.target);
      if(identity.error)return result(identity.error);
      var crc=0;
      for(var i=0;i<u.length;i++){
        crc^=u[i];
        for(var b=0;b<8;b++)crc=(crc&1)?((crc>>>1)^0xA001):(crc>>>1);
      }
      if(crc!==0xB001)msg=t("fw_crc_err");
    }
    if(msg){
      result(msg);
      return;
    }
    fwBuf=f;
    result(t("fw_valid")+" · "+S.info.target+" · "+identity.build,true);
    $("fwup").disabled=false;
  }).catch(function(){
    if($("fwfile").files[0]===f)result(t("fw_read_err"));
  });
});
$("fwup").addEventListener("click",function(){
  if(typeof trialTimer!=="undefined"&&!$("trialBar").hidden)return toast("请先结束配置试用","err");
  if(!fwBuf)return;
  var selected=fwBuf;
  confirmModal(t("fw_q"),selected.name+" · "+selected.size+" "+t("sy_bytes")+"\n"+t("fw_d"),function(){
    if(fwBuf!==selected||$("fwfile").files[0]!==selected)return;
    var form=new FormData();
    form.append("uploadedfile",fwBuf,fwBuf.name);
    var xhr=new XMLHttpRequest();
    var prog=$("fwprog"),st=$("fwstat");
    var sent=false,settled=false,t0=Date.now(),pct=0;
    prog.style.display="";prog.value=0;
    $("fwfile").disabled=$("fwup").disabled=true;
    function settle(fn){
      if(settled)return;
      settled=true;
      clearInterval(tick);
      prog.style.display="none";
      fn();
    }
    var tick=setInterval(function(){
      var s=Math.round((Date.now()-t0)/1000);
      st.textContent=sent?t("fw_finishing",{s:s}):t("fw_uploading",{p:pct,s:s});
    },500);
    st.textContent=t("fw_uploading",{p:0,s:0});
    st.style.color="";
    xhr.upload.onprogress=function(e){
      if(e.lengthComputable){pct=Math.round(100*e.loaded/e.total);prog.value=pct;}
    };
    xhr.upload.onload=function(){
      sent=true;
      prog.removeAttribute("value");
    };
    xhr.onload=function(){settle(function(){
      if(xhr.status===200){
        st.textContent=t("fw_verified");
        fwSettle(st,true);
      }else{
        var why=(xhr.responseText||"").trim().split("\n")[0];
        st.textContent="✕ "+t("fw_rejected")+" (HTTP "+xhr.status+(why?": "+why:"")+")";
        st.style.color="var(--err)";
        $("fwfile").disabled=$("fwup").disabled=false;
      }
    })};
    xhr.onerror=function(){settle(function(){
      if(!sent){st.textContent=t("fw_lost");st.style.color="var(--err)";$("fwfile").disabled=$("fwup").disabled=false;return;}
      fwSettle(st,false);
    })};
    xhr.open("POST","/upload");
    xhr.send(form);
  });
});
/* Reachability, including a fresh login challenge, does not prove which
 * version booted. Ask the operator to verify after signing in. */
function fwSettle(st,knownGood){
  var waited=3,down=false;
  function probe(){
    var ctl=("AbortController"in window)?new AbortController():null;
    var to=setTimeout(function(){if(ctl)ctl.abort()},2500);
    fetch("/information.json",{signal:ctl?ctl.signal:undefined,cache:"no-store"}).then(function(r){
      if(!r.ok&&r.status!==401)throw new Error();
    }).then(function(){
      clearTimeout(to);
      if(!down&&waited<=9){
        if(!knownGood){
          st.textContent="✕ "+t("fw_noreboot");
          st.style.color="var(--err)";
          $("fwfile").disabled=$("fwup").disabled=false;
          return;
        }
        waited+=3;setTimeout(probe,3000);
        return;
      }
      st.textContent=t("fw_applied");
      st.style.color="";
      modal(t("fw_done_t"),h("p",{class:"note",text:t("fw_done")}),
        [h("button",{class:"ctl pri",text:t("fw_login"),onclick:function(){location.href="/login.html"}})]);
    },function(){
      clearTimeout(to);
      down=true;
      waited+=3;
      st.textContent=t("fw_rebooting");
      if(waited>150){
        st.textContent=t("fw_timeout");
        st.style.color="var(--err)";
        $("fwfile").disabled=$("fwup").disabled=false;
        return;
      }
      setTimeout(probe,3000);
    });
  }
  setTimeout(probe,3000);
}
tabHooks.system={enter:sysLoad};
