/* ONE 탭 헤더(오른쪽 정렬): 원/달러 환율(야후 KRW=X, Worker 경유 30초) + 업비트 테더(KRW-USDT, 웹소켓 실시간)
   + KIMP = 업비트 USDT ÷ 원/달러 − 1 (테더가 달러보다 몇 % 비싼지)
   카드 모양 = Arbitrage 1 카드 축소판(가격 + 24h 등락률, 배경 = 최근 24시간 흰 점선). 상승 빨강 / 하락 파랑 */
(function(){
'use strict';
var slot=document.getElementById('fxSlot');if(!slot)return;
var WORKER='https://live-quotes.nikemix99.workers.dev',DAY=86400;
var css='.fxs{display:inline-flex;gap:8px;flex:none}'
+'.fxc{position:relative;width:200px;height:54px;background:#141a24;border:1px solid #2a3342;border-radius:8px;padding:3px 9px;overflow:hidden;flex:none}'
+'.fxc>div{position:relative;z-index:1;text-shadow:0 1px 3px #000,0 0 6px rgba(0,0,0,.6)}'
+'.fxc .ft{display:flex;align-items:center;font-size:12px;color:#cfd6e4;line-height:16px}'
+'.fxc .ft b{font-weight:700}.fxc .ft span{margin-left:auto;font-size:10px;color:#8793a6;border:1px solid #2a3342;border-radius:8px;padding:0 5px;line-height:14px}'
+'.fxc .fv{white-space:nowrap;font-variant-numeric:tabular-nums;line-height:30px}'
+'.fxc .fv b{font-size:26px;font-weight:700}.fxc .fv i{font-style:normal;font-size:13px;margin-left:5px}'
+'.fxc canvas{position:absolute;inset:0;z-index:0;width:100%;height:100%;pointer-events:none}'
+'@media(max-width:1300px){.fxc{width:180px}.fxc .fv b{font-size:21px}.fxc .fv i{font-size:11px}}'
+'@media(max-width:600px){.fxc{padding:3px 6px}.fxc .fv b{font-size:16px}.fxc .fv i{font-size:9.5px;margin-left:3px}.fxc .ft{font-size:11px}.fxc .ft span{display:none}}'
+'@media(max-width:1000px){.head{flex-wrap:wrap}.fxs{order:9;width:100%;margin:2px 0 4px}.fxc{flex:1;width:auto}}';
var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);

var Q={
  fx:{name:'USD/KRW',src:'Yahoo',dec:2,t:[],c:[],p:null},
  ut:{name:'업비트 USDT',src:'Upbit',dec:0,t:[],c:[],p:null},
  kp:{name:'KIMP',src:'USDT÷USD',kimp:1,t:[],c:[],p:null}
};
slot.innerHTML=Object.keys(Q).map(function(k){return '<div class="fxc" id="fx-'+k+'"><div class="ft"><b>'+Q[k].name+'</b><span>'+Q[k].src+'</span></div><div class="fv"><b style="color:#8793a6">-</b><i></i></div><canvas></canvas></div>'}).join('');

function getJ(url){return fetch(WORKER+'/?u='+encodeURIComponent(url)).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}).catch(function(){return fetch(url).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()})})}
function fmt(n,d){return Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})}
function setSeries(q,arr){arr=arr.filter(function(x){return isFinite(x[0])&&x[1]>0}).sort(function(a,b){return a[0]-b[0]});q.t=arr.map(function(x){return x[0]});q.c=arr.map(function(x){return x[1]})}
function at(q,t){var a=q.t;if(!a.length||t<a[0])return null;var lo=0,hi=a.length-1;while(lo<hi){var m=(lo+hi+1)>>1;if(a[m]<=t)lo=m;else hi=m-1}return q.c[lo]}
function last(q){return q.t.length?q.t[q.t.length-1]:0}
function cur(q){return q.p>0?q.p:(q.c.length?q.c[q.c.length-1]:null)}
function chg(q){   // 24h 등락률: 마지막 데이터 시각 기준 24시간 전과 비교(주말 환율 정지에도 값 유지)
  var p=cur(q),b=at(q,last(q)-DAY);return(p>0&&b>0)?(p/b-1)*100:null}

function sg(v){return (v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(2)}
function kpCalc(){   // KIMP 시계열: 업비트 10분봉 시각마다 그 시각 환율로 나눔
  var u=Q.ut,f=Q.fx,arr=[];for(var i=0;i<u.t.length;i++){var x=at(f,u.t[i]);if(x>0)arr.push([u.t[i],(u.c[i]/x-1)*100])}
  Q.kp.t=arr.map(function(a){return a[0]});Q.kp.c=arr.map(function(a){return a[1]});
  var pu=cur(u),pf=cur(f);Q.kp.p=(pu>0&&pf>0)?(pu/pf-1)*100:null;
}
function draw(k){
  if(k==='kp')kpCalc();
  var q=Q[k],el=document.getElementById('fx-'+k);if(!el)return;
  var p,d,col;
  if(q.kimp){p=q.p;d=null;col=!p?'#8793a6':p>0?'#e5484d':'#4c8dff';var b0=at(q,last(q)-DAY);
    el.querySelector('.fv').innerHTML='<b style="color:'+col+'">'+(p==null?'-':sg(p)+'%')+'</b><i class="mu">'+(b0!=null&&p!=null?'(24h '+sg(p-b0)+'%p)':'')+'</i>'}
  else{p=cur(q);d=chg(q);col=!d?'#8793a6':d>0?'#e5484d':'#4c8dff';
  el.querySelector('.fv').innerHTML='<b style="color:'+col+'">'+(p>0?fmt(p,q.dec):'-')+'</b><i style="color:'+col+'">'+(d==null?'':'('+sg(d)+'%)')+'</i>'}
  var cv=el.querySelector('canvas'),w=cv.clientWidth,h=cv.clientHeight,r=window.devicePixelRatio||1;if(!w||!h)return;
  if(cv.width!==Math.round(w*r)||cv.height!==Math.round(h*r)){cv.width=Math.round(w*r);cv.height=Math.round(h*r)}
  var x=cv.getContext('2d');x.setTransform(r,0,0,r,0,0);x.clearRect(0,0,w,h);
  var t1=last(q),pts=[];for(var i=0;i<q.t.length;i++)if(q.t[i]>=t1-DAY)pts.push(q.c[i]);
  if(p!=null&&pts.length)pts[pts.length-1]=p;
  if(pts.length<2)return;var lo=Math.min.apply(null,pts),hi=Math.max.apply(null,pts);if(hi===lo){hi+=1e-9;lo-=1e-9}
  var top=h*0.15;x.beginPath();pts.forEach(function(v,i){var X=i/(pts.length-1)*w,Y=h-3-(v-lo)/(hi-lo)*(h-3-top);i?x.lineTo(X,Y):x.moveTo(X,Y)});
  x.strokeStyle='rgba(255,255,255,.32)';x.setLineDash([2,3]);x.lineWidth=1.3;x.stroke();x.setLineDash([]);
}
var dirty={};function mark(k){dirty[k]=1;if(k!=='kp')dirty.kp=1}
setInterval(function(){if(document.hidden)return;Object.keys(dirty).forEach(draw);dirty={}},1000);

/* 원/달러: 24시간 그래프(5분봉) 5분마다, 현재가는 30초마다 */
function yf(range,iv){return getJ('https://query1.finance.yahoo.com/v8/finance/chart/KRW%3DX?range='+range+'&interval='+iv).then(function(j){
  var r=j.chart.result[0],ts=r.timestamp||[],c=(r.indicators.quote[0]||{}).close||[],out=[];ts.forEach(function(t,i){if(c[i]!=null)out.push([t,+c[i]])});return {out:out,meta:r.meta||{}}})}
function fxLoad(){return yf('5d','5m').then(function(o){setSeries(Q.fx,o.out);mark('fx')}).catch(function(){})}
function fxPoll(){if(document.hidden)return;yf('1d','1m').then(function(o){var p=o.out.length?o.out[o.out.length-1][1]:+o.meta.regularMarketPrice;if(p>0){Q.fx.p=p;mark('fx')}}).catch(function(){})}

/* 업비트 테더: 24시간 그래프(10분봉 144개) 5분마다, 현재가는 웹소켓 */
function utLoad(){return getJ('https://api.upbit.com/v1/candles/minutes/10?market=KRW-USDT&count=150').then(function(j){
  setSeries(Q.ut,(j||[]).map(function(x){return [Math.floor(Date.parse(x.candle_date_time_utc+'Z')/1000),+x.trade_price]}));mark('ut')}).catch(function(){})}
var utAt=0,retry=3000;
function utWs(){
  var w;try{w=new WebSocket('wss://api.upbit.com/websocket/v1')}catch(e){setTimeout(utWs,retry);retry=Math.min(retry*2,60000);return}
  w.binaryType='arraybuffer';
  w.onopen=function(){w.send(JSON.stringify([{ticket:'one-fx'},{type:'ticker',codes:['KRW-USDT']}]))};
  w.onmessage=function(e){var m;try{m=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data))}catch(_){return}
    if(m&&m.code==='KRW-USDT'&&+m.trade_price>0){retry=3000;utAt=Date.now();Q.ut.p=+m.trade_price;mark('ut')}};
  w.onclose=function(){setTimeout(utWs,retry);retry=Math.min(retry*2,60000)};w.onerror=function(){try{w.close()}catch(_){}};
}
function utPoll(){   // 웹소켓이 20초 이상 조용하면 REST로 보정
  if(document.hidden||Date.now()-utAt<20000)return;
  getJ('https://api.upbit.com/v1/candles/minutes/1?market=KRW-USDT&count=1').then(function(j){if(j&&j[0]&&+j[0].trade_price>0){Q.ut.p=+j[0].trade_price;mark('ut')}}).catch(function(){})}

fxLoad().then(fxPoll);utLoad();utWs();
setInterval(fxPoll,30000);setInterval(utPoll,15000);
var lastLd=Date.now();
setInterval(function(){if(!document.hidden){lastLd=Date.now();fxLoad();utLoad()}},300000);
document.addEventListener('visibilitychange',function(){if(!document.hidden){fxPoll();if(Date.now()-lastLd>60000){lastLd=Date.now();fxLoad();utLoad()}mark('fx');mark('ut')}});
window.addEventListener('resize',function(){mark('fx');mark('ut')});
})();
