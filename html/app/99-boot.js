"use strict";
// Boot: global event wiring, navigation rendering and the startup sequence.
// Part of app.js: files in html/app/ are concatenated in filename order.
["mousemove","mousedown","keydown","touchstart","wheel"].forEach(function(ev){
  addEventListener(ev,function(){lastInput=Date.now()},{passive:true});
});
var _navGrp=null;
TABS.forEach(function(tb){
  if(tb.grp!==_navGrp){
    _navGrp=tb.grp;
    $("navlist").appendChild(h("li",{class:"navgrp",text:t("nav_g_"+tb.grp)}));
  }
  var btn=h("button",{type:"button","aria-controls":"tab-"+tb.id,onclick:function(){
    showTab(tb.id);$("main").focus({preventScroll:true});window.scrollTo(0,0);
  }},[
    h("span",{"aria-hidden":"true",html:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="'+tb.icon+'"/></svg>'}),
    h("span",{text:t("nav_"+tb.id)}),
    h("span",{class:"nav-count",id:"nvc-"+tb.id}),
  ]);
  $("navlist").appendChild(h("li",{id:"nv-"+tb.id},[btn]));
});
(function(){
  var nav=$("nav"),burger=$("burger"),back=$("mback"),previous=null;
  var narrow=matchMedia("(max-width:760px)");
  document.documentElement.lang="zh-CN";
  document.querySelector(".skip").addEventListener("click",function(e){
    e.preventDefault();$("main").focus({preventScroll:true});window.scrollTo(0,0);
  });
  burger.setAttribute("aria-label",t("nav_menu"));
  $("navclose").setAttribute("aria-label",t("c_close"));
  $("mx").setAttribute("aria-label",t("c_close"));
  function drawer(open){
    nav.classList.toggle("open",open);
    burger.setAttribute("aria-expanded",String(open));
    if(open)(nav.querySelector(".act button")||$("navclose")).focus();
    else if(narrow.matches)burger.focus();
  }
  burger.addEventListener("click",function(){drawer(!nav.classList.contains("open"))});
  ["navclose","navshade"].forEach(function(id){$(id).addEventListener("click",function(){drawer(false)})});
  narrow.addEventListener("change",function(){if(nav.classList.contains("open"))drawer(false)});
  new MutationObserver(function(){
    burger.setAttribute("aria-expanded",String(nav.classList.contains("open")));
    nav.querySelectorAll("li[id] button").forEach(function(b){
      if(b.parentNode.classList.contains("act"))b.setAttribute("aria-current","page");
      else b.removeAttribute("aria-current");
    });
  }).observe(nav,{attributes:true,subtree:true,attributeFilter:["class"]});
  new MutationObserver(function(){
    if(back.classList.contains("show")){
      if(!previous)previous=document.activeElement;
      $("mx").focus();
    }else if(previous){
      if(previous.isConnected)previous.focus({preventScroll:true});
      previous=null;
    }
  }).observe(back,{attributes:true,attributeFilter:["class"]});
  document.addEventListener("keydown",function(e){
    var dialog=back.classList.contains("show"),box=dialog?$("modal"):nav.classList.contains("open")?nav:null;
    if(!box||e.defaultPrevented||e.isComposing)return;
    if(e.key==="Escape"){
      if(dialog)closeModal();else drawer(false);
      e.preventDefault();
    }else if(e.key==="Tab"){
      var items=Array.prototype.filter.call(box.querySelectorAll("button,input,select,textarea,a[href],[tabindex]"),function(x){
        return !x.disabled&&x.tabIndex>=0&&x.getClientRects().length;
      });
      var first=items[0],last=items[items.length-1];
      if(first&&(!box.contains(document.activeElement)||document.activeElement===(e.shiftKey?first:last))){
        e.preventDefault();(e.shiftKey?last:first).focus();
      }
    }
  });
  // Preserve unsent edits by keeping each pane mounted.
  document.querySelectorAll(".section-links").forEach(function(bar){
    var tab=bar.closest(".tab"),buttons=bar.querySelectorAll("[data-jump]");
    function select(id){
      buttons.forEach(function(b){b.setAttribute("aria-pressed",String(b.dataset.jump===id))});
      tab.querySelectorAll(".card").forEach(function(card){
        card.hidden=(card.dataset.with||card.querySelector("h2").id)!==id;
      });
      var grid=tab.querySelector(".grid2");
      if(grid)grid.hidden=!grid.querySelector(".card:not([hidden])");
    }
    buttons.forEach(function(btn){
      btn.addEventListener("click",function(){select(btn.dataset.jump)});
    });
    select(buttons[0].dataset.jump);
  });
  document.querySelectorAll(".scrollx").forEach(function(el){
    el.tabIndex=0;
    var title=el.closest(".card").querySelector("h2");
    if(title){title.id=title.id||"label-"+el.querySelector("table").id;el.setAttribute("aria-labelledby",title.id);el.setAttribute("role","region")}
    if(typeof ResizeObserver!=="function")return;
    var hint=h("p",{class:"scrollhint",text:t("c_scroll")});
    hint.hidden=true;
    el.parentNode.insertBefore(hint,el);
    function hintState(){
      var need=el.clientWidth>0&&el.scrollWidth>el.clientWidth+2;
      hint.hidden=!need;
      el.classList.toggle("reveal",need&&el.scrollLeft+el.clientWidth+2<el.scrollWidth);
    }
    var observer=new ResizeObserver(hintState);
    observer.observe(el);
    var table=el.querySelector("table");
    if(table)observer.observe(table);
    el.addEventListener("scroll",hintState,{passive:true});
  });
})();
applyTheme();
$("themeSel").addEventListener("change",function(){
  try{localStorage.setItem("theme",this.value);}catch(e){}
  applyTheme();
});
var _tt=$("themeToggle");
if(_tt)_tt.addEventListener("click",function(){
  var next=document.documentElement.dataset.theme==="dark"?"light":"dark";
  try{localStorage.setItem("theme",next);}catch(e){}
  applyTheme();
});
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",applyTheme);
i18nApply();
$("mx").addEventListener("click",closeModal);
$("mback").addEventListener("click",function(e){if(e.target===this)closeModal()});
$("saveBtn").addEventListener("click",saveRun);
$("goPorts").onclick=function(){showTab("ports");openPane("port-settings");window.scrollTo(0,0)};
$("trafficFilter").onchange=filterTraffic;
["traffic","event"].forEach(function(id){
  $(id+"Tab").onclick=function(){
    ["traffic","event"].forEach(function(k){
      $(k+"View").hidden=k!==id;
      $(k+"Tab").setAttribute("aria-pressed",String(k===id));
    });
    $("trafficFilter").hidden=id!=="traffic";
  };
});

// Live chart: span selector and the crosshair readout.
$("chartspan").addEventListener("click",function(e){
  var b=e.target.closest("button");
  if(!b)return;
  S.chartSpan=Number(b.dataset.n)||120;
  this.querySelectorAll("button").forEach(function(x){x.classList.toggle("on",x===b)});
  chartLeave();
  dashChart();
});
$("chartbox").addEventListener("mousemove",chartHover);
$("chartbox").addEventListener("mouseleave",chartLeave);

// Old bookmarks pointed at the pre-merge tabs; map them so nothing 404s.
var OLD_PANES={health:"ops-health",neighbors:"ops-peers",batch:"port-batch",qos:"policy-advanced",report:"ops-report",alerts:"ops-alerts",rollback:"ops-trial",led:"ops-led",snmp:"ops-snmp",backup:"system-config",ingress:"vlan-ingress",eee:"port-energy",stats:"port-counters",bw:"flow-bandwidth",mirror:"flow-mirror",fw:"system-firmware"};
var OLD_TABS={health:"ops",neighbors:"ops",batch:"ports",qos:"policy",report:"ops",alerts:"ops",rollback:"ops",led:"ops",snmp:"ops",backup:"system",ingress:"vlan",stp:"links",lag:"links",eee:"ports",stats:"ports",bw:"flows",mirror:"flows",fw:"system"};
window.addEventListener("hashchange",function(){
  var id=location.hash.slice(1),pane=OLD_PANES[id];
  if(OLD_TABS[id])id=OLD_TABS[id];
  if(TABS.some(function(tb){return tb.id===id})&&id!==curTab)showTab(id);
  if(pane)openPane(pane);
});
(function(){
  var id=location.hash.slice(1),pane=OLD_PANES[id];
  if(OLD_TABS[id])id=OLD_TABS[id];
  if(!TABS.some(function(tb){return tb.id===id}))id="dash";
  pollInfo().catch(function(){});
  getText("/cmd_log").then(function(x){
    x=x.replace(/\0[\s\S]*$/,"").trim();
    if(x[0]==="!"||x&&x.split(/\r?\n/).some(function(l){return isConfCmd(l.trim())}))setDirty(true);
  }).catch(function(){});
  showTab(id);
  if(pane)openPane(pane);
})();
