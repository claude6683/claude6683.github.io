/* ONE 탭 하단 — BPUSD 호가 물량 (옛 /BPUSD/ 페이지에서 이동, 2026-12-07). 저장 키 bpusd-h-* 그대로 */
(function(){
'use strict';
var SYMBOL='BP_USDC';
var API='https://api.backpack.exchange/api/v1/depth?symbol='+SYMBOL;
var WORKER='https://live-quotes.nikemix99.workers.dev';
var NS='http://www.w3.org/2000/svg';
var RANGES=[5,10,20,50];       // ±% 범위
var BINS=20;
var FILLQ=2500;                 // 시장가 체결 계산 수량(BP)                   // 한쪽 구간 개수 (구간 폭 = 범위/20)
var st={range:20,xmode:'pct',data:null,fails:0,busy:false};
var $=function(i){return document.getElementById(i)};

function fmt(n,d){return Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})}
function usd(n){n=Number(n);if(n>=999950)return '$'+fmt(n/1e6,2)+'M';if(n>=1e3)return '$'+fmt(n/1e3,1)+'K';return '$'+fmt(n,n<10?2:0)}
function bp(n){n=Number(n);return n>=1000?fmt(n,0):fmt(n,2)}
function el(tag,attrs,txt){var e=document.createElementNS(NS,tag);for(var k in attrs)e.setAttribute(k,attrs[k]);if(txt!=null)e.textContent=txt;return e}
function h(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}

/* ---------- 컨트롤 ---------- */
function mkBtns(box,items,cur,fn){
  box.textContent='';
  items.forEach(function(it){
    var b=h('button',it.v===cur?'on':'',it.l);
    b.onclick=function(){fn(it.v);mkBtns(box,items,it.v,fn)};
    box.appendChild(b);
  });
}
mkBtns($('dRng'),RANGES.map(function(r){return{v:r,l:'±'+r+'%'}}),st.range,function(v){st.range=v;render()});
mkBtns($('dXm'),[{v:'pct',l:'%'},{v:'px',l:'가격'}],st.xmode,function(v){st.xmode=v;render()});
// 컨트롤 래퍼가 span 이므로 버튼 나란히 표시
$('dRng').style.display=$('dXm').style.display='inline-flex';$('dRng').style.gap=$('dXm').style.gap='6px';

/* ---------- 데이터 ---------- */
function parse(side){
  var out=[];
  (side||[]).forEach(function(r){
    var p=parseFloat(r[0]),q=parseFloat(r[1]);
    if(isFinite(p)&&isFinite(q)&&p>0&&q>0)out.push({p:p,q:q,ps:String(r[0])});
  });
  return out;
}
function getJ(url){
  var c=new AbortController(),t=setTimeout(function(){c.abort()},8000);
  return fetch(url,{cache:'no-store',signal:c.signal}).then(function(r){clearTimeout(t);if(!r.ok)throw new Error('HTTP '+r.status);return r.json()},function(e){clearTimeout(t);throw e});
}
function load(){
  if(st.busy)return;st.busy=true;
  var url=WORKER+'/?u='+encodeURIComponent(API)+'&_='+Date.now();
  getJ(url)
  .catch(function(){return getJ(API)})
  .then(function(j){
    var bids=parse(j.bids).sort(function(a,b){return b.p-a.p});
    var asks=parse(j.asks).sort(function(a,b){return a.p-b.p});
    if(!bids.length||!asks.length)throw new Error('빈 호가');
    st.data={bids:bids,asks:asks,id:j.lastUpdateId,t:new Date()};
    st.fails=0;
    var s=$('dSt');s.textContent='● 실시간 (약 5~10초)';s.className='live on';
    var d=st.data.t;
    $('dUpd').textContent='마지막 갱신 '+d.toLocaleTimeString('ko-KR',{hour12:false})+' · lastUpdateId '+(j.lastUpdateId==null?'-':j.lastUpdateId);
    try{render()}catch(e){console.error('render',e)}
  })
  .catch(function(e){
    st.fails++;
    var s=$('dSt');s.textContent=st.data?'● 갱신 실패 — 이전 값 표시':'● 불러오기 실패 — 재시도 중';s.className='live off';
  })
  .then(function(){st.busy=false});
}

/* ---------- 계산 ---------- */
function bin(d){
  var mid=(d.bids[0].p+d.asks[0].p)/2,R=st.range,w=R/BINS;
  var B=[],A=[];
  for(var i=0;i<BINS;i++){B.push({usd:0,q:0,n:0});A.push({usd:0,q:0,n:0})}
  d.bids.forEach(function(l){var pct=(mid-l.p)/mid*100;if(pct>=R)return;var i=Math.floor(pct/w);if(i<0)i=0;if(i>=BINS)return;B[i].usd+=l.p*l.q;B[i].q+=l.q;B[i].n++});
  d.asks.forEach(function(l){var pct=(l.p-mid)/mid*100;if(pct>=R)return;var i=Math.floor(pct/w);if(i<0)i=0;if(i>=BINS)return;A[i].usd+=l.p*l.q;A[i].q+=l.q;A[i].n++});
  return {mid:mid,w:w,B:B,A:A};
}
function decs(arr){var m=0;arr.forEach(function(l){var s=l.ps,i=s.indexOf('.');if(i>=0&&s.length-i-1>m)m=s.length-i-1});return Math.min(m,8)}

/* ---------- 요약 ---------- */
function renderSummary(d,b){
  var bu=0,au=0,bq=0,aq=0;
  b.B.forEach(function(x){bu+=x.usd;bq+=x.q});b.A.forEach(function(x){au+=x.usd;aq+=x.q});
  $('dSBid').textContent=usd(bu);$('dSAsk').textContent=usd(au);
  $('dSBidQ').textContent=bp(bq)+' BP';$('dSAskQ').textContent=bp(aq)+' BP';
  var tot=bu+au,imb=tot>0?(bu-au)/tot*100:0;
  var im=$('dSImb');im.textContent=(imb>0?'+':'')+imb.toFixed(1)+'%';im.className=imb>0?'buy':(imb<0?'sell':'');
  var pd=Math.max(decs(d.bids),decs(d.asks));
  var spread=d.asks[0].p-d.bids[0].p;
  $('dSMid').textContent='$'+fmt(b.mid,pd);
  $('dSSpr').textContent='스프레드 '+fmt(spread,pd)+' ('+(spread/b.mid*100).toFixed(3)+'%)';
  // BP 2,500개 시장가 체결 시 평균가가 중간가에서 벌어지는 정도(호가를 위에서부터 소진)
  function walk(lv,qty){var r=qty,c=0,last=0;for(var i=0;i<lv.length&&r>0;i++){var t=Math.min(r,lv[i].q);c+=t*lv[i].p;r-=t;last=lv[i].p}return r>0?null:{avg:c/qty,last:last}}
  var fb=walk(d.asks,FILLQ),fs=walk(d.bids,FILLQ),fe=$('dSFill');fe.textContent='';
  var sb=h('span','buy',fb?'+'+((fb.avg-b.mid)/b.mid*100).toFixed(2)+'%':'물량 부족'),ss=h('span','sell',fs?'−'+((b.mid-fs.avg)/b.mid*100).toFixed(2)+'%':'물량 부족');
  fe.appendChild(h('span','mu','매수 '));fe.appendChild(sb);fe.appendChild(h('span','mu',' / 매도 '));fe.appendChild(ss);
  $('dSFillP').textContent='평균 '+(fb?'$'+fmt(fb.avg,pd):'-')+' / '+(fs?'$'+fmt(fs.avg,pd):'-');
  var bw=tot>0?bu/tot*100:50;
  $('dSegB').style.width=bw.toFixed(1)+'%';$('dSegA').style.width=(100-bw).toFixed(1)+'%';
  $('dSegB').textContent='매수 '+bw.toFixed(0)+'%';$('dSegA').textContent='매도 '+(100-bw).toFixed(0)+'%';
  var lo=(b.mid-d.bids[d.bids.length-1].p)/b.mid*100,hi=(d.asks[d.asks.length-1].p-b.mid)/b.mid*100;
  $('dSumrange').textContent='집계 범위: 중간가 ±'+st.range+'% · 호가 데이터 범위: −'+lo.toFixed(1)+'% ~ +'+hi.toFixed(1)+'% ('+d.bids.length+' / '+d.asks.length+'단계)'+((lo<st.range||hi<st.range)?' — 범위 일부는 데이터 밖(물량 0으로 표시)':'');
}

/* ---------- 막대 차트 ---------- */
function niceMax(v){if(v<=0)return 1;var e=Math.pow(10,Math.floor(Math.log10(v))),f=v/e;var n=f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10;return n*e}
function renderChart(d,b){
  var box=$('dChartbox'),svg=$('dSvg');
  var W=box.clientWidth||600,H=box.clientHeight||340;
  var ml=54,mr=8,mt=10,mb=26,pw=W-ml-mr,ph=H-mt-mb;
  svg.setAttribute('viewBox','0 0 '+W+' '+H);
  svg.textContent='';$('dTip').style.display='none';
  var max=0;b.B.concat(b.A).forEach(function(x){if(x.usd>max)max=x.usd});
  var top=niceMax(max*1.05);
  var y=function(v){return mt+ph-v/top*ph};
  // 가로 눈금
  for(var i=0;i<=4;i++){
    var v=top*i/4,yy=y(v);
    svg.appendChild(el('line',{x1:ml,x2:W-mr,y1:yy,y2:yy,stroke:'#2a3342','stroke-dasharray':'2 4','stroke-width':1}));
    svg.appendChild(el('text',{x:ml-6,y:yy+4,'text-anchor':'end',fill:'#8793a6','font-size':11},usd(v)));
  }
  var n=BINS*2,bwid=pw/n;
  var cells=[];   // 툴팁용
  var pd=Math.max(decs(d.bids),decs(d.asks));
  // 매수: 왼쪽, 중간가에서 멀수록 왼쪽 (i=0 이 중간가 쪽)
  b.B.forEach(function(x,i){
    var idx=BINS-1-i,x0=ml+idx*bwid;
    var lo=i*b.w,hi=(i+1)*b.w;
    cells.push({x0:x0,x1:x0+bwid,side:'buy',x:x,lo:lo,hi:hi,p1:b.mid*(1-hi/100),p2:b.mid*(1-lo/100)});
    if(x.usd>0){var hh=ph-(y(x.usd)-mt);svg.appendChild(el('rect',{x:x0+1,y:y(x.usd),width:Math.max(1,bwid-2),height:hh,fill:'#2fbf71',opacity:.9}))}
  });
  b.A.forEach(function(x,i){
    var idx=BINS+i,x0=ml+idx*bwid;
    var lo=i*b.w,hi=(i+1)*b.w;
    cells.push({x0:x0,x1:x0+bwid,side:'sell',x:x,lo:lo,hi:hi,p1:b.mid*(1+lo/100),p2:b.mid*(1+hi/100)});
    if(x.usd>0){var hh=ph-(y(x.usd)-mt);svg.appendChild(el('rect',{x:x0+1,y:y(x.usd),width:Math.max(1,bwid-2),height:hh,fill:'#e5484d',opacity:.9}))}
  });
  // 중간가 점선
  var mx=ml+pw/2;
  svg.appendChild(el('line',{x1:mx,x2:mx,y1:mt,y2:mt+ph,stroke:'#cfd6e4','stroke-dasharray':'4 3','stroke-width':1}));
  svg.appendChild(el('text',{x:mx,y:mt+10,'text-anchor':'middle',fill:'#fff','font-size':11,'font-weight':700},'중간가 $'+fmt(b.mid,pd)));
  // X축 라벨 (5개: -R, -R/2, 0, +R/2, +R)
  var R=st.range;
  [-1,-.5,0,.5,1].forEach(function(f){
    var xx=ml+pw/2+f*pw/2;
    var lab=st.xmode==='pct'?((f>0?'+':'')+(f*R).toFixed(R<10?1:0)+'%'):('$'+fmt(b.mid*(1+f*R/100),pd));
    var anc=f<=-1?'start':f>=1?'end':'middle';
    svg.appendChild(el('text',{x:xx,y:H-8,'text-anchor':anc,fill:'#8793a6','font-size':11},lab));
  });
  // 크로스헤어 + 툴팁
  var cross=el('line',{y1:mt,y2:mt+ph,stroke:'#8793a6','stroke-width':1,visibility:'hidden'});
  svg.appendChild(cross);
  var tip=$('dTip');
  function show(ev){
    var r=box.getBoundingClientRect();
    var cx=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left;
    var c=null;
    for(var i=0;i<cells.length;i++){if(cx>=cells[i].x0&&cx<cells[i].x1){c=cells[i];break}}
    if(!c){hide();return}
    var xm=(c.x0+c.x1)/2;
    cross.setAttribute('x1',xm);cross.setAttribute('x2',xm);cross.setAttribute('visibility','visible');
    tip.textContent='';
    var t1=h('div','',(c.side==='buy'?'매수 ':'매도 ')+'$'+fmt(c.p1,pd)+' ~ $'+fmt(c.p2,pd));
    t1.style.fontWeight='700';t1.style.color=c.side==='buy'?'#2fbf71':'#e5484d';
    tip.appendChild(t1);
    tip.appendChild(h('div','mu',(c.side==='buy'?'−':'+')+c.lo.toFixed(2)+'% ~ '+(c.side==='buy'?'−':'+')+c.hi.toFixed(2)+'%'));
    tip.appendChild(h('div','','대기 금액 '+usd(c.x.usd)+' ($'+fmt(c.x.usd,0)+')'));
    tip.appendChild(h('div','','수량 '+bp(c.x.q)+' BP · '+c.x.n+'건 호가'));
    tip.style.display='block';
    var tw=tip.offsetWidth,left=xm+12;if(left+tw>W)left=xm-tw-12;if(left<0)left=0;
    tip.style.left=left+'px';tip.style.top='10px';
  }
  function hide(){cross.setAttribute('visibility','hidden');tip.style.display='none'}
  box.onmousemove=show;box.onmouseleave=hide;
  box.ontouchstart=show;box.ontouchmove=show;box.ontouchend=function(){setTimeout(hide,1500)};
}

/* ---------- 호가표: 5% 구간별 합계 (중간가 기준 ±50%) ---------- */
function renderBook(d,b){
  var W=5,N=10,mid=b.mid,pd=Math.max(decs(d.bids),decs(d.asks));
  var A=[],B=[];
  for(var i=0;i<N;i++){A.push({q:0,u:0,n:0});B.push({q:0,u:0,n:0})}
  d.asks.forEach(function(l){var i=Math.floor((l.p-mid)/mid*100/W);if(i<0)i=0;if(i<N){A[i].q+=l.q;A[i].u+=l.p*l.q;A[i].n++}});
  d.bids.forEach(function(l){var i=Math.floor((mid-l.p)/mid*100/W);if(i<0)i=0;if(i<N){B[i].q+=l.q;B[i].u+=l.p*l.q;B[i].n++}});
  var ca=0,cb=0;
  A.forEach(function(x){ca+=x.q;x.c=ca});B.forEach(function(x){cb+=x.q;x.c=cb});
  var mx=Math.max(ca,cb)||1;
  var tb=$('dBk');tb.textContent='';
  function row(cls,x,sign,i){
    var tr=h('tr',cls);tr.style.setProperty('--w',(x.c/mx*100).toFixed(1)+'%');
    var lo=i*W,hi=(i+1)*W;
    var p1=sign>0?mid*(1+lo/100):mid*(1-hi/100),p2=sign>0?mid*(1+hi/100):mid*(1-lo/100);
    tr.appendChild(h('td','',(sign>0?'+':'−')+lo+'~'+hi+'%  ($'+fmt(p1,2)+'~'+fmt(p2,2)+')'));
    var ec=h('td','','$'+fmt(sign>0?p2:p1,2));ec.style.textAlign='center';tr.appendChild(ec);
    tr.appendChild(h('td','',bp(x.q)));tr.appendChild(h('td','',usd(x.u)));tr.appendChild(h('td','',bp(x.c)));
    tb.appendChild(tr);
  }
  for(var i=N-1;i>=0;i--)row('a',A[i],1,i);
  var spread=d.asks[0].p-d.bids[0].p;
  var tr=h('tr','mid'),td=h('td');td.colSpan=5;
  td.appendChild(h('b','','중간가 $'+fmt(mid,pd)));
  td.appendChild(h('span','mu','   스프레드 '+fmt(spread,pd)+' ('+(spread/mid*100).toFixed(3)+'%)'));
  tr.appendChild(td);tb.appendChild(tr);
  for(var j=0;j<N;j++)row('b',B[j],-1,j);
  $('dMeta').textContent='5% 구간 합계(중간가 기준 ±50%) · 매도 '+bp(ca)+' BP / 매수 '+bp(cb)+' BP · 누적은 중간가에서 멀어지는 방향 · 막대 = 누적 비율';
}

function render(){
  var d=st.data;if(!d)return;
  var b=bin(d);
  renderSummary(d,b);renderChart(d,b);renderBook(d,b);
}

/* ---------- 높이 드래그 조절 (마우스·터치) ---------- */
function ld(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}}
function sv(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function grip(handle,box,key,min,max,onChange){
  var saved=ld(key);if(typeof saved==='number'&&saved>=min&&saved<=max){box.style.height=saved+'px';box.style.maxHeight=saved+'px';onChange()}
  var sy=0,sh=0,on=false;
  handle.addEventListener('pointerdown',function(e){on=true;sy=e.clientY;sh=box.getBoundingClientRect().height;try{handle.setPointerCapture(e.pointerId)}catch(x){}e.preventDefault()});
  handle.addEventListener('pointermove',function(e){
    if(!on)return;
    var mxh=box.id==='dTblbox'?Math.max(min,box.scrollHeight):max;var hh=Math.max(min,Math.min(mxh,sh+e.clientY-sy));
    box.style.height=hh+'px';box.style.maxHeight=hh+'px';onChange();
  });
  function end(){if(!on)return;on=false;sv(key,Math.round(box.getBoundingClientRect().height))}
  handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
}
grip($('dRhC'),$('dChartbox'),'bpusd-h-chart',140,900,function(){render()});
grip($('dRhT'),$('dTblbox'),'bpusd-h-tbl',100,2000,function(){});
window.addEventListener('resize',function(){render()});
load();
setInterval(function(){if(!document.hidden)load()},5000);
document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
})();
