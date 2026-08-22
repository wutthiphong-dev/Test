/* ============================================================
   ADDITIVE LAYER 2 — waste / discount / weight-loss pages and a
   combined loss summary. One generic page factory is instantiated
   three times so the three category pages cannot drift apart.
   Wrapped in an IIFE; every id is prefixed with its category key.
   ============================================================ */
(function(){
"use strict";
const LD = __LDATA__;
const ZN = LD.zones, LB = LD.b, DAYS = LD.days;
/* The three loss sheets hold six months of accumulation while the sales columns are
   per day. Both are put on the same annual basis before anything is displayed, so
   every figure on these four pages is a yearly figure. The sales and weight pages
   are untouched and stay daily. */
const LOSS_TO_YEAR = 2;      /* six months -> one year */
const SALES_TO_YEAR = 365;   /* per day    -> one year */
const ANNUAL_NOTE = 'ตัวเลขความสูญเสียแสดงเป็นรายปี (คำนวณจากยอดสะสม 6 เดือน × 2) ' +
                    'เทียบกับยอดขายรายปี (ยอดขายรายวัน × 365)';
/* row: 0 rank · 1 name · 2 zoneIdx · 3 dailyC · 4 dailyP · 5 totalC · 6 totalP
        7 wasteC · 8 wasteP · 9 detailC · 10 detailP · 11 yellowC · 12 yellowP
        13 wlossC · 14 wlossP · 15 flags (1=waste 2=discount 4=wloss) */
const TEAL='#1C7293', PORKC='#C97B30', NAVY='#0E2A47', RED='#C0392B', LINE='#D7E6EF';

const q1 = s => document.querySelector(s);
const n0 = v => Math.round(v).toLocaleString('en-US');
const n1 = v => v.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
const n2 = v => v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const nM = v => v >= 1e6 ? n2(v/1e6)+' ล้าน' : n0(v);
const ev = s => String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const coll = new Intl.Collator('th').compare;
const ready = () => typeof window.Chart !== 'undefined';
const fmtK = v => v>=1e6 ? (v/1e6).toFixed(v%1e6?1:0)+'M' : v>=1000 ? Math.round(v/1000)+'K' : String(Math.round(v));

function stats(v){
  const a=v.slice().sort((x,y)=>x-y), n=a.length;
  if(!n) return {n:0,sum:0,mean:0,median:0,min:0,max:0,q1:0,q3:0,iqr:0,sd:0};
  const q=p=>{const k=(n-1)*p,f=Math.floor(k),c=Math.ceil(k);return f===c?a[f]:a[f]*(c-k)+a[c]*(k-f);};
  const sum=a.reduce((s,x)=>s+x,0), mean=sum/n;
  /* sample SD (ddof=1) — matches the reference figures for these sheets */
  const sd=n>1?Math.sqrt(a.reduce((s,x)=>s+(x-mean)*(x-mean),0)/(n-1)):0;
  const Q1=q(.25),Q3=q(.75);
  return {n,sum,mean,median:q(.5),min:a[0],max:a[n-1],q1:Q1,q3:Q3,iqr:Q3-Q1,sd};
}
function niceStep(max,want){
  if(max<=0) return 1;
  const raw=max/want, mag=Math.pow(10,Math.floor(Math.log10(raw)));
  return [1,2,2.5,5,10].find(m=>mag*m>=raw)*mag;
}
const GRID={color:'#EDF4F8',drawTicks:false};
const TICKF={color:'#7C8FA0',font:{size:11}};
const TT={backgroundColor:NAVY,padding:10,cornerRadius:7,titleFont:{size:12.5,weight:'600'},
          bodyFont:{size:12},bodySpacing:4};
const base=x=>Object.assign({responsive:true,maintainAspectRatio:false,animation:{duration:200},
  plugins:{legend:{display:false},tooltip:TT}},x||{});

const CHARTS={};
function slot(id){ if(CHARTS[id]){CHARTS[id].destroy();delete CHARTS[id];} return q1(id); }
function noChartInto(ids){
  ids.forEach(id=>{
    const cv=q1(id); if(!cv) return;
    const host=cv.parentElement;
    if(host.querySelector('.w-nochart')) return;
    cv.style.display='none';
    const d=document.createElement('div');
    d.className='w-nochart';
    d.innerHTML='ไม่สามารถโหลดไลบรารีกราฟ (Chart.js) จาก CDN ได้<br>'+
      'กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วเปิดไฟล์ใหม่ — ตัวเลขสถิติและตารางด้านล่างยังใช้งานได้ตามปกติ';
    host.appendChild(d);
  });
}
function pagerInto(host,total,page,per,onPage,onPer){
  const pages=Math.max(1,Math.ceil(total/per)); page=Math.min(page,pages);
  const from=total?(page-1)*per+1:0,to=Math.min(total,page*per);
  let b='';
  const push=(l,p,cur,dis)=>b+='<button type="button" data-p="'+p+'"'+(cur?' class="cur"':'')+(dis?' disabled':'')+'>'+l+'</button>';
  push('‹',page-1,false,page===1);
  const win=[]; for(let p=1;p<=pages;p++) if(p===1||p===pages||Math.abs(p-page)<=1) win.push(p);
  let last=0; win.forEach(p=>{ if(p-last>1) b+='<span style="color:var(--ink-3)">…</span>'; push(p,p,p===page,false); last=p; });
  push('›',page+1,false,page===pages);
  host.innerHTML='<span class="num">แสดง '+n0(from)+'–'+n0(to)+' จาก '+n0(total)+' สาขา</span>'+
    '<span class="grow"></span>'+b+
    '<label style="display:flex;align-items:center;gap:5px">ต่อหน้า<select>'+
    [25,50,100,250].map(v=>'<option value="'+v+'"'+(v===per?' selected':'')+'>'+v+'</option>').join('')+
    '<option value="99999"'+(per>250?' selected':'')+'>ทั้งหมด</option></select></label>';
  host.querySelectorAll('button[data-p]').forEach(x=>x.addEventListener('click',()=>onPage(Math.max(1,Math.min(pages,+x.dataset.p)))));
  host.querySelector('select').addEventListener('change',e=>onPer(+e.target.value));
  return page;
}

/* ================= category definitions ================= */
const CATS=[
 {key:'waste', view:'waste', host:'#page-waste', bit:1, ci:7, pi:8, sheet:'ของเสีย',
  full:'ของเสีย (Waste)', metric:'มูลค่าของเสีย', color:'#6E7C89',
  sub:'มูลค่าสินค้าเนื้อสดที่เสียหายจนขายไม่ได้ — ตัวชี้วัดคุณภาพการบริหารสต๊อกและอุณหภูมิหน้าร้าน'},
 {key:'discount', view:'discount', host:'#page-discount', bit:2, ci:9, pi:10, sheet:'ลดราคา',
  full:'ลดราคา (ป้ายเหลือง)', metric:'มูลค่าสินค้าติดป้ายเหลือง', color:'#D48806',
  altci:11, altpi:12, altName:'ส่วนลดที่ให้จริง',
  sub:'มูลค่าสินค้าที่ต้องติดป้ายเหลืองเพื่อระบายก่อนหมดอายุ — จัดอันดับด้วย DetailTotal ตามที่กำหนด'},
 {key:'wloss', view:'wloss', host:'#page-wloss', bit:4, ci:13, pi:14, sheet:'น้ำหนักหาย',
  full:'น้ำหนักหาย (Weight Loss)', metric:'มูลค่าน้ำหนักหาย', color:'#C0392B',
  sub:'มูลค่าน้ำหนักสินค้าที่หายไประหว่างทาง — ตัวชี้วัดหลักของโครงการ เพราะเชื่อมโดยตรงกับการควบคุมอุณหภูมิใน cold chain'},
];

/* ================= generic loss page ================= */
function buildPage(c){
  const k=c.key, id=s=>'#'+k+s;
  const S={c:true,p:true,top:'baht',zones:new Set(ZN.map((_,i)=>i)),qs:'',
           sort:{k:5,dir:-1},page:1,per:50};
  const mode=()=>S.c&&S.p?'total':S.c?'chicken':'pork';
  const MSHORT={total:'รวม',chicken:'ไก่',pork:'หมู'};
  const MLABEL={total:'รวม (ไก่ + หมู)',chicken:'ไก่ (Chicken)',pork:'หมู (Pork)'};
  const cVal=r=>r[c.ci]*LOSS_TO_YEAR, pVal=r=>r[c.pi]*LOSS_TO_YEAR;
  const val=r=>{const m=mode();return m==='total'?cVal(r)+pVal(r):m==='chicken'?cVal(r):pVal(r);};
  const alt=r=>{if(!c.altci)return 0;const m=mode();
    return (m==='total'?r[c.altci]+r[c.altpi]:m==='chicken'?r[c.altci]:r[c.altpi])*LOSS_TO_YEAR;};
  const salesYr=r=>{const m=mode();return (m==='total'?r[3]+r[4]:m==='chicken'?r[3]:r[4])*SALES_TO_YEAR;};
  const has=r=>(r[15]&c.bit)!==0;
  const pctOf=r=>{const s=salesYr(r);return s>0?val(r)/s*100:0;};
  const withData=()=>LB.filter(has);

  q1(c.host).innerHTML=`
<header class="topbar"><div class="wrap">
  <h1>${c.full} — มูลค่าความสูญเสียรายสาขา</h1>
  <div class="sub">${c.sub}</div>
  <div class="annual-note">${ANNUAL_NOTE}</div>
  <div class="src" id="${k}Src"></div>
</div></header>
<div class="page">
  <div class="card w-modebar">
    <span class="mlabel">ประเภทสินค้า</span>
    <div class="w-modes">
      <label class="w-chk c on" id="${k}ChkCL"><input type="checkbox" id="${k}ChkC" checked><span class="dot"></span>ไก่ (Chicken)</label>
      <label class="w-chk p on" id="${k}ChkPL"><input type="checkbox" id="${k}ChkP" checked><span class="dot"></span>หมู (Pork)</label>
    </div>
    <div class="w-modenow">กำลังแสดง <span class="l-badge" style="--cat:${c.color}"><span class="dot"></span><span id="${k}ModeName"></span></span>
      <span style="font-size:12.5px;color:var(--ink-2)">· ทุกกราฟ ตาราง และค่าสถิติในหน้านี้คำนวณจากโหมดนี้</span></div>
  </div>
  <section class="kpis w-kpis l-kpis" id="${k}Kpis"></section>
  <div class="w-charts">
    <figure class="card" style="margin:0">
      <div class="card-hd"><h2>การกระจาย${c.metric}</h2><div class="hint" id="${k}HistHint"></div></div>
      <div class="w-cbody"><canvas id="${k}ChHist" height="250"></canvas></div>
    </figure>
    <figure class="card" style="margin:0">
      <div class="card-hd"><h2>${c.metric}แยกตามเขต</h2><div class="hint" id="${k}ZoneHint"></div></div>
      <div class="w-cbody"><canvas id="${k}ChZone" height="250"></canvas></div>
    </figure>
  </div>
  <div class="w-charts eq">
    <figure class="card" style="margin:0">
      <div class="card-hd"><h2>ความสัมพันธ์ ยอดขายรายปี ↔ ${c.metric}</h2>
        <div class="hint">แต่ละจุด = 1 สาขา · เส้นคือแนวโน้มเฉลี่ย · <span style="color:var(--red);font-weight:600">จุดสีแดง</span> = สูญเสียมากผิดปกติเมื่อเทียบกับขนาดร้าน</div></div>
      <div class="w-corr" id="${k}Corr"></div>
      <div class="w-cbody"><canvas id="${k}ChScatter" height="270"></canvas></div>
      <div class="w-outliers" id="${k}Out"></div>
    </figure>
    <figure class="card" style="margin:0">
      <div class="card-hd" style="display:flex;align-items:flex-start;gap:12px">
        <div style="flex:1"><h2 id="${k}TopTitle"></h2><div class="hint" id="${k}TopHint"></div></div>
        <div class="w-seg" role="group" aria-label="เลือกหน่วยจัดอันดับ">
          <button type="button" id="${k}SegBaht" aria-pressed="true">มูลค่า (บาท)</button>
          <button type="button" id="${k}SegPct" aria-pressed="false">% เทียบยอดขาย</button>
        </div>
      </div>
      <div class="w-cbody"><canvas id="${k}ChTop" height="450"></canvas></div>
    </figure>
  </div>
  <div class="card filters" style="margin-bottom:16px">
    <div class="fgroup"><span class="flabel">เขต</span>
      <details class="dd" id="${k}Dd"><summary><span id="${k}ZSum">ทุกเขต</span></summary>
        <div class="dd-panel">
          <div class="dd-act"><button type="button" data-all="1">เลือกทั้งหมด</button><button type="button" data-all="0">ล้าง</button></div>
          <div id="${k}ZList"></div>
        </div></details></div>
    <div class="fgroup"><label for="${k}Q">ค้นหาชื่อสาขา</label>
      <div class="search-wrap">
        <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><circle cx="5.4" cy="5.4" r="4.1" stroke="#7C8FA0" stroke-width="1.5"/><path d="M8.6 8.6l3.1 3.1" stroke="#7C8FA0" stroke-width="1.5" stroke-linecap="round"/></svg>
        <input class="ctl" id="${k}Q" type="search" placeholder="เช่น มวกเหล็ก" autocomplete="off">
        <button class="btn-clear" id="${k}QC" type="button" hidden aria-label="ล้างคำค้นหา">×</button>
      </div></div>
    <div class="fgroup"><span class="flabel">&nbsp;</span><button class="btn-reset" id="${k}Reset" type="button">ล้างตัวกรอง</button></div>
    <div class="fcount">พบ <b class="num" id="${k}Found">0</b> สาขา <span id="${k}Of"></span></div>
  </div>
  <div class="card">
    <div class="card-hd"><h2>${c.metric}รายสาขา</h2><div class="hint" id="${k}TblHint"></div></div>
    <div class="tbl-scroll"><table id="${k}Tbl"><thead><tr id="${k}Head"></tr></thead><tbody id="${k}Body"></tbody></table></div>
    <div id="${k}Empty" class="empty" hidden>ไม่พบสาขาที่ตรงกับตัวกรอง</div>
    <div class="pager" id="${k}Pager"></div>
  </div>
</div>`;

  function bindChk(cb,lab,key){
    cb.addEventListener('change',()=>{
      if(!cb.checked && !(key==='c'?S.p:S.c)){cb.checked=true;return;}
      S[key]=cb.checked; lab.classList.toggle('on',cb.checked); S.page=1; redraw();
    });
  }
  bindChk(q1(id('ChkC')),q1(id('ChkCL')),'c');
  bindChk(q1(id('ChkP')),q1(id('ChkPL')),'p');

  function pickName(rows,vals,which){
    if(!rows.length) return '';
    let i=0; vals.forEach((v,j)=>{ if(which==='min'?v<vals[i]:v>vals[i]) i=j; });
    return rows[i][1];
  }
  function drawKpis(){
    const m=mode(), rows=withData(), vals=rows.map(val), s=stats(vals);
    const cS=rows.reduce((t,r)=>t+cVal(r),0), pS=rows.reduce((t,r)=>t+pVal(r),0);
    const modeSum=m==='total'?cS+pS:m==='chicken'?cS:pS;
    const cPct=modeSum?(m==='pork'?0:m==='chicken'?100:cS/modeSum*100):0;
    const chainSales=rows.reduce((t,r)=>t+salesYr(r),0);
    const pctChain=chainSales?modeSum/chainSales*100:0;
    const ps=stats(rows.map(pctOf));
    const split=m==='total'
      ? '<div class="w-split"><span class="seg c" style="width:'+cPct.toFixed(1)+'%"></span>'+
        '<span class="seg p" style="width:'+(100-cPct).toFixed(1)+'%"></span></div>'+
        '<div class="foot num">ไก่ '+n1(cPct)+'% · หมู '+n1(100-cPct)+'%</div>'
      : '<div class="foot num">โหมด'+MSHORT[m]+' — 100% ของมูลค่าที่แสดง</div>';
    const card=(l,v,u,ft,cls,accent)=>
      '<div class="kpi '+(cls||'')+'"'+(accent?' style="--cat:'+c.color+'"':'')+'><div class="label">'+l+'</div>'+
      '<div class="value num'+(String(v).length>8?' sm':'')+'">'+v+(u?'<span class="unit">'+u+'</span>':'')+'</div>'+(ft||'')+'</div>';
    const cards=[
      card('สาขาที่มีข้อมูล',n0(s.n),'สาขา','<div class="foot num">จาก '+n0(LB.length)+' สาขาทั้งเครือ · ไม่มีรายการ '+n0(LB.length-s.n)+' สาขา</div>','is-navy'),
      card('มูลค่ารวมทั้งเครือ',nM(s.sum),'บาท',split,'cat',true),
      card('% เทียบยอดขายทั้งเครือ',n2(pctChain),'%','<div class="foot num">ยอดขายรายปี '+nM(chainSales)+' บาท</div>','cat',true),
      card('ค่าเฉลี่ย (mean)',n0(s.mean),'บาท','<div class="foot num">ต่อสาขา</div>'),
      card('ค่ากลาง (median)',n0(s.median),'บาท','<div class="foot num">ต่อสาขา</div>'),
      card('ส่วนเบี่ยงเบนมาตรฐาน',n0(s.sd),'บาท','<div class="foot num">CV '+n1(s.mean?s.sd/s.mean*100:0)+'% ของค่าเฉลี่ย</div>'),
      card('ค่าต่ำสุด',n0(s.min),'บาท','<div class="foot num">'+ev(pickName(rows,vals,'min'))+'</div>'),
      card('ค่าสูงสุด',n0(s.max),'บาท','<div class="foot num">'+ev(pickName(rows,vals,'max'))+'</div>','cat',true),
      card('ควอไทล์ 1 (25%)',n0(s.q1),'บาท','<div class="foot num">25% ของสาขาต่ำกว่านี้</div>'),
      card('ควอไทล์ 3 (75%)',n0(s.q3),'บาท','<div class="foot num">25% ของสาขาสูงกว่านี้</div>'),
      card('IQR (Q3 − Q1)',n0(s.iqr),'บาท','<div class="foot num">ช่วงกลาง 50% ของสาขา</div>'),
      card('% เทียบยอดขาย (ค่ากลาง)',n2(ps.median),'%','<div class="foot num">ต่ำสุด '+n2(ps.min)+'% · สูงสุด '+n2(ps.max)+'%</div>','cat',true),
    ];
    if(c.altci){
      const aS=rows.reduce((t,r)=>t+alt(r),0);
      cards.push(card(c.altName+' — เงินที่เสียไปจริงจากการลดราคา',nM(aS),'บาท',
        '<div class="foot num">'+n1(modeSum?aS/modeSum*100:0)+'% ของมูลค่าสินค้าที่ติดป้ายเหลือง · '+
        n2(chainSales?aS/chainSales*100:0)+'% ของยอดขายรายปี</div>','is-navy wide'));
    }
    q1(id('Kpis')).innerHTML=cards.join('');
    q1(id('ModeName')).textContent=MLABEL[m];
    q1(id('Src')).textContent='ข้อมูล: ยอดขาย_น้ำหนัก_รายวัน.xlsx (ชีต '+c.sheet+
      ') · มูลค่ารายปี = ยอดสะสม '+DAYS+' วัน × 2 · % เทียบยอดขายรายปีของแต่ละสาขา';
  }

  function drawHist(){
    const vals=withData().map(val); if(!vals.length) return;
    const s=stats(vals);
    /* These distributions are heavily right-skewed, so sizing bins off the maximum
       would dump most branches into the first bar. Size them off the 95th
       percentile instead and collect the long tail in a final "X ขึ้นไป" bin. */
    const sorted=vals.slice().sort((a,b)=>a-b);
    const p95=sorted[Math.min(sorted.length-1,Math.floor(sorted.length*0.95))];
    const step=niceStep(p95||s.max,10);
    const full=Math.max(1,Math.ceil(s.max/step));
    const nb=Math.min(20,full), tail=full>nb;
    const cnt=new Array(nb).fill(0);
    vals.forEach(v=>cnt[Math.min(nb-1,Math.max(0,Math.ceil(v/step)-1))]++);
    const lab=cnt.map((_,i)=>(tail&&i===nb-1)?n0((nb-1)*step)+' ขึ้นไป'
      :(i===0?'0':n0(i*step))+'–'+n0((i+1)*step));
    const shrt=cnt.map((_,i)=>(tail&&i===nb-1)?fmtK((nb-1)*step)+'+'
      :fmtK(i*step)+'–'+fmtK((i+1)*step));
    q1(id('HistHint')).textContent='จำนวนสาขาในแต่ละช่วงมูลค่า (ทุก '+n0(step)+' บาท'+
      (tail?' · แท่งสุดท้ายรวมสาขาที่สูงกว่านั้นทั้งหมด':'')+') ตามโหมดสินค้าที่เลือก';
    CHARTS[id('ChHist')]=new Chart(slot(id('ChHist')),{
      type:'bar',
      data:{labels:shrt,datasets:[{data:cnt,backgroundColor:c.color,
        borderRadius:{topLeft:4,topRight:4},borderSkipped:'bottom',maxBarThickness:24}]},
      options:base({
        scales:{x:{grid:{display:false},border:{color:LINE},
                   ticks:Object.assign({maxRotation:52,minRotation:52,autoSkip:false},TICKF)},
                y:{beginAtZero:true,grid:GRID,border:{display:false},
                   ticks:Object.assign({precision:0},TICKF),
                   title:{display:true,text:'จำนวนสาขา',color:'#4A5F73',font:{size:11.5}}}},
        plugins:{legend:{display:false},tooltip:Object.assign({},TT,{callbacks:{
          title:it=>lab[it[0].dataIndex]+' บาท',
          label:it=>n0(it.parsed.y)+' สาขา ('+n1(it.parsed.y/vals.length*100)+'%)'}})}})
    });
  }

  function drawZone(){
    const m=mode();
    const cz=ZN.map((_,i)=>LB.filter(r=>r[2]===i&&has(r)).reduce((t,r)=>t+cVal(r),0));
    const pz=ZN.map((_,i)=>LB.filter(r=>r[2]===i&&has(r)).reduce((t,r)=>t+pVal(r),0));
    const nz=ZN.map((_,i)=>LB.filter(r=>r[2]===i&&has(r)).length);
    const ds=m==='total'
      ?[{label:'ไก่',data:cz,backgroundColor:TEAL,maxBarThickness:26,borderRadius:2},
        {label:'หมู',data:pz,backgroundColor:PORKC,maxBarThickness:26,
         borderRadius:{topLeft:4,topRight:4},borderSkipped:'bottom'}]
      :[{label:MSHORT[m],data:m==='chicken'?cz:pz,backgroundColor:c.color,maxBarThickness:26,
         borderRadius:{topLeft:4,topRight:4},borderSkipped:'bottom'}];
    q1(id('ZoneHint')).textContent=m==='total'
      ?'แท่งซ้อนแสดงสัดส่วนไก่และหมูในแต่ละเขต (บาท)'
      :c.metric+'ของแต่ละเขต โหมด'+MSHORT[m]+' (บาท)';
    CHARTS[id('ChZone')]=new Chart(slot(id('ChZone')),{
      type:'bar',data:{labels:ZN,datasets:ds},
      options:base({
        scales:{x:{stacked:true,grid:{display:false},border:{color:LINE},ticks:TICKF},
                y:{stacked:true,beginAtZero:true,grid:GRID,border:{display:false},
                   ticks:Object.assign({callback:v=>fmtK(v)},TICKF)}},
        plugins:{legend:m==='total'?{display:true,position:'top',align:'start',
            labels:{boxWidth:11,boxHeight:11,usePointStyle:true,pointStyle:'rectRounded',color:'#4A5F73',font:{size:12}}}
          :{display:false},
          tooltip:Object.assign({},TT,{callbacks:{
            label:it=>it.dataset.label+': '+n0(it.parsed.y)+' บาท',
            afterBody:it=>{const i=it[0].dataIndex;
              const t=m==='total'?cz[i]+pz[i]:m==='chicken'?cz[i]:pz[i];
              return ['รวม '+n0(t)+' บาท',nz[i]+' สาขา · เฉลี่ย '+n0(nz[i]?t/nz[i]:0)+' บาท/สาขา'];}}})}})
    });
  }

  function drawScatter(){
    const rows=withData().filter(r=>salesYr(r)>0);
    if(rows.length<3) return;
    const pts=rows.map(r=>({x:salesYr(r),y:val(r),r}));
    const n=pts.length;
    const mx=pts.reduce((s,p)=>s+p.x,0)/n, my=pts.reduce((s,p)=>s+p.y,0)/n;
    let sxy=0,sxx=0,syy=0;
    pts.forEach(p=>{const dx=p.x-mx,dy=p.y-my;sxy+=dx*dy;sxx+=dx*dx;syy+=dy*dy;});
    const rr=sxy/Math.sqrt(sxx*syy), slope=sxy/sxx, icpt=my-slope*mx;
    const res=pts.map(p=>p.y-(slope*p.x+icpt));
    const rsd=Math.sqrt(res.reduce((s,v)=>s+v*v,0)/n);
    const LIM=2.5;
    pts.forEach((p,i)=>{p.res=res[i];p.out=Math.abs(res[i])>LIM*rsd;});
    const norm=pts.filter(p=>!p.out), outs=pts.filter(p=>p.out);
    const xs=pts.map(p=>p.x), xmin=Math.min(...xs), xmax=Math.max(...xs);
    const mk=p=>({x:p.x,y:p.y,nm:p.r[1],z:ZN[p.r[2]],res:p.res,pc:pctOf(p.r)});
    CHARTS[id('ChScatter')]=new Chart(slot(id('ChScatter')),{
      data:{datasets:[
        {type:'line',label:'แนวโน้ม',data:[{x:xmin,y:slope*xmin+icpt},{x:xmax,y:slope*xmax+icpt}],
         borderColor:NAVY,borderWidth:2,pointRadius:0,fill:false,order:0},
        {type:'scatter',label:'สาขาทั่วไป',data:norm.map(mk),
         backgroundColor:'rgba(28,114,147,.45)',pointRadius:3,pointHoverRadius:6,order:1},
        {type:'scatter',label:'สูญเสียผิดปกติ',data:outs.map(mk),
         backgroundColor:RED,pointRadius:4.5,pointHoverRadius:7,borderColor:'#fff',borderWidth:1.5,order:2}]},
      options:base({
        scales:{x:{type:'linear',grid:GRID,border:{color:LINE},
                   ticks:Object.assign({callback:v=>fmtK(v)},TICKF),
                   title:{display:true,text:'ยอดขายรายปี (บาท)',color:'#4A5F73',font:{size:11.5}}},
                y:{beginAtZero:true,grid:GRID,border:{display:false},
                   ticks:Object.assign({callback:v=>fmtK(v)},TICKF),
                   title:{display:true,text:c.metric+' (บาท)',color:'#4A5F73',font:{size:11.5}}}},
        plugins:{legend:{display:true,position:'top',align:'start',
            labels:{boxWidth:11,boxHeight:11,usePointStyle:true,pointStyle:'circle',color:'#4A5F73',
                    font:{size:12},filter:it=>it.text!=='แนวโน้ม'}},
          tooltip:Object.assign({},TT,{callbacks:{
            title:it=>it[0].raw.nm||'',
            label:it=>{const d=it.raw; if(d.nm===undefined) return '';
              return [d.z,'ยอดขาย '+n0(d.x)+' บาท/ปี',c.metric+' '+n0(d.y)+' บาท/ปี',
                      '% เทียบยอดขาย '+n2(d.pc)+'%',
                      (d.res>=0?'สูงกว่า':'ต่ำกว่า')+'แนวโน้ม '+n0(Math.abs(d.res))+' บาท'];}}})}})
    });
    const st=Math.abs(rr)>=.9?'สูงมาก':Math.abs(rr)>=.7?'สูง':Math.abs(rr)>=.4?'ปานกลาง':'ต่ำ';
    q1(id('Corr')).innerHTML=
      '<div class="w-stat">สหสัมพันธ์ (r)<b class="num">'+n2(rr)+'</b></div>'+
      '<div class="w-stat">ระดับความสัมพันธ์<b>'+st+'</b></div>'+
      '<div class="w-stat">R²<b class="num">'+n2(rr*rr)+'</b></div>'+
      '<div class="w-stat">ต่อยอดขาย 1,000 บาท/ปี<b class="num">'+n0(slope*1000)+' บาท</b></div>'+
      '<div class="w-stat'+(outs.length?' hl':'')+'">สาขาที่สูญเสียผิดปกติ<b class="num">'+outs.length+' สาขา</b></div>';
    const hi=outs.filter(p=>p.res>0).sort((a,b)=>b.res-a.res).slice(0,6);
    const lo=outs.filter(p=>p.res<0).sort((a,b)=>a.res-b.res).slice(0,6);
    q1(id('Out')).innerHTML=
      (hi.length?'<div><b style="color:var(--red)">สูญเสียมากกว่าที่ขนาดร้านบ่งชี้</b> (ควรตรวจสอบก่อน): '+
        hi.map(p=>'<span class="oi">'+ev(p.r[1])+' +'+n0(p.res)+' บาท</span>').join('')+'</div>':'')+
      (lo.length?'<div style="margin-top:4px"><b>สูญเสียน้อยกว่าที่ขนาดร้านบ่งชี้</b> (ตัวอย่างที่ดี): '+
        lo.map(p=>'<span class="oi" style="background:var(--green-tint);color:#12603C">'+ev(p.r[1])+' −'+n0(Math.abs(p.res))+' บาท</span>').join('')+'</div>':'')+
      (!outs.length?'ไม่พบสาขาที่เบี่ยงจากแนวโน้มเกิน '+LIM+' เท่าของส่วนเบี่ยงเบนมาตรฐาน':'');
  }

  function drawTop(){
    const byPct=S.top==='pct';
    const rows=withData().filter(r=>!byPct||salesYr(r)>0);
    const f=byPct?pctOf:val;
    const pick=rows.slice().sort((a,b)=>f(b)-f(a)).slice(0,20);
    q1(id('TopTitle')).textContent='20 สาขาสูญเสียสูงสุด'+(byPct?' (% เทียบยอดขาย)':' (มูลค่าบาท)');
    q1(id('TopHint')).textContent=byPct
      ?'สัดส่วนต่อยอดขายรายปีของสาขานั้น — เทียบข้ามสาขาที่ขนาดต่างกันได้'
      :'มูลค่ารายปี — สาขาใหญ่มักติดอันดับโดยธรรมชาติ ลองสลับเป็น % เพื่อเทียบให้เป็นธรรม';
    CHARTS[id('ChTop')]=new Chart(slot(id('ChTop')),{
      type:'bar',
      data:{labels:pick.map(r=>r[1].replace(/^สาขา/,'')),
            datasets:[{data:pick.map(f),backgroundColor:c.color,
                       borderRadius:{topRight:4,bottomRight:4},borderSkipped:'left',maxBarThickness:16}]},
      options:base({indexAxis:'y',layout:{padding:{right:56}},
        scales:{x:{beginAtZero:true,grid:GRID,border:{color:LINE},
                   ticks:Object.assign({callback:v=>byPct?n1(v)+'%':fmtK(v)},TICKF)},
                y:{grid:{display:false},border:{display:false},ticks:Object.assign({font:{size:10.5}},TICKF)}},
        plugins:{legend:{display:false},tooltip:Object.assign({},TT,{callbacks:{
          title:it=>pick[it[0].dataIndex][1],
          label:it=>{const r=pick[it.dataIndex];
            return [ZN[r[2]],c.metric+' '+n0(val(r))+' บาท','% เทียบยอดขาย '+n2(pctOf(r))+'%',
                    'ยอดขาย '+n0(salesYr(r))+' บาท/ปี'];}}})}}),
      plugins:[{id:k+'tips',afterDatasetsDraw(ch){
        const cx=ch.ctx; cx.save();
        cx.font='600 10.5px '+Chart.defaults.font.family;
        cx.fillStyle='#4A5F73'; cx.textBaseline='middle';
        ch.getDatasetMeta(0).data.forEach((el,i)=>{
          if(!pick[i]) return;
          cx.fillText(byPct?n2(f(pick[i]))+'%':n0(f(pick[i])),el.x+7,el.y);
        });
        cx.restore();}}]
    });
  }
  q1(id('SegBaht')).addEventListener('click',()=>{S.top='baht';syncSeg();drawTop();});
  q1(id('SegPct')).addEventListener('click',()=>{S.top='pct';syncSeg();drawTop();});
  function syncSeg(){
    q1(id('SegBaht')).setAttribute('aria-pressed',S.top==='baht');
    q1(id('SegPct')).setAttribute('aria-pressed',S.top==='pct');
  }

  const zc=ZN.map((_,i)=>LB.filter(r=>r[2]===i).length);
  q1(id('ZList')).innerHTML=ZN.map((z,i)=>
    '<label class="chk"><input type="checkbox" data-z="'+i+'" checked>'+ev(z)+
    '<span class="cnt num">'+zc[i]+'</span></label>').join('');
  q1(id('ZList')).addEventListener('change',e=>{
    const i=+e.target.dataset.z;
    e.target.checked?S.zones.add(i):S.zones.delete(i);
    if(!S.zones.size){S.zones.add(i);e.target.checked=true;}
    S.page=1;syncZ();drawTable();
  });
  q1(id('Dd')).querySelectorAll('[data-all]').forEach(b=>b.addEventListener('click',()=>{
    S.zones.clear();
    if(b.dataset.all==='1') ZN.forEach((_,i)=>S.zones.add(i)); else S.zones.add(0);
    q1(id('ZList')).querySelectorAll('input').forEach(x=>x.checked=S.zones.has(+x.dataset.z));
    S.page=1;syncZ();drawTable();
  }));
  function syncZ(){
    const n=S.zones.size;
    q1(id('ZSum')).textContent=n===ZN.length?'ทุกเขต':n===1?ZN[[...S.zones][0]]:'เลือก '+n+' เขต';
  }
  document.addEventListener('click',e=>{const d=q1(id('Dd'));if(d&&d.open&&!d.contains(e.target))d.open=false;});
  q1(id('Q')).addEventListener('input',e=>{S.qs=e.target.value.trim();q1(id('QC')).hidden=!S.qs;S.page=1;drawTable();});
  q1(id('QC')).addEventListener('click',()=>{S.qs='';q1(id('Q')).value='';q1(id('QC')).hidden=true;S.page=1;drawTable();});
  q1(id('Reset')).addEventListener('click',()=>{
    S.zones.clear();ZN.forEach((_,i)=>S.zones.add(i));
    q1(id('ZList')).querySelectorAll('input').forEach(x=>x.checked=true);
    S.qs='';q1(id('Q')).value='';q1(id('QC')).hidden=true;
    S.sort={k:5,dir:-1};S.page=1;syncZ();drawTable();
  });

  const COLS=[
    {k:0,t:()=>'ลำดับ',n:true,w:'64px'},
    {k:1,t:()=>'สาขา',n:false},
    {k:2,t:()=>'เขต',n:false,w:'78px'},
    {k:3,t:()=>'ไก่ (บาท)',n:true},
    {k:4,t:()=>'หมู (บาท)',n:true},
    {k:5,t:()=>(mode()==='total'?'รวม':mode()==='chicken'?'ไก่':'หมู')+' (บาท)',n:true},
  ];
  if(c.altci) COLS.push({k:8,t:()=>c.altName+' (บาท)',n:true});
  COLS.push({k:6,t:()=>'ยอดขายรายปี (บาท)',n:true},{k:7,t:()=>'% เทียบยอดขาย',n:true,w:'128px'});
  const cell=(r,k)=>k===0?r[0]:k===1?r[1]:k===2?r[2]:k===3?cVal(r):k===4?pVal(r)
    :k===5?val(r):k===6?salesYr(r):k===7?pctOf(r):alt(r);
  function drawHead(){
    q1(id('Head')).innerHTML=COLS.map(x=>
      '<th class="'+(x.n?'n':'')+'"'+(x.w?' style="width:'+x.w+'"':'')+
      '><button type="button" data-k="'+x.k+'">'+x.t()+'<span class="arw">▲▼</span></button></th>').join('');
  }
  q1(id('Head')).addEventListener('click',e=>{
    const b=e.target.closest('button'); if(!b) return;
    const kk=+b.dataset.k;
    S.sort=S.sort.k===kk?{k:kk,dir:-S.sort.dir}:{k:kk,dir:(kk===1||kk===2)?1:-1};
    S.page=1;drawTable();
  });
  function drawTable(){
    drawHead();
    const qq=S.qs.toLowerCase();
    let rows=LB.filter(r=>S.zones.has(r[2])&&(!qq||r[1].toLowerCase().includes(qq)));
    const sk=S.sort.k, dir=S.sort.dir;
    rows.sort((a,b)=>{
      const r=(sk===1)?coll(a[1],b[1]):(sk===2)?(a[2]-b[2]||coll(a[1],b[1])):cell(a,sk)-cell(b,sk);
      return (r||a[0]-b[0])*dir;
    });
    q1(id('Found')).textContent=n0(rows.length);
    q1(id('Of')).textContent=rows.length===LB.length?'(ทั้งเครือ)':'จาก '+n0(LB.length)+' สาขา';
    q1(id('Head')).querySelectorAll('th').forEach(th=>{
      const kk=+th.querySelector('button').dataset.k;
      if(kk===sk){th.setAttribute('aria-sort',dir>0?'ascending':'descending');
                  th.querySelector('.arw').textContent=dir>0?'▲':'▼';}
      else{th.removeAttribute('aria-sort');th.querySelector('.arw').textContent='▲▼';}
    });
    q1(id('Empty')).hidden=rows.length>0;
    q1(id('Tbl')).hidden=rows.length===0;
    S.page=pagerInto(q1(id('Pager')),rows.length,S.page,S.per,
      p=>{S.page=p;drawTable();},v=>{S.per=v;S.page=1;drawTable();});
    const ps=stats(withData().map(pctOf));
    const fence=ps.q3+1.5*ps.iqr;
    q1(id('TblHint')).innerHTML='คลิกหัวตารางเพื่อเรียงลำดับ · <span style="color:var(--red);font-weight:600">แถวสีแดง</span> = % เทียบยอดขายสูงกว่า Q3 + 1.5 × IQR ('+n2(fence)+'%) · สาขาที่ไม่มีรายการแสดงเป็น “–”';
    q1(id('Body')).innerHTML=rows.slice((S.page-1)*S.per,S.page*S.per).map(r=>{
      const hv=has(r), pc=pctOf(r);
      const dash='<span class="nodata-tag">–</span>';
      const cells=[
        '<td class="n">'+r[0]+'</td>',
        '<td class="name">'+ev(r[1])+'</td>',
        '<td>'+ev(ZN[r[2]])+'</td>',
        '<td class="n">'+(hv?n0(cVal(r)):dash)+'</td>',
        '<td class="n">'+(hv?n0(pVal(r)):dash)+'</td>',
        '<td class="n">'+(hv?'<b>'+n0(val(r))+'</b>':dash)+'</td>'];
      if(c.altci) cells.push('<td class="n">'+(hv?n0(alt(r)):dash)+'</td>');
      cells.push('<td class="n">'+n0(salesYr(r))+'</td>',
                 '<td class="n">'+(hv?'<span class="pct">'+n2(pc)+'%</span>':dash)+'</td>');
      return '<tr class="'+(hv&&pc>fence?'warn':hv?'':'nodata')+'" data-l="'+ev(r[1])+'">'+cells.join('')+'</tr>';
    }).join('');
  }

  function redraw(){
    drawKpis(); drawTable();
    if(!ready()){ noChartInto([id('ChHist'),id('ChZone'),id('ChScatter'),id('ChTop')]); return; }
    drawHist(); drawZone(); drawScatter(); drawTop();
  }
  syncZ(); syncSeg(); drawKpis(); drawTable();
  return {redraw};
}

/* ================= combined loss summary ================= */
function buildSummary(){
  const SS={metric:'yellow',top:'baht',zones:new Set(ZN.map((_,i)=>i)),qs:'',
            sort:{k:6,dir:-1},page:1,per:50};
  const wasteOf=r=>(r[7]+r[8])*LOSS_TO_YEAR;
  const discOf =r=>(SS.metric==='yellow'?r[11]+r[12]:r[9]+r[10])*LOSS_TO_YEAR;
  const wlOf   =r=>(r[13]+r[14])*LOSS_TO_YEAR;
  const totOf  =r=>wasteOf(r)+discOf(r)+wlOf(r);
  const salesOf=r=>(r[3]+r[4])*SALES_TO_YEAR;
  const pctOf  =r=>salesOf(r)>0?totOf(r)/salesOf(r)*100:0;
  const CC={waste:'#6E7C89',disc:'#D48806',wloss:'#C0392B'};

  q1('#page-summary').innerHTML=`
<header class="topbar"><div class="wrap">
  <h1>ภาพรวมความสูญเสีย — ของเสีย · ลดราคา · น้ำหนักหาย</h1>
  <div class="sub">รวมความสูญเสียทั้ง 3 หมวดของสินค้าเนื้อสด เทียบกับยอดขายรายปีของแต่ละสาขา เพื่อจัดอันดับสาขาที่ควรเข้าไปแก้ปัญหาก่อน</div>
  <div class="annual-note">${ANNUAL_NOTE}</div>
  <div class="src" id="sumSrc"></div>
</div></header>
<div class="page">
  <div class="card w-modebar">
    <span class="mlabel">นับ “ลดราคา” ด้วยค่าใด</span>
    <div class="w-seg" role="group" aria-label="เลือกวิธีนับมูลค่าลดราคา">
      <button type="button" id="sumSegY" aria-pressed="true">ส่วนลดที่ให้จริง</button>
      <button type="button" id="sumSegD" aria-pressed="false">มูลค่าสินค้าติดป้ายเหลือง</button>
    </div>
    <div class="w-modenow"><span id="sumMetricNote" style="font-size:12.5px;color:var(--ink-2)"></span></div>
  </div>
  <section class="kpis w-kpis sum-kpis" id="sumKpis"></section>
  <div class="sum-grid">
    <figure class="card" style="margin:0">
      <div class="card-hd"><h2>สัดส่วนมูลค่าความสูญเสีย</h2>
        <div class="hint">แยกตามหมวด ทั้งเครือ มูลค่ารายปี</div></div>
      <div class="w-cbody" style="padding-bottom:4px"><canvas id="sumChDonut" height="230"></canvas></div>
      <div class="sum-legend" id="sumLegend"></div>
      <div class="sum-note" id="sumNote"></div>
    </figure>
    <figure class="card" style="margin:0">
      <div class="card-hd" style="display:flex;align-items:flex-start;gap:12px">
        <div style="flex:1"><h2>20 สาขาที่สูญเสียรวมสูงสุด</h2><div class="hint" id="sumTopHint"></div></div>
        <div class="w-seg" role="group" aria-label="เลือกหน่วยจัดอันดับ">
          <button type="button" id="sumTopBaht" aria-pressed="true">มูลค่า (บาท)</button>
          <button type="button" id="sumTopPct" aria-pressed="false">% เทียบยอดขาย</button>
        </div>
      </div>
      <div class="w-cbody"><canvas id="sumChTop" height="450"></canvas></div>
    </figure>
  </div>
  <figure class="card" style="margin:0 0 16px">
    <div class="card-hd"><h2>ความสูญเสียแยกตามเขต</h2>
      <div class="hint">แท่งซ้อนแสดงสัดส่วนของทั้ง 3 หมวดในแต่ละเขต (บาท)</div></div>
    <div class="w-cbody"><div class="sum-zone"><canvas id="sumChZone" height="240"></canvas></div></div>
  </figure>
  <div class="card filters" style="margin-bottom:16px">
    <div class="fgroup"><span class="flabel">เขต</span>
      <details class="dd" id="sumDd"><summary><span id="sumZSum">ทุกเขต</span></summary>
        <div class="dd-panel">
          <div class="dd-act"><button type="button" data-all="1">เลือกทั้งหมด</button><button type="button" data-all="0">ล้าง</button></div>
          <div id="sumZList"></div>
        </div></details></div>
    <div class="fgroup"><label for="sumQ">ค้นหาชื่อสาขา</label>
      <div class="search-wrap">
        <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><circle cx="5.4" cy="5.4" r="4.1" stroke="#7C8FA0" stroke-width="1.5"/><path d="M8.6 8.6l3.1 3.1" stroke="#7C8FA0" stroke-width="1.5" stroke-linecap="round"/></svg>
        <input class="ctl" id="sumQ" type="search" placeholder="เช่น มวกเหล็ก" autocomplete="off">
        <button class="btn-clear" id="sumQC" type="button" hidden aria-label="ล้างคำค้นหา">×</button>
      </div></div>
    <div class="fgroup"><span class="flabel">&nbsp;</span><button class="btn-reset" id="sumReset" type="button">ล้างตัวกรอง</button></div>
    <div class="fcount">พบ <b class="num" id="sumFound">0</b> สาขา <span id="sumOf"></span></div>
  </div>
  <div class="card">
    <div class="card-hd"><h2>ความสูญเสียรายสาขา — ทั้ง 3 หมวด</h2><div class="hint" id="sumTblHint"></div></div>
    <div class="tbl-scroll"><table id="sumTbl"><thead><tr id="sumHead"></tr></thead><tbody id="sumBody"></tbody></table></div>
    <div id="sumEmpty" class="empty" hidden>ไม่พบสาขาที่ตรงกับตัวกรอง</div>
    <div class="pager" id="sumPager"></div>
  </div>
</div>`;

  const setMetric=m=>{
    SS.metric=m;
    q1('#sumSegY').setAttribute('aria-pressed',m==='yellow');
    q1('#sumSegD').setAttribute('aria-pressed',m==='detail');
    SS.page=1; redraw();
  };
  q1('#sumSegY').addEventListener('click',()=>setMetric('yellow'));
  q1('#sumSegD').addEventListener('click',()=>setMetric('detail'));
  function syncTop(){
    q1('#sumTopBaht').setAttribute('aria-pressed',SS.top==='baht');
    q1('#sumTopPct').setAttribute('aria-pressed',SS.top==='pct');
  }
  q1('#sumTopBaht').addEventListener('click',()=>{SS.top='baht';syncTop();drawTop();});
  q1('#sumTopPct').addEventListener('click',()=>{SS.top='pct';syncTop();drawTop();});

  function totals(){
    const W=LB.reduce((t,r)=>t+wasteOf(r),0), D=LB.reduce((t,r)=>t+discOf(r),0),
          L=LB.reduce((t,r)=>t+wlOf(r),0);
    return {W,D,L,T:W+D+L,CS:LB.reduce((t,r)=>t+salesOf(r),0)};
  }
  function drawKpis(){
    const {W,D,L,T,CS}=totals();
    const s=stats(LB.map(totOf).filter(v=>v>0));
    const ps=stats(LB.filter(r=>totOf(r)>0&&salesOf(r)>0).map(pctOf));
    const card=(l,v,u,ft,cls,cat)=>
      '<div class="kpi '+(cls||'')+'"'+(cat?' style="--cat:'+cat+'"':'')+'><div class="label">'+l+'</div>'+
      '<div class="value num'+(String(v).length>8?' sm':'')+'">'+v+(u?'<span class="unit">'+u+'</span>':'')+'</div>'+(ft||'')+'</div>';
    q1('#sumKpis').innerHTML=[
      card('ความสูญเสียรวมทั้งเครือ',nM(T),'บาท','<div class="foot num">'+n2(T/CS*100)+'% ของยอดขายรายปี</div>','is-navy'),
      card('ของเสีย',nM(W),'บาท','<div class="foot num">'+n1(T?W/T*100:0)+'% ของความสูญเสีย · '+n2(W/CS*100)+'% ของยอดขาย</div>','cat',CC.waste),
      card('ลดราคา',nM(D),'บาท','<div class="foot num">'+n1(T?D/T*100:0)+'% ของความสูญเสีย · '+n2(D/CS*100)+'% ของยอดขาย</div>','cat',CC.disc),
      card('น้ำหนักหาย',nM(L),'บาท','<div class="foot num">'+n1(T?L/T*100:0)+'% ของความสูญเสีย · '+n2(L/CS*100)+'% ของยอดขาย</div>','cat',CC.wloss),
      card('ค่ากลางต่อสาขา',n0(s.median),'บาท','<div class="foot num">เฉลี่ย '+n0(s.mean)+' บาท · สูงสุด '+n0(s.max)+'</div>'),
      card('% เทียบยอดขาย (ค่ากลาง)',n2(ps.median),'%','<div class="foot num">ต่ำสุด '+n2(ps.min)+'% · สูงสุด '+n2(ps.max)+'%</div>','cat',CC.wloss),
    ].join('');
    q1('#sumSrc').textContent='ข้อมูล: ยอดขาย_น้ำหนัก_รายวัน.xlsx (4 ชีต) · มูลค่ารายปี = ยอดสะสม '+DAYS+
      ' วัน × 2 · ยอดขายรายปีทั้งเครือ '+nM(CS)+' บาท';
    q1('#sumMetricNote').innerHTML=SS.metric==='yellow'
      ? '· กำลังนับ <b>ส่วนลดที่ให้จริง</b> — เป็นเงินที่เสียไปจริงจากการลดราคา'
      : '· กำลังนับ <b>มูลค่าสินค้าติดป้ายเหลือง</b> (DetailTotal) — เป็นมูลค่าสินค้าที่ต้องระบาย ไม่ใช่เงินที่เสียไปทั้งก้อน';
    q1('#sumNote').innerHTML=SS.metric==='yellow'
      ? 'DetailTotal คือ<b>มูลค่าสินค้า</b>ที่ต้องติดป้ายเหลือง ซึ่งส่วนใหญ่ยังขายได้ ส่วน <b>ส่วนลดที่ให้จริง</b> คือเงินที่หายไปจริง จึงนำมารวมกับอีก 2 หมวดได้ตรงความหมายกว่า — สลับปุ่มด้านบนเพื่อดูอีกมุมหนึ่ง'
      : 'ตอนนี้กำลังนับ DetailTotal ซึ่งเป็น<b>มูลค่าสินค้า</b>ที่ติดป้ายเหลือง ไม่ใช่เงินที่เสียไปจริง ตัวเลขรวมจึงสูงกว่าความเป็นจริงมาก ใช้ดูขนาดของปัญหาการระบายสินค้า ไม่ใช่เพื่อรวมยอดความเสียหาย';
  }

  function drawDonut(){
    const {W,D,L,T}=totals();
    const seg=[{n:'ของเสีย',v:W,c:CC.waste},{n:'ลดราคา',v:D,c:CC.disc},{n:'น้ำหนักหาย',v:L,c:CC.wloss}];
    CHARTS['#sumChDonut']=new Chart(slot('#sumChDonut'),{
      type:'doughnut',
      data:{labels:seg.map(s=>s.n),datasets:[{data:seg.map(s=>s.v),backgroundColor:seg.map(s=>s.c),
        borderColor:'#fff',borderWidth:2,hoverOffset:6}]},
      options:base({cutout:'58%',plugins:{legend:{display:false},
        tooltip:Object.assign({},TT,{callbacks:{
          label:it=>n0(it.parsed)+' บาท ('+n1(T?it.parsed/T*100:0)+'%)'}})}})
    });
    q1('#sumLegend').innerHTML=seg.map(s=>
      '<div class="row"><span class="sw" style="background:'+s.c+'"></span>'+
      '<span class="nm">'+s.n+'</span><span class="vl num">'+nM(s.v)+'</span>'+
      '<span class="pc num">'+n1(T?s.v/T*100:0)+'%</span></div>').join('')+
      '<div class="row" style="border-top:1px solid var(--line);padding-top:8px;margin-top:2px">'+
      '<span class="nm" style="font-weight:600">รวม</span><span class="vl num">'+nM(T)+'</span>'+
      '<span class="pc num">100%</span></div>';
  }

  function drawZone(){
    const w=ZN.map((_,i)=>LB.filter(r=>r[2]===i).reduce((t,r)=>t+wasteOf(r),0));
    const d=ZN.map((_,i)=>LB.filter(r=>r[2]===i).reduce((t,r)=>t+discOf(r),0));
    const l=ZN.map((_,i)=>LB.filter(r=>r[2]===i).reduce((t,r)=>t+wlOf(r),0));
    CHARTS['#sumChZone']=new Chart(slot('#sumChZone'),{
      type:'bar',
      data:{labels:ZN,datasets:[
        {label:'ของเสีย',data:w,backgroundColor:CC.waste,maxBarThickness:30,borderRadius:2},
        {label:'ลดราคา',data:d,backgroundColor:CC.disc,maxBarThickness:30,borderRadius:2},
        {label:'น้ำหนักหาย',data:l,backgroundColor:CC.wloss,maxBarThickness:30,
         borderRadius:{topLeft:4,topRight:4},borderSkipped:'bottom'}]},
      options:base({
        scales:{x:{stacked:true,grid:{display:false},border:{color:LINE},ticks:TICKF},
                y:{stacked:true,beginAtZero:true,grid:GRID,border:{display:false},
                   ticks:Object.assign({callback:v=>fmtK(v)},TICKF)}},
        plugins:{legend:{display:true,position:'top',align:'start',
          labels:{boxWidth:11,boxHeight:11,usePointStyle:true,pointStyle:'rectRounded',color:'#4A5F73',font:{size:12}}},
          tooltip:Object.assign({},TT,{callbacks:{
            label:it=>it.dataset.label+': '+n0(it.parsed.y)+' บาท',
            afterBody:it=>{const i=it[0].dataIndex;return ['รวม '+n0(w[i]+d[i]+l[i])+' บาท'];}}})}})
    });
  }

  function drawTop(){
    const byPct=SS.top==='pct';
    const rows=LB.filter(r=>totOf(r)>0&&(!byPct||salesOf(r)>0));
    const f=byPct?pctOf:totOf;
    const pick=rows.slice().sort((a,b)=>f(b)-f(a)).slice(0,20);
    q1('#sumTopHint').textContent=byPct
      ?'สัดส่วนความสูญเสียรวมต่อยอดขายรายปีของสาขานั้น — เทียบข้ามขนาดร้านได้'
      :'มูลค่าความสูญเสียรวมทั้ง 3 หมวด รายปี (แท่งซ้อนแยกหมวด)';
    CHARTS['#sumChTop']=new Chart(slot('#sumChTop'),{
      type:'bar',
      data:{labels:pick.map(r=>r[1].replace(/^สาขา/,'')),
        datasets:byPct
          ?[{label:'% รวม',data:pick.map(pctOf),backgroundColor:NAVY,
             borderRadius:{topRight:4,bottomRight:4},borderSkipped:'left',maxBarThickness:16}]
          :[{label:'ของเสีย',data:pick.map(wasteOf),backgroundColor:CC.waste,maxBarThickness:16,borderRadius:2},
            {label:'ลดราคา',data:pick.map(discOf),backgroundColor:CC.disc,maxBarThickness:16,borderRadius:2},
            {label:'น้ำหนักหาย',data:pick.map(wlOf),backgroundColor:CC.wloss,maxBarThickness:16,
             borderRadius:{topRight:4,bottomRight:4},borderSkipped:'left'}]},
      options:base({indexAxis:'y',layout:{padding:{right:byPct?52:8}},
        scales:{x:{stacked:!byPct,beginAtZero:true,grid:GRID,border:{color:LINE},
                   ticks:Object.assign({callback:v=>byPct?n1(v)+'%':fmtK(v)},TICKF)},
                y:{stacked:!byPct,grid:{display:false},border:{display:false},
                   ticks:Object.assign({font:{size:10.5}},TICKF)}},
        plugins:{legend:byPct?{display:false}:{display:true,position:'top',align:'start',
            labels:{boxWidth:11,boxHeight:11,usePointStyle:true,pointStyle:'rectRounded',color:'#4A5F73',font:{size:12}}},
          tooltip:Object.assign({},TT,{callbacks:{
            title:it=>pick[it[0].dataIndex][1],
            label:it=>byPct?n2(it.parsed.x)+'% ของยอดขาย':it.dataset.label+': '+n0(it.parsed.x)+' บาท',
            afterBody:it=>{const r=pick[it[0].dataIndex];
              return [ZN[r[2]],'รวม '+n0(totOf(r))+' บาท ('+n2(pctOf(r))+'% ของยอดขาย)'];}}})}}),
      plugins:byPct?[{id:'sumtips',afterDatasetsDraw(ch){
        const cx=ch.ctx;cx.save();
        cx.font='600 10.5px '+Chart.defaults.font.family;
        cx.fillStyle='#4A5F73';cx.textBaseline='middle';
        ch.getDatasetMeta(0).data.forEach((el,i)=>{if(pick[i])cx.fillText(n2(pctOf(pick[i]))+'%',el.x+7,el.y);});
        cx.restore();}}]:[]
    });
  }

  const zc=ZN.map((_,i)=>LB.filter(r=>r[2]===i).length);
  q1('#sumZList').innerHTML=ZN.map((z,i)=>
    '<label class="chk"><input type="checkbox" data-z="'+i+'" checked>'+ev(z)+
    '<span class="cnt num">'+zc[i]+'</span></label>').join('');
  q1('#sumZList').addEventListener('change',e=>{
    const i=+e.target.dataset.z;
    e.target.checked?SS.zones.add(i):SS.zones.delete(i);
    if(!SS.zones.size){SS.zones.add(i);e.target.checked=true;}
    SS.page=1;syncZ();drawTable();
  });
  q1('#sumDd').querySelectorAll('[data-all]').forEach(b=>b.addEventListener('click',()=>{
    SS.zones.clear();
    if(b.dataset.all==='1') ZN.forEach((_,i)=>SS.zones.add(i)); else SS.zones.add(0);
    q1('#sumZList').querySelectorAll('input').forEach(x=>x.checked=SS.zones.has(+x.dataset.z));
    SS.page=1;syncZ();drawTable();
  }));
  function syncZ(){
    const n=SS.zones.size;
    q1('#sumZSum').textContent=n===ZN.length?'ทุกเขต':n===1?ZN[[...SS.zones][0]]:'เลือก '+n+' เขต';
  }
  document.addEventListener('click',e=>{const d=q1('#sumDd');if(d&&d.open&&!d.contains(e.target))d.open=false;});
  q1('#sumQ').addEventListener('input',e=>{SS.qs=e.target.value.trim();q1('#sumQC').hidden=!SS.qs;SS.page=1;drawTable();});
  q1('#sumQC').addEventListener('click',()=>{SS.qs='';q1('#sumQ').value='';q1('#sumQC').hidden=true;SS.page=1;drawTable();});
  q1('#sumReset').addEventListener('click',()=>{
    SS.zones.clear();ZN.forEach((_,i)=>SS.zones.add(i));
    q1('#sumZList').querySelectorAll('input').forEach(x=>x.checked=true);
    SS.qs='';q1('#sumQ').value='';q1('#sumQC').hidden=true;
    SS.sort={k:6,dir:-1};SS.page=1;syncZ();drawTable();
  });

  const SCOLS=[
    {k:0,t:'ลำดับ',n:true,w:'64px'},{k:1,t:'สาขา',n:false},{k:2,t:'เขต',n:false,w:'78px'},
    {k:3,t:'ของเสีย (บาท)',n:true},{k:4,t:'ลดราคา (บาท)',n:true},{k:5,t:'น้ำหนักหาย (บาท)',n:true},
    {k:6,t:'รวมความสูญเสีย (บาท)',n:true},{k:7,t:'ยอดขายรายปี (บาท)',n:true},
    {k:8,t:'% เทียบยอดขาย',n:true,w:'128px'}];
  const scell=(r,k)=>k===0?r[0]:k===1?r[1]:k===2?r[2]:k===3?wasteOf(r):k===4?discOf(r)
    :k===5?wlOf(r):k===6?totOf(r):k===7?salesOf(r):pctOf(r);
  q1('#sumHead').innerHTML=SCOLS.map(x=>
    '<th class="'+(x.n?'n':'')+'"'+(x.w?' style="width:'+x.w+'"':'')+
    '><button type="button" data-k="'+x.k+'">'+x.t+'<span class="arw">▲▼</span></button></th>').join('');
  q1('#sumHead').addEventListener('click',e=>{
    const b=e.target.closest('button'); if(!b) return;
    const kk=+b.dataset.k;
    SS.sort=SS.sort.k===kk?{k:kk,dir:-SS.sort.dir}:{k:kk,dir:(kk===1||kk===2)?1:-1};
    SS.page=1;drawTable();
  });
  function drawTable(){
    const qq=SS.qs.toLowerCase();
    let rows=LB.filter(r=>SS.zones.has(r[2])&&(!qq||r[1].toLowerCase().includes(qq)));
    const sk=SS.sort.k, dir=SS.sort.dir;
    rows.sort((a,b)=>{
      const r=(sk===1)?coll(a[1],b[1]):(sk===2)?(a[2]-b[2]||coll(a[1],b[1])):scell(a,sk)-scell(b,sk);
      return (r||a[0]-b[0])*dir;
    });
    q1('#sumFound').textContent=n0(rows.length);
    q1('#sumOf').textContent=rows.length===LB.length?'(ทั้งเครือ)':'จาก '+n0(LB.length)+' สาขา';
    q1('#sumHead').querySelectorAll('th').forEach(th=>{
      const kk=+th.querySelector('button').dataset.k;
      if(kk===sk){th.setAttribute('aria-sort',dir>0?'ascending':'descending');
                  th.querySelector('.arw').textContent=dir>0?'▲':'▼';}
      else{th.removeAttribute('aria-sort');th.querySelector('.arw').textContent='▲▼';}
    });
    q1('#sumEmpty').hidden=rows.length>0;
    q1('#sumTbl').hidden=rows.length===0;
    SS.page=pagerInto(q1('#sumPager'),rows.length,SS.page,SS.per,
      p=>{SS.page=p;drawTable();},v=>{SS.per=v;SS.page=1;drawTable();});
    const ps=stats(LB.filter(r=>totOf(r)>0&&salesOf(r)>0).map(pctOf));
    const fence=ps.q3+1.5*ps.iqr;
    q1('#sumTblHint').innerHTML='คลิกหัวตารางเพื่อเรียงลำดับ · <span style="color:var(--red);font-weight:600">แถวสีแดง</span> = % เทียบยอดขายสูงกว่า Q3 + 1.5 × IQR ('+n2(fence)+'%) · หมวดที่สาขาไม่มีรายการนับเป็น 0';
    q1('#sumBody').innerHTML=rows.slice((SS.page-1)*SS.per,SS.page*SS.per).map(r=>{
      const pc=pctOf(r);
      return '<tr class="'+(pc>fence?'warn':'')+'" data-l="'+ev(r[1])+'">'+
        '<td class="n">'+r[0]+'</td><td class="name">'+ev(r[1])+'</td><td>'+ev(ZN[r[2]])+'</td>'+
        '<td class="n">'+n0(wasteOf(r))+'</td><td class="n">'+n0(discOf(r))+'</td>'+
        '<td class="n">'+n0(wlOf(r))+'</td><td class="n"><b>'+n0(totOf(r))+'</b></td>'+
        '<td class="n">'+n0(salesOf(r))+'</td>'+
        '<td class="n"><span class="pct">'+n2(pc)+'%</span></td></tr>';
    }).join('');
  }

  function redraw(){
    drawKpis(); drawTable();
    if(!ready()){ noChartInto(['#sumChDonut','#sumChZone','#sumChTop']); return; }
    drawDonut(); drawZone(); drawTop();
  }
  syncZ(); syncTop(); drawKpis(); drawTable();
  return {redraw};
}

/* ================= wire up ================= */
const PAGES={};
function init(){
  if(ready()){
    Chart.defaults.font.family='"Sarabun","Noto Sans Thai","IBM Plex Sans Thai","Leelawadee UI",Tahoma,"Segoe UI",system-ui,sans-serif';
    Chart.defaults.font.size=12;
    Chart.defaults.color='#4A5F73';
  }
  CATS.forEach(c=>{ PAGES[c.view]=buildPage(c); });
  PAGES.summary=buildSummary();
  /* the sidebar handler already in the file sets data-view and aria-current;
     this only adds the chart draw for the four new views */
  document.querySelectorAll('.sb-item').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const v=btn.dataset.view;
      if(PAGES[v]) requestAnimationFrame(()=>PAGES[v].redraw());
    });
  });
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init);
else init();

let rt;
addEventListener('resize',()=>{
  clearTimeout(rt);
  rt=setTimeout(()=>{
    const v=document.body.dataset.view;
    if(PAGES[v]&&ready()) PAGES[v].redraw();
  },170);
});
})();
