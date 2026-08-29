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
      found = await scanText(text, { includeMedium });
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
    renderSummary();
    renderText();
    renderList();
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
    $('ai-empty').classList.toggle('hidden', state.issues.length > 0);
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
    for (const fix of state.applied) {
      let from = 0;
      let idx;
      while ((idx = text.indexOf(fix.to, from)) !== -1) {
        ranges.push({ start: idx, end: idx + fix.to.length, cls: 'fixed', id: '' });
        from = idx + fix.to.length;
      }
    }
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

  function renderList() {
    const list = $('ai-issue-list');
    list.textContent = '';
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
    const box = $('ai-confirm');
    box.classList.remove('hidden');
    box.innerHTML = '';
    const info = document.createElement('div');
    info.innerHTML =
      '<b>ก่อนเริ่ม: จะเรียก Gemini ทั้งหมด ' + plan.calls + ' ครั้ง</b><br>' +
      '• จุดที่จะแก้ ' + plan.total + ' จุด' +
      (plan.cached ? ' (ซ้ำ/เคยแก้แล้ว ' + plan.cached + ' จุด ใช้ผลเดิมไม่เรียกใหม่)' : '') + '<br>' +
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

  async function runFixAll(targets) {
    state.running = true;
    state.cancelled = false;
    $('ai-stop').classList.remove('hidden');
    $('ai-run-progress').classList.remove('hidden');
    renderSummary();

    let done = 0;
    let failed = 0;
    const update = () => {
      const pct = targets.length ? Math.round((done / targets.length) * 100) : 100;
      $('ai-progress-bar').style.width = pct + '%';
      $('ai-progress-label').textContent =
        'แก้แล้ว ' + done + ' / ' + targets.length + ' จุด' +
        (failed ? ' • มีปัญหา ' + failed + ' จุด' : '') +
        ' • เรียก Gemini ไปแล้ว ' + client.calls + ' ครั้ง';
    };
    update();
    onLog('info', 'AI: เริ่มแก้ทั้งหมด ' + targets.length + ' จุด');

    // client จำกัดจำนวนคำขอพร้อมกันไว้แล้ว จึงปล่อยทุกงานเข้าคิวได้เลย
    await Promise.all(
      targets.map(async (issue) => {
        if (state.cancelled) return;
        const entry = await fixOne(issue, true);
        if (entry.status === 'error') failed += 1;
        done += 1;
        update();
      })
    );

    state.running = false;
    $('ai-stop').classList.add('hidden');
    onLog(failed ? 'warn' : 'ok', 'AI: แก้ครบแล้ว ' + done + ' จุด' + (failed ? ' (มีปัญหา ' + failed + ' จุด)' : ''));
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
