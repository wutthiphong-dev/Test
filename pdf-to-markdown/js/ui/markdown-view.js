/**
 * markdown-view.js — ตัวเรนเดอร์ Markdown ขนาดเล็ก (ใช้เฉพาะหน้าพรีวิวในแอปนี้)
 * รองรับเท่าที่ตัวแปลงสร้างออกมา: หัวข้อ, ย่อหน้า, ลิสต์, ตาราง, โค้ด, ลิงก์, รูปภาพ
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** ตัวคั่นชั่วคราวสำหรับพักโค้ดในบรรทัด (ใช้อักขระที่ไม่มีทางอยู่ในข้อความจริง) */
const CODE_MARK = String.fromCharCode(0);

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function inline(text, resolveImage) {
  let out = esc(text);
  // โค้ดในบรรทัด — ดึงออกมาพักไว้ก่อน เพื่อไม่ให้ถูกตีความซ้ำ
  const codes = [];
  out = out.replace(/`([^`]+)`/g, (m, code) => {
    codes.push(code);
    return CODE_MARK + (codes.length - 1) + CODE_MARK;
  });
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
    const url = resolveImage ? resolveImage(src) || src : src;
    return '<img src="' + esc(url) + '" alt="' + alt + '">';
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, '$1');
  out = out.replace(new RegExp(CODE_MARK + '(\\d+)' + CODE_MARK, 'g'), (m, i) => '<code>' + codes[+i] + '</code>');
  return out;
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** แปลง Markdown เป็น HTML */
export function renderMarkdown(md, options = {}) {
  const resolveImage = options.resolveImage;
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let i = 0;

  const listStack = [];
  const closeLists = () => {
    while (listStack.length) html.push('</' + listStack.pop() + '>');
  };

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) { closeLists(); i += 1; continue; }

    // คอมเมนต์ HTML (เช่น เครื่องหมายเลขหน้า)
    if (/^\s*<!--/.test(line)) {
      closeLists();
      const text = line.replace(/<!--|-->/g, '').trim();
      html.push('<p class="page-marker"><small>' + esc(text) + '</small></p>');
      i += 1;
      continue;
    }

    // โค้ดบล็อก
    if (/^\s*```/.test(line)) {
      closeLists();
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i += 1;
      html.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }

    // หัวข้อ
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeLists();
      const level = heading[1].length;
      html.push('<h' + level + '>' + inline(heading[2], resolveImage) + '</h' + level + '>');
      i += 1;
      continue;
    }

    // เส้นคั่น
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      closeLists();
      html.push('<hr>');
      i += 1;
      continue;
    }

    // ตาราง
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeLists();
      const head = splitRow(line);
      i += 2;
      const body = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        body.push(splitRow(lines[i]));
        i += 1;
      }
      html.push('<table><thead><tr>' + head.map((c) => '<th>' + inline(c, resolveImage) + '</th>').join('') + '</tr></thead><tbody>');
      for (const row of body) {
        html.push('<tr>' + row.map((c) => '<td>' + inline(c, resolveImage) + '</td>').join('') + '</tr>');
      }
      html.push('</tbody></table>');
      continue;
    }

    // ยกคำพูด
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      closeLists();
      html.push('<blockquote>' + inline(quote[1], resolveImage) + '</blockquote>');
      i += 1;
      continue;
    }

    // ลิสต์
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const depth = Math.floor(li[1].length / 2) + 1;
      const tag = /^\d/.test(li[2]) ? 'ol' : 'ul';
      while (listStack.length > depth) html.push('</' + listStack.pop() + '>');
      while (listStack.length < depth) {
        html.push('<' + tag + '>');
        listStack.push(tag);
      }
      html.push('<li>' + inline(li[3], resolveImage) + '</li>');
      i += 1;
      continue;
    }

    // ย่อหน้า
    closeLists();
    const buf = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|\s*>|\s*```|\s*<!--)/.test(lines[i])) {
      buf.push(lines[i]);
      i += 1;
    }
    html.push('<p>' + inline(buf.join(' '), resolveImage) + '</p>');
  }
  closeLists();
  return html.join('\n');
}
