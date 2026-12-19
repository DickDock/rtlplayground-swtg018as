"use strict";
// One tile per STP entity. /stp.json folds a LAG into a single logical
// port; rootPort alone is ambiguous (the first member of a root LAG).
var stpSummaryState=0; // waiting, current, failed
function renderStpSummary(failed,waiting){
  if(arguments.length)stpSummaryState=waiting?0:failed?2:1;
  stableLinkReadout($("stp-summary"),drawStpSummary);
}
function drawStpSummary(box){
  var s=stpCur;
  box.innerHTML="";
  function flag(n){return n===0||n===1||typeof n==="boolean"}
  function note(text){box.appendChild(h("p",{class:"ls-note",text:text}))}
  function tag(key,tone){return h("span",{class:"badge "+tone,text:t(key)})}
  var hd=h("div",{class:"ls-head"});
  box.appendChild(hd);
  if(!stpSummaryState){hd.appendChild(tag("c_loading","down"));return;}
  if(stpSummaryState===2||!s||!flag(s.on)){hd.appendChild(tag("d_missing","warn"));return;}
  hd.appendChild(tag(s.on?"ls_stp_on":"ls_stp_off",s.on?"ok":"down"));
  if(!s.on){note(t("ls_stp_note"));return;}
  if(flag(s.rstp))hd.appendChild(h("strong",{text:s.rstp?"RSTP":"STP"}));

  var ports=Array.isArray(s.ports)?s.ports:[];
  function name(p){return p.lag?"LAG "+p.lag:t("c_port")+" "+p.p}
  if(flag(s.weRoot)){
    if(s.weRoot)hd.appendChild(h("span",{text:t("stp_root_self")}));
    else{
      var roots=ports.filter(function(p){return p.role===1});
      var mac=/^[\da-f]{12}$/i.test(s.rootMac)&&s.rootMac!=="000000000000"
        ?" "+s.rootMac.match(/../g).join(":"):"";
      hd.appendChild(h("span",{text:t("ls_stp_ext")+mac}));
      hd.appendChild(h("strong",{text:t("stp_r1")+" · "+(roots.length===1?name(roots[0]):"—")}));
    }
  }
  if(!ports.length){note(t("d_missing"));return;}
  var age=Date.now()-S.prevT, fresh=S.prevT&&age>=0&&age<=8000&&!linkGap;
  var grid=h("div",{class:"ls-ports"}),hasLag=false,unknown=false,blocked=false;
  // A down physical port can have a blocking hardware state. Report
  // blocking only with a current, up link; it need not mean a loop.
  ports.forEach(function(p){
    var members=p.lag?maskToPorts(p.mbr):[p.p], label=name(p);
    if(p.lag){
      hasLag=true;
      if(members.length)label+=" ("+members.join(", ")+")";
    }
    var up=false,enabled=false,missing=!fresh||!members.length;
    members.forEach(function(n){
      var q=S.ports[n-1];
      if(!q||q.portNum!==n||!flag(q.enabled)||!Number.isInteger(q.link)||q.link<0){missing=true;return;}
      if(q.enabled){enabled=true;if(q.link>0)up=true;}
    });
    var key="d_missing",tone="down";
    if(Number.isInteger(p.f)&&(p.f&STP_PF.TRIP)){key="stp_trip";tone="bad";}
    else if(p.loop===1){key="stp_loop_hold";tone="bad";}
    else if(missing){unknown=true;}
    else if(!enabled)key="p_disabled";
    else if(!up)key="c_down";
    else if(Number.isInteger(p.f)){
      if(!(p.f&STP_PF.EN))key="ls_stp_skip";
      else if(Number.isInteger(p.st)&&p.st>=0&&p.st<=3){
        key="stp_s"+p.st;tone=["down","warn","warn","ok"][p.st];
        if(p.st===1)blocked=true;
      }
    }
    var tile=h("div",{class:"ls-port "+tone},[
      h("strong",{text:label}),h("span",{text:t(key)})
    ]);
    if(p.st>0&&key==="stp_s"+p.st&&Number.isInteger(p.role)&&p.role>=1&&p.role<=3)
      tile.appendChild(h("span",{class:"ls-speed",text:t("stp_r"+p.role)}));
    grid.appendChild(tile);
  });
  box.appendChild(grid);
  if(unknown)note(t("ls_stp_missing"));
  if(hasLag)note(t("ls_stp_entity"));
  if(blocked)note(t("ls_stp_block_note"));
}
