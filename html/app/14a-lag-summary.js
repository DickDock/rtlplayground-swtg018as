"use strict";
// Display a complete pair of protocol + hardware readings, never editor drafts.
// renderLagSummary(c, s): replace both; (null): failed; (undefined, null):
// reset on entry; (): redraw after a physical status update.
var lsReading;
function renderLagSummary(c,s){
  if(s===null)lsReading=undefined;
  else if(c!==undefined)lsReading=c&&{protocol:c,hardware:s,at:Date.now()};
  stableLinkReadout($("lag-summary"),drawLagSummary);
}
function drawLagSummary(root){
  root.innerHTML="";
  var c,s;
  function note(el,key,bad){
    el.appendChild(h("p",{class:"ls-note small mut"+(bad?" warning":""),text:t(key)}));
  }
  function tag(label,tone){return h("span",{class:"badge "+tone,text:label})}
  if(lsReading===undefined)return note(root,"c_loading");
  if(!lsReading)return note(root,"d_missing",true);
  c=lsReading.protocol;s=lsReading.hardware;
  var now=Date.now(),age=now-lsReading.at;
  if(age<0||age>10000||!Array.isArray(c.lags)||!Array.isArray(c.ports)||!Array.isArray(s)||
     c.lags.length!==4||s.length!==4||!S.n)return note(root,"d_missing",true);
  var hw=[],state=[],groups=0,mask=0;
  for(var p=1;p<=S.n;p++){
    var bit=S.physToLog[p-1];
    if(!Number.isInteger(bit)||bit<0||bit>15||(mask&(1<<bit)))return note(root,"d_missing",true);
    mask|=1<<bit;
  }
  s.forEach(function(l){
    if(l&&/^[01]{1,16}$/.test(l.members))hw[l.lagNum]=parseInt(l.members,2);
  });
  c.ports.forEach(function(q){if(q)state[q.p]=q});
  var fresh=!linkGap&&S.prevT>0&&now>=S.prevT&&now-S.prevT<=8000;
  for(var i=0;i<4;i++){
    var lg=c.lags[i];
    if(!lg||hw[i]==null||!/^[0-9a-f]{1,4}$/i.test(lg.cfg)||!/^[0-9a-f]{1,4}$/i.test(lg.members)){
      root.innerHTML="";return note(root,"d_missing",true);
    }
    var cfg=parseInt(lg.cfg,16),members=parseInt(lg.members,16);
    if((cfg|members|hw[i])&~mask){
      root.innerHTML="";return note(root,"d_missing",true);
    }
    if(!cfg&&!hw[i]&&!members)continue;
    groups++;
    var ports=maskToPorts(cfg||hw[i]);
    var row=h("div",{class:"ls-group"}),list=h("div",{class:"ls-ports"});
    var active=0,unknown=false,mismatch=!!(cfg?members!==hw[i]||(members&~cfg):members);
    ports.forEach(function(n){
      var q=state[n],b=1<<S.physToLog[n-1],a=S.ports[n-1];
      var known=fresh&&a&&a.portNum===n&&a.enabled!=null&&a.link!=null;
      var down=known&&(!a.enabled||!a.link),key="ls_unknown",tone="warn";
      if(down){
        key=a.enabled?"ls_down":"c_off";tone="down";
        if(cfg&&((members|hw[i])&b))mismatch=true;
      }else if(!cfg){
        if(known){key="ls_up";tone="accent";active++;}
      }else if(c.on&&q&&q.lag===i&&/^[0-9a-f]{1,2}$/i.test(q.a)&&/^[0-9a-f]{1,2}$/i.test(q.pt)){
        // Match lacp_mux_update: local Sync/Collecting/Distributing and partner Sync.
        var sync=(parseInt(q.a,16)&56)===56&&(parseInt(q.pt,16)&8);
        if((members&hw[i]&b)&&lg.aggValid&&sync&&q.rs===4){
          key="ls_in";tone="ok";active++;
        }else if(!((members|hw[i])&b)){
          key=q.rs===4&&!lg.aggValid?"ls_out":"ls_wait";
        }else mismatch=true;
      }
      if(key==="ls_unknown")unknown=true;
      var tile=h("div",{class:"ls-port"},[
        h("strong",{text:t("c_port")+" "+n}),tag(t(key),tone)
      ]);
      if(known&&!down&&LINKS[a.link])tile.appendChild(h("span",{class:"ls-speed",text:LINKS[a.link]}));
      list.appendChild(tile);
    });
    var uncertain=mismatch||unknown,params={n:active,m:ports.length};
    var head=h("div",{class:"ls-head"},[
      h("strong",{text:"LAG "+(i+1)}),tag(cfg?"LACP":t("lag_static"),"accent"),
      tag(t(uncertain?"ls_config":(cfg?"ls_active":"ls_static"),params),
          uncertain?"warn":(!active?"down":active<ports.length?"warn":cfg?"ok":"accent"))
    ]);
    row.appendChild(head);row.appendChild(list);
    if(mismatch)note(row,"ls_mismatch",true);
    else if(!cfg)note(row,"ls_static_note");
    root.appendChild(row);
  }
  if(!groups)note(root,"ls_empty");
  else if(!fresh)note(root,"ls_unread",true);
}
