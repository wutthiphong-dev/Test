/**
 * app.js — ส่วนติดต่อผู้ใช้ทั้งหมด: คิวงาน, ความคืบหน้า, พรีวิว/แก้ไข, ส่งออกไฟล์
 */
import { openPdf } from './pdfjs.js';
import { convertPdf, DEFAULT_SETTINGS, isCancelled } from './core/convert.js';
import { createImageExtractor } from './images.js';
import { OcrEngine } from './ocr.js';
import { renderMarkdown } from './ui/markdown-view.js';
import { AiClient } from './ai-client.js';
import { runConversion, CancelledError, cleanTextInWorker, scanTextInWorker } from './worker-client.js';
import { createAiPanel, countIssues } from './ui/ai-panel.js';
import {
  buildZip,
  downloadBlob,
  downloadMarkdown,
  pickDirectory,
  safeFileName,
  saveToDirectory,
  supportsFileSystemAccess,
  uniqueName,
} from './export.js';

const $ = (id) => document.getElementById(id);
const MAX_LOG_LINES = 3000;

const state = {
  jobs: [],
  running: false,
  cancelling: false,
  usedNames: new Set(),
  dirHandle: null,
  ocr: null,
  seq: 0,
  previewJob: null,
  aiClient: null,
  aiPanel: null,
  aiStatus: null,
};

/* ================================================================
   log
   ================================================================ */
const TAGS = { info: 'ข้อมูล', ok: 'สำเร็จ', warn: 'เตือน', error: 'ผิดพลาด' };

function log(level, message) {
  const body = $('log-body');
  const line = document.createElement('div');
  line.className = 'log-line log-' + level;
  const time = new Date().toLocaleTimeString('th-TH', { hour12: false });
  line.innerHTML =
    '<span class="log-time"></span><span class="log-tag"></span><span class="log-msg"></span>';
  line.children[0].textContent = time;
  line.children[1].textContent = TAGS[level] || level;
  line.children[2].textContent = message;
  body.appendChild(line);
  while (body.childElementCount > MAX_LOG_LINES) body.removeChild(body.firstChild);
  $('log-count').textContent = String(body.childElementCount);
  if ($('log-autoscroll').checked) body.scrollTop = body.scrollHeight;
}

function toast(message, ms = 2600) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ================================================================
   ธีม + ตั้งค่า
   ================================================================ */
const SETTING_IDS = [
  'removeHeaderFooter', 'removePageNumbers', 'detectTables', 'mergeParagraphs',
  'repairThai', 'cleanThaiSpacing', 'detectBold', 'extractImages', 'pageMarkers', 'verboseLog',
  'headingSensitivity', 'concurrency', 'ocr', 'ocrMode', 'ocrLang',
  // ลำดับขั้นการซ่อมข้อความ (Tier 2/3) และขนาดชุดของ Tier 4
  'detectMissingGlyphs', 'widthTolerance', 'ocrRegions', 'ocrConfidence',
  'ocrRegionConcurrency', 'maxOcrRegions', 'aiBatchSize',
];

function readSettings() {
  const out = {};
  for (const id of SETTING_IDS) {
    const el = $('set-' + id);
    if (!el) continue;
    out[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  out.concurrency = Math.max(1, Math.min(4, parseInt(out.concurrency, 10) || 2));
  return out;
}

function saveSettings() {
  try {
    localStorage.setItem('pdf2md-settings', JSON.stringify(readSettings()));
  } catch {
    /* โหมดส่วนตัวอาจเขียน localStorage ไม่ได้ */
  }
}

function restoreSettings() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem('pdf2md-settings') || 'null');
  } catch {
    saved = null;
  }
  if (saved) {
    for (const id of SETTING_IDS) {
      const el = $('set-' + id);
      if (!el || !(id in saved)) continue;
      if (el.type === 'checkbox') el.checked = !!saved[id];
      else el.value = saved[id];
    }
  }
  for (const id of SETTING_IDS) {
    const el = $('set-' + id);
    if (el) el.addEventListener('change', saveSettings);
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme-toggle').textContent = theme === 'dark' ? '☀️' : '🌙';
  try {
    localStorage.setItem('pdf2md-theme', theme);
  } catch {
    /* ไม่เป็นไร */
  }
}

function initTheme() {
  let theme = null;
  try {
    theme = localStorage.getItem('pdf2md-theme');
  } catch {
    theme = null;
  }
  if (!theme) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  applyTheme(theme);
  $('theme-toggle').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
}

/* ================================================================
   คิวไฟล์
   ================================================================ */
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function addFiles(fileList) {
  const files = [...fileList].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  const skipped = fileList.length - files.length;
  if (skipped > 0) log('warn', 'ข้ามไฟล์ที่ไม่ใช่ PDF จำนวน ' + skipped + ' ไฟล์');

  let added = 0;
  for (const file of files) {
    const duplicate = state.jobs.some((j) => j.file.name === file.name && j.file.size === file.size);
    if (duplicate) {
      log('warn', 'ข้ามไฟล์ซ้ำ: ' + file.name);
      continue;
    }
    state.seq += 1;
    const base = safeFileName(file.name);
    const job = {
      id: 'job-' + state.seq,
      file,
      baseName: uniqueName(base, state.usedNames),
      status: 'queued',
      progress: 0,
      pageInfo: '',
      markdown: '',
      originalMarkdown: '',
      edited: false,
      warnings: [],
      images: [],
      stats: null,
      issueCount: 0,
      tiers: null,
      ocrFixes: [],
      ruleFixes: [],
      pendingRegions: [],
      error: null,
      cancel: null,
      imageUrls: new Map(),
    };
    job.outName = job.baseName + '.md';
    state.jobs.push(job);
    added += 1;
  }

  if (added) {
    log('info', 'เพิ่มไฟล์เข้าคิว ' + added + ' ไฟล์ (รวมทั้งหมด ' + state.jobs.length + ' ไฟล์)');
    renderJobs();
    updateControls();
  }
}

function statusBadge(job) {
  switch (job.status) {
    case 'queued': return ['badge', 'รอคิว'];
    case 'running': return ['badge badge-run', 'กำลังแปลง'];
    case 'done': return ['badge badge-ok', job.edited ? 'แก้ไขแล้ว' : 'สำเร็จ'];
    case 'error': return ['badge badge-err', 'ล้มเหลว'];
    case 'cancelled': return ['badge badge-warn', 'ยกเลิกแล้ว'];
    default: return ['badge', job.status];
  }
}

function renderJobs() {
  const list = $('file-list');
  list.textContent = '';
  for (const job of state.jobs) list.appendChild(renderJob(job));
  $('file-count').textContent = String(state.jobs.length);
  $('file-section').classList.toggle('hidden', state.jobs.length === 0);
}

function renderJob(job) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.id = job.id;

  const main = document.createElement('div');
  main.className = 'file-main';
  const name = document.createElement('div');
  name.className = 'file-name';
  name.textContent = job.file.name;
  const meta = document.createElement('div');
  meta.className = 'file-meta';
  const [badgeClass, badgeText] = statusBadge(job);
  const badge = document.createElement('span');
  badge.className = badgeClass;
  badge.textContent = badgeText;
  meta.appendChild(badge);
  const size = document.createElement('span');
  size.textContent = formatSize(job.file.size);
  meta.appendChild(size);
  if (job.pageInfo) {
    const pages = document.createElement('span');
    pages.textContent = job.pageInfo;
    meta.appendChild(pages);
  }
  if (job.stats) {
    const s = document.createElement('span');
    s.textContent = job.stats.chars.toLocaleString('th-TH') + ' ตัวอักษร';
    meta.appendChild(s);
    if (job.stats.removedLines) {
      const r = document.createElement('span');
      r.textContent = 'ตัด header/footer ' + job.stats.removedLines + ' บรรทัด';
      meta.appendChild(r);
    }
    if (job.images.length) {
      const im = document.createElement('span');
      im.textContent = 'รูปภาพ ' + job.images.length + ' ไฟล์';
      meta.appendChild(im);
    }
    const tiers = job.tiers;
    if (tiers && (tiers.rule || tiers.ocrApplied)) {
      if (tiers.rule) {
        const t1 = document.createElement('span');
        t1.className = 'badge badge-ok';
        t1.textContent = 'กฎภาษาไทย ' + tiers.rule + ' จุด';
        meta.appendChild(t1);
      }
      if (tiers.ocrApplied) {
        const t3 = document.createElement('span');
        t3.className = 'badge badge-ocr';
        t3.textContent = 'OCR ' + tiers.ocrApplied + ' จุด';
        meta.appendChild(t3);
      }
    }
    if (job.issueCount) {
      const iss = document.createElement('span');
      iss.className = 'badge badge-warn';
      iss.textContent = 'เหลือให้ AI ' + job.issueCount + ' จุด';
      meta.appendChild(iss);
    }
  }
  main.appendChild(name);
  main.appendChild(meta);
  li.appendChild(main);

  const actions = document.createElement('div');
  actions.className = 'file-actions';
  if (job.status === 'done') {
    actions.appendChild(button('👁 ดู / แก้ไข', 'btn btn-sm', () => openPreview(job)));
    actions.appendChild(button('⬇ .md', 'btn btn-sm', () => {
      downloadMarkdown(job.markdown, job.outName);
      log('ok', 'ดาวน์โหลด ' + job.outName);
    }));
  }
  if (job.status === 'running') {
    actions.appendChild(button('ยกเลิก', 'btn btn-sm btn-danger', () => cancelJob(job)));
  }
  if (job.status === 'queued' || job.status === 'error' || job.status === 'cancelled' || job.status === 'done') {
    actions.appendChild(button('ลบ', 'btn btn-sm', () => removeJob(job)));
  }
  li.appendChild(actions);

  const prog = document.createElement('div');
  prog.className = 'file-progress progress';
  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  if (job.status === 'done') fill.classList.add('done');
  if (job.status === 'error') fill.classList.add('error');
  fill.style.width = Math.round(job.progress * 100) + '%';
  prog.appendChild(fill);
  li.appendChild(prog);

  if (job.error) {
    const err = document.createElement('div');
    err.className = 'file-err';
    err.textContent = '❌ ' + job.error;
    li.appendChild(err);
  }
  const warns = job.warnings.filter((w) => w.type !== 'low-text').slice(0, 4);
  const lowText = job.warnings.filter((w) => w.type === 'low-text');
  if (lowText.length) {
    warns.push({
      message:
        'มี ' + lowText.length + ' หน้าที่สกัดข้อความได้น้อย (เช่น หน้า ' +
        lowText.slice(0, 5).map((w) => w.page).join(', ') + ') อาจเป็นหน้าที่สแกนมาเป็นภาพ',
    });
  }
  for (const w of warns) {
    const el = document.createElement('div');
    el.className = 'file-warn';
    el.textContent = '⚠️ ' + w.message;
    li.appendChild(el);
  }
  return li;
}

function button(text, className, onClick) {
  const b = document.createElement('button');
  b.className = className;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function updateJobView(job) {
  const old = document.getElementById(job.id);
  if (!old) return renderJobs();
  const fresh = renderJob(job);
  old.replaceWith(fresh);
}

function removeJob(job) {
  if (job.status === 'running') return;
  releaseJobUrls(job);
  state.jobs = state.jobs.filter((j) => j !== job);
  renderJobs();
  updateControls();
  updateOverall();
}

function releaseJobUrls(job) {
  for (const url of job.imageUrls.values()) URL.revokeObjectURL(url);
  job.imageUrls.clear();
}

/* ================================================================
   ความคืบหน้ารวม
   ================================================================ */
function updateOverall() {
  const jobs = state.jobs;
  const total = jobs.length;
  const done = jobs.filter((j) => j.status === 'done').length;
  const failed = jobs.filter((j) => j.status === 'error' || j.status === 'cancelled').length;
  const sum = jobs.reduce((s, j) => s + (j.status === 'done' || j.status === 'error' || j.status === 'cancelled' ? 1 : j.progress), 0);
  const pct = total ? Math.round((sum / total) * 100) : 0;
  $('overall-bar').style.width = pct + '%';
  $('overall-pct').textContent = pct + '%';
  if (!total) $('overall-label').textContent = 'ยังไม่มีไฟล์ในคิว';
  else if (state.running) $('overall-label').textContent = 'กำลังแปลง… เสร็จแล้ว ' + done + ' / ' + total + ' ไฟล์';
  else if (done + failed === total && total > 0) $('overall-label').textContent = 'เสร็จสิ้น — สำเร็จ ' + done + ' ไฟล์, มีปัญหา ' + failed + ' ไฟล์';
  else $('overall-label').textContent = 'พร้อมแปลง ' + total + ' ไฟล์';
}

function updateControls() {
  const hasQueued = state.jobs.some((j) => j.status === 'queued');
  const hasDone = state.jobs.some((j) => j.status === 'done');
  $('start-btn').disabled = state.running || !hasQueued;
  $('cancel-btn').disabled = !state.running;
  $('clear-btn').disabled = state.running || state.jobs.length === 0;
  $('export-zip').disabled = !hasDone;
  $('save-folder').disabled = !hasDone || !supportsFileSystemAccess();
  updateOverall();
}

/* ================================================================
   การแปลงหนึ่งไฟล์
   ================================================================ */
function describeError(err) {
  const name = err && err.name;
  if (name === 'PasswordException') return 'ไฟล์นี้ถูกล็อกด้วยรหัสผ่าน จึงข้ามไป';
  if (name === 'InvalidPDFException') return 'ไฟล์เสียหรือไม่ใช่ PDF ที่ถูกต้อง';
  if (name === 'MissingPDFException') return 'เปิดไฟล์ไม่ได้ (ไฟล์อาจถูกย้ายหรือถูกลบ)';
  if (name === 'UnexpectedResponseException') return 'อ่านไฟล์ไม่สำเร็จ';
  return (err && err.message) || 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ';
}

/** แปลงด้วย Web Worker — เส้นทางปกติ งานหนักทั้งหมดอยู่นอก main thread */
function convertInWorker(job, settings, onProgress, onLog) {
  const run = runConversion(
    job.file,
    {
      removeHeaderFooter: settings.removeHeaderFooter,
      removePageNumbers: settings.removePageNumbers,
      detectTables: settings.detectTables,
      mergeParagraphs: settings.mergeParagraphs,
      repairThai: settings.repairThai,
      cleanThaiSpacing: settings.cleanThaiSpacing,
      detectMissingGlyphs: settings.detectMissingGlyphs,
      widthTolerance: Number(settings.widthTolerance) || 0.18,
      ocrRegions: settings.ocrRegions,
      ocrConfidence: Number(settings.ocrConfidence) || 70,
      ocrRegionConcurrency: Number(settings.ocrRegionConcurrency) || 2,
      maxOcrRegions: Number(settings.maxOcrRegions) || 80,
      ocrLang: settings.ocrLang,
      detectBold: settings.detectBold,
      extractImages: settings.extractImages,
      pageMarkers: settings.pageMarkers,
      headingSensitivity: settings.headingSensitivity,
      verboseLog: settings.verboseLog,
      baseName: job.baseName,
    },
    {
      onLog: (level, message) => onLog(level, message),
      onProgress,
      onOpened: (numPages) => onLog('info', 'เปิดไฟล์สำเร็จ ' + numPages + ' หน้า (ประมวลผลใน Web Worker)'),
    }
  );
  job.cancel = (reason) => run.cancel(reason);
  return run.promise;
}

/** แปลงบน main thread — ใช้เฉพาะตอนเปิด OCR เพราะ tesseract.js ต้องใช้ canvas ของหน้าเว็บ */
async function convertOnMainThread(job, settings, onProgress, onLog) {
  const controller = new AbortController();
  job.cancel = () => controller.abort();
  let loadingTask = null;
  let pdfDoc = null;
  try {
    const buffer = await job.file.arrayBuffer();
    if (controller.signal.aborted) throw abortError();

    loadingTask = openPdf(new Uint8Array(buffer));
    controller.signal.addEventListener('abort', () => {
      try {
        loadingTask.destroy();
      } catch {
        /* ไม่เป็นไร */
      }
    }, { once: true });

    pdfDoc = await loadingTask.promise;
    onLog('info', 'เปิดไฟล์สำเร็จ ' + pdfDoc.numPages + ' หน้า (โหมด OCR ทำงานบนหน้าเว็บ)');

    const hooks = {};
    if (settings.extractImages) hooks.getImages = createImageExtractor({ baseName: job.baseName });
    if (!state.ocr) state.ocr = new OcrEngine({ lang: settings.ocrLang, onLog: (lv, m) => log(lv, m) });
    hooks.ocrPage = (page) => state.ocr.recognizePage(page);

    const result = await convertPdf({
      pdfDoc,
      settings: {
        ...DEFAULT_SETTINGS,
        removeHeaderFooter: settings.removeHeaderFooter,
        removePageNumbers: settings.removePageNumbers,
        detectTables: settings.detectTables,
        mergeParagraphs: settings.mergeParagraphs,
        repairThai: settings.repairThai,
        cleanThaiSpacing: settings.cleanThaiSpacing,
        detectMissingGlyphs: settings.detectMissingGlyphs,
        widthTolerance: Number(settings.widthTolerance) || 0.18,
        ocrRegions: false, // โหมด OCR ทั้งหน้าอยู่แล้ว ไม่ต้อง OCR ซ้ำเป็นจุด ๆ
        detectBold: settings.detectBold,
        extractImages: settings.extractImages,
        pageMarkers: settings.pageMarkers,
        headingSensitivity: settings.headingSensitivity,
        verboseLog: settings.verboseLog,
        ocr: true,
        ocrMode: settings.ocrMode,
      },
      hooks,
      signal: controller.signal,
      onLog,
      onProgress,
    });
    return { ...result, issueCount: countIssues(result.markdown) };
  } finally {
    try {
      if (pdfDoc) await pdfDoc.destroy();
      else if (loadingTask) await loadingTask.destroy();
    } catch {
      /* ไม่เป็นไร */
    }
  }
}

async function runJob(job, settings) {
  job.status = 'running';
  job.error = null;
  job.progress = 0;
  job.pageInfo = '';
  updateJobView(job);
  updateOverall();
  log('info', '▶ เริ่มแปลง: ' + job.file.name + ' (' + formatSize(job.file.size) + ')');

  const started = performance.now();
  const onLog = (level, message) => log(level, job.file.name + ': ' + message);

  // วาดความคืบหน้าไม่เกิน ~8 ครั้งต่อวินาที ไม่งั้นการ re-render เองจะกินเวลาตอนไฟล์หลายพันหน้า
  let lastPaint = 0;
  const onProgress = ({ page, total, phase }) => {
    job.progress = total ? Math.min(0.99, page / total) : 0;
    job.pageInfo =
      phase === 'ocr' ? 'OCR หน้า ' + page + ' / ' + total
        : phase === 'analyze' ? 'กำลังวิเคราะห์ header/footer'
          : phase === 'markdown' ? 'กำลังสร้าง Markdown'
            : phase === 'cleanup' ? 'กำลังทำความสะอาดข้อความ'
              : phase === 'scan' ? 'กำลังตรวจหาจุดที่น่าสงสัย'
                : 'หน้า ' + page + ' / ' + total;
    const nowMs = performance.now();
    if (nowMs - lastPaint < 120 && phase === 'extract') return;
    lastPaint = nowMs;
    updateJobView(job);
    updateOverall();
  };

  try {
    const result = settings.ocr
      ? await convertOnMainThread(job, settings, onProgress, onLog)
      : await convertInWorker(job, settings, onProgress, onLog);

    job.markdown = result.markdown;
    job.originalMarkdown = result.markdown;
    job.warnings = result.warnings;
    job.stats = result.stats;
    job.images = result.images || [];
    job.issueCount = result.issueCount || 0;
    job.tiers = (result.stats && result.stats.tiers) || null;
    job.ocrFixes = (result.stats && result.stats.ocrFixes) || [];
    job.ruleFixes = (result.stats && result.stats.ruleFixes) || [];
    job.pendingRegions = result.pendingRegions || [];
    job.status = 'done';
    job.progress = 1;
    job.pageInfo = result.stats.pages + ' หน้า';
    const secs = ((performance.now() - started) / 1000).toFixed(1);
    log('ok', '✔ ' + job.file.name + ' เสร็จใน ' + secs + ' วินาที (' + result.stats.chars.toLocaleString('th-TH') + ' ตัวอักษร)');
    if (result.stats.skippedPages) {
      log('warn', job.file.name + ': ข้ามไป ' + result.stats.skippedPages + ' หน้าที่อ่านไม่ได้หรือใช้เวลานานเกินไป');
    }
    if (result.stats.cleanup && result.stats.cleanup.total) {
      const c = result.stats.cleanup;
      log('ok', job.file.name + ': ทำความสะอาดข้อความไทย ' + c.total + ' จุด (ยุบตัวอักษรที่เว้นวรรค ' + c.collapsedRuns + ' ช่วง)');
    }
    if (result.stats.headerFooterPatterns && result.stats.headerFooterPatterns.length) {
      log('info', job.file.name + ': ตัดข้อความซ้ำทุกหน้า — ' + result.stats.headerFooterPatterns.map((p) => '“' + p + '”').join(', '));
    }
    const tiers = job.tiers || {};
    log(
      'ok',
      job.file.name + ': สรุปการซ่อมข้อความ — แก้ด้วยกฎภาษาไทย ' + (tiers.rule || 0) + ' จุด • ' +
        'แก้ด้วย OCR ' + (tiers.ocrApplied || 0) + ' จุด' +
        (tiers.ocrRejected ? ' (OCR ไม่ผ่านเกณฑ์ ' + tiers.ocrRejected + ' จุด)' : '') +
        ' • เหลือให้ AI ช่วย ' + job.issueCount + ' จุด'
    );
    if (job.issueCount) {
      log('info', job.file.name + ': ใช้แท็บ “ตรวจ & แก้ด้วย AI” เพื่อจัดการจุดที่เหลือได้');
    }
    for (const w of result.warnings.filter((x) => x.type !== 'low-text')) {
      log(w.type === 'page-timeout' ? 'error' : 'warn', job.file.name + ': ' + w.message);
    }
  } catch (err) {
    if (isCancelled(err) || err instanceof CancelledError || err.name === 'CancelledError') {
      job.status = 'cancelled';
      job.error = 'ยกเลิกการแปลงไฟล์นี้';
      log('warn', '■ ยกเลิก: ' + job.file.name);
    } else {
      job.status = 'error';
      job.error = describeError(err);
      log('error', '✖ ' + job.file.name + ': ' + job.error);
    }
  } finally {
    job.cancel = null;
    updateJobView(job);
    updateOverall();
    updateControls();
  }
}

function abortError() {
  const err = new Error('ยกเลิกโดยผู้ใช้');
  err.name = 'CancelledError';
  err.cancelled = true;
  return err;
}

/* ================================================================
   ตัวจัดการคิวแบบจำกัดจำนวนพร้อมกัน
   ================================================================ */
async function startQueue() {
  if (state.running) return;
  const settings = readSettings();
  const pending = state.jobs.filter((j) => j.status === 'queued');
  if (!pending.length) return;

  state.running = true;
  state.cancelling = false;
  $('summary-section').classList.add('hidden');
  updateControls();
  log('info', '=== เริ่มประมวลผล ' + pending.length + ' ไฟล์ (พร้อมกันสูงสุด ' + settings.concurrency + ' ไฟล์) ===');

  let index = 0;
  const worker = async () => {
    while (!state.cancelling) {
      const job = pending[index++];
      if (!job) break;
      if (job.status !== 'queued') continue;
      await runJob(job, settings);
    }
  };

  const workers = [];
  for (let i = 0; i < settings.concurrency; i++) workers.push(worker());
  await Promise.all(workers);

  // ไฟล์ที่ยังไม่ได้เริ่มเพราะกดยกเลิก
  for (const job of pending) {
    if (job.status === 'queued' && state.cancelling) {
      job.status = 'cancelled';
      job.error = 'ยกเลิกก่อนเริ่มแปลง';
      updateJobView(job);
    }
  }

  state.running = false;
  state.cancelling = false;
  if (state.ocr) {
    await state.ocr.terminate();
    state.ocr = null;
  }
  updateControls();
  showSummary();
  log('info', '=== จบการประมวลผล ===');
}

function cancelJob(job) {
  if (typeof job.cancel === 'function') {
    // worker: terminate ทันที / main thread: abort signal
    job.cancel('ยกเลิกโดยผู้ใช้');
    log('warn', 'สั่งหยุดแล้ว: ' + job.file.name);
  }
}

function cancelAll() {
  state.cancelling = true;
  log('warn', 'ยกเลิกการทำงานทั้งหมด…');
  for (const job of state.jobs) {
    if (job.status === 'running') cancelJob(job);
  }
  updateControls();
}

/* ================================================================
   สรุปผล
   ================================================================ */
function showSummary() {
  const jobs = state.jobs;
  if (!jobs.length) return;
  const done = jobs.filter((j) => j.status === 'done');
  const failed = jobs.filter((j) => j.status === 'error');
  const cancelled = jobs.filter((j) => j.status === 'cancelled');
  const totalChars = done.reduce((s, j) => s + (j.stats ? j.stats.chars : 0), 0);
  const totalPages = done.reduce((s, j) => s + (j.stats ? j.stats.pages : 0), 0);

  const body = $('summary-body');
  body.textContent = '';

  const stats = document.createElement('div');
  stats.className = 'summary-stats';
  const addStat = (value, label) => {
    const d = document.createElement('div');
    d.className = 'stat';
    const b = document.createElement('b');
    b.textContent = value;
    const s = document.createElement('span');
    s.textContent = label;
    d.appendChild(b);
    d.appendChild(s);
    stats.appendChild(d);
  };
  addStat(String(done.length), 'สำเร็จ');
  addStat(String(failed.length), 'ล้มเหลว');
  addStat(String(cancelled.length), 'ยกเลิก');
  addStat(totalPages.toLocaleString('th-TH'), 'หน้าที่แปลง');
  addStat(totalChars.toLocaleString('th-TH'), 'ตัวอักษร');
  body.appendChild(stats);

  const lines = [];
  for (const job of done) {
    const warn = job.warnings.filter((w) => w.type !== 'low-text');
    const low = job.warnings.filter((w) => w.type === 'low-text');
    let text = '✅ ' + job.file.name + ' → ' + job.outName;
    if (job.stats) text += ' (' + job.stats.pages + ' หน้า, ' + job.stats.headingCount + ' หัวข้อ)';
    const t = job.tiers || {};
    text += ' • ซ่อมข้อความ: กฎภาษาไทย ' + (t.rule || 0) + ' จุด, OCR ' + (t.ocrApplied || 0) + ' จุด, เหลือให้ AI ' + (job.issueCount || 0) + ' จุด';
    if (low.length) text += ' • เตือน: ' + low.length + ' หน้าสกัดข้อความได้น้อย (หน้า ' + low.slice(0, 6).map((w) => w.page).join(', ') + (low.length > 6 ? ', …' : '') + ')';
    for (const w of warn) text += ' • ' + w.message;
    lines.push(text);
  }
  for (const job of failed) lines.push('❌ ' + job.file.name + ' — ' + job.error);
  for (const job of cancelled) lines.push('⏹ ' + job.file.name + ' — ' + (job.error || 'ยกเลิก'));

  const ul = document.createElement('ul');
  ul.className = 'summary-list';
  for (const line of lines) {
    const li = document.createElement('li');
    li.textContent = line;
    ul.appendChild(li);
  }
  body.appendChild(ul);
  $('summary-section').classList.remove('hidden');
}

/* ================================================================
   พรีวิว / แก้ไข
   ================================================================ */
function imageUrlFor(job, path) {
  const name = path.replace(/^images\//, '');
  if (job.imageUrls.has(name)) return job.imageUrls.get(name);
  const img = job.images.find((i) => i.name === name);
  if (!img) return null;
  const url = URL.createObjectURL(img.blob);
  job.imageUrls.set(name, url);
  return url;
}

function openPreview(job) {
  state.previewJob = job;
  $('preview-title').textContent = job.file.name;
  $('preview-editor').value = job.markdown;
  updatePreviewMeta();
  switchTab('edit');
  $('preview-overlay').classList.remove('hidden');
  $('preview-editor').focus();
  if (state.aiPanel) state.aiPanel.openFor(job, state.aiStatus ? state.aiStatus.model : '');
}

function updatePreviewMeta() {
  const job = state.previewJob;
  if (!job) return;
  const text = $('preview-editor').value;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $('preview-meta').textContent =
    'ไฟล์ปลายทาง: ' + job.outName + ' • ' + text.length.toLocaleString('th-TH') + ' ตัวอักษร • ' +
    words.toLocaleString('th-TH') + ' คำ' + (job.edited ? ' • แก้ไขแล้ว' : '');
}

function switchTab(tab) {
  for (const el of document.querySelectorAll('.tab')) el.classList.toggle('active', el.dataset.tab === tab);
  $('preview-editor').classList.toggle('hidden', tab !== 'edit');
  $('preview-render').classList.toggle('hidden', tab !== 'render');
  $('preview-ai').classList.toggle('hidden', tab !== 'ai');
  if (tab === 'render') {
    const job = state.previewJob;
    $('preview-render').innerHTML = renderMarkdown($('preview-editor').value, {
      resolveImage: (src) => (job ? imageUrlFor(job, src) : null),
    });
  }
  if (tab === 'ai' && state.aiPanel) state.aiPanel.refresh();
}

function closePreview() {
  $('preview-overlay').classList.add('hidden');
  state.previewJob = null;
}

/* ================================================================
   ส่งออก
   ================================================================ */
function doneItems() {
  return state.jobs
    .filter((j) => j.status === 'done')
    .map((j) => ({ name: j.outName, markdown: j.markdown, images: j.images }));
}

async function exportZip() {
  const items = doneItems();
  if (!items.length) return;
  const btn = $('export-zip');
  btn.disabled = true;
  const label = btn.textContent;
  try {
    log('info', 'กำลังสร้างไฟล์ zip จาก ' + items.length + ' ไฟล์…');
    const blob = await buildZip(items, (pct) => {
      btn.textContent = 'กำลังบีบอัด ' + Math.round(pct) + '%';
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, 'markdown-' + stamp + '.zip');
    log('ok', 'ดาวน์โหลด zip เรียบร้อย (' + formatSize(blob.size) + ')');
    toast('ดาวน์โหลดไฟล์ zip แล้ว');
  } catch (err) {
    log('error', 'สร้าง zip ไม่สำเร็จ: ' + err.message);
    toast('สร้างไฟล์ zip ไม่สำเร็จ');
  } finally {
    btn.textContent = label;
    btn.disabled = false;
  }
}

async function saveToFolder() {
  const items = doneItems();
  if (!items.length) return;
  try {
    if (!state.dirHandle) state.dirHandle = await pickDirectory();
    const res = await saveToDirectory(state.dirHandle, items, (n, total) => {
      $('save-folder').textContent = 'กำลังบันทึก ' + n + '/' + total;
    });
    log('ok', 'บันทึกลงโฟลเดอร์แล้ว: ' + res.written + ' ไฟล์' + (res.imagesWritten ? ' และรูปภาพ ' + res.imagesWritten + ' ไฟล์' : ''));
    toast('บันทึกลงโฟลเดอร์เรียบร้อย');
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    state.dirHandle = null;
    log('error', 'บันทึกลงโฟลเดอร์ไม่สำเร็จ: ' + err.message);
    toast('บันทึกลงโฟลเดอร์ไม่สำเร็จ');
  } finally {
    $('save-folder').textContent = '📁 บันทึกลงโฟลเดอร์';
  }
}

/* ================================================================
   ผูกอีเวนต์
   ================================================================ */
function initDropzone() {
  const dz = $('dropzone');
  const input = $('file-input');

  $('pick-files').addEventListener('click', () => input.click());
  dz.addEventListener('click', (e) => {
    if (e.target === dz || e.target.classList.contains('dz-inner')) input.click();
  });
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    addFiles(input.files);
    input.value = '';
  });

  for (const type of ['dragenter', 'dragover']) {
    dz.addEventListener(type, (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
  }
  for (const type of ['dragleave', 'drop']) {
    dz.addEventListener(type, () => dz.classList.remove('dragover'));
  }
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });
  // กันไม่ให้เบราว์เซอร์เปิดไฟล์แทนเมื่อวางผิดที่
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
}

/* ================================================================
   ฟีเจอร์แก้ข้อความด้วย AI (Google Gemini ผ่าน local server)
   ================================================================ */
function setAiBadge(kind, text) {
  const badge = $('ai-status-badge');
  badge.className = 'badge' + (kind ? ' badge-' + kind : '');
  badge.textContent = text;
}

async function refreshAiStatus() {
  try {
    const st = await state.aiClient.status();
    state.aiStatus = st;
    $('ai-env-name').textContent = st.envFile || '.env';
    if (!$('ai-model-input').value) $('ai-model-input').value = st.model || '';
    if (state.aiPanel) state.aiPanel.setModel(st.model);
    if (st.configured) {
      setAiBadge('ok', 'ตั้งค่าคีย์แล้ว');
      $('ai-status-text').textContent =
        'คีย์ ' + st.keyHint + ' • โมเดล ' + st.model +
        (st.source === 'environment' ? ' • อ่านจาก environment variable' : ' • เก็บอยู่ในไฟล์ ' + st.envFile);
    } else {
      setAiBadge('', 'ยังไม่ได้ตั้งค่าคีย์');
      $('ai-status-text').textContent = 'ใส่ Gemini API key แล้วกดบันทึก จึงจะใช้ปุ่มแก้ด้วย AI ได้';
    }
    return st;
  } catch (err) {
    setAiBadge('err', 'ต่อ local server ไม่ได้');
    $('ai-status-text').textContent = err.message;
    return null;
  }
}

function initAi() {
  let concurrency = 3;
  try {
    concurrency = parseInt(localStorage.getItem('pdf2md-ai-concurrency') || '3', 10) || 3;
  } catch {
    concurrency = 3;
  }
  $('ai-concurrency').value = String(concurrency);

  state.aiClient = new AiClient({ concurrency, onLog: (level, msg) => log(level, msg) });
  state.aiPanel = createAiPanel({
    client: state.aiClient,
    onLog: (level, msg) => log(level, msg),
    toast,
    // สแกนและทำความสะอาดข้อความรันใน Web Worker เสมอ หน้าเว็บจึงไม่ค้างแม้เอกสารจะใหญ่มาก
    scanText: (text, options) => scanTextInWorker(text, options),
    cleanText: (text) => cleanTextInWorker(text),
    getText: () => $('preview-editor').value,
    setText: (text) => {
      $('preview-editor').value = text;
    },
    onApplied: () => {
      const job = state.previewJob;
      if (!job) return;
      job.markdown = $('preview-editor').value;
      job.edited = job.markdown !== job.originalMarkdown;
      job.issueCount = countIssues(job.markdown);
      updateJobView(job);
      updatePreviewMeta();
    },
  });

  const applyBatchSize = () => {
    state.aiClient.batchSize = Math.max(1, parseInt($('set-aiBatchSize').value, 10) || 25);
  };
  applyBatchSize();
  $('set-aiBatchSize').addEventListener('change', applyBatchSize);

  $('ai-concurrency').addEventListener('change', () => {
    const value = Math.max(1, Math.min(4, parseInt($('ai-concurrency').value, 10) || 3));
    state.aiClient.concurrency = value;
    try {
      localStorage.setItem('pdf2md-ai-concurrency', String(value));
    } catch {
      /* ไม่เป็นไร */
    }
  });

  $('ai-key-save').addEventListener('click', async () => {
    const input = $('ai-key-input');
    const key = input.value.trim();
    const model = $('ai-model-input').value.trim();
    if (!key && !model) {
      toast('ยังไม่ได้ใส่คีย์');
      return;
    }
    setAiBadge('run', 'กำลังบันทึก…');
    try {
      await state.aiClient.saveKey(key || undefined, model || undefined);
      input.value = ''; // ไม่เก็บคีย์ค้างไว้ในหน้าเว็บ
      await refreshAiStatus();
      toast('บันทึกการตั้งค่า Gemini แล้ว');
      log('ok', 'บันทึก Gemini API key ลงไฟล์ .env ฝั่งเซิร์ฟเวอร์แล้ว (หน้าเว็บไม่เก็บคีย์ไว้)');
    } catch (err) {
      setAiBadge('err', 'บันทึกไม่สำเร็จ');
      $('ai-status-text').textContent = err.message;
      log('error', 'บันทึกคีย์ไม่สำเร็จ: ' + err.message);
    }
  });

  $('ai-key-test').addEventListener('click', async () => {
    setAiBadge('run', 'กำลังทดสอบ…');
    $('ai-status-text').textContent = 'กำลังเรียก Gemini ด้วยข้อความสั้น ๆ…';
    try {
      const res = await state.aiClient.testKey($('ai-model-input').value.trim() || undefined);
      setAiBadge('ok', 'คีย์ใช้งานได้');
      $('ai-status-text').textContent =
        'ตอบกลับว่า “' + res.reply + '” • โมเดล ' + res.model + ' • ' + res.latencyMs + ' ms';
      log('ok', 'ทดสอบ Gemini สำเร็จ (' + res.model + ', ' + res.latencyMs + ' ms)');
      toast('คีย์ใช้งานได้');
    } catch (err) {
      setAiBadge('err', 'ใช้งานไม่ได้');
      $('ai-status-text').textContent =
        err.status === 428 ? 'ยังไม่ได้ตั้งค่าคีย์' : err.message;
      log('error', 'ทดสอบ Gemini ไม่สำเร็จ: ' + err.message);
    }
  });

  $('ai-key-clear').addEventListener('click', async () => {
    try {
      await state.aiClient.saveKey('');
      state.aiClient.clearCache();
      await refreshAiStatus();
      toast('ลบคีย์ออกจากไฟล์ .env แล้ว');
      log('info', 'ลบ Gemini API key ออกจากไฟล์ .env แล้ว');
    } catch (err) {
      log('error', 'ลบคีย์ไม่สำเร็จ: ' + err.message);
    }
  });

  $('ai-model-refresh').addEventListener('click', async () => {
    const btn = $('ai-model-refresh');
    btn.disabled = true;
    try {
      const res = await state.aiClient.listModels();
      const list = $('ai-model-list');
      list.textContent = '';
      for (const model of res.models) {
        const option = document.createElement('option');
        option.value = model.name;
        option.textContent = model.displayName;
        list.appendChild(option);
      }
      toast('พบโมเดลที่ใช้ได้ ' + res.models.length + ' รุ่น');
      log('info', 'โมเดลที่คีย์นี้ใช้ได้: ' + res.models.map((m) => m.name).join(', '));
    } catch (err) {
      log('error', 'โหลดรายชื่อโมเดลไม่สำเร็จ: ' + err.message);
      toast('โหลดรายชื่อโมเดลไม่สำเร็จ');
    } finally {
      btn.disabled = false;
    }
  });

  refreshAiStatus();
}

function init() {
  initTheme();
  restoreSettings();
  initDropzone();
  initAi();

  $('start-btn').addEventListener('click', () => startQueue());
  $('cancel-btn').addEventListener('click', cancelAll);
  $('clear-btn').addEventListener('click', () => {
    for (const job of state.jobs) releaseJobUrls(job);
    state.jobs = [];
    state.usedNames = new Set();
    renderJobs();
    $('summary-section').classList.add('hidden');
    updateControls();
    log('info', 'ล้างรายการไฟล์แล้ว');
  });

  $('export-zip').addEventListener('click', exportZip);
  $('save-folder').addEventListener('click', saveToFolder);

  $('log-clear').addEventListener('click', () => {
    $('log-body').textContent = '';
    $('log-count').textContent = '0';
  });
  $('log-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('log-body').innerText);
      toast('คัดลอก log แล้ว');
    } catch {
      toast('คัดลอกไม่สำเร็จ');
    }
  });

  $('preview-close').addEventListener('click', closePreview);
  $('preview-overlay').addEventListener('click', (e) => {
    if (e.target === $('preview-overlay')) closePreview();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('preview-overlay').classList.contains('hidden')) closePreview();
  });
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }
  $('preview-editor').addEventListener('input', updatePreviewMeta);
  $('preview-save').addEventListener('click', () => {
    const job = state.previewJob;
    if (!job) return;
    job.markdown = $('preview-editor').value;
    job.edited = job.markdown !== job.originalMarkdown;
    updateJobView(job);
    updatePreviewMeta();
    toast('บันทึกการแก้ไขแล้ว');
    log('info', 'แก้ไขผลลัพธ์ของ ' + job.file.name);
  });
  $('preview-revert').addEventListener('click', () => {
    const job = state.previewJob;
    if (!job) return;
    $('preview-editor').value = job.originalMarkdown;
    job.markdown = job.originalMarkdown;
    job.edited = false;
    updateJobView(job);
    updatePreviewMeta();
    if (!$('preview-render').classList.contains('hidden')) switchTab('render');
  });
  $('preview-clean').addEventListener('click', async () => {
    const job = state.previewJob;
    const btn = $('preview-clean');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'กำลังทำความสะอาด…';
    try {
      const before = $('preview-editor').value;
      const result = await cleanTextInWorker(before);
      if (!result.changed) {
        toast('ไม่พบช่องว่างที่ต้องแก้ในข้อความนี้');
        log('info', 'ทำความสะอาดข้อความ: ไม่พบจุดที่ต้องแก้');
      } else {
        $('preview-editor').value = result.text;
        if (job) {
          job.markdown = result.text;
          job.edited = job.markdown !== job.originalMarkdown;
          updateJobView(job);
        }
        const c = result.stats;
        const summary =
          'ยุบตัวอักษรที่ถูกเว้นวรรค ' + c.collapsedRuns + ' ช่วง, ' +
          'ลบช่องว่างกลางคำ ' + (c.markSpace + c.trailingVowel + c.leadingVowel) + ' จุด, ' +
          'รวมสระอำ ' + c.saraAm + ' จุด';
        toast('ทำความสะอาดข้อความแล้ว (' + c.total + ' จุด)');
        log('ok', 'ทำความสะอาดข้อความของ ' + (job ? job.file.name : 'ไฟล์นี้') + ': ' + summary +
          ' — ใช้เวลา ' + result.elapsedMs + ' ms');
        updatePreviewMeta();
      }
      // สแกนใหม่เสมอ เพื่ออัปเดตจำนวนจุดที่ยังต้องพึ่ง AI
      if (state.aiPanel) await state.aiPanel.refresh();
      if (job) {
        job.issueCount = state.aiPanel ? state.aiPanel.issueCount() : job.issueCount;
        updateJobView(job);
      }
    } catch (err) {
      log('error', 'ทำความสะอาดข้อความไม่สำเร็จ: ' + err.message);
      toast('ทำความสะอาดข้อความไม่สำเร็จ');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });

  $('preview-download').addEventListener('click', () => {
    const job = state.previewJob;
    if (!job) return;
    downloadMarkdown($('preview-editor').value, job.outName);
    log('ok', 'ดาวน์โหลด ' + job.outName);
  });

  if (!supportsFileSystemAccess()) {
    $('save-folder').title = 'เบราว์เซอร์นี้ไม่รองรับ File System Access API — ใช้ปุ่มดาวน์โหลดแทนได้';
  }
  if (location.protocol === 'file:') {
    log('error', 'กำลังเปิดผ่าน file:// — ต้องรันผ่าน local server (ดู README) ไม่เช่นนั้นแอปจะทำงานไม่ได้');
    toast('กรุณารันผ่าน local server (start.sh / start.bat)', 6000);
  }

  updateControls();
  log('ok', 'พร้อมใช้งาน — ไฟล์ทั้งหมดถูกประมวลผลในเครื่องของคุณ ไม่มีการอัปโหลดออกไปไหน');
}

init();
