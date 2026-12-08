/**
 * Storefront tracker served at GET /api/t/<publicKey>.js and pasted into the Salla store.
 *
 * Collects: page views, clicks (position as ‰ of page width/height + visible label, never form
 * values), max scroll depth and active time per page, add-to-cart, and the logged-in Salla customer
 * (id, name, email, mobile) when the Twilight SDK exposes it. Batches are sent as text/plain
 * beacons (no CORS preflight). Respects `window.ABAYA_TRACK_CONSENT = false` and Do-Not-Track.
 */
export function trackerScript(publicKey: string, endpoint: string): string {
  return `/* ABAYA OS storefront tracker */
(function(){
if(window.__abayaTracker)return;window.__abayaTracker=1;
if(window.ABAYA_TRACK_CONSENT===false||navigator.doNotTrack==="1")return;
var K=${JSON.stringify(publicKey)},E=${JSON.stringify(endpoint)};
function rnd(){return "v"+Date.now().toString(36)+Math.random().toString(36).slice(2,10)}
function stored(k){try{var v=localStorage.getItem(k);if(!v){v=rnd();localStorage.setItem(k,v)}return v}catch(e){return rnd()}}
var V=stored("_abt_v"),S=null;
try{var ss=JSON.parse(sessionStorage.getItem("_abt_s")||"null");if(ss&&Date.now()-ss.t<1800000)S=ss.id}catch(e){}
if(!S)S=rnd();
function touch(){try{sessionStorage.setItem("_abt_s",JSON.stringify({id:S,t:Date.now()}))}catch(e){}}
touch();
var q=[],lastAdd=0,maxScroll=0,active=0,visibleSince=Date.now(),vis=document.visibilityState!=="hidden";
var qs=new URLSearchParams(location.search),U={};
["source","medium","campaign"].forEach(function(k){var v=qs.get("utm_"+k);if(v)U[k]=v.slice(0,100)});
function dev(){var w=window.innerWidth;return w<768?"mobile":w<1024?"tablet":"desktop"}
function docH(){var d=document.documentElement,b=document.body;return Math.max(d.scrollHeight,b?b.scrollHeight:0,1)}
function clean(s,n){return String(s||"").replace(/\\s+/g," ").trim().slice(0,n)}
function user(){try{var s=window.salla;if(!s||!s.config||!s.config.get)return null;var g=function(k){try{return s.config.get(k)}catch(e){return null}};
var id=g("user.id");if(!id)return null;var o={id:String(id)};
var nm=clean((g("user.first_name")||"")+" "+(g("user.last_name")||""),150)||clean(g("user.name"),150);if(nm)o.name=nm;
var em=g("user.email");if(em)o.email=clean(em,200);
var mb=g("user.mobile");if(mb)o.mobile=clean(String(g("user.mobile_code")||"")+String(mb),30);return o}catch(e){return null}}
function product(){var m=location.pathname.match(/\\/p(\\d+)\\/?$/);if(!m)return null;
var h=document.querySelector("h1"),pm=document.querySelector('meta[property="product:price:amount"]');
var o={pid:m[1],pn:clean(h?h.textContent:document.title,200)};if(pm&&!isNaN(parseFloat(pm.content)))o.pr=parseFloat(pm.content);return o}
function push(e){e.p=e.p||location.pathname;e.ts=Date.now();q.push(e);touch();if(q.length>=20)flush(false)}
function flush(beacon){if(!q.length)return;
var b={v:V,s:S,o:location.origin,dev:dev(),e:q.splice(0,50)};
if(document.referrer&&document.referrer.indexOf(location.host)<0)b.ref=document.referrer.slice(0,500);
if(U.source||U.campaign||U.medium)b.utm=U;var u=user();if(u)b.u=u;var body=JSON.stringify(b);
try{if(beacon&&navigator.sendBeacon){navigator.sendBeacon(E,new Blob([body],{type:"text/plain"}))}
else{fetch(E,{method:"POST",body:body,headers:{"Content-Type":"text/plain"},keepalive:true,credentials:"omit"}).catch(function(){})}}catch(e){}
if(q.length)flush(beacon)}
function pageView(){maxScroll=0;active=0;visibleSince=Date.now();vis=document.visibilityState!=="hidden";var e={t:"PAGE_VIEW",ti:clean(document.title,200)};var p=product();
if(p){e.pid=p.pid;e.pn=p.pn;if(p.pr!=null)e.pr=p.pr}push(e);onScroll()}
function tick(){if(vis){var n=Date.now();active+=n-visibleSince;visibleSince=n}}
function leave(){tick();
push({t:"LEAVE",d:Math.min(active,86400000),sp:Math.min(100,Math.round(maxScroll))});active=0;visibleSince=Date.now()}
function onScroll(){var v=(window.scrollY+window.innerHeight)/docH()*100;if(v>maxScroll)maxScroll=v}
function addToCart(name,price){var now=Date.now();if(now-lastAdd<3000)return;lastAdd=now;var p=product()||{};
var e={t:"ADD_TO_CART",pn:clean(name||p.pn,200)};if(p.pid)e.pid=p.pid;var pr=price!=null?price:p.pr;if(pr!=null&&!isNaN(pr))e.pr=Number(pr);push(e);flush(false)}
document.addEventListener("click",function(ev){try{var t=ev.target;if(!t||!t.closest)return;
var el=t.closest("a,button,[role=button],input[type=submit],label,img,summary,salla-add-product-button,[data-product-id]")||t;
var w=document.documentElement.clientWidth||window.innerWidth,h=docH();
var txt=clean(el.innerText||el.getAttribute("aria-label")||el.getAttribute("title")||el.alt||el.value&&el.type==="submit"&&el.value||el.tagName,120);
var href=el.href&&typeof el.href==="string"?el.href.split("?")[0].slice(0,300):undefined;
push({t:"CLICK",x:Math.max(0,Math.min(1000,Math.round(ev.pageX/w*1000))),y:Math.max(0,Math.min(1000,Math.round(ev.pageY/h*1000))),vw:window.innerWidth,dh:h,el:txt,hr:href});
if(/(أضف|اضف|إضافة|اضافة)\\s*(لل|الى ال|إلى ال)?سلة|add to (cart|bag)|buy now|اشتر/i.test(txt)||el.tagName==="SALLA-ADD-PRODUCT-BUTTON")addToCart()}catch(e){}},true);
window.addEventListener("scroll",onScroll,{passive:true});
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden"){leave();vis=false;flush(true)}else{vis=true;visibleSince=Date.now()}});
window.addEventListener("pagehide",function(){flush(true)});
var hp=history.pushState;if(hp){history.pushState=function(){leave();var r=hp.apply(this,arguments);setTimeout(pageView,50);return r}}
window.addEventListener("popstate",function(){leave();setTimeout(pageView,50)});
setInterval(function(){flush(false)},10000);
function hookSalla(){try{var s=window.salla;if(!s)return false;var cb=function(r){try{var d=r&&(r.data||r);var it=d&&(d.item||d.product)||{};addToCart(it.name,it.price&&it.price.amount!=null?it.price.amount:it.price)}catch(e){addToCart()}};
if(s.cart&&s.cart.event&&s.cart.event.onItemAdded)s.cart.event.onItemAdded(cb);else if(s.event&&s.event.on)s.event.on("cart::item.added",cb);return true}catch(e){return true}}
if(!hookSalla()){var n=0,iv=setInterval(function(){if(hookSalla()||++n>20)clearInterval(iv)},500)}
pageView();
})();
`;
}
