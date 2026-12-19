"use strict";
function healthConfig(d){
  var issues=[];
  if(d.flags&1)issues.push("缺少结束符");
  if(d.flags&2)issues.push("行过长");
  if(d.flags&4)issues.push("配置为空");
  if(d.errors)issues.push(d.errors+" 处错误，首处在第 "+d.first+" 行");
  return issues.join(" · ")||"解析通过";
}
function healthRender(d){
  var tasks=["链路与定时","光模块","接收处理","发送处理","STP / LACP","控制台命令"];
  if(!Array.isArray(d.phases)||d.phases.length!==tasks.length||
     !d.phases.every(function(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isInteger)})||
     ![d.boot,d.flags,d.guard,d.errors,d.first].every(Number.isInteger))throw Error("health");
  var reasons=["未知","手动重启","配置试用超时","准备安装固件","固件安装完成","按键重启","按键恢复默认"];
  var summary=$("healthSummary"),rows=$("healthRows");
  summary.textContent=rows.textContent="";
  function stat(label,value,warn){
    summary.appendChild(h("div",{class:"note",text:label},[h("strong",{class:warn?"attention":"",text:value})]));
  }
  stat("重启原因",reasons[d.boot]||"未知");
  stat("启动配置",healthConfig(d),d.flags||d.errors);
  stat("会话超时值异常",d.guard+" 次",d.guard);
  function row(a,b,c,cls){
    rows.appendChild(h("div",{class:cls},[a,b,c].map(function(v){return h("span",{text:v})})));
  }
  row("任务","最长耗时","慢任务次数","note");
  d.phases.forEach(function(p,i){
    row(tasks[i],p[0]?(p[0]===255?"≥ ":"")+p[0]*5+" ms":"< 5 ms",p[1]+(p[1]===65535?"+":""),"small");
  });
  $("healthVersion").textContent=[S.info.target,S.info.sw_ver,S.info.build_id].filter(Boolean).join(" · ");
}
async function healthLoad(){
  var button=$("healthRefresh"),time=$("healthTime");
  if(button.disabled)return;
  button.disabled=true;
  time.textContent="读取中…";
  try{
    if(!S.info.layout)await pollInfo();
    if(S.info.layout==="bridge"){
      time.textContent="过渡固件不提供健康数据";
      $("healthData").hidden=true;
      return;
    }
    healthRender(await getJSON("/health.json"));
    $("healthData").hidden=false;
    time.textContent=new Date().toLocaleTimeString()+" 更新";
  }catch(e){
    $("healthData").hidden=true;
    time.textContent="暂时无法读取，请刷新重试";
  }finally{button.disabled=false}
}
document.querySelectorAll('[data-jump="ops-health"]').forEach(function(b){b.addEventListener("click",healthLoad)});
$("healthRefresh").onclick=healthLoad;
