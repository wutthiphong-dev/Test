/* ============================================================
   ADDITIVE LAYER — sidebar navigation + weight overview page.
   Wrapped in an IIFE so nothing here can collide with the
   existing sales-page script running in the same document.
   ============================================================ */
(function(){
"use strict";
const WD = __WDATA__;
/* branch tuple: 0 order · 1 name · 2 zoneIdx · 3 wChicken · 4 wPork · 5 salesChicken · 6 salesPork */
const WB = WD.branches, WZ = WD.zones;
const TEAL = '#1C7293', AMBER = '#C97B30', NAVY = '#0E2A47', RED = '#C0392B', LINE = '#D7E6EF';

const g = s => document.querySelector(s);
const n0 = v => Math.round(v).toLocaleString('en-US');
const n1 = v => v.toLocaleString('en-US', {minimumFractionDigits:1, maximumFractionDigits:1});
const n2 = v => v.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const ev = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const coll = new Intl.Collator('th').compare;

/* ---------- sidebar ---------- */
document.querySelectorAll('.sb-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    document.body.dataset.view = view;
    document.querySelectorAll('.sb-item').forEach(b =>
      b.dataset.view === view ? b.setAttribute('aria-current','page') : b.removeAttribute('aria-current'));
    window.scrollTo(0, 0);
    if (view === 'weight') redraw();          // charts need a laid-out, visible container
    else window.dispatchEvent(new Event('resize'));
  });
});
document.body.dataset.view = 'sales';
g('#sbToggle').addEventListener('click', () => {
  const c = document.body.classList.toggle('sb-collapsed');
  g('#sbToggle').querySelector('span').textContent = c ? 'ขยายเมนู' : 'ยุบเมนู';
  setTimeout(() => { if (document.body.dataset.view === 'weight') redraw();
                     else window.dispatchEvent(new Event('resize')); }, 220);
});

/* ---------- product mode ---------- */
const S = {c:true, p:true, top:true, zones:new Set(WZ.map((_,i)=>i)), q:'',
           sort:{k:5, dir:-1}, page:1, per:50};
const mode = () => S.c && S.p ? 'total' : S.c ? 'chicken' : 'pork';
const MODE_LABEL = {total:'รวม (ไก่ + หมู)', chicken:'ไก่ (Chicken)', pork:'หมู (Pork)'};
const MODE_SHORT = {total:'รวม', chicken:'ไก่', pork:'หมู'};
const MODE_COLOR = {total:NAVY, chicken:TEAL, pork:AMBER};        // dark UI chrome (badge)
/* chart fills use an in-band step — navy is too dark for large areas */
const MODE_BAR   = {total:'#2F6690', chicken:TEAL, pork:AMBER};

const wOf = b => { const m = mode(); return m === 'total' ? b[3] + b[4] : m === 'chicken' ? b[3] : b[4]; };
const sOf = b => { const m = mode(); return m === 'total' ? b[5] + b[6] : m === 'chicken' ? b[5] : b[6]; };

function bindMode(cb, lab, key){
  cb.addEventListener('change', () => {
    if (!cb.checked && !(key === 'c' ? S.p : S.c)){ cb.checked = true; return; }  // never allow neither
    S[key] = cb.checked;
    lab.classList.toggle('on', cb.checked);
    S.page = 1;
    redraw();
  });
}
bindMode(g('#wChkC'), g('#wChkCL'), 'c');
bindMode(g('#wChkP'), g('#wChkPL'), 'p');

/* ---------- stats ---------- */
function stats(v){
  const a = v.slice().sort((x, y) => x - y), n = a.length;
  const q = p => { const k = (n-1)*p, f = Math.floor(k), c = Math.ceil(k);
                   return f === c ? a[f] : a[f]*(c-k) + a[c]*(k-f); };
  const sum = a.reduce((s, x) => s + x, 0), mean = sum / n;
  const sd = Math.sqrt(a.reduce((s, x) => s + (x-mean)*(x-mean), 0) / n);   // population SD
  const q1 = q(.25), q3 = q(.75);
  return {n, sum, mean, median:q(.5), min:a[0], max:a[n-1], q1, q3, iqr:q3-q1, sd};
}

/* ---------- KPI cards ---------- */
function drawKpis(){
  const m = mode(), all = WB.map(wOf), s = stats(all);
  const cSum = WB.reduce((t, b) => t + b[3], 0), pSum = WB.reduce((t, b) => t + b[4], 0);
  const modeSum = m === 'total' ? cSum + pSum : m === 'chicken' ? cSum : pSum;
  const cPct = modeSum ? (m === 'pork' ? 0 : (m === 'chicken' ? 100 : cSum / modeSum * 100)) : 0;

  const splitHtml = m === 'total'
    ? '<div class="w-split"><span class="seg c" style="width:' + cPct.toFixed(1) + '%"></span>' +
      '<span class="seg p" style="width:' + (100-cPct).toFixed(1) + '%"></span></div>' +
      '<div class="foot num">ไก่ ' + n1(cPct) + '% · หมู ' + n1(100-cPct) + '%</div>'
    : '<div class="foot num">โหมด' + MODE_SHORT[m] + ' — 100% ของน้ำหนักที่แสดง</div>';

  const card = (l, v, u, ft, cls) =>
    '<div class="kpi ' + (cls || '') + '"><div class="label">' + l + '</div>' +
    '<div class="value num' + (String(v).length > 8 ? ' sm' : '') + '">' + v +
    (u ? '<span class="unit">' + u + '</span>' : '') + '</div>' + (ft || '') + '</div>';

  g('#wKpis').innerHTML = [
    card('จำนวนสาขาทั้งหมด', n0(s.n), 'สาขา', '<div class="foot num">' + WZ.length + ' เขต · เขต 1–' + WZ.length + '</div>', 'is-navy'),
    card('น้ำหนักรวมทั้งเครือ/วัน', n0(s.sum), 'กก.', splitHtml, m === 'pork' ? 'is-amber' : ''),
    card('ค่าเฉลี่ย (mean)', n1(s.mean), 'กก.', '<div class="foot num">ต่อสาขา ต่อวัน</div>'),
    card('ค่ากลาง (median)', n1(s.median), 'กก.', '<div class="foot num">ต่อสาขา ต่อวัน</div>'),
    card('ส่วนเบี่ยงเบนมาตรฐาน', n1(s.sd), 'กก.', '<div class="foot num">CV ' + n1(s.sd / s.mean * 100) + '% ของค่าเฉลี่ย</div>'),
    card('ค่าต่ำสุด', n1(s.min), 'กก.', '<div class="foot num">' + ev(minMaxName(all, 'min')) + '</div>'),
    card('ค่าสูงสุด', n1(s.max), 'กก.', '<div class="foot num">' + ev(minMaxName(all, 'max')) + '</div>', 'is-amber'),
    card('ควอไทล์ 1 (25%)', n1(s.q1), 'กก.', '<div class="foot num">25% ของสาขาต่ำกว่านี้</div>'),
    card('ควอไทล์ 3 (75%)', n1(s.q3), 'กก.', '<div class="foot num">25% ของสาขาสูงกว่านี้</div>'),
    card('IQR (Q3 − Q1)', n1(s.iqr), 'กก.', '<div class="foot num">ช่วงกลาง 50% ของสาขา</div>')
  ].join('');

  g('#wModeName').textContent = MODE_LABEL[m];
  g('#wModeHint').textContent = '· ทุกกราฟ ตาราง และค่าสถิติในหน้านี้คำนวณจากโหมดนี้';
  g('#wModeName').closest('b').style.background = MODE_COLOR[m];
  return s;
}
function minMaxName(vals, which){
  let idx = 0;
  vals.forEach((v, i) => { if (which === 'min' ? v < vals[idx] : v > vals[idx]) idx = i; });
  return WB[idx][1];
}

/* ---------- Chart.js plumbing ---------- */
const CHARTS = {};
const ready = () => typeof window.Chart !== 'undefined';
function slot(id){
  const cv = g(id);
  if (CHARTS[id]){ CHARTS[id].destroy(); delete CHARTS[id]; }
  return cv;
}
function noChart(){
  ['#wChHist','#wChZone','#wChScatter','#wChTop'].forEach(id => {
    const cv = g(id), host = cv.parentElement;
    if (host.querySelector('.w-nochart')) return;
    cv.style.display = 'none';
    const d = document.createElement('div');
    d.className = 'w-nochart';
    d.innerHTML = 'ไม่สามารถโหลดไลบรารีกราฟ (Chart.js) จาก CDN ได้<br>' +
                  'กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วเปิดไฟล์ใหม่ — ตัวเลขสถิติและตารางด้านล่างยังใช้งานได้ตามปกติ';
    host.appendChild(d);
  });
}
const GRID = {color:'#EDF4F8', drawTicks:false};
const TICKF = {color:'#7C8FA0', font:{size:11}};
const baseOpts = extra => Object.assign({
  responsive:true, maintainAspectRatio:false, animation:{duration:220},
  plugins:{
    legend:{display:false},
    tooltip:{backgroundColor:NAVY, padding:10, cornerRadius:7, displayColors:true,
             titleFont:{size:12.5, weight:'600'}, bodyFont:{size:12}, bodySpacing:4}
  }
}, extra || {});

/* ---------- 1. histogram (200 kg bins) ---------- */
function drawHist(){
  const vals = WB.map(wOf), max = Math.max(...vals);
  const nb = Math.max(1, Math.ceil(max / 200));
  const counts = new Array(nb).fill(0);
  vals.forEach(v => counts[Math.min(nb-1, Math.max(0, Math.ceil(v/200)-1))]++);
  const labels = counts.map((_, i) => i === 0 ? '0–200' : n0(i*200+1) + '–' + n0((i+1)*200));
  const shortLabels = counts.map((_, i) => (i === 0 ? '0' : i*200) + '–' + (i+1)*200);
  CHARTS['#wChHist'] = new Chart(slot('#wChHist'), {
    type:'bar',
    data:{labels:shortLabels, datasets:[{data:counts, backgroundColor:MODE_BAR[mode()],
          borderRadius:{topLeft:4, topRight:4}, borderSkipped:'bottom', maxBarThickness:24}]},
    options:baseOpts({
      scales:{
        x:{grid:{display:false}, border:{color:LINE},
           ticks:Object.assign({maxRotation:52, minRotation:52, autoSkip:false}, TICKF)},
        y:{beginAtZero:true, grid:GRID, border:{display:false},
           ticks:Object.assign({precision:0}, TICKF),
           title:{display:true, text:'จำนวนสาขา', color:'#4A5F73', font:{size:11.5}}}
      },
      plugins:{legend:{display:false}, tooltip:{backgroundColor:NAVY, padding:10, cornerRadius:7,
        callbacks:{title:it => labels[it[0].dataIndex] + ' กก./วัน',
                   label:it => n0(it.parsed.y) + ' สาขา (' + n1(it.parsed.y/WB.length*100) + '%)'}}}
    })
  });
}

/* ---------- 2. weight by zone (stacked in total mode) ---------- */
function drawZone(){
  const m = mode();
  const cz = WZ.map((_, i) => WB.filter(b => b[2] === i).reduce((t, b) => t + b[3], 0));
  const pz = WZ.map((_, i) => WB.filter(b => b[2] === i).reduce((t, b) => t + b[4], 0));
  const nz = WZ.map((_, i) => WB.filter(b => b[2] === i).length);
  const ds = m === 'total'
    ? [{label:'ไก่', data:cz, backgroundColor:TEAL, maxBarThickness:26, borderRadius:2},
       {label:'หมู', data:pz, backgroundColor:AMBER, maxBarThickness:26,
        borderRadius:{topLeft:4, topRight:4}, borderSkipped:'bottom'}]
    : [{label:MODE_SHORT[m], data:m === 'chicken' ? cz : pz, backgroundColor:MODE_BAR[m],
        maxBarThickness:26, borderRadius:{topLeft:4, topRight:4}, borderSkipped:'bottom'}];
  g('#wZoneHint').textContent = m === 'total'
    ? 'แท่งซ้อนแสดงสัดส่วนไก่และหมูในแต่ละเขต (กก./วัน)'
    : 'น้ำหนัก' + MODE_SHORT[m] + 'รวมของแต่ละเขต (กก./วัน)';
  CHARTS['#wChZone'] = new Chart(slot('#wChZone'), {
    type:'bar',
    data:{labels:WZ, datasets:ds},
    options:baseOpts({
      scales:{
        x:{stacked:true, grid:{display:false}, border:{color:LINE}, ticks:TICKF},
        y:{stacked:true, beginAtZero:true, grid:GRID, border:{display:false},
           ticks:Object.assign({callback:v => n0(v)}, TICKF)}
      },
      plugins:{
        legend:m === 'total' ? {display:true, position:'top', align:'start',
          labels:{boxWidth:11, boxHeight:11, usePointStyle:true, pointStyle:'rectRounded',
                  color:'#4A5F73', font:{size:12}}} : {display:false},
        tooltip:{backgroundColor:NAVY, padding:10, cornerRadius:7,
          callbacks:{
            label:it => it.dataset.label + ': ' + n0(it.parsed.y) + ' กก./วัน',
            afterBody:it => {
              const i = it[0].dataIndex;
              const tot = m === 'total' ? cz[i]+pz[i] : m === 'chicken' ? cz[i] : pz[i];
              return ['รวม ' + n0(tot) + ' กก./วัน', nz[i] + ' สาขา · เฉลี่ย ' + n0(tot/nz[i]) + ' กก./สาขา'];
            }}}
      }
    })
  });
}

/* ---------- 3. scatter: sales vs weight ---------- */
function drawScatter(){
  const pts = WB.map(b => ({x:sOf(b), y:wOf(b), b}));
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0)/n, my = pts.reduce((s, p) => s + p.y, 0)/n;
  let sxy = 0, sxx = 0, syy = 0;
  pts.forEach(p => { const dx = p.x-mx, dy = p.y-my; sxy += dx*dy; sxx += dx*dx; syy += dy*dy; });
  const r = sxy / Math.sqrt(sxx*syy);
  const slope = sxy / sxx, intercept = my - slope*mx;

  const resid = pts.map(p => p.y - (slope*p.x + intercept));
  const rsd = Math.sqrt(resid.reduce((s, v) => s + v*v, 0) / n);
  const LIM = 2.5;
  pts.forEach((p, i) => { p.res = resid[i]; p.out = Math.abs(resid[i]) > LIM*rsd; });

  const normal = pts.filter(p => !p.out), outs = pts.filter(p => p.out);
  const xmin = Math.min(...pts.map(p => p.x)), xmax = Math.max(...pts.map(p => p.x));

  CHARTS['#wChScatter'] = new Chart(slot('#wChScatter'), {
    data:{datasets:[
      {type:'line', label:'แนวโน้ม', data:[{x:xmin, y:slope*xmin+intercept}, {x:xmax, y:slope*xmax+intercept}],
       borderColor:NAVY, borderWidth:2, pointRadius:0, fill:false, order:0},
      {type:'scatter', label:'สาขาทั่วไป', data:normal.map(p => ({x:p.x, y:p.y, nm:p.b[1], z:WZ[p.b[2]], res:p.res})),
       backgroundColor:'rgba(28,114,147,.5)', pointRadius:3, pointHoverRadius:6, order:1},
      {type:'scatter', label:'เบี่ยงจากแนวโน้มมาก', data:outs.map(p => ({x:p.x, y:p.y, nm:p.b[1], z:WZ[p.b[2]], res:p.res})),
       backgroundColor:RED, pointRadius:4.5, pointHoverRadius:7,
       borderColor:'#fff', borderWidth:1.5, order:2}
    ]},
    options:baseOpts({
      scales:{
        x:{type:'linear', grid:GRID, border:{color:LINE},
           ticks:Object.assign({callback:v => n0(v/1000)+'K'}, TICKF),
           title:{display:true, text:'ยอดขายรายวัน (บาท)', color:'#4A5F73', font:{size:11.5}}},
        y:{beginAtZero:true, grid:GRID, border:{display:false},
           ticks:Object.assign({callback:v => n0(v)}, TICKF),
           title:{display:true, text:'น้ำหนักรายวัน (กก.)', color:'#4A5F73', font:{size:11.5}}}
      },
      plugins:{
        legend:{display:true, position:'top', align:'start',
          labels:{boxWidth:11, boxHeight:11, usePointStyle:true, pointStyle:'circle',
                  color:'#4A5F73', font:{size:12},
                  filter:it => it.text !== 'แนวโน้ม'}},
        tooltip:{backgroundColor:NAVY, padding:10, cornerRadius:7,
          callbacks:{
            title:it => it[0].raw.nm || '',
            label:it => {
              const d = it.raw;
              if (d.nm === undefined) return '';
              return [d.z, 'ยอดขาย ' + n0(d.x) + ' บาท/วัน', 'น้ำหนัก ' + n1(d.y) + ' กก./วัน',
                      (d.res >= 0 ? 'สูงกว่า' : 'ต่ำกว่า') + 'แนวโน้ม ' + n1(Math.abs(d.res)) + ' กก.'];
            }}}
      }
    })
  });

  const strength = Math.abs(r) >= .9 ? 'สูงมาก' : Math.abs(r) >= .7 ? 'สูง' : Math.abs(r) >= .4 ? 'ปานกลาง' : 'ต่ำ';
  g('#wCorr').innerHTML =
    '<div class="w-stat">สหสัมพันธ์ (r)<b class="num">' + n2(r) + '</b></div>' +
    '<div class="w-stat">ระดับความสัมพันธ์<b>' + strength + '</b></div>' +
    '<div class="w-stat">R²<b class="num">' + n2(r*r) + '</b></div>' +
    '<div class="w-stat">น้ำหนักเฉลี่ยต่อยอดขาย 1,000 บาท<b class="num">' + n2(slope*1000) + ' กก.</b></div>' +
    '<div class="w-stat' + (outs.length ? ' hl' : '') + '">สาขาที่เบี่ยงผิดปกติ<b class="num">' + outs.length + ' สาขา</b></div>';

  const heavy = outs.filter(p => p.res > 0).sort((a, b) => b.res - a.res).slice(0, 6);
  const light = outs.filter(p => p.res < 0).sort((a, b) => a.res - b.res).slice(0, 6);
  g('#wOutliers').innerHTML =
    (heavy.length ? '<div><b style="color:var(--red)">น้ำหนักมากกว่าที่ยอดขายบ่งชี้</b> (ของเข้าห้องเย็นเยอะกว่าที่คาด — ตรวจสอบพื้นที่ก่อนเลือกเป็นสาขานำร่อง): ' +
      heavy.map(p => '<span class="oi">' + ev(p.b[1]) + ' +' + n0(p.res) + ' กก.</span>').join('') + '</div>' : '') +
    (light.length ? '<div style="margin-top:4px"><b>น้ำหนักน้อยกว่าที่ยอดขายบ่งชี้</b> (สินค้าราคาสูงต่อกิโล): ' +
      light.map(p => '<span class="oi" style="background:var(--teal-tint);color:var(--teal)">' + ev(p.b[1]) + ' −' + n0(Math.abs(p.res)) + ' กก.</span>').join('') + '</div>' : '') +
    (!outs.length ? 'ไม่พบสาขาที่เบี่ยงจากแนวโน้มเกิน ' + LIM + ' เท่าของส่วนเบี่ยงเบนมาตรฐาน' : '');
}

/* ---------- 4. top / bottom 10 ---------- */
function drawTop(){
  const sorted = WB.slice().sort((a, b) => wOf(b) - wOf(a));
  const pick = S.top ? sorted.slice(0, 10) : sorted.slice(-10).reverse();
  g('#wTopTitle').textContent = (S.top ? '10 สาขาน้ำหนักสูงสุด' : '10 สาขาน้ำหนักต่ำสุด') +
                               ' (โหมด' + MODE_SHORT[mode()] + ')';
  /* red is reserved for one meaning across this page: past the outlier fence */
  const fs = stats(WB.map(wOf)), fence = fs.q3 + 1.5*fs.iqr;
  const fills = pick.map(b => wOf(b) > fence ? RED : MODE_BAR[mode()]);
  g('#wTopHint').innerHTML = S.top
    ? 'เรียงตามน้ำหนักรายวันตามโหมดที่เลือก · <span style="color:var(--red);font-weight:600">แท่งสีแดง</span> = สูงกว่า Q3 + 1.5 × IQR (' + n0(fence) + ' กก.)'
    : 'เรียงตามน้ำหนักรายวันตามโหมดที่เลือก (จากน้อยไปมาก)';
  CHARTS['#wChTop'] = new Chart(slot('#wChTop'), {
    type:'bar',
    data:{labels:pick.map(b => b[1].replace(/^สาขา/, '')),
          datasets:[{data:pick.map(wOf), backgroundColor:fills,
                     borderRadius:{topRight:4, bottomRight:4}, borderSkipped:'left', maxBarThickness:18}]},
    options:baseOpts({
      indexAxis:'y', layout:{padding:{right:44}},
      scales:{
        x:{beginAtZero:true, grid:GRID, border:{color:LINE}, ticks:Object.assign({callback:v => n0(v)}, TICKF)},
        y:{grid:{display:false}, border:{display:false}, ticks:Object.assign({font:{size:11}}, TICKF)}
      },
      plugins:{legend:{display:false},
        tooltip:{backgroundColor:NAVY, padding:10, cornerRadius:7,
          callbacks:{title:it => pick[it[0].dataIndex][1],
            label:it => [WZ[pick[it.dataIndex][2]],
                         n1(it.parsed.x) + ' กก./วัน',
                         'ยอดขาย ' + n0(sOf(pick[it.dataIndex])) + ' บาท/วัน']}}},
      /* value at the bar tip */
      onResize:null
    }),
    plugins:[{
      id:'tipLabels',
      afterDatasetsDraw(ch){
        const {ctx} = ch;
        ctx.save();
        ctx.font = '600 11px ' + Chart.defaults.font.family;
        ctx.fillStyle = '#4A5F73'; ctx.textBaseline = 'middle';
        ch.getDatasetMeta(0).data.forEach((el, i) => {
          ctx.fillText(n0(pick[i] ? wOf(pick[i]) : 0), el.x + 7, el.y);
        });
        ctx.restore();
      }
    }]
  });
}
g('#wSegTop').addEventListener('click', () => { S.top = true;  syncSeg(); drawTop(); });
g('#wSegBot').addEventListener('click', () => { S.top = false; syncSeg(); drawTop(); });
function syncSeg(){
  g('#wSegTop').setAttribute('aria-pressed', S.top);
  g('#wSegBot').setAttribute('aria-pressed', !S.top);
}

/* ---------- filters ---------- */
const zoneCount = WZ.map((_, i) => WB.filter(b => b[2] === i).length);
g('#wZoneList').innerHTML = WZ.map((z, i) =>
  '<label class="chk"><input type="checkbox" data-wz="' + i + '" checked>' + ev(z) +
  '<span class="cnt num">' + zoneCount[i] + '</span></label>').join('');
g('#wZoneList').addEventListener('change', e => {
  const i = +e.target.dataset.wz;
  e.target.checked ? S.zones.add(i) : S.zones.delete(i);
  if (!S.zones.size){ S.zones.add(i); e.target.checked = true; }
  S.page = 1; syncZone(); drawTable();
});
g('#wDdZone').querySelectorAll('[data-all]').forEach(btn => {
  btn.addEventListener('click', () => {
    S.zones.clear();
    if (btn.dataset.all === '1') WZ.forEach((_, i) => S.zones.add(i)); else S.zones.add(0);
    g('#wZoneList').querySelectorAll('input').forEach(c => c.checked = S.zones.has(+c.dataset.wz));
    S.page = 1; syncZone(); drawTable();
  });
});
function syncZone(){
  const n = S.zones.size;
  g('#wZoneSummary').textContent = n === WZ.length ? 'ทุกเขต' : n === 1 ? WZ[[...S.zones][0]] : 'เลือก ' + n + ' เขต';
}
document.addEventListener('click', e => {
  const d = g('#wDdZone');
  if (d && d.open && !d.contains(e.target)) d.open = false;
});
g('#wQ').addEventListener('input', e => {
  S.q = e.target.value.trim(); g('#wQClear').hidden = !S.q; S.page = 1; drawTable();
});
g('#wQClear').addEventListener('click', () => {
  S.q = ''; g('#wQ').value = ''; g('#wQClear').hidden = true; S.page = 1; drawTable();
});
g('#wReset').addEventListener('click', () => {
  S.zones.clear(); WZ.forEach((_, i) => S.zones.add(i));
  g('#wZoneList').querySelectorAll('input').forEach(c => c.checked = true);
  S.q = ''; g('#wQ').value = ''; g('#wQClear').hidden = true;
  S.sort = {k:5, dir:-1}; S.page = 1;
  syncZone(); drawTable();
});

/* ---------- table ---------- */
/* key 5 = mode weight, 7 = kg per 1,000 baht — both derived from the active mode */
const WCOLS = [
  {k:0, t:() => 'ลำดับ',                    n:true,  w:'64px'},
  {k:1, t:() => 'สาขา',                     n:false},
  {k:2, t:() => 'เขต',                      n:false, w:'78px'},
  {k:3, t:() => 'น้ำหนักไก่ (กก./วัน)',      n:true},
  {k:4, t:() => 'น้ำหนักหมู (กก./วัน)',      n:true},
  {k:5, t:() => 'น้ำหนัก' + MODE_SHORT[mode()] + ' (กก./วัน)', n:true},
  {k:6, t:() => 'ยอดขาย' + MODE_SHORT[mode()] + ' (บาท/วัน)',  n:true},
  {k:7, t:() => 'กก./ยอดขาย 1,000 บาท',      n:true}
];
const cellVal = (b, k) => k === 0 ? b[0] : k === 1 ? b[1] : k === 2 ? b[2]
  : k === 3 ? b[3] : k === 4 ? b[4] : k === 5 ? wOf(b) : k === 6 ? sOf(b)
  : (sOf(b) > 0 ? wOf(b)/sOf(b)*1000 : 0);

function drawHead(){
  g('#wHead').innerHTML = WCOLS.map(c =>
    '<th class="' + (c.n ? 'n' : '') + '"' + (c.w ? ' style="width:' + c.w + '"' : '') +
    '><button type="button" data-wk="' + c.k + '">' + c.t() + '<span class="arw">▲▼</span></button></th>').join('');
}
g('#wHead').addEventListener('click', e => {
  const btn = e.target.closest('button'); if (!btn) return;
  const k = +btn.dataset.wk;
  S.sort = S.sort.k === k ? {k, dir:-S.sort.dir} : {k, dir:(k === 1 || k === 2) ? 1 : -1};
  S.page = 1; drawTable();
});

function wPagerRender(host, total, page, per, onPage, onPer){
  const pages = Math.max(1, Math.ceil(total/per));
  page = Math.min(page, pages);
  const from = total ? (page-1)*per+1 : 0, to = Math.min(total, page*per);
  let btns = '';
  const push = (lab, p, cur, dis) => btns += '<button type="button" data-p="' + p + '"' +
    (cur ? ' class="cur"' : '') + (dis ? ' disabled' : '') + '>' + lab + '</button>';
  push('‹', page-1, false, page === 1);
  const win = [];
  for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p-page) <= 1) win.push(p);
  let last = 0;
  win.forEach(p => { if (p-last > 1) btns += '<span style="color:var(--ink-3)">…</span>';
                     push(p, p, p === page, false); last = p; });
  push('›', page+1, false, page === pages);
  host.innerHTML = '<span class="num">แสดง ' + n0(from) + '–' + n0(to) + ' จาก ' + n0(total) + ' สาขา</span>' +
    '<span class="grow"></span>' + btns +
    '<label style="display:flex;align-items:center;gap:5px">ต่อหน้า<select>' +
    [25,50,100,250].map(v => '<option value="' + v + '"' + (v === per ? ' selected' : '') + '>' + v + '</option>').join('') +
    '<option value="99999"' + (per > 250 ? ' selected' : '') + '>ทั้งหมด</option></select></label>';
  host.querySelectorAll('button[data-p]').forEach(b =>
    b.addEventListener('click', () => onPage(Math.max(1, Math.min(pages, +b.dataset.p)))));
  host.querySelector('select').addEventListener('change', e => onPer(+e.target.value));
  return page;
}

function drawTable(){
  drawHead();
  const q = S.q.toLowerCase();
  let rows = WB.filter(b => S.zones.has(b[2]) && (!q || b[1].toLowerCase().includes(q)));
  const {k, dir} = S.sort;
  rows.sort((a, b) => {
    const r = (k === 1 || k === 2)
      ? (k === 1 ? coll(a[1], b[1]) : a[2]-b[2] || coll(a[1], b[1]))
      : cellVal(a, k) - cellVal(b, k);
    return (r || a[0]-b[0]) * dir;
  });

  g('#wFound').textContent = n0(rows.length);
  g('#wOf').textContent = rows.length === WB.length ? '(ทั้งเครือ)' : 'จาก ' + n0(WB.length) + ' สาขา';
  g('#wHead').querySelectorAll('th').forEach(th => {
    const kk = +th.querySelector('button').dataset.wk;
    if (kk === k){ th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending');
                   th.querySelector('.arw').textContent = dir > 0 ? '▲' : '▼'; }
    else { th.removeAttribute('aria-sort'); th.querySelector('.arw').textContent = '▲▼'; }
  });
  g('#wEmpty').hidden = rows.length > 0;
  g('#wTbl').hidden = rows.length === 0;
  S.page = wPagerRender(g('#wPager'), rows.length, S.page, S.per,
                        p => { S.page = p; drawTable(); }, v => { S.per = v; S.page = 1; drawTable(); });

  const st = stats(WB.map(wOf));
  const fence = st.q3 + 1.5*st.iqr, maxW = st.max;
  g('#wBody').innerHTML = rows.slice((S.page-1)*S.per, S.page*S.per).map(b => {
    const w = wOf(b), s = sOf(b), ratio = s > 0 ? w/s*1000 : 0;
    return '<tr class="' + (w > fence ? 'hi' : '') + '" data-w="' + ev(b[1]) + '">' +
      '<td class="n">' + b[0] + '</td>' +
      '<td class="name">' + ev(b[1]) + '</td>' +
      '<td>' + ev(WZ[b[2]]) + '</td>' +
      '<td class="n">' + n1(b[3]) + '</td>' +
      '<td class="n">' + n1(b[4]) + '</td>' +
      '<td class="n"><div class="bar-cell"><b>' + n1(w) + '</b>' +
        '<span class="minibar" style="width:' + (maxW ? (w/maxW*46).toFixed(1) : 0) + 'px"></span></div></td>' +
      '<td class="n">' + n0(s) + '</td>' +
      '<td class="n">' + n2(ratio) + '</td></tr>';
  }).join('');
}

/* ---------- boot ---------- */
function redraw(){
  drawKpis();
  drawTable();
  if (!ready()){ noChart(); return; }
  drawHist(); drawZone(); drawScatter(); drawTop();
}
function init(){
  if (ready()){
    Chart.defaults.font.family = '"Sarabun","Noto Sans Thai","IBM Plex Sans Thai","Leelawadee UI",Tahoma,"Segoe UI",system-ui,sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.color = '#4A5F73';
  }
  g('#wHdSrc').textContent = 'ข้อมูล: ยอดขาย_น้ำหนัก_รายวัน.xlsx · ' + n0(WB.length) + ' สาขา × 2 ประเภทสินค้า (' +
    n0(WB.length*2) + ' แถว) · น้ำหนักรวมทั้งเครือ ' +
    n0(WB.reduce((t, b) => t + b[3] + b[4], 0)) + ' กก./วัน';
  syncZone(); syncSeg(); drawKpis(); drawTable();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

let wrt;
addEventListener('resize', () => {
  clearTimeout(wrt);
  wrt = setTimeout(() => { if (document.body.dataset.view === 'weight' && ready()) redraw(); }, 160);
});
})();
