/**
 * ai-panel.js — แท็บ "ตรวจ & แก้ด้วย AI" ในหน้าพรีวิว
 *
 * ดูแลตั้งแต่สแกนหาจุดที่เพี้ยน, ไฮไลต์ในข้อความ, เรียก Gemini ผ่าน local server,
 * ไปจนถึงการยอมรับ/ปฏิเสธผลลัพธ์ทีละจุดหรือทั้งหมด
 */
import { scanIssues, summarizeIssues, validateSuggestion, REASON_LABELS } from '../core/issues.js';

const $ = (id) => document.getElementById(id);

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function createAiPanel(options) {
  const { client, getText, setText, onLog, toast, onApplied } = options;
  // สแกนหาจุดปัญหารันใน Web Worker (ฉีดเข้ามาจาก app.js) — ถ้าไม่ได้ส่งมาจะ fallback มาทำในเธรดนี้
  const scanText = options.scanText || (async (text, opts) => scanIssues(text, opts));

  const state = {
    issues: [],
    byId: new Map(),      // id -> { status, suggestion, error }
    rejected: new Set(),  // ข้อความที่ผู้ใช้ปฏิเสธไปแล้ว
    applied: [],          // [{ from, to }] ใช้ไฮไลต์จุดที่แก้แล้ว
    running: false,
    cancelled: false,
    scanned: false,
    model: '',
    fileName: '',
    job: null,
    tierFixes: { rule: [], ocr: [] },
    pendingRegions: [],
    ocrRejected: new Set(),
  };

  /* ---------------- สแกน ---------------- */
  let scanSeq = 0;

  async function scan() {
    const mySeq = ++scanSeq;
    const text = getText();
    const includeMedium = $('ai-include-medium').checked;
    $('ai-summary').textContent = 'กำลังสแกน…';
    let found = [];
    try {
      found = await scanText(text, { includeMedium, extraRegions: state.pendingRegions });
    } catch (err) {
      onLog('error', 'สแกนหาจุดปัญหาไม่สำเร็จ: ' + err.message);
      found = [];
    }
    if (mySeq !== scanSeq) return; // มีการสแกนใหม่ซ้อนเข้ามาแล้ว
    state.issues = found;
    state.byId = new Map();
    for (const issue of state.issues) {
      let entry = { status: 'pending', suggestion: '', error: '' };
      if (state.rejected.has(issue.text)) entry = { status: 'rejected', suggestion: '', error: '' };
      else if (client.hasCached(issue.text)) {
        entry = { status: 'suggested', suggestion: client.getCached(issue.text), error: '' };
      }
      state.byId.set(issue.id, entry);
    }
    state.scanned = true;
    render();
  }

  function entryOf(issue) {
    return state.byId.get(issue.id) || { status: 'pending', suggestion: '', error: '' };
  }

  /* ---------------- แสดงผล ---------------- */
  function render() {
    renderTierSummary();
    renderSummary();
    renderText();
    renderList();
  }

  function renderTierSummary() {
    const box = $('ai-tier-summary');
    const tiers = (state.job && state.job.tiers) || null;
    if (!tiers) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    const remaining = state.issues.filter((i) => {
      const st = entryOf(i).status;
      return st !== 'accepted';
    }).length;
    box.innerHTML =
      '<b>ผลการซ่อมอัตโนมัติของไฟล์นี้</b><br>' +
      '🟢 กฎภาษาไทย <b>' + (tiers.rule || 0) + '</b> จุด • ' +
      '🔵 OCR <b>' + (tiers.ocrApplied || 0) + '</b> จุด' +
      (tiers.ocrRejected ? ' (ไม่ผ่านเกณฑ์ ' + tiers.ocrRejected + ' จุด)' : '') + '<br>' +
      '🟡 เหลือให้ AI ช่วย <b>' + remaining + '</b> จุด' +
      (tiers.ocrCandidates ? ' • Tier 2 ตรวจพบทั้งหมด ' + tiers.ocrCandidates + ' จุด' : '');
  }

  function renderSummary() {
    const sum = summarizeIssues(state.issues);
    const pending = state.issues.filter((i) => entryOf(i).status === 'pending').length;
    const suggested = state.issues.filter((i) => entryOf(i).status === 'suggested').length;
    $('ai-summary').textContent = state.scanned
      ? 'พบ ' + sum.total + ' จุดที่น่าสงสัย' + (suggested ? ' • รอตัดสินใจ ' + suggested + ' จุด' : '')
      : 'ยังไม่ได้สแกน';
    $('ai-model-line').textContent =
      (state.fileName ? state.fileName + ' • ' : '') +
      (state.model ? 'โมเดล ' + state.model : 'ยังไม่ได้ตั้งค่า Gemini') +
      (sum.total ? ' • ไม่ซ้ำ ' + sum.unique + ' ช่วง' : '');
    const count = $('tab-ai-count');
    count.textContent = sum.total ? String(sum.total) : '';
    count.className = sum.total ? 'badge badge-warn' : 'badge';
    $('ai-fix-all').disabled = state.running || pending === 0;
    $('ai-bulk').classList.toggle('hidden', suggested === 0);
    $('ai-empty').classList.toggle('hidden', state.issues.length > 0 || state.tierFixes.ocr.length > 0);
    if (!state.issues.length && state.scanned) {
      $('ai-empty').textContent = 'ไม่พบจุดที่น่าสงสัยในข้อความนี้ 🎉';
    }
  }

  function renderText() {
    const text = getText();
    const ranges = [];
    for (const issue of state.issues) {
      const status = entryOf(issue).status;
      ranges.push({
        start: issue.index,
        end: issue.index + issue.length,
        cls: status === 'rejected' ? 'rejected' : '',
        id: issue.id,
      });
    }
    const markAll = (needle, cls, limit = 40) => {
      if (!needle || needle.length < 2) return;
      let from = 0;
      let idx;
      let count = 0;
      while ((idx = text.indexOf(needle, from)) !== -1 && count < limit) {
        ranges.push({ start: idx, end: idx + needle.length, cls, id: '' });
        from = idx + needle.length;
        count += 1;
      }
    };
    // สีตามวิธีที่ใช้แก้: เขียว = กฎภาษาไทย, ฟ้า = OCR, ม่วง = AI
    for (const fix of state.tierFixes.rule.slice(0, 200)) markAll(fix.to, 'rule');
    for (const fix of state.tierFixes.ocr) {
      if (!state.ocrRejected.has(fix.to)) markAll(fix.to, 'ocr');
    }
    for (const fix of state.applied) markAll(fix.to, 'ai');
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);

    let html = '';
    let cursor = 0;
    for (const range of ranges) {
      if (range.start < cursor) continue; // ซ้อนทับกัน ข้ามไป
      html += escapeHtml(text.slice(cursor, range.start));
      html +=
        '<mark class="' + range.cls + '"' + (range.id ? ' data-issue="' + range.id + '"' : '') + '>' +
        escapeHtml(text.slice(range.start, range.end)) +
        '</mark>';
      cursor = range.end;
    }
    html += escapeHtml(text.slice(cursor));
    $('ai-text').innerHTML = html;
  }

  function statusBadge(status) {
    switch (status) {
      case 'loading': return ['badge badge-run', 'กำลังถาม AI'];
      case 'suggested': return ['badge badge-warn', 'รอตัดสินใจ'];
      case 'accepted': return ['badge badge-ok', 'ยอมรับแล้ว'];
      case 'rejected': return ['badge', 'ปฏิเสธแล้ว'];
      case 'error': return ['badge badge-err', 'ผิดพลาด'];
      default: return ['badge', 'ยังไม่แก้'];
    }
  }

  function contextSnippet(issue) {
    const before = issue.context.slice(Math.max(0, issue.spotInContext - 40), issue.spotInContext);
    const after = issue.context.slice(
      issue.spotInContext + issue.length,
      issue.spotInContext + issue.length + 40
    );
    return (
      (issue.spotInContext > 40 ? '…' : '') + escapeHtml(before) +
      '<b>' + escapeHtml(issue.text) + '</b>' +
      escapeHtml(after) + (after.length === 40 ? '…' : '')
    );
  }

  function renderOcrCards(list) {
    for (const fix of state.tierFixes.ocr) {
      const rejected = state.ocrRejected.has(fix.to);
      const li = document.createElement('li');
      li.className = 'ai-issue is-ocr' + (rejected ? ' is-rejected' : '');
      const head = document.createElement('div');
      head.className = 'ai-issue-head';
      const badge = document.createElement('span');
      badge.className = 'badge badge-ocr';
      badge.textContent = rejected ? 'ยกเลิกผล OCR แล้ว' : 'OCR แก้ให้ (รอตรวจ)';
      head.appendChild(badge);
      const reason = document.createElement('span');
      reason.className = 'ai-issue-reason';
      reason.textContent = 'หน้า ' + fix.page + ' • ความมั่นใจ ' + fix.confidence + '%';
      head.appendChild(reason);
      li.appendChild(head);

      const diff = document.createElement('div');
      diff.className = 'ai-diff';
      diff.innerHTML =
        '<div class="ai-diff-row"><span class="ai-diff-tag">เดิม</span>' +
        '<span class="ai-diff-old">' + escapeHtml(fix.from) + '</span></div>' +
        '<div class="ai-diff-row"><span class="ai-diff-tag">ใหม่</span>' +
        '<span class="ai-diff-new">' + escapeHtml(fix.to) + '</span></div>';
      li.appendChild(diff);

      const actions = document.createElement('div');
      actions.className = 'ai-issue-actions';
      if (!rejected) {
        actions.appendChild(button('✓ ยอมรับ', () => {
          state.tierFixes.ocr = state.tierFixes.ocr.filter((f) => f !== fix);
          onLog('ok', 'ยอมรับผล OCR: “' + fix.from + '” → “' + fix.to + '”');
          render();
        }, 'btn btn-sm btn-primary'));
        actions.appendChild(button('✕ ปฏิเสธ (คืนค่าเดิม)', () => {
          const text = getText();
          const idx = text.indexOf(fix.to);
          if (idx === -1) {
            toast('ไม่พบข้อความที่ OCR แก้ไว้แล้ว');
            return;
          }
          setText(text.slice(0, idx) + fix.from + text.slice(idx + fix.to.length));
          state.ocrRejected.add(fix.to);
          onLog('warn', 'ปฏิเสธผล OCR และคืนข้อความเดิม: “' + fix.to + '” → “' + fix.from + '”');
          if (onApplied) onApplied();
          scan();
        }));
      }
      li.appendChild(actions);
      list.appendChild(li);
    }
  }

  function renderList() {
    const list = $('ai-issue-list');
    list.textContent = '';
    renderOcrCards(list);
    for (const issue of state.issues) {
      const entry = entryOf(issue);
      const li = document.createElement('li');
      li.className = 'ai-issue' + (entry.status === 'accepted' ? ' is-accepted' : '') +
        (entry.status === 'rejected' ? ' is-rejected' : '') +
        (entry.status === 'error' ? ' is-error' : '');
      li.dataset.issue = issue.id;

      const head = document.createElement('div');
      head.className = 'ai-issue-head';
      const [cls, label] = statusBadge(entry.status);
      const badge = document.createElement('span');
      badge.className = cls;
      badge.textContent = label;
      head.appendChild(badge);
      const reason = document.createElement('span');
      reason.className = 'ai-issue-reason';
      reason.textContent = issue.reasons.map((r) => REASON_LABELS[r] || r).join(' • ') + ' (บรรทัด ' + issue.line + ')';
      head.appendChild(reason);
      li.appendChild(head);

      const ctx = document.createElement('div');
      ctx.className = 'ai-issue-context';
      ctx.innerHTML = contextSnippet(issue);
      li.appendChild(ctx);

      if (entry.status === 'loading') {
        const wait = document.createElement('div');
        wait.innerHTML = '<span class="ai-spinner"></span> กำลังส่งให้ Gemini ช่วยเดาคำที่ถูกต้อง…';
        li.appendChild(wait);
      }

      if (entry.suggestion) {
        const diff = document.createElement('div');
        diff.className = 'ai-diff';
        diff.innerHTML =
          '<div class="ai-diff-row"><span class="ai-diff-tag">เดิม</span>' +
          '<span class="ai-diff-old">' + escapeHtml(issue.text) + '</span></div>' +
          '<div class="ai-diff-row"><span class="ai-diff-tag">ใหม่</span>' +
          '<span class="ai-diff-new">' + escapeHtml(entry.suggestion) + '</span></div>';
        li.appendChild(diff);
      }

      if (entry.error) {
        const err = document.createElement('div');
        err.className = 'ai-diff-row';
        err.innerHTML = '<span class="ai-diff-tag">ผล</span><span>' + escapeHtml(entry.error) + '</span>';
        li.appendChild(err);
      }

      const actions = document.createElement('div');
      actions.className = 'ai-issue-actions';
      if (entry.status === 'pending' || entry.status === 'error' || entry.status === 'rejected') {
        actions.appendChild(button('✨ แก้จุดนี้ด้วย AI', () => fixOne(issue)));
      }
      if (entry.status === 'suggested') {
        actions.appendChild(button('✓ ยอมรับ', () => accept(issue), 'btn btn-sm btn-primary'));
        actions.appendChild(button('✕ ปฏิเสธ', () => reject(issue)));
      }
      li.appendChild(actions);

      li.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        const mark = $('ai-text').querySelector('mark[data-issue="' + issue.id + '"]');
        if (mark) {
          for (const m of $('ai-text').querySelectorAll('mark.active')) m.classList.remove('active');
          mark.classList.add('active');
          mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      });
      list.appendChild(li);
    }
  }

  function button(text, onClick, className = 'btn btn-sm') {
    const b = document.createElement('button');
    b.className = className;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  /* ---------------- เรียก AI ---------------- */
  async function fixOne(issue, silent = false) {
    const entry = entryOf(issue);
    entry.status = 'loading';
    entry.error = '';
    state.byId.set(issue.id, entry);
    renderList();

    try {
      const res = await client.fixSpot(issue.text, issue.context, { model: state.model || undefined });
      const checked = validateSuggestion(issue.text, res.text);
      if (!checked.ok) {
        entry.status = 'error';
        entry.error = 'AI ตอบกลับมาแต่ใช้ไม่ได้: ' + checked.reason;
        if (!silent) onLog('warn', 'AI: ' + entry.error + ' (' + issue.text + ')');
      } else {
        entry.status = 'suggested';
        entry.suggestion = checked.text;
        client.remember(issue.text, checked.text);
        if (!silent) {
          onLog('ok', 'AI เสนอแก้ “' + issue.text + '” → “' + checked.text + '”' + (res.cached ? ' (จากแคช)' : ''));
        }
      }
    } catch (err) {
      entry.status = 'error';
      entry.error = err.status === 428
        ? 'ยังไม่ได้ตั้งค่า Gemini API key (ตั้งได้ในหน้าตั้งค่า)'
        : err.message;
      onLog('error', 'AI: ' + entry.error);
    }
    state.byId.set(issue.id, entry);
    render();
    return entry;
  }

  function pendingIssues() {
    return state.issues.filter((i) => {
      const st = entryOf(i).status;
      return st === 'pending' || st === 'error';
    });
  }

  function showFixAllConfirm() {
    const targets = pendingIssues();
    if (!targets.length) return;
    const plan = client.plan(targets.map((i) => i.text));
    const batches = Math.ceil(plan.calls / client.batchSize) || 0;
    const box = $('ai-confirm');
    box.classList.remove('hidden');
    box.innerHTML = '';
    const info = document.createElement('div');
    info.innerHTML =
      '<b>ก่อนเริ่ม: จะเรียก Gemini ทั้งหมด ' + batches + ' ครั้ง</b><br>' +
      '• จุดที่จะแก้ ' + plan.total + ' จุด' +
      (plan.cached ? ' (ซ้ำ/เคยแก้แล้ว ' + plan.cached + ' จุด ใช้ผลเดิมไม่เรียกใหม่)' : '') + '<br>' +
      '• รวมส่งเป็นชุด ชุดละไม่เกิน ' + client.batchSize + ' จุด (' + plan.calls + ' จุดที่ต้องถามจริง)<br>' +
      '• โมเดล ' + (state.model || 'ค่าเริ่มต้นของเซิร์ฟเวอร์') + ' • ส่งพร้อมกันสูงสุด ' + client.concurrency + ' คำขอ<br>' +
      '• ส่งเฉพาะช่วงข้อความที่เพี้ยนพร้อมย่อหน้ารอบ ๆ ไปยัง Google';
    box.appendChild(info);
    const actions = document.createElement('div');
    actions.className = 'ai-confirm-actions';
    actions.appendChild(button('เริ่มแก้ทั้งหมด', () => {
      box.classList.add('hidden');
      runFixAll(targets);
    }, 'btn btn-sm btn-primary'));
    actions.appendChild(button('ยกเลิก', () => box.classList.add('hidden')));
    box.appendChild(actions);
  }

  /** ใส่ผลลัพธ์ที่ได้จาก AI ลงในทุกจุดที่มีข้อความเดียวกัน */
  function applySuggestionToIssues(issues, suggestion, silent) {
    let ok = 0;
    let failed = 0;
    for (const issue of issues) {
      const entry = entryOf(issue);
      const checked = validateSuggestion(issue.text, suggestion);
      if (!checked.ok) {
        entry.status = 'error';
        entry.error = 'AI ตอบกลับมาแต่ใช้ไม่ได้: ' + checked.reason;
        failed += 1;
      } else {
        entry.status = 'suggested';
        entry.suggestion = checked.text;
        entry.source = 'ai';
        client.remember(issue.text, checked.text);
        ok += 1;
      }
      state.byId.set(issue.id, entry);
    }
    if (!silent && ok) onLog('ok', 'AI เสนอแก้ ' + ok + ' จุด');
    return { ok, failed };
  }

  async function runFixAll(targets) {
    state.running = true;
    state.cancelled = false;
    $('ai-stop').classList.remove('hidden');
    $('ai-run-progress').classList.remove('hidden');
    renderSummary();

    // จัดกลุ่มตามข้อความ เพื่อถามครั้งเดียวต่อหนึ่งข้อความที่ซ้ำกัน
    const bySpot = new Map();
    for (const issue of targets) {
      const list = bySpot.get(issue.text) || [];
      list.push(issue);
      bySpot.set(issue.text, list);
    }

    // จุดที่เคยถามไปแล้ว ใช้ผลจากแคชได้เลย
    const pending = [];
    for (const [spot, issues] of bySpot) {
      if (client.hasCached(spot)) applySuggestionToIssues(issues, client.getCached(spot), true);
      else pending.push(spot);
    }

    const batchSize = Math.max(1, client.batchSize);
    const batches = [];
    for (let i = 0; i < pending.length; i += batchSize) batches.push(pending.slice(i, i + batchSize));

    let done = targets.length - pending.reduce((sum, spot) => sum + bySpot.get(spot).length, 0);
    let failed = 0;
    let requests = 0;
    const update = () => {
      const pct = targets.length ? Math.round((done / targets.length) * 100) : 100;
      $('ai-progress-bar').style.width = pct + '%';
      $('ai-progress-label').textContent =
        'แก้แล้ว ' + done + ' / ' + targets.length + ' จุด' +
        (failed ? ' • มีปัญหา ' + failed + ' จุด' : '') +
        ' • ส่งไปแล้ว ' + requests + ' / ' + batches.length + ' ชุด';
    };
    update();
    onLog('info', 'AI: เริ่มแก้ ' + targets.length + ' จุด โดยรวมเป็น ' + batches.length + ' ชุด (ชุดละไม่เกิน ' + batchSize + ' จุด)');
    render();

    await Promise.all(
      batches.map(async (batch) => {
        if (state.cancelled) return;
        // ทำเครื่องหมายว่ากำลังถามอยู่
        for (const spot of batch) {
          for (const issue of bySpot.get(spot)) {
            const entry = entryOf(issue);
            entry.status = 'loading';
            entry.error = '';
            state.byId.set(issue.id, entry);
          }
        }
        renderList();

        const items = batch.map((spot, index) => ({
          id: 'spot-' + index + '-' + spot.length,
          spot,
          context: (bySpot.get(spot)[0] || {}).context || spot,
        }));
        try {
          const results = await client.fixBatch(items, { model: state.model || undefined });
          requests += 1;
          for (const item of items) {
            const issues = bySpot.get(item.spot);
            const result = results.get(item.id);
            if (!result) {
              for (const issue of issues) {
                const entry = entryOf(issue);
                entry.status = 'error';
                entry.error = 'AI ไม่ได้ตอบผลของจุดนี้กลับมา';
                state.byId.set(issue.id, entry);
                failed += 1;
              }
            } else {
              const applied = applySuggestionToIssues(issues, result.text, true);
              failed += applied.failed;
            }
            done += issues.length;
          }
        } catch (err) {
          requests += 1;
          const message = err.status === 428
            ? 'ยังไม่ได้ตั้งค่า Gemini API key (ตั้งได้ในหน้าตั้งค่า)'
            : err.message;
          onLog('error', 'AI: ' + message);
          for (const spot of batch) {
            for (const issue of bySpot.get(spot)) {
              const entry = entryOf(issue);
              entry.status = 'error';
              entry.error = message;
              state.byId.set(issue.id, entry);
              failed += 1;
              done += 1;
            }
          }
        }
        update();
        render();
      })
    );

    state.running = false;
    $('ai-stop').classList.add('hidden');
    onLog(failed ? 'warn' : 'ok', 'AI: จบการแก้ทั้งหมด — สำเร็จ ' + (done - failed) + ' จุด' + (failed ? ', มีปัญหา ' + failed + ' จุด' : '') + ' โดยใช้ ' + requests + ' คำขอ');
    toast(state.cancelled ? 'หยุดการแก้ด้วย AI แล้ว' : 'AI เสนอผลแก้ไขครบแล้ว — ตรวจแล้วกดยอมรับได้เลย');
    render();
    setTimeout(() => $('ai-run-progress').classList.add('hidden'), 1500);
  }

  /* ---------------- ยอมรับ / ปฏิเสธ ---------------- */
  function applyReplacements(replacements) {
    // แทนที่จากท้ายไปหน้า เพื่อไม่ให้ตำแหน่งของจุดอื่นเลื่อน
    let text = getText();
    const sorted = [...replacements].sort((a, b) => b.index - a.index);
    for (const rep of sorted) {
      if (text.slice(rep.index, rep.index + rep.length) !== rep.from) continue;
      text = text.slice(0, rep.index) + rep.to + text.slice(rep.index + rep.length);
      state.applied.push({ from: rep.from, to: rep.to });
    }
    setText(text);
    if (onApplied) onApplied();
  }

  function accept(issue) {
    const entry = entryOf(issue);
    if (!entry.suggestion) return;
    applyReplacements([{ index: issue.index, length: issue.length, from: issue.text, to: entry.suggestion }]);
    onLog('ok', 'ยอมรับการแก้ “' + issue.text + '” → “' + entry.suggestion + '”');
    state.rejected.delete(issue.text);
    scan();
  }

  function reject(issue) {
    state.rejected.add(issue.text);
    const entry = entryOf(issue);
    entry.status = 'rejected';
    state.byId.set(issue.id, entry);
    render();
  }

  function acceptAll() {
    const reps = [];
    for (const issue of state.issues) {
      const entry = entryOf(issue);
      if (entry.status === 'suggested' && entry.suggestion) {
        reps.push({ index: issue.index, length: issue.length, from: issue.text, to: entry.suggestion });
      }
    }
    if (!reps.length) return;
    applyReplacements(reps);
    onLog('ok', 'ยอมรับการแก้ทั้งหมด ' + reps.length + ' จุด');
    toast('ยอมรับการแก้ ' + reps.length + ' จุดแล้ว');
    scan();
  }

  function rejectAll() {
    let count = 0;
    for (const issue of state.issues) {
      const entry = entryOf(issue);
      if (entry.status === 'suggested') {
        state.rejected.add(issue.text);
        entry.status = 'rejected';
        state.byId.set(issue.id, entry);
        count += 1;
      }
    }
    if (count) {
      onLog('info', 'ปฏิเสธการแก้ ' + count + ' จุด');
      render();
    }
  }

  /* ---------------- ผูกอีเวนต์ ---------------- */
  $('ai-rescan').addEventListener('click', () => scan());
  $('ai-include-medium').addEventListener('change', () => scan());
  $('ai-fix-all').addEventListener('click', showFixAllConfirm);
  $('ai-stop').addEventListener('click', () => {
    state.cancelled = true;
    $('ai-stop').classList.add('hidden');
    onLog('warn', 'AI: ขอหยุดการแก้ทั้งหมด (งานที่ส่งไปแล้วจะทำต่อจนจบ)');
  });
  $('ai-accept-all').addEventListener('click', acceptAll);
  $('ai-reject-all').addEventListener('click', rejectAll);

  return {
    /** เรียกเมื่อเปิดพรีวิวไฟล์ใหม่ */
    openFor(job, model) {
      state.issues = [];
      state.byId = new Map();
      state.rejected = new Set();
      state.applied = [];
      state.scanned = false;
      state.fileName = job ? job.file.name : '';
      state.model = model || '';
      state.job = job || null;
      state.tierFixes = {
        rule: (job && job.ruleFixes) || [],
        ocr: ((job && job.ocrFixes) || []).slice(),
      };
      state.pendingRegions = (job && job.pendingRegions) || [];
      state.ocrRejected = new Set();
      $('ai-confirm').classList.add('hidden');
      $('ai-run-progress').classList.add('hidden');
      $('ai-empty').textContent = 'กด “สแกนใหม่” เพื่อค้นหาจุดที่อาจเพี้ยนจาก font encoding';
      return scan();
    },
    /** เรียกเมื่อสลับมาที่แท็บนี้ หรือข้อความถูกแก้จากที่อื่น */
    refresh() {
      return scan();
    },
    /** จำนวนจุดที่พบล่าสุด (ใช้อัปเดตป้ายในรายการไฟล์) */
    issueCount() {
      return state.issues.length;
    },
    setModel(model) {
      state.model = model;
      renderSummary();
    },
    isRunning() {
      return state.running;
    },
  };
}

/** นับจำนวนจุดที่น่าสงสัย (ใช้แสดงในรายการไฟล์) */
export function countIssues(text) {
  return scanIssues(text).length;
}
