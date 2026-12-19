"use strict";

// 只用 Node 内建模块，整文件求值 html/app/ 分片；计时器、请求和 DOM 均不访问设备。
// 约定：00/01/02 等核心分片在顶层不得有 DOM 副作用（本文件靠这一点整文件求值），
// 页面分片顶层的 $("id").addEventListener 依赖假 DOM 自动建元素。
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const test=require("node:test");
const vm=require("node:vm");
const appDir=path.join(__dirname,"../html/app");
const ALL=fs.readdirSync(appDir).sort().filter(f=>f.endsWith(".js"));
const CORE=["00-i18n.js","01-core.js"];

test("pollInfo: sidebar and device info show only the release number",async()=>{
  let sw_ver;
  const {ctx,el}=harness({getJSON:async()=>({sw_ver})},[...CORE,"04-status.js"]);
  for(const [raw,shown] of [["v0.1.0+c09fa48~","V0.1.0"],["V2.10.4-preview","V2.10.4"],
    ["3.4.5+preview","V3.4.5"],["preview",""],[undefined,""]]){
    sw_ver=raw;
    await ctx.pollInfo();
    assert.equal(ctx.S.info.sw_ver,raw);
    assert.equal(el("fver").textContent,shown);
    assert.equal(el("sysinfo").firstChild.children[1]?.textContent||"",shown);
  }
});

function deferred(){
  let resolve,reject;
  const promise=new Promise((a,b)=>{resolve=a;reject=b});
  return {promise,resolve,reject};
}
async function flush(){for(let i=0;i<24;i++)await Promise.resolve()}

class Clock{
  constructor(){this.now=1000000;this.next=1;this.timers=new Map()}
  setTimeout(fn,ms){
    const id=this.next++;
    this.timers.set(id,{fn,at:this.now+ms});
    return id;
  }
  clearTimeout(id){this.timers.delete(id)}
  advance(ms){
    const end=this.now+ms;
    for(;;){
      const due=[...this.timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0]);
      if(!due.length)break;
      const [id,t]=due[0];
      this.now=t.at;this.timers.delete(id);t.fn();
    }
    this.now=end;
  }
}
class Element{
  constructor(tag,ownerDocument){
    this.ownerDocument=ownerDocument;this.isConnected=true;
    this.tagName=tag.toUpperCase();this.children=[];this.events={};this.style={};this.checked=false;
    this._text="";this.attrs={};this.parentNode=null;
    const classes=new Set();
    const change=(v,on)=>{
      if(on===classes.has(v))return on;
      if(on)classes.add(v);else classes.delete(v);
      for(let el=this;el;el=el.parentNode){
        if(el.observer&&(el===this||el.observer.subtree))el.observer.notify();
      }
      return on;
    };
    this.classList={add:v=>change(v,true),remove:v=>change(v,false),contains:v=>classes.has(v),
      toggle:(v,on)=>change(v,on==null?!classes.has(v):on)};
  }
  prepend(el){this.children.unshift(el);el.parentNode=this}
  appendChild(el){this.children.push(el);el.parentNode=this;return el}
  set textContent(v){this._text=String(v);this.children=[]}
  get textContent(){return this._text+this.children.map(e=>e.textContent).join("")}
  set innerHTML(v){this._text=String(v);this.children=[]}
  get innerHTML(){return this._text}
  get firstChild(){return this.children[0]}
  get options(){return this.children}
  setAttribute(k,v){
    this.attrs[k]=String(v);
    if(k==="checked")this.checked=true;
    else if(k==="class")String(v).split(/\s+/).forEach(c=>c&&this.classList.add(c));
    else this[k]=String(v);
  }
  getAttribute(k){return this.attrs[k]==null?null:this.attrs[k]}
  removeAttribute(k){delete this.attrs[k]}
  focus(){this.ownerDocument.activeElement=this}
  addEventListener(ev,fn){(this.events[ev]||(this.events[ev]=[])).push(fn)}
  emit(ev,extra={}){for(const fn of this.events[ev]||[])fn.call(this,{target:this,...extra})}
  remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(e=>e!==this)}
  closest(){return null}
  querySelector(sel){
    if(sel===".act button")return this.querySelectorAll("li[id] button").find(b=>b.parentNode.classList.contains("act"))||null;
    return null;
  }
  querySelectorAll(sel){
    if(sel==="li[id] button")return descendants(this,"button").filter(b=>b.parentNode.tagName==="LI"&&b.parentNode.id);
    return [];
  }
  scrollIntoView(){}
}
function descendants(el,tag){
  return el.children.flatMap(c=>[...(c.tagName===tag.toUpperCase()?[c]:[]),...descendants(c,tag)]);
}
// 默认只装核心分片；其余按用例需要显式加入 files。
function harness(extra={},files=CORE,hash="#dash"){
  const clock=new Clock(),ids=new Map(),events={};
  const document={hidden:false,activeElement:null,documentElement:{dataset:{}},
    getElementById(id){
      if(!ids.has(id)){
        const el=this.createElement("div");el.id=id;ids.set(id,el);
      }
      return ids.get(id);
    },
    createElement(tag){
      const el=new Element(tag,this);
      const attr=el.setAttribute.bind(el);
      el.setAttribute=(key,value)=>{attr(key,value);if(key==="id")ids.set(String(value),el)};
      return el;
    },
    createTextNode(s){const e=this.createElement("text");e.textContent=s;return e},
    addEventListener:(ev,fn)=>{events["document:"+ev]=fn},
    querySelector(sel){return sel===".skip"?this.getElementById("skip"):null},
    querySelectorAll:()=>[]};
  document.getElementById("nav").appendChild(document.getElementById("navlist"));
  // Boot observes class changes to synchronize current-page and dialog focus.
  class MutationObserver{
    constructor(fn){this.fn=fn}
    observe(el,opts){this.subtree=opts.subtree;el.observer=this}
    notify(){
      if(this.pending)return;
      this.pending=true;
      queueMicrotask(()=>{this.pending=false;this.fn()});
    }
  }
  const matchMedia=query=>({matches:query==="(max-width:760px)",addEventListener(){}});
  const context=vm.createContext({Promise,console,Number,BigInt,DataView,Uint8Array,Array,Object,JSON,Math,String,RegExp,
    parseInt,parseFloat,isNaN,isFinite,AbortController,
    Date:{now:()=>clock.now},setTimeout:clock.setTimeout.bind(clock),clearTimeout:clock.clearTimeout.bind(clock),
    document,matchMedia,MutationObserver,window:{AbortController,matchMedia,addEventListener(){},scrollTo(){}},
    location:{hash},history:{replaceState(){}},
    addEventListener:(ev,fn)=>{events[ev]=fn},
    navigator:{language:"en"},localStorage:{getItem:()=>null,setItem(){}},
    Blob:class{constructor(parts){this.size=(parts||[]).reduce((n,p)=>n+Buffer.byteLength(p),0)}},
    // 默认 fetch 桩:core 的 api()/getJSON() 走真实现；用例按需覆盖。
    fetch:()=>Promise.resolve({ok:true,status:200,text:()=>Promise.resolve("[]")})});
  for(const f of files)
    vm.runInContext(fs.readFileSync(path.join(appDir,f),"utf8"),context,{filename:f});
  // 加载后再覆盖:分片内的 function 声明会遮住 context 全局,只有
  // 装载完成后赋值的桩才保证生效。
  Object.assign(context,extra);
  // 99-boot 里的 modal 关闭接线在单测中手动等效补上。
  document.getElementById("mx").addEventListener("click",context.closeModal);
  document.getElementById("mback").addEventListener("click",function(e){if(e.target===this)context.closeModal()});
  return {ctx:context,clock,ids,document,input:ev=>events[ev](),el:id=>document.getElementById(id),
    key:key=>events["document:keydown"]({key,preventDefault(){}})};
}

// ---------- Poller ----------
for(const [name,fn] of [
  ["正常周期及重复 start/stop 只有一条链",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    p.start();p.start();await flush();
    assert.equal(calls,1);assert.equal(clock.timers.size,1);
    clock.advance(2499);await flush();assert.equal(calls,1);
    clock.advance(1);await flush();assert.equal(calls,2);assert.equal(clock.timers.size,1);
    p.start();assert.equal(clock.timers.size,1);p.stop();p.stop();
    clock.advance(10000);await flush();assert.equal(calls,2);assert.equal(clock.timers.size,0);
  }],
  ["stop 使尚未执行的旧微任务失效",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    p.start();p.stop();await flush();
    assert.equal(calls,0);assert.equal(clock.timers.size,0);
  }],
  ["同步 start/stop 只执行最新世代",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    p.start();p.stop();p.start();p.start();await flush();
    assert.equal(calls,1);assert.equal(clock.timers.size,1);
  }],
  ["重启等待旧请求结束，不并发也不排多份请求",async()=>{
    const {ctx,clock}=harness(),requests=[];let active=0,maxActive=0;
    const p=new ctx.Poller(()=>{
      active++;maxActive=Math.max(maxActive,active);
      const d=deferred();requests.push(d);return d.promise.finally(()=>{active--});
    },2500);
    p.start();await flush();
    for(let i=0;i<5;i++){p.stop();p.start()}
    await flush();assert.equal(requests.length,1);assert.equal(clock.timers.size,0);
    requests[0].resolve();await flush();
    assert.equal(requests.length,2);assert.equal(maxActive,1);assert.equal(clock.timers.size,0);
    requests[1].resolve();await flush();assert.equal(clock.timers.size,1);p.stop();
  }],
  ["已发出的请求允许完成，停止后不重新挂 timer",async()=>{
    const {ctx,clock}=harness(),d=deferred();let completed=0;
    const p=new ctx.Poller(()=>d.promise.then(()=>{completed++}),2500);
    p.start();await flush();p.stop();d.resolve();await flush();
    assert.equal(completed,1);assert.equal(clock.timers.size,0);
  }],
  ["在请求 pending 时重复 tick 不产生并发",async()=>{
    const {ctx}=harness(),d=deferred();let calls=0;
    const p=new ctx.Poller(()=>{calls++;return d.promise},2500);
    p.start();await flush();p.tick();p.tick();await flush();assert.equal(calls,1);
    p.stop();d.resolve();await flush();
  }],
  ["已清除但到达的旧 timer 不能复活或干扰新 timer",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    p.start();await flush();const stale=[...clock.timers.values()][0].fn;
    p.stop();p.start();await flush();const fresh=[...clock.timers.keys()][0];
    stale();await flush();assert.equal(calls,2);assert.deepEqual([...clock.timers.keys()],[fresh]);
    p.stop();stale();await flush();assert.equal(clock.timers.size,0);
  }],
  ["同步 throw 后仍按周期恢复",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++;if(calls===1)throw new Error("预期同步失败")},2500);
    p.start();await flush();assert.equal(clock.timers.size,1);
    clock.advance(2500);await flush();assert.equal(calls,2);assert.equal(clock.timers.size,1);p.stop();
  }],
  ["Promise reject 后仍按周期恢复",async()=>{
    const {ctx,clock}=harness(),d=deferred();let calls=0;
    const p=new ctx.Poller(()=>{calls++;return calls===1?d.promise:Promise.resolve()},2500);
    p.start();await flush();d.reject(new Error("预期异步失败"));await flush();
    assert.equal(clock.timers.size,1);clock.advance(2500);await flush();assert.equal(calls,2);p.stop();
  }],
  ["旧请求 reject 后只接管最新重启",async()=>{
    const {ctx,clock}=harness(),d=deferred();let calls=0;
    const p=new ctx.Poller(()=>{calls++;return calls===1?d.promise:Promise.resolve()},2500);
    p.start();await flush();p.stop();p.start();await flush();assert.equal(calls,1);
    d.reject(new Error("预期旧请求失败"));await flush();
    assert.equal(calls,2);assert.equal(clock.timers.size,1);p.stop();
  }],
  ["hidden 不发送请求，恢复可见后继续",async()=>{
    const {ctx,clock,document}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    document.hidden=true;p.start();await flush();assert.equal(calls,0);assert.equal(clock.timers.size,1);
    clock.advance(2500);await flush();assert.equal(calls,0);
    document.hidden=false;clock.advance(2500);await flush();assert.equal(calls,1);p.stop();
  }],
  ["微任务发送前再检查 hidden",async()=>{
    const {ctx,clock,document}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    p.start();document.hidden=true;await flush();assert.equal(calls,0);assert.equal(clock.timers.size,1);p.stop();
  }],
  ["10 分钟 idle 暂停，用户输入后继续",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    clock.advance(ctx.IDLE_STOP_MS+1);p.start();await flush();assert.equal(calls,0);
    ctx.lastInput=ctx.Date.now();clock.advance(2500);await flush();assert.equal(calls,1);p.stop();
  }],
  ["idle 边界恰好 10 分钟仍可执行",async()=>{
    const {ctx,clock}=harness();let calls=0;
    const p=new ctx.Poller(()=>{calls++},2500);
    clock.advance(ctx.IDLE_STOP_MS);p.start();await flush();assert.equal(calls,1);
    clock.advance(2500);await flush();assert.equal(calls,1);p.stop();
  }],
]){
  test("Poller: "+name,fn);
}

// ---------- 页面切换共享轮询 ----------
test("页面切换: dash → ports → vlan 共享轮询不叠加",async()=>{
  const requests=[];
  const {ctx,clock}=harness({
    eeePoller:{start(){},stop(){}},
    pollInfo:()=>Promise.resolve(),needPorts:fn=>fn(),
    buildPorts(){},portsMacs(){},bulkRender(){},buildVlanEdit(){},vlanRefresh:()=>Promise.resolve({vlan:[]}),
  },[...CORE,"04-status.js","10-dash.js","11-ports.js","12-vlan.js"]);
  ctx.needPorts=fn=>fn();
  ctx.l2Gen=0;
  // 真 Poller:dash/ports 两个 enter 共享它,start/stop 往返靠 busy/gen 不叠加。
  ctx.statusPoller=new ctx.Poller(()=>{const d=deferred();requests.push(d);return d.promise},2500);
  ctx.showTab("dash");await flush();ctx.showTab("ports");ctx.showTab("vlan");await flush();
  assert.equal(requests.length,1);
  requests[0].resolve();await flush();
  // vlan 不用 statusPoller:ports 的 leave 已把它停掉,旧请求结束后不再续拍。
  assert.equal(requests.length,1);
  ctx.showTab("ports");await flush();
  assert.equal(requests.length,2);
  requests[1].resolve();await flush();
  ctx.showTab("system");
  clock.advance(10000);await flush();
  assert.equal(requests.length,2);assert.equal(clock.timers.size,0);
});

// ---------- Link status poller lifecycle ----------
function lagHarness(extra){
  return harness(extra,[...CORE,"04-status.js","14-links.js","14a-lag-summary.js","14b-stp-summary.js"]);
}
test("Links: first status failure retries and starts LAG once ports arrive",async()=>{
  let reads=0,builds=0,loads=0;
  const {ctx,clock}=lagHarness({getJSON:async url=>{
    if(url!=="/status.json")throw Error("fixture only serves status");
    if(++reads===1)throw Error("temporary failure");
    return [{portNum:1,logPort:0,link:3,enabled:1}];
  },buildStrip:()=>{},updateStrip:()=>{},lagDots:()=>{},buildLag:()=>{builds++},
  lagLoad:async()=>{loads++}});
  ctx.showTab("links");await flush();
  assert.equal(reads,1);assert.equal(builds,0);assert.equal(loads,0);
  clock.advance(2500);await flush();
  assert.equal(reads,2);assert.equal(builds,1);assert.equal(loads,1);
  ctx.showTab("system");clock.advance(12000);await flush();
  assert.equal(reads,2);assert.equal(clock.timers.size,0);
});

test("Links: pending status after leaving cannot start aggregation",async()=>{
  const pending=deferred();let builds=0;
  const {ctx,clock}=lagHarness({getJSON:url=>url==="/status.json"?pending.promise:Promise.reject(Error()),
    buildStrip:()=>{},updateStrip:()=>{},buildLag:()=>{builds++}});
  ctx.showTab("links");await flush();ctx.showTab("system");
  pending.resolve([{portNum:1,logPort:0,link:3,enabled:1}]);await flush();
  assert.equal(builds,0);assert.equal(clock.timers.size,0);
});

test("LAG: quick leave and return waits for the active poll",async()=>{
  const requests=[];
  const {ctx,clock}=lagHarness({lagLoad:()=>{const d=deferred();requests.push(d);return d.promise}});
  ctx.S.n=1;
  ctx.showTab("links");await flush();ctx.showTab("system");ctx.showTab("links");await flush();
  assert.equal(requests.length,1);requests[0].resolve();await flush();assert.equal(requests.length,2);
  requests[1].resolve();await flush();assert.equal(clock.timers.size,3);
  ctx.showTab("system");assert.equal(clock.timers.size,0);
});

// ---------- 计数器 modal ----------
const countersFile="11-ports.js";
for(const route of ["×","遮罩","底部按钮","替换弹窗","离页","同页重新进入"]){
  test("计数器 modal: "+route+" 清理 owner，不再轮询",async()=>{
    let requests=0;
    const {ctx,clock,el}=harness({
      getJSON:()=>{requests++;return Promise.resolve([])},
      // "同页重新进入"/"离页"路由会切到 ports 页,补齐其 enter 依赖。
      statusPoller:{start(){},stop(){}},eeePoller:{start(){},stop(){}},needPorts:()=>{},
    },[...CORE,countersFile]);
    ctx.showCounters(0);await flush();
    const poll=ctx.ctrPoll;let stops=0;const stop=poll.stop;
    poll.stop=function(){stops++;return stop.call(this)};
    const auto=descendants(el("mbody"),"input")[1];auto.checked=true;
    clock.advance(2500);await flush();assert.equal(requests,2);
    if(route==="×")el("mx").emit("click");
    if(route==="遮罩")el("mback").emit("click");
    if(route==="底部按钮")el("mfoot").children[1].emit("click");
    if(route==="替换弹窗")ctx.modal("replacement",ctx.h("div"));
    if(route==="离页")ctx.showTab("system");
    if(route==="同页重新进入")ctx.showTab("ports");
    assert.equal(poll.on,false);assert.equal(stops,1);assert.equal(ctx.ctrPoll,null);
    ctx.closeModal();assert.equal(stops,1);
    clock.advance(10000);await flush();assert.equal(requests,2);assert.equal(clock.timers.size,0);
  });
}
test("计数器 modal: 遮罩内部点击不能关闭 owner",async()=>{
  const {ctx,clock,el}=harness({},[...CORE,countersFile]);
  ctx.showCounters(0);await flush();el("mback").emit("click",{target:el("mbody")});
  assert.equal(ctx.ctrPoll.on,true);assert.equal(el("mback").classList.contains("show"),true);
  assert.equal(clock.timers.size,1);ctx.closeModal();
});
test("计数器 modal: 先清旧再注册新，不误停新实例",async()=>{
  const {ctx,clock,el}=harness({},[...CORE,countersFile]);
  ctx.showCounters(0);await flush();const old=ctx.ctrPoll;
  ctx.showCounters(1);const fresh=ctx.ctrPoll;await flush();
  assert.notEqual(old,fresh);assert.equal(old.on,false);assert.equal(fresh.on,true);assert.equal(clock.timers.size,1);
  const auto=descendants(el("mbody"),"input")[1];auto.checked=true;
  clock.advance(2500);await flush();assert.equal(fresh.on,true);assert.equal(clock.timers.size,1);
  ctx.closeModal();assert.equal(fresh.on,false);assert.equal(ctx.ctrPoll,null);
});
test("计数器 modal: 关闭后 pending GET 允许完成，但不复活 timer",async()=>{
  const d=deferred();let requests=0;
  const {ctx,clock}=harness({getJSON:()=>{requests++;return d.promise}},[...CORE,countersFile]);
  ctx.showCounters(0);ctx.closeModal();await flush();d.resolve([]);await flush();
  assert.equal(requests,1);assert.equal(clock.timers.size,0);
});
for(const route of ["关闭后成功","替换后成功","关闭后失败"]){
  test("计数器 modal: "+route+" 的旧 GET 不写过期 owner",async()=>{
    const pending=[];
    const {ctx,el}=harness({getJSON:()=>{const d=deferred();pending.push(d);return d.promise}},[...CORE,countersFile]);
    ctx.showCounters(0);await flush();
    const oldWrap=el("mbody").firstChild.children[1];
    if(route==="替换后成功")ctx.showCounters(1);else ctx.closeModal();
    if(route==="关闭后失败")pending[0].reject(new Error("预期旧弹窗失败"));else pending[0].resolve([]);
    await flush();assert.equal(oldWrap.textContent,"");assert.equal(oldWrap.children.length,0);
    if(route==="替换后成功"){
      pending[1].resolve([]);await flush();assert.equal(el("mbody").firstChild.children[1].children.length,1);ctx.closeModal();
    }
  });
}
test("计数器 modal: 旧 checkbox/刷新事件不能继续提交 GET",async()=>{
  let requests=0;
  const {ctx,el}=harness({getJSON:()=>{requests++;return Promise.resolve([])}},[...CORE,countersFile]);
  ctx.showCounters(0);await flush();const nz=descendants(el("mbody"),"input")[0],refresh=el("mfoot").firstChild;
  ctx.closeModal();nz.emit("change");refresh.emit("click");await flush();assert.equal(requests,1);
});
test("modal: 替换及重复关闭各只清理一次",()=>{
  const {ctx}=harness();let first=0,second=0;
  ctx.modal("first",ctx.h("div"),[],()=>{first++});
  ctx.modal("second",ctx.h("div"),[],()=>{second++});
  assert.equal(first,1);assert.equal(second,0);
  ctx.closeModal();ctx.closeModal();assert.equal(first,1);assert.equal(second,1);
});

// ---------- API 队列 ----------
function networkHarness(){
  const requests=[];
  const env=harness({fetch:(url,opts)=>{
    const headers=deferred(),body=deferred();requests.push({url,opts,headers,body});return headers.promise;
  }},CORE);
  function headers(i){requests[i].headers.resolve({ok:true,status:200,text:()=>requests[i].body.promise})}
  return {...env,requests,headers};
}
test("API: 共享队列等待完整 BODY，POST 顺序与参数不变",async()=>{
  const {ctx,requests,headers}=networkHarness();
  const a=ctx.api("/one"),b=ctx.api("/cmd",{method:"POST",body:"port 1 off"}),c=ctx.api("/three");
  await flush();assert.equal(requests.length,1);
  headers(0);await flush();assert.equal(requests.length,1);
  requests[0].body.resolve("first");await flush();assert.equal(requests.length,2);
  assert.equal(requests[1].url,"/cmd");assert.equal(requests[1].opts.method,"POST");assert.equal(requests[1].opts.body,"port 1 off");
  headers(1);requests[1].body.resolve("second");await flush();assert.equal(requests[2].url,"/three");
  headers(2);requests[2].body.resolve("third");const results=await Promise.all([a,b,c]);
  assert.deepEqual(results.map(r=>r.body),["first","second","third"]);
});
test("API: stop 不取消已发送 POST，并允许完整完成",async()=>{
  const {ctx,clock,requests,headers}=networkHarness();let completed=0;
  const p=new ctx.Poller(()=>ctx.api("/cmd",{method:"POST",body:"port 1 on"}).then(()=>{completed++}),2500);
  p.start();await flush();assert.equal(requests.length,1);p.stop();
  assert.equal(requests[0].opts.signal.aborted,false);
  headers(0);requests[0].body.resolve("ok");await flush();
  assert.equal(completed,1);assert.equal(clock.timers.size,0);assert.equal(requests[0].opts.signal.aborted,false);
});
test("API: 请求失败不破坏后续共享队列",async()=>{
  const {ctx,requests,headers}=networkHarness();
  const a=ctx.api("/fail").catch(e=>e.message),b=ctx.api("/next");await flush();
  requests[0].headers.reject(new Error("预期网络失败"));await flush();assert.equal(requests[1].url,"/next");
  headers(1);requests[1].body.resolve("ok");assert.equal(await a,"预期网络失败");assert.equal((await b).body,"ok");
});

// ---------- SFP DDM ----------
function sfpPort(extra={}){
  return {portNum:9,isSFP:true,enabled:1,link:0,txG:"0x0",txB:"0x0",rxG:"0x0",rxB:"0x0",
    sfp_vendor:"vendor",sfp_options:0x40,sfp_temp:"0x0000",sfp_vcc:"0x0000",sfp_txbias:"0x0000",
    sfp_txpower:"0x0000",sfp_rxpower:"0x0000",sfp_state:"0x00",...extra};
}
const sfpFiles=[...CORE,"03-sfp.js"];
test("SFP: 不完整/错误 DDM hex 不得位运算成零",()=>{
  const {ctx}=harness({},sfpFiles);
  for(const value of [undefined,null,"","0x","0xzz","0x1234z"]){
    assert.ok(Number.isNaN(ctx.pU16(value)),"pU16 应拒绝 "+value);
    assert.ok(Number.isNaN(ctx.pI16(value)),"pI16 应拒绝 "+value);
  }
  assert.equal(ctx.pU16("0xffff"),65535);assert.equal(ctx.pI16("0xffff"),-1);
  assert.equal(ctx.pI16("0x8000"),-32768);assert.equal(ctx.pI16("0x0000"),0);
});
test("SFP: detail 中 DDM 读取失败显示不可用而非零",()=>{
  const {ctx}=harness({},sfpFiles);
  const rows=ctx.portRows(sfpPort({sfp_temp:"0x",sfp_vcc:"0x",sfp_txbias:"0x",sfp_txpower:"0x",sfp_rxpower:"0x"}));
  for(const key of ["p_temp","p_vcc","p_txbias","p_txpower","p_rxpower"]){
    assert.equal(rows.find(r=>r[0]===ctx.t(key))[1],"-",key);
  }
});
function dashSfpVals(ctx,el){
  ctx.dashSfp();
  return descendants(el("dsfpcards"),"div").filter(e=>e.classList.contains("sens"))
    .map(e=>e.children[0].textContent);
}
test("SFP: dashboard 中 DDM 读取失败显示不可用",()=>{
  const {ctx,el}=harness({},[...CORE,"03-sfp.js","10-dash.js","20-trends.js"]);
  ctx.S.ports=[sfpPort({sfp_temp:"0x",sfp_vcc:"0x",sfp_txpower:"0x",sfp_rxpower:"0x"})];
  assert.deepEqual(dashSfpVals(ctx,el),["-","-","-","-"]);
});
test("SFP: state 无效不能伪装 TX fault/disable 或模块 LOS 为否",()=>{
  const {ctx}=harness({},sfpFiles);
  const rows=ctx.portRows(sfpPort({sfp_state:"0x",sfp_los:1}));
  assert.equal(rows.find(r=>r[0]===ctx.t("p_txfault"))[1],"-");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_txdis"))[1],"-");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_rxlos"))[1],ctx.t("c_yes"));
});
test("SFP: 缺少可选 calibration 的旧字段仍支持真实零值",()=>{
  const {ctx}=harness({},sfpFiles);
  const rows=ctx.portRows(sfpPort());
  assert.equal(rows.find(r=>r[0]===ctx.t("p_temp"))[1],"0.0 °C");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_vcc"))[1],"0.00 V");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_txpower"))[1],"0.000 mW / -40.00 dBm");
});
test("SFP: enabled 仅代表 admin，metadata 未 ready 不冒充 module present",()=>{
  const {ctx,el}=harness({},[...CORE,"03-sfp.js","10-dash.js","20-trends.js"]);
  const p={portNum:9,isSFP:true,enabled:1,link:0,txG:"0x0",txB:"0x0",rxG:"0x0",rxB:"0x0",sfp_los:1};
  const rows=ctx.portRows(p);
  assert.equal(rows.find(r=>r[0]===ctx.t("p_state"))[1],ctx.t("c_down"));
  assert.equal(rows.some(r=>r[0]===ctx.t("p_module")||r[0]===ctx.t("p_temp")),false);
  ctx.S.ports=[sfpPort()];assert.equal(dashSfpVals(ctx,el).length,4);
  /* Visibility of an empty card list is CSS (:empty) now; assert the data
   * side: nothing gets appended for a port without ready metadata. */
  ctx.S.ports=[p];ctx.dashSfp();assert.equal(el("dsfpcards").children.length,0);
});
test("SFP: vendor 有而 options 缺失不读取 DDM",()=>{
  const {ctx,el}=harness({},[...CORE,"03-sfp.js","10-dash.js","20-trends.js"]);
  const p=sfpPort({sfp_options:undefined});
  assert.equal(ctx.portRows(p).some(r=>r[0]==="p_temp"),false);
  ctx.S.ports=[p];assert.equal(dashSfpVals(ctx,el).length,0);
});
test("SFP: 混合无效数据只将失败测项显示不可用",()=>{
  const {ctx}=harness({},sfpFiles);
  const rows=ctx.portRows(sfpPort({sfp_temp:"0x",sfp_txpower:"0x",sfp_vcc:"0x2710"}));
  assert.equal(rows.find(r=>r[0]===ctx.t("p_temp"))[1],"-");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_txpower"))[1],"-");
  assert.equal(rows.find(r=>r[0]===ctx.t("p_vcc"))[1],"1.00 V");
});
test("SFP: 无效 calibration 不得伪装有效读数",()=>{
  const {ctx}=harness({},sfpFiles);
  assert.ok(Number.isNaN(ctx.calSO(256,"0x")));
  assert.ok(Number.isNaN(ctx.calRx(123,"0x"+"g".repeat(40))));
  assert.equal(ctx.calSO(256,"0x01000000"),256);
  assert.equal(ctx.calRx(123,"0x0000000000000000000000003f80000000000000"),123);
});

// ---------- 配置合并(CONF_RULES 单一来源) ----------
const cfgFiles=[...CORE,"02-config.js"];
test("CONF_RULES: isConfCmd 覆盖写配置命令、排除运行时命令",()=>{
  const {ctx}=harness({},cfgFiles);
  for(const line of ["ip 192.168.1.1","ip dhcp","port 3 on","port 3 name up","mtu 3 9000",
    "vlan 100 3t","vlan 100 d","pvid 3 100","eee on 3","mirror off","lag 2 lacp 3 4",
    "laghash 2 spa","stp on","stp port 3 edge auto","storm 3 bcast 100 pps","syslog off"]){
    assert.equal(ctx.isConfCmd(line),true,line);
  }
  for(const line of ["sfp 1 2g5","l2 forget","port 3 name","bogus",""]){
    assert.equal(ctx.isConfCmd(line),false,line);
  }
});
test("mergeConf: ip/gw 覆写保留其他行(覆写行移到尾部)",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["hostname sw","ip 10.0.0.1","gw 10.0.0.254"],["ip 10.0.0.2"]);
  assert.deepEqual(out,["hostname sw","gw 10.0.0.254","ip 10.0.0.2"]);
});
test("mergeConf: vlan d 删除该 VLAN 全部行",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["vlan 100 3t","pvid 3 100","vlan 200 4t"],["vlan 100 d"]);
  assert.deepEqual(out,["pvid 3 100","vlan 200 4t"]);
});
test("mergeConf: ingress 增量合并并按端口排序(reset 之后的行参与合并)",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["ingress a","ingress 3u 4t"],["ingress 2u"]);
  assert.deepEqual(out,["ingress a","ingress 2u 3u 4t"]);
});
test("mergeConf: ingress a 清空并重启过滤状态",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["ingress 3u 4t"],["ingress a"]);
  assert.deepEqual(out,["ingress a"]);
});
test("mergeConf: bw 动作替换旧动作、off 以命令形式入表",()=>{
  const {ctx}=harness({},cfgFiles);
  // 限速与动作是两条独立命令:数值行保留,fc→drop 只替换动作行。
  const out=ctx.mergeConf(["bw in 3 03e8","bw in 3 fc"],["bw in 3 drop"]);
  assert.deepEqual(out,["bw in 3 03e8","bw in 3 drop"]);
  const out2=ctx.mergeConf(["bw out 4 03e8"],["bw out 4 off"]);
  assert.deepEqual(out2,["bw out 4 off"]);
});
test("mergeConf: on/off toggle 替换旧行",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["syslog on","stp port 3 on"],["syslog off","stp port 3 off"]);
  assert.deepEqual(out,["syslog off","stp port 3 off"]);
});
test("mergeConf: eee 全局与单端口各自覆写",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["eee on","eee on 3","eee off 4"],["eee off","eee on 4"]);
  assert.deepEqual(out,["eee off","eee on 4"]);
});
test("mergeConf: lag d 连带 laghash，lacp off 连带 lacp 行",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["lag 2 lacp 3 4","laghash 2 spa"],["lag 2 d"]);
  assert.deepEqual(out,[]);
  const out2=ctx.mergeConf(["lag 2 lacp 3 4"],["lag 2 lacp off"]);
  assert.deepEqual(out2,[]);
});
test("mergeConf: mirror off 清掉镜像配置，port name 与速率互不覆写",()=>{
  const {ctx}=harness({},cfgFiles);
  const out=ctx.mergeConf(["mirror 6 2r"],["mirror off"]);
  assert.deepEqual(out,[]);
  const out2=ctx.mergeConf(["port 3 2g5","port 3 name up"],["port 3 1g"]);
  assert.deepEqual(out2,["port 3 name up","port 3 1g"]);
});

test("VLAN 保留字和命令历史覆盖",async()=>{
  let opened=false;
  const {ctx}=harness({getText:async()=>"!42\nip dhcp\n",writeConfig:()=>{opened=true}},cfgFiles);
  assert.equal(ctx.isConfCmd("vlan 20 mgmt 1 2t"),false);
  assert.equal(ctx.isConfCmd("vlan 20 mgmt"),true);
  await ctx.saveRun();
  assert.equal(opened,false);
  assert.equal(ctx.S.dirty,true);
});
const sysFiles=[...cfgFiles,"16-system.js"];
test("管理面：改密按 UTF-8 字节数校验，提示和控制台均隐藏敏感参数",async()=>{
  const posted=[];
  const {ctx,el}=harness({confirmModal:(_title,_msg,ok)=>ok(),
    api:async(_p,o)=>{posted.push(o.body);return{ok:true,body:"OK"}}},sysFiles);
  function change(pw){
    el("sy-pw1").value=el("sy-pw2").value=pw;
    el("sy-pwapply").emit("click");
  }
  change("界".repeat(7));await flush();
  assert.equal(posted.length,0);
  const pw="界".repeat(6)+"AB";
  change(pw);await flush();
  assert.deepEqual(posted,["passwd "+pw]);
  assert.equal(ctx.S.dirty,true);
  assert.equal(el("toasts").textContent.includes(pw),false);
  assert.equal(ctx.invalidPassword("passwd "+pw),false);
  assert.equal(ctx.invalidPassword("passwd "+pw+"x"),true);
  el("sy-cmd").value="snmp community private-example";
  el("sy-send").emit("click");await flush();
  assert.doesNotMatch(el("sy-cout").textContent,/private-example/);
  ctx.api=async()=>({ok:false,body:"passwd "+pw});
  await assert.rejects(ctx.postCmd("passwd "+pw),e=>!e.message.includes(pw));
  assert.equal(el("toasts").textContent.includes(pw),false);
});
test("管理面：网络批量命令标记待保存，SNMP/MAC 逐项持久化",async()=>{
  const {ctx}=harness({api:async()=>({ok:true})},cfgFiles);
  await ctx.postCmd("ip 192.0.2.10\nnetmask 255.255.255.0\ngw 192.0.2.1");
  assert.equal(ctx.S.dirty,true);
  const old=["snmp off","snmp community old","snmp location old","mac 00:11:22:33:44:55"];
  const add=["snmp on","snmp community new","snmp location floor 1","mac 00:11:22:33:44:66"];
  assert.deepEqual(ctx.mergeConf(old,[add.join("\n")]),add);
  assert.deepEqual(ctx.mergeConf(["passwd old"],["passwd two  words"]),["passwd two  words"]);
  assert.equal(ctx.hasConfCmd("snmp\nsnmp community\nmac"),false);
});
test("管理面：旧配置或日志读取失败时不生成写入预览",async()=>{
  for(const failed of ["/config","/cmd_log"]){
    let opened=false;
    const {ctx}=harness({getText:async p=>{if(p===failed)throw new Error("offline");return "syslog off\n"},
      writeConfig:()=>{opened=true}},cfgFiles);
    ctx.setDirty(true);
    await ctx.saveRun();
    assert.equal(opened,false);assert.equal(ctx.S.dirty,true);
  }
});
test("管理面：仅在回读相符且日志清除成功后撤销待保存标记",async()=>{
  for(const mode of ["mismatch","http","offline","ok"]){
    const calls=[],msg=[],cfg="syslog off\n";
    const {ctx}=harness({FormData:class{append(){}},toast:(m,kind)=>msg.push([m,kind]),
      getText:async()=>mode==="mismatch"?"syslog on\n":cfg,
      api:async p=>{
        calls.push(p);
        if(p==="/config?rev=42")return{ok:true};
        if(mode==="offline")throw new Error("offline");
        return{ok:mode==="ok"};
      }},sysFiles);
    ctx.setDirty(true);
    await ctx.doWriteConfig(cfg,"42");
    assert.deepEqual(calls,mode==="mismatch"?["/config?rev=42"]:["/config?rev=42","/cmd_log_clear?rev=42"]);
    assert.equal(ctx.S.dirty,mode!=="ok");
    assert.equal(msg.at(-1)[1],mode==="ok"?"ok":"err");
  }
});
test("管理面：仅过渡布局接受 512 KiB，完整布局与未知布局只接受 1 MiB",()=>{
  const {ctx}=harness({},sysFiles);
  for(const layout of ["full","bridge",undefined]){
    ctx.S.info={layout};
    assert.equal(ctx.fwImageSizeOK(524288),layout==="bridge");
    assert.equal(ctx.fwImageSizeOK(1048576),true);
    assert.equal(ctx.fwImageSizeOK(0),false);
  }
});
// ---------- i18n ----------
test("i18n: 仅保留中文词表且页面引用的 key 全部存在",()=>{
  const {ctx}=harness({},["00-i18n.js"]);
  assert.deepEqual(Object.keys(ctx.LANG),["zh"]);
  assert.equal(ctx.rtlLang,"zh");
  assert.equal(ctx.t("c_apply"),"应用");
  const html=fs.readFileSync(path.join(__dirname,"../html/index.html"),"utf8");
  const missing=[...html.matchAll(/data-i18n(?:-[tpa])?="([^"]+)"/g)]
    .map(m=>m[1]).filter(k=>!(k in ctx.LANG.zh));
  assert.deepEqual(missing,[]);
});

// ---------- Dashboard / Ports ----------
test("Dashboard: first poll needs a second sample; unavailable, stale and reset readings",async()=>{
  let list=[];
  const {ctx,el,clock}=harness({getJSON:async()=>list},[...CORE,"03-sfp.js","04-status.js","10-dash.js"]);
  ctx.tabHooks.dash.status=()=>{ctx.dashChips();ctx.dashChart()};
  await assert.rejects(ctx.pollStatus());
  assert.equal(el("dstate").textContent,ctx.t("d_fail"));
  list=[sfpPort({portNum:1})];
  await ctx.pollStatus();
  assert.equal(el("strip").firstChild.tagName,"BUTTON");
  assert.ok(el("strip").firstChild.classList.contains("sfp"));
  assert.equal(el("dconn").textContent,"0/1");
  assert.equal(el("dtotrx").textContent,"–");
  assert.equal(ctx.S.histR.length,0);
  clock.advance(2500);
  list=[sfpPort({portNum:1,rxG:"0x19"})];
  await ctx.pollStatus();
  assert.equal(el("dtotrx").textContent,"10");
  assert.equal(el("chartwait").hidden,false);
  list=[];
  await assert.rejects(ctx.pollStatus());
  assert.equal(el("dstate").textContent,ctx.t("d_stale"));
  clock.advance(2500);
  list=[sfpPort({portNum:1})];
  await ctx.pollStatus();
  assert.equal(ctx.S.histR.length,0);
  assert.equal(el("dtotrx").textContent,"–");
});
test("Dashboard: chart and hover use the visible interval including error peaks",()=>{
  const {ctx,el}=harness({},[...CORE,"04-status.js","10-dash.js"]);
  ctx.S.histR=[8000,5,6,7];ctx.S.histT=[0,1,2,3];ctx.S.histE=[0,0,100,0];
  ctx.sampleTimes=[0,300000,301000,304000];ctx.S.chartSpan=48;
  ctx.dashChart();
  assert.equal(el("chartwait").hidden,true);
  assert.match(el("rxline").getAttribute("d"),/^M0\.0,[\d.]+L150\.0,[\d.]+L600\.0,/);
  assert.doesNotMatch(el("errline").getAttribute("d"),/-|NaN/);
  assert.ok(Number(el("ytop").textContent)<200);
  el("chartbox").getBoundingClientRect=()=>({left:0,width:600});
  ctx.chartHover({clientX:150});
  assert.equal(el("xcross").getAttribute("x1"),"150.0");
  assert.match(el("charttip").innerHTML,/3 秒前/);
  ctx.S.histE.fill(0);
  ctx.dashChart();
  assert.equal(el("errline").getAttribute("d"),"");
});
test("Dashboard: filter distinguishes disabled, offline and error counters after refresh",()=>{
  const {ctx,el}=harness({},[...CORE,"04-status.js","10-dash.js"]);
  const rows=[{},{},{}];
  el("traffic").tBodies=[{rows}];
  ctx.S.n=3;
  ctx.S.ports=[1,2,3].map(portNum=>({portNum,enabled:portNum!==3,link:portNum===1?1:0,txB:"0",rxB:"0"}));
  function check(mode,visible){
    el("trafficFilter").value=mode;
    ctx.filterTraffic();
    assert.deepEqual(rows.map(r=>!r.hidden),visible);
    assert.equal(el("trafficEmpty").hidden,visible.some(Boolean));
  }
  check("up",[true,false,false]);
  check("down",[false,true,false]);
  check("disabled",[false,false,true]);
  check("errors",[false,false,false]);
  ctx.S.ports[1].rxB="0x20";
  check("errors",[false,true,false]);
  check("all",[true,true,true]);
});
test("Ports: settings shortcut focuses the requested row; polling preserves other pending edits",async()=>{
  let focused=false;
  const {ctx,el}=harness({buildPorts(){},statsStatus(){},getJSON:async()=>[{portNum:2,mtu:"05dc"}]},[...CORE,"11-ports.js"]);
  ctx.S.ports=[{portNum:2,adv:"10000",enabled:1,link:0}];
  ctx.tabHooks.ports={};
  el("pname1").focus=()=>{focused=true};ctx.editPort(1);
  assert.equal(ctx.curTab,"ports");assert.equal(focused,true);
  el("pspd1").value="auto";ctx.portDraft.call(el("pspd1"));
  el("pmtu1").value="9000";ctx.portDraft.call(el("pmtu1"));
  ctx.portsStatus();await ctx.loadMtu();
  assert.equal(el("pspd1").value,"auto");assert.equal(el("pmtu1").value,"9000");
  assert.equal(ctx.S.mtu[1],1500);
});

test("Dashboard: panel shows the actual socket type, port number and data state",async()=>{
  let list=[sfpPort({portNum:1,name:"rack",isSFP:0}),sfpPort({portNum:2,enabled:0})];
  const {ctx,el}=harness({getJSON:async()=>list},[...CORE,"03-sfp.js","04-status.js"]);
  ctx.S.info={hw_ver:"Switch 2",ip_address:"192.0.2.1"};
  ctx.renderInfo();
  assert.equal(el("ddevice").textContent,"Switch 2 · 192.0.2.1");
  await ctx.pollStatus();
  assert.equal(el("pp0").firstChild.textContent,"1");
  assert.match(el("pp0").getAttribute("aria-label"),/rack, RJ45/);
  assert.match(el("pp1").getAttribute("aria-label"),/SFP/);
  assert.notEqual(el("pp0").children[1].innerHTML,el("pp1").children[1].innerHTML);
  assert.equal(el("ppl0").textContent,ctx.t("c_down"));
  assert.equal(el("ppl1").textContent,ctx.t("c_off"));
  list=[];await assert.rejects(ctx.pollStatus());
  assert.equal(el("panel").classList.contains("stale"),true);
  list=[sfpPort({portNum:1,isSFP:0}),sfpPort({portNum:2})];
  await ctx.pollStatus();
  assert.equal(el("panel").classList.contains("stale"),false);
});

test("Ports: draft and applied states stay distinct, including edits made during Apply",async()=>{
  const request=deferred();
  const {ctx,el,document}=harness({getJSON:async()=>[{portNum:1,mtu:"05dc"}],
    reviewChange:(title,detail,apply)=>apply(),postCmds:()=>request.promise},[...CORE,"11-ports.js"]);
  const tb=document.createElement("tbody");tb.rows=tb.children;
  tb.insertRow=()=>{
    const tr=tb.appendChild(document.createElement("tr"));tr.cells=tr.children;
    tr.insertCell=()=>tr.appendChild(document.createElement("td"));
    return tr;
  };
  el("ptable").tBodies=[tb];
  ctx.S.n=1;ctx.S.ports=[{portNum:1,name:"rack",adv:"111111",enabled:1,link:0}];
  ctx.buildPorts();await flush();
  const row=tb.rows[0],name=el("pname0"),btn=el("papply0");
  assert.equal(row.cells[4].getAttribute("data-label"),ctx.t("pt_speed"));
  name.value="floor";name.emit("input");
  assert.equal(row.classList.contains("draft"),true);
  assert.equal(ctx.S.dirty,false);
  assert.match(el("pdraft").textContent,/1/);
  name.value="rack";name.emit("input");
  assert.equal(row.classList.contains("draft"),false);
  name.value="floor";name.emit("input");btn.emit("click");
  assert.equal(btn.disabled,true);
  name.value="later";name.emit("input");
  request.resolve();await flush();
  assert.equal(btn.disabled,false);
  assert.equal(name.value,"later");assert.equal(row.classList.contains("draft"),true);
  name.value="floor";name.emit("input");
  assert.equal(el("pdraft").textContent,"");
});

// ---------- 启动序列 ----------
test("Boot: 全部分片加载，旧 hash 映射到合并后的页面",async()=>{
  const {ctx,el,key,document}=harness({
    pollInfo:()=>Promise.resolve(),
    getText:()=>Promise.reject(new Error("无命令日志")),
    getJSON:()=>Promise.resolve([]),
  },ALL,"#stp");
  assert.ok(el("nv-links").classList.contains("act"));
  assert.equal(el("ttitle").textContent,ctx.t("nav_links"));
  assert.equal(ctx.curTab,"links");
  assert.equal(ctx.TABS.length,10);
  await flush();
  const current=el("nv-links").firstChild;
  assert.equal(current.getAttribute("aria-current"),"page");
  el("burger").emit("click");
  assert.equal(document.activeElement,current);
  assert.equal(el("burger").getAttribute("aria-expanded"),"true");
  key("Escape");
  assert.equal(document.activeElement,el("burger"));
  assert.equal(el("burger").getAttribute("aria-expanded"),"false");
});

test("Link events: baseline, changes only, missing polls not inferred",()=>{
  const {ctx}=harness({},[...CORE,"04-status.js"]);
  const port=(enabled,link)=>[{portNum:1,logPort:0,enabled,link,name:"NAS"}];
  const up=port(1,6), off=port(0,0), down=port(1,0), fast=port(1,7);
  ctx.watchLinks(up,null,2.5,1000);
  ctx.watchLinks(up,down,2.5,3500); // no previous valid sample
  assert.equal(ctx.linkEvents.length,0);
  ctx.linkGap=false;
  ctx.watchLinks(up,up,2.5,6000);
  ctx.watchLinks(down,up,11,17000); // unknown transitions during a gap
  ctx.watchLinks(down,up,-1,16000);
  assert.equal(ctx.linkEvents.length,0);
  ctx.watchLinks(down,up,2.5,19500);
  ctx.watchLinks(up,down,2.5,22000);
  ctx.watchLinks(fast,up,2.5,24500);
  ctx.watchLinks(off,fast,2.5,27000);
  assert.deepEqual(Array.from(ctx.linkEvents,e=>e.key),["d_evt_off","d_evt_speed","d_evt_up","d_evt_down"]);
  assert.equal(ctx.linkEvents[0].time,27000);
});
test("Link events: only keeps the newest twelve",()=>{
  const {ctx}=harness({},[...CORE,"04-status.js"]);
  ctx.linkGap=false;
  const up=[{portNum:1,logPort:0,enabled:1,link:5}], down=[{...up[0],link:0}];
  for(let i=0;i<18;i++)ctx.watchLinks(i%2?up:down,i%2?down:up,2.5,2500*i);
  assert.equal(ctx.linkEvents.length,12);
  assert.equal(ctx.linkEvents.at(-1).time,15000);
});

test("VLAN: encode membership, only assign new PVIDs and reject a duplicate ID",async()=>{
  let commands,warning;
  const {ctx,el}=harness({
    reviewChange:(title,detail,apply)=>apply(),
    segVal:p=>[0,1,2,1,0][p],
    toast:msg=>{warning=msg},
    postCmds:async list=>{commands=Array.from(list)},
    vlanRefresh:async()=>{}
  },[...CORE,"12-vlan.js"]);
  ctx.S.n=4;
  el("vlan-editor").closest=()=>el("form");
  el("vchoice").value="";
  el("vchoice").appendChild(ctx.h("option",{value:"1"}));
  el("vname").value="Office";
  el("vvid").value="1";
  ctx.vlanApply();
  assert.match(warning,/已存在/);
  assert.equal(commands,undefined);
  el("vchoice").value="1";
  el("vp1").defaultChecked=el("vp1").checked=true;
  el("vp3").checked=true;
  ctx.vlanApply();
  assert.deepEqual(commands,["vlan 1 Office 1 2t 3","pvid 3 1"]);
  await flush();
  assert.equal(el("form").inert,false);
});

test("Ingress: submit selected ports only, preserve failed edits and clear successful ones",async()=>{
  const sent=[];
  const {ctx,el}=harness({reviewChange:(title,detail,apply)=>apply(),postCmd:async cmd=>{
    sent.push(cmd);
    if(sent.length===1)throw new Error("offline");
  }},[...CORE,"12-vlan.js"]);
  ctx.S.n=4;
  const choices=["u","","a","t"];
  el("ingress").querySelector=selector=>({value:choices[Number(selector.match(/ing(\d+)/)[1])-1]});
  el("ingress").querySelectorAll=()=>choices.map((_,i)=>({set checked(value){if(value)choices[i]=""}}));
  await ctx.ingressApply();
  assert.equal(el("ingapply").disabled,false);
  assert.equal(el("ingress").inert,false);
  assert.deepEqual(choices,["u","","a","t"]);
  await ctx.ingressApply();
  assert.deepEqual(choices,["","","",""]);
  assert.equal(el("ingapply").disabled,true);
  await ctx.ingressApply();
  assert.deepEqual(sent,["ingress 1u 3a 4t","ingress 1u 3a 4t"]);
});

test("Ports: empty, missing and failed fields stay distinct and preserve drafts",async()=>{
  const {ctx,el}=harness({getJSON:async()=>[{portNum:1,mtu:"05dc"}],l2Load:async()=>[]},[...CORE,"11-ports.js"]);
  ctx.S.ports=[{portNum:1},{portNum:2}];
  await ctx.loadMtu();
  assert.equal(Number(el("pmtu0").value),1500);
  assert.equal(el("pmtu1").value,"");
  assert.equal(el("pmtu1").placeholder,ctx.t("pt_failed"));
  await ctx.portsMacs();
  assert.equal(el("pmac1").textContent,ctx.t("pt_no_mac"));
  ctx.getJSON=ctx.l2Load=async()=>{throw new Error("offline")};
  el("pmtu1").pending=true;
  el("pmtu1").value="9000";
  await ctx.loadMtu();
  await ctx.portsMacs();
  assert.equal(el("pmtu1").value,"9000");
  assert.equal(el("pmtu0").value,"");
  assert.equal(el("pmac1").textContent,ctx.t("pt_failed"));
});

test("Monitor: exact octet deltas across a tick rollover, link changes and resets",()=>{
  const {ctx}=harness({},[...CORE,"17-monitor.js"]);
  const base=9007199254740993n;
  const sample=(ticks,uptime,rx,link=6)=>({ticks,hz:200,uptime,ports:[
    {portNum:1,link,rx:String(rx),tx:"5"}
  ]});
  const first=sample(0xffffff00,100,base),next=sample(344,103,base+375000000n);
  assert.equal(ctx.meterRates(null,first)[0].busy,null);
  const value=ctx.meterRates(first,next)[0];
  assert.equal(value.rx,1000);
  assert.equal(value.tx,0);
  assert.equal(value.busy,40);
  assert.equal(ctx.meterRates(first,sample(344,103,base+1n))[0].rx,8/3/1e6);
  for(const bad of [sample(344,103,2),sample(344,1,base),sample(344,103,base,3),sample(8000,140,base)]){
    assert.equal(ctx.meterRates(first,bad)[0].busy,null);
  }
});
test("Port policy: priorities follow logical ports, isolation retains the CPU",async()=>{
  const {ctx}=harness({getJSON:async()=>({priority:"0x06000000",ports:[
    {portNum:2,logPort:0,allow:1023},{portNum:1,logPort:8,allow:512}
  ]})},[...CORE,"02-config.js","18-policy.js"]);
  const d=await ctx.readPolicy();
  assert.equal(d.ports[0].level,6);
  assert.equal(d.ports[1].level,0);
  assert.equal(ctx.isolationCommand(d.ports[0],[],9),"isolate 1 0");
  assert.equal(ctx.isolationCommand(d.ports[0],[2],2),"isolate 1 off");
  const cmd=ctx.isolationCommand(d.ports[0],[3,7,9],9);
  assert.equal(cmd,"isolate 1 0 3 7 9");
  assert.ok(ctx.isConfCmd(cmd));
  assert.throws(()=>ctx.isolationCommand({portNum:1,allow:1},[],9));
});

const opsFiles=[...CORE,"02-config.js","19-operations.js"];
test("Operations: compare actual link rates, protect SNMP enable and preserve drafts",()=>{
  const {ctx,el}=harness({},opsFiles);
  assert.equal(ctx.eventKind({before:5,after:6}),"速率下降");
  assert.equal(ctx.eventKind({before:6,after:5}),"已连接");
  assert.equal(ctx.eventKind({before:6,after:0,frequent:1}),"频繁掉线");
  const base={snmp:0,contact:"Admin",location:"Lab"};
  ctx.renderSnmp(base);
  el("snmpContact").value="Draft";
  ctx.renderSnmp({...base,contact:"Remote"});
  assert.equal(el("snmpContact").value,"Draft");
  assert.throws(()=>ctx.snmpCommands(base,true,"public","",""));
  assert.throws(()=>ctx.snmpCommands(base,true,"space key","",""));
  assert.deepEqual(Array.from(ctx.snmpCommands(base,true,"demo","", "Rack  2")),
    ["snmp community demo","snmp contact","snmp location Rack 2","snmp on"]);
});
test("Operations: backup validation, ordering and redaction",()=>{
  const {ctx}=harness({},opsFiles);
  assert.equal(ctx.checkBackup("ip dhcp\r\n"),"ip dhcp\n");
  for(const s of ["","reboot","ip dhcp\0","passwd "+"a".repeat(21),"ip dhcp\n".repeat(257)])
    assert.throws(()=>ctx.checkBackup(s));
  assert.equal(ctx.configDiff("ip dhcp","ip dhcp\n"),"");
  assert.ok(ctx.configDiff("snmp off\nsnmp on","snmp on\nsnmp off"));
  const diff=ctx.configDiff(" passwd oldSecret\n","snmp community newSecret\n");
  assert.ok(diff.includes("passwd")&&diff.includes("community")&&!diff.includes("Secret"));
});
test("Operations: trial banner prevents saving until confirmed",()=>{
  const {ctx,el,clock}=harness({},opsFiles);
  ctx.trialSync(90);
  assert.equal(el("trialBar").hidden,false);
  assert.equal(el("saveBtn").disabled,true);
  ctx.trialSync(0);
  assert.equal(el("trialBar").hidden,true);
  assert.equal(el("saveBtn").disabled,false);
  assert.equal(clock.timers.size,0);
});

test("Trends: select physical port, avoid partial totals and reset on uptime rollback",()=>{
  const {ctx}=harness({},[...CORE,"20-trends.js"]);
  const rows=[{portNum:3,link:6,rx:0,tx:5},{portNum:2,link:3,rx:12,tx:4},{portNum:1,link:0}];
  ctx.recordTraffic(rows,80);
  const sample=ctx.trafficSamples[0];
  assert.equal(ctx.trafficPoint(sample,2).a,12);
  assert.equal(ctx.trafficPoint(sample,0).b,9);
  delete rows[1].rx;
  assert.equal(ctx.trafficPoint(sample,0).a,undefined);
  ctx.recordTemp({chip_temp:"63.4 C"});
  ctx.recordTraffic(rows,1);
  assert.equal(ctx.trafficSamples.length,1);
  assert.equal(ctx.tempSamples.length,0);
  const list=[];
  for(let i=0;i<600;i++)ctx.remember(list,{at:i*3000});
  assert.equal(list.length,301);
  assert.equal(ctx.trendSlice(list,120,599*3000).length,41);
});
test("Trends: missing optical power is a gap and replacement modules start fresh",()=>{
  const {ctx}=harness({},[...sfpFiles,"20-trends.js"]);
  ctx.recordOptics(sfpPort({sfp_rxpower:"0x2710",sfp_temp:"0x2800"}));
  const first=ctx.opticSamples[9].list[0];
  assert.equal(first.a,0);assert.equal(first.b,null);assert.equal(first.c,40);
  ctx.recordOptics(sfpPort({sfp_serial:"other",sfp_rxpower:"0x"}));
  assert.equal(ctx.opticSamples[9].list.length,1);
  assert.equal(ctx.opticSamples[9].list[0].a,null);
  ctx.recordOptics(sfpPort({sfp_vendor:""}));
  assert.equal(ctx.opticSamples[9],undefined);
});
test("Devices: offline lookup, private MACs, notes and VLAN bits",()=>{
  const store=new Map();
  const {ctx}=harness({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}},
    [...CORE,"20-trends.js","21-devices.js"]);
  ctx.brandTable=ctx.parseBrands(fs.readFileSync(path.join(appDir,"../oui.txt"),"utf8"));
  assert.equal(ctx.deviceBrand("00:11:32:00:01:02"),"群晖");
  assert.equal(ctx.deviceBrand("02:11:32:00:01:02"),"本地管理地址");
  assert.equal(ctx.deviceBrand("01:00:5e:00:01:02"),"组播地址");
  ctx.localWrite("note:001132000102","客厅");
  assert.equal(ctx.deviceNote("00-11-32-00-01-02"),"客厅");
  const d={members:"0x20108",pvid:"0x80"};
  assert.equal(ctx.memberMode(d,7).pvid,true);
  assert.equal(ctx.memberMode(d,8).role,2);
  assert.equal(ctx.memberMode(d,0).role,0);
  assert.equal(ctx.memberMode({members:"0x",pvid:"0x0"},0),null);
  assert.equal(ctx.memberMode({members:"0x20188",pvid:"0x80"},7).role,1);
});
test("Port drawer: exact high and low MIB halves and truncated reply",()=>{
  const {ctx}=harness({},[...CORE,"11-ports.js","22-drawer.js"]);
  const words=Array(55).fill("0x0");
  words[8]="0x400000005";words[15]="0x200000001";words[36]="0x300000006";
  assert.deepEqual(Array.from(ctx.diagnosticCounts(words)),[1n,2n,3n,4n]);
  assert.throws(()=>ctx.diagnosticCounts(words.slice(0,54)));
  words[8]="0x";assert.throws(()=>ctx.diagnosticCounts(words));
});

const safetyFiles=[...opsFiles,"23-safety.js"];
test("Trial: pending edits, cancelled dialogs and missing acknowledgements stop changes",async()=>{
  const sent=[];
  const {ctx}=harness({
    cfgEdited:()=>false,savedConfig:async()=>"ip dhcp\n",getText:async()=>"@3\nport 1 off\n",
    postCmd:async line=>sent.push(line),opsLoad:async()=>{}
  },safetyFiles);
  await assert.rejects(ctx.beginTrial(),/未保存/);
  ctx.getText=async()=>"@3\n";
  await ctx.beginTrial(()=>false);
  assert.deepEqual(sent,[]);
  ctx.postCmd=async()=>{throw Error("timeout")};
  await assert.rejects(ctx.beginTrial(),/未能确认/);
  assert.equal(ctx.arming,false);
  ctx.postCmd=async line=>sent.push(line);
  await ctx.beginTrial();
  assert.deepEqual(sent,["ops trial"]);
  await assert.rejects(ctx.beginTrial(),/试用已开启/);
});
test("Audit: final membership, blocked management path and ingress rules",()=>{
  const {ctx}=harness({},safetyFiles);
  const cfg="vlan 20 Office 2 3t\nvlan 20 mgmt\nport 2 off\nisolate 3 4\npvid 1 20\ningress 1t\n";
  const warnings=ctx.auditConfig(cfg,9).join("/");
  for(const phrase of ["管理 CPU","未加入","管理 VLAN","无标签"])assert.ok(warnings.includes(phrase));
  assert.equal(ctx.auditConfig(cfg+"pvid 1 1\ningress a\nisolate 3 off\n",9).length,0);
  assert.doesNotMatch(ctx.auditConfig("passwd secretA\nsnmp community secretB\nunknown secretC",9).join(" "),/secret/);
});
test("Batch and QoS: only selected changes and validated command fields",()=>{
  const {ctx}=harness({},[...CORE,"02-config.js","24-batch.js"]);
  const list=ctx.bulkCommands([1,3],"","off","9000","0");
  assert.deepEqual(Array.from(list),["mtu 1 9000","qos port 1 0","eee off 1","mtu 3 9000","qos port 3 0","eee off 3"]);
  assert.throws(()=>ctx.bulkCommands([1],"","","0",""));
  assert.throws(()=>ctx.bulkCommands([1],"auto\nport 2 off","","",""));
  assert.throws(()=>ctx.qosRule("dscp",64,1));
  assert.throws(()=>ctx.qosRule("sched",2,"weight",1,0));
  for(const cmd of [ctx.qosRule("dscp",63,7),ctx.qosRule("1p",4,2),ctx.qosRule("queue",2,1),
    ctx.qosRule("trust",0,"1p"),ctx.qosRule("sched",1,"strict",3),ctx.qosRule("sched",7,"weight",9,127)])
    assert.ok(ctx.isConfCmd(cmd),cmd);
});
test("Local history: omit both credentials and carry forward only current values",()=>{
  const {ctx}=harness({},[...opsFiles,"25-history.js"]);
  const v=ctx.splitVersion(" passwd first key\nsnmp  community older\nip dhcp\n");
  assert.equal(v.body,"ip dhcp");
  const active="passwd fresh key\nsnmp community new\n";
  assert.equal(ctx.restoreVersion(v.body,active),active+"ip dhcp\n");
  assert.throws(()=>ctx.restoreVersion("passwd injected\nip dhcp",active));
  assert.throws(()=>ctx.restoreVersion("reboot",active));
});
test("Diagnostics: omit private fields even when new fields are added",()=>{
  const {ctx}=harness({Date},[...CORE,"25-history.js"]);
  const hidden={name:"secret",ip_address:"secret",mac_address:"secret",serial:"secret",contact:"secret"};
  const report=ctx.reportData(hidden,[{...hidden,portNum:1,rxB:"0x02",txB:"0x03"}],
    {...hidden,events:[{...hidden,age:"0x0a"}]},{...hidden,uptime:"0xff"});
  assert.equal(report.events[0].ageSeconds,10);
  assert.equal(report.ports[0].rxErrors,"2");
  assert.doesNotMatch(JSON.stringify(report),/secret/);
});

const hardwareFiles=[...CORE,"26-hardware.js"];
test("Hardware: LED mask is physical port order, location does not change it",()=>{
  const {ctx}=harness({},hardwareFiles);
  assert.equal(ctx.lampBits(0),"000000000");
  assert.equal(ctx.lampBits(258),"010000001");
  assert.equal(ctx.lampBits(511),"111111111");
});
test("Hardware: STP distinguishes ordinary blocking, loop hold and BPDU guard",()=>{
  const {ctx}=harness({STP_PF:{TRIP:128}},hardwareFiles);
  const ports=[{p:1,st:1,f:1},{lag:2,st:1,f:1,loop:1},{p:8,f:128}];
  assert.doesNotMatch(ctx.protectionText({on:0,ports}),/聚合组/);
  const summary=ctx.protectionText({on:1,ports});
  assert.doesNotMatch(summary,/端口 1/);
  assert.match(summary,/聚合组 2 .*环路/);
  assert.match(summary,/端口 8 .*BPDU/);
});
test("Hardware: EEE uses the negotiated speed and excludes down, active and missing data",()=>{
  const {ctx}=harness({},hardwareFiles);
  const ports=[6,3,2,0,6,6,6,6,6].map((link,i)=>({link,portNum:i+1,enabled:i!==6,isSFP:i===8}));
  const data=["100","010","001","111","001","0x0","100","111","111"].map((eee_lp,i)=>({eee_lp,portNum:i+1,active:i===7?1:0,eee:"000"}));
  assert.deepEqual(Array.from(ctx.ecoCandidates(data,ports)),[1,2,3]);
  data[0].eee="111";
  assert.deepEqual(Array.from(ctx.ecoCandidates(data,ports)),[2,3]);
});
test("Hardware: watch only learned unicast addresses and separate VLANs",()=>{
  const {ctx}=harness({},hardwareFiles);
  const device={mac:"02:00:00:00:00:01",vlan:1,pport:3,where:"LAG1"};
  assert.ok(ctx.watchable(device));
  assert.ok(!ctx.watchable({...device,mac:"01:80:c2:00:00:0e"}));
  assert.ok(!ctx.watchable({...device,stat:true}));
  assert.ok(!ctx.watchable({...device,pport:"CPU"}));
  assert.notEqual(ctx.watchId(device),ctx.watchId({...device,vlan:10}));
  assert.equal(ctx.watchId(device),ctx.watchId({...device,pport:4}));
});

test("固件标识按精确型号、布局和构建编号预检",()=>{
  const {ctx}=harness({},sysFiles);
  for(const bridge of [true,false]){
    const u=new Uint8Array(bridge?524288:1048576),offset=bridge?0x40000:0xb0000;
    const check=target=>ctx.firmwareIdentity(u,target);
    assert.ok(check("BOARD").error);
    u.set(Buffer.from("RTLP1"+(bridge?"B":"F")+":BOARD"),offset);
    assert.ok(check("BOARD").error);
    u.set(Buffer.from("0123456789ab"),offset+52);
    assert.equal(check("BOARD").build,"0123456789ab");
    assert.ok(check("BOAR").error);
    assert.ok(check(undefined).error);
    u[offset+5]=bridge?70:66;
    assert.ok(check("BOARD").error);
  }
});
test("设备健康仅显示本次启动检查，读取失败后清除旧结论",async()=>{
  const data={flags:3,first:2,errors:1,boot:2,guard:1,phases:Array(6).fill([255,65535])};
  const {ctx,el}=harness({Date,getJSON:async()=>data},[...CORE,"27-health.js"]);
  ctx.S.info={layout:"full"};
  await ctx.healthLoad();
  assert.match(el("healthSummary").textContent,/配置试用超时.*缺少结束符.*行过长.*第 2 行/);
  assert.match(el("healthRows").textContent,/1275 ms65535\+/);
  assert.equal(el("healthData").hidden,false);
  data.phases=[];
  await ctx.healthLoad();
  assert.equal(el("healthData").hidden,true);
  assert.equal(ctx.healthConfig({flags:4,errors:0}),"配置为空");
  ctx.S.info.layout="bridge";
  await ctx.healthLoad();
  assert.match(el("healthTime").textContent,/过渡固件/);
});
