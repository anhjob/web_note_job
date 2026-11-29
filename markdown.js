/* =========================================================
 * Bộ chuyển đổi Markdown nhỏ, không phụ thuộc thư viện ngoài (chạy offline).
 *   MiniMd.toHtml(markdown) -> chuỗi HTML
 *   MiniMd.fromHtml(html)   -> chuỗi Markdown (chuyển đổi gần đúng)
 *
 * Hỗ trợ: tiêu đề (# và ===/---), đoạn văn, **đậm**, *nghiêng*, ~~gạch~~,
 * `mã`, khối mã ``` , trích dẫn >, danh sách lồng nhau (có cả - [ ] việc cần làm),
 * liên kết, hình, đường kẻ ngang, bảng (GFM), ngắt dòng cứng, thẻ HTML thô
 * (ví dụ <u>, <mark>, <sub>, <sup>, <br>).
 * Không hỗ trợ: khối mã thụt 4 dấu cách, chú thích cuối trang, công thức.
 * Kết quả HTML luôn được ứng dụng "làm sạch" (sanitize) trước khi hiển thị.
 * ========================================================= */
(function (root) {
  'use strict';

  var BUILD = '2026-11-13.trash1';

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // Thoát văn bản thường (giữ nguyên thực thể đã có như &amp; &copy;)
  function escText(s) {
    return s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function attr(s) { return s.replace(/"/g, '&quot;'); }

  /* ===================== Markdown -> HTML: inline ===================== */
  function emph(s) {
    return s
      .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
      .replace(/\*(?=\S)([\s\S]*?\S)\*/g, '<em>$1</em>')
      .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>');
  }

  function inline(src) {
    var tokens = [];
    function tok(html) { tokens.push(html); return '\u0001' + (tokens.length - 1) + '\u0002'; }
    var s = String(src);

    // 1. Ngắt dòng cứng (2 dấu cách hoặc \ ở cuối dòng)
    s = s.replace(/(?: {2,}|\\)\n/g, function () { return tok('<br>') + '\n'; });
    // 2. Ký tự thoát: \* \_ \# ...
    s = s.replace(/\\([\\`*_{}\[\]()#+\-.!|<>~&"])/g, function (_, c) { return tok(esc(c)); });
    // 3. Mã nội dòng
    s = s.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, function (_, a, code) {
      return tok('<code>' + esc(code.replace(/^ ([\s\S]*) $/, '$1')) + '</code>');
    });
    // 4. Liên kết dạng <https://...>
    s = s.replace(/<((?:https?|mailto):[^\s<>]+)>/g, function (_, u) {
      return tok('<a href="' + attr(esc(u)) + '">' + esc(u) + '</a>');
    });
    // 5. Thẻ HTML thô và chú thích
    s = s.replace(/<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?>/g, function (m) { return tok(m); });
    // 6. Thoát phần văn bản còn lại
    s = escText(s);
    // 7. Hình ảnh
    s = s.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+&quot;([^"]*?)&quot;|\s+"([^"]*)")?\s*\)/g, function (_, alt, url, t1, t2) {
      var title = t1 || t2;
      return tok('<img src="' + attr(url) + '" alt="' + attr(alt) + '"' + (title ? ' title="' + attr(title) + '"' : '') + '>');
    });
    // 8. Liên kết [chữ](url "tiêu đề")
    s = s.replace(/\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g, function (_, text, url, title) {
      return tok('<a href="' + attr(url) + '"' + (title ? ' title="' + attr(title) + '"' : '') + '>' + emph(text) + '</a>');
    });
    // 9. Địa chỉ trần http(s)://
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)\u0001]+[^\s<).,;:!?\u0001])/g, function (_, pre, u) {
      return pre + tok('<a href="' + attr(u) + '">' + u + '</a>');
    });
    // 10. Nhấn mạnh
    s = emph(s);
    // 11. Khôi phục các token (có thể lồng nhau)
    for (var k = 0; k < 6 && /\u0001\d+\u0002/.test(s); k++) {
      s = s.replace(/\u0001(\d+)\u0002/g, function (_, i) { return tokens[+i]; });
    }
    return s;
  }

  /* ===================== Markdown -> HTML: khối ===================== */
  var RE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
  var RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  var RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  var RE_BQ = /^ {0,3}>/;
  var RE_LI = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
  var RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
  var RE_DELIM = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
  var HTML_BLOCK = /^ {0,3}<(address|article|aside|blockquote|details|summary|div|dl|dt|dd|fieldset|figure|figcaption|footer|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul|center)(?=[\s/>]|$)/i;

  function indentOf(l) { return /^ */.exec(l)[0].length; }
  function isBlank(l) { return /^\s*$/.test(l); }

  function splitRow(line) {
    var t = line.trim();
    if (t.charAt(0) === '|') t = t.slice(1);
    if (t.charAt(t.length - 1) === '|' && t.charAt(t.length - 2) !== '\\') t = t.slice(0, -1);
    var cells = [], cur = '';
    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (c === '\\' && t.charAt(i + 1) === '|') { cur += '|'; i++; }
      else if (c === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function startsTable(lines, i) {
    if (i + 1 >= lines.length) return false;
    if (lines[i].indexOf('|') === -1 && !/^\s*\|/.test(lines[i + 1])) {
      // bảng 1 cột phải có dấu | ở ít nhất một dòng
      if (lines[i + 1].indexOf('|') === -1) return false;
    }
    if (!RE_DELIM.test(lines[i + 1]) || lines[i + 1].indexOf('-') === -1) return false;
    if (lines[i + 1].indexOf('|') === -1 && lines[i].indexOf('|') === -1) return false;
    return splitRow(lines[i]).length === splitRow(lines[i + 1]).length;
  }

  function startsBlock(lines, i) {
    var l = lines[i];
    return RE_FENCE.test(l) || RE_ATX.test(l) || RE_HR.test(l) || RE_BQ.test(l) || HTML_BLOCK.test(l) ||
      (/^ {0,3}(?:[-*+]|1[.)])[ \t]+\S/.test(l)) || startsTable(lines, i);
  }

  function parseBlocks(lines) {
    var out = [];
    var i = 0, n = lines.length, m;
    while (i < n) {
      var line = lines[i];
      if (isBlank(line)) { i++; continue; }

      // --- khối mã có rào ---
      if ((m = RE_FENCE.exec(line))) {
        var fence = m[1], lang = m[2], buf = [];
        var closeRe = new RegExp('^ {0,3}' + (fence.charAt(0) === '`' ? '`' : '~') + '{' + fence.length + ',}[ \\t]*$');
        i++;
        while (i < n && !closeRe.test(lines[i])) buf.push(lines[i++]);
        i++; // dòng đóng rào (nếu có)
        out.push('<pre><code' + (lang ? ' class="language-' + esc(lang) + '"' : '') + '>' + esc(buf.join('\n')) + '</code></pre>');
        continue;
      }
      // --- tiêu đề # ---
      if ((m = RE_ATX.exec(line))) {
        out.push('<h' + m[1].length + '>' + inline(m[2] || '') + '</h' + m[1].length + '>');
        i++;
        continue;
      }
      // --- đường kẻ ngang ---
      if (RE_HR.test(line)) { out.push('<hr>'); i++; continue; }
      // --- trích dẫn ---
      if (RE_BQ.test(line)) {
        var q = [];
        while (i < n && RE_BQ.test(lines[i])) { q.push(lines[i].replace(/^ {0,3}> ?/, '')); i++; }
        out.push('<blockquote>\n' + parseBlocks(q) + '\n</blockquote>');
        continue;
      }
      // --- khối HTML thô ---
      if ((m = HTML_BLOCK.exec(line))) {
        var tag = m[1].toLowerCase();
        var raw = [];
        if (tag === 'hr') {
          while (i < n && !isBlank(lines[i])) raw.push(lines[i++]);
        } else {
          var openRe = new RegExp('<' + tag + '(?=[\\s/>])', 'gi'), closeRe2 = new RegExp('</' + tag + '\\s*>', 'gi');
          var depth = 0;
          while (i < n) {
            var l = lines[i++];
            raw.push(l);
            depth += (l.match(openRe) || []).length - (l.match(closeRe2) || []).length;
            if (depth <= 0) break;
          }
        }
        out.push(raw.join('\n'));
        continue;
      }
      // --- bảng ---
      if (startsTable(lines, i)) {
        var head = splitRow(lines[i]);
        var aligns = splitRow(lines[i + 1]).map(function (c) {
          var l = c.charAt(0) === ':', r = c.charAt(c.length - 1) === ':';
          return l && r ? 'center' : (r ? 'right' : (l ? 'left' : ''));
        });
        i += 2;
        var rows = [];
        while (i < n && !isBlank(lines[i]) && lines[i].indexOf('|') !== -1) rows.push(splitRow(lines[i++]));
        var cell = function (tg, txt, k) {
          return '<' + tg + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : '') + '>' + inline(txt || '') + '</' + tg + '>';
        };
        var th = head.map(function (c, k) { return cell('th', c, k); }).join('');
        var body = rows.map(function (r) {
          var tds = '';
          for (var k = 0; k < head.length; k++) tds += cell('td', r[k], k);
          return '<tr>' + tds + '</tr>';
        }).join('\n');
        out.push('<table>\n<thead><tr>' + th + '</tr></thead>' + (rows.length ? '\n<tbody>\n' + body + '\n</tbody>' : '') + '\n</table>');
        continue;
      }
      // --- danh sách ---
      if (RE_LI.test(line)) {
        var r = parseList(lines, i);
        out.push(r.html);
        i = r.next;
        continue;
      }
      // --- đoạn văn (và tiêu đề setext) ---
      var para = [line];
      i++;
      var setext = 0;
      while (i < n && !isBlank(lines[i])) {
        var sm = RE_SETEXT.exec(lines[i]);
        if (sm) { setext = sm[1].charAt(0) === '=' ? 1 : 2; i++; break; }
        if (startsBlock(lines, i)) break;
        para.push(lines[i++]);
      }
      var text = para.map(function (x, k) { return k === para.length - 1 ? x.replace(/^\s+/, '').replace(/\s+$/, '') : x.replace(/^\s+/, ''); }).join('\n');
      if (setext) out.push('<h' + setext + '>' + inline(text) + '</h' + setext + '>');
      else out.push('<p>' + inline(text) + '</p>');
    }
    return out.join('\n');
  }

  function parseList(lines, start) {
    var n = lines.length;
    var first = RE_LI.exec(lines[start]);
    var base = first[1].length;
    var ordered = /\d/.test(first[2].charAt(0));
    var startNum = ordered ? parseInt(first[2], 10) : 1;
    var items = [];
    var loose = false;
    var i = start;

    while (i < n) {
      var m = RE_LI.exec(lines[i]);
      if (!m || m[1].length > base + 3 || /\d/.test(m[2].charAt(0)) !== ordered) break;
      var contentIndent = m[1].length + m[2].length + 1;
      var content = [m[3]];
      var hasBlank = false;
      var j = i + 1;
      while (j < n) {
        var l = lines[j];
        if (isBlank(l)) {
          var k = j + 1;
          while (k < n && isBlank(lines[k])) k++;
          if (k < n && indentOf(lines[k]) > base && !(RE_LI.test(lines[k]) && indentOf(lines[k]) <= base)) {
            for (; j < k; j++) content.push('');
            hasBlank = true;
            continue;
          }
          break;
        }
        var ind = indentOf(l);
        if (ind > base) {
          content.push(l.slice(Math.min(ind, contentIndent)));
          j++;
        } else if (RE_LI.test(l) || startsBlock(lines, j)) {
          break;
        } else if (content[content.length - 1] !== '') {
          content.push(l.replace(/^\s+/, '')); // dòng nối tiếp của đoạn văn
          j++;
        } else break;
      }
      items.push({ lines: content, hasBlank: hasBlank });
      i = j;
      // có dòng trống giữa các mục -> danh sách "rộng" (mỗi mục là <p>)
      var p = i;
      while (p < n && isBlank(lines[p])) p++;
      if (p < n && p > i) {
        var nm = RE_LI.exec(lines[p]);
        if (nm && nm[1].length <= base + 3 && /\d/.test(nm[2].charAt(0)) === ordered) { loose = true; i = p; }
      }
    }

    var tag = ordered ? 'ol' : 'ul';
    var html = '<' + tag + (ordered && startNum !== 1 ? ' start="' + startNum + '"' : '') + '>\n' + items.map(function (it) {
      var ls = it.lines.slice();
      var tm = /^\[( |x|X)\][ \t]+/.exec(ls[0]);
      if (tm) ls[0] = '<input type="checkbox" disabled' + (tm[1] === ' ' ? '' : ' checked') + '> ' + ls[0].slice(tm[0].length);
      var inner = parseBlocks(ls);
      if (!loose && !it.hasBlank) inner = inner.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
      return '<li>' + inner + '</li>';
    }).join('\n') + '\n</' + tag + '>';
    return { html: html, next: i };
  }

  function toHtml(md) {
    var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n').map(function (l) {
      return l.replace(/^[ \t]+/, function (ws) { return ws.replace(/\t/g, '    '); });
    });
    return parseBlocks(lines);
  }

  /* ===================== HTML -> Markdown ===================== */
  var BLOCK_TAGS = /^(h[1-6]|p|div|ul|ol|li|pre|blockquote|table|hr|section|article|header|footer|main|nav|aside|figure|figcaption|details|summary|dl|dt|dd|center|address|fieldset)$/;

  function mdEsc(t) {
    return t.replace(/([\\`*\[\]<>])/g, '\\$1').replace(/(^|\W)_|_(?=\W|$)/g, function (m) { return m.replace('_', '\\_'); });
  }
  function escLineStart(t) {
    return t.replace(/^(\s*)(#{1,6}\s|[-+]\s|\d+[.)]\s|>)/, function (_, sp, tk) {
      return sp + tk.replace(/^(#|-|\+|>)/, '\\$1').replace(/^(\d+)([.)])/, '$1\\$2');
    });
  }
  function wrapInline(open, close, inner) {
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    return m[2] ? m[1] + open + m[2] + close + m[3] : inner;
  }
  function urlMd(u) { return String(u).replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29'); }

  function inlineChildren(node) {
    var s = '';
    Array.prototype.forEach.call(node.childNodes, function (c) { s += inlineOf(c); });
    return s;
  }

  function inlineOf(node) {
    if (node.nodeType === 3) return mdEsc(node.nodeValue.replace(/\s+/g, ' '));
    if (node.nodeType !== 1) return '';
    var tag = node.tagName.toLowerCase();
    var inner;
    switch (tag) {
      case 'script': case 'style': return '';
      case 'strong': case 'b': return wrapInline('**', '**', inlineChildren(node));
      case 'em': case 'i': return wrapInline('*', '*', inlineChildren(node));
      case 'del': case 's': case 'strike': return wrapInline('~~', '~~', inlineChildren(node));
      case 'code': {
        var t = node.textContent;
        var run = (t.match(/`+/g) || []).reduce(function (a, b) { return Math.max(a, b.length); }, 0);
        var f = new Array(run + 2).join('`');
        return f + (/^`|`$/.test(t) ? ' ' + t + ' ' : t) + f;
      }
      case 'a':
        inner = inlineChildren(node);
        return node.getAttribute('href') ? '[' + inner.trim() + '](' + urlMd(node.getAttribute('href')) + ')' : inner;
      case 'img':
        return '![' + (node.getAttribute('alt') || '').replace(/[\[\]]/g, '') + '](' + urlMd(node.getAttribute('src') || '') + ')';
      case 'br': return '  \n';
      case 'input':
        return (node.getAttribute('type') || '').toLowerCase() === 'checkbox' ? (node.hasAttribute('checked') ? '[x]' : '[ ]') : '';
      case 'u': case 'mark': case 'sub': case 'sup': case 'kbd': case 'small': case 'ins':
        return wrapInline('<' + tag + '>', '</' + tag + '>', inlineChildren(node));
      default:
        if (BLOCK_TAGS.test(tag)) return ' ' + blockOf(node) + ' ';
        return inlineChildren(node);
    }
  }

  function blocksOf(parent) {
    var parts = [], run = '';
    function flush() {
      var t = run.replace(/^\s+|\s+$/g, '');
      if (t) parts.push(escLineStart(t));
      run = '';
    }
    Array.prototype.forEach.call(parent.childNodes, function (c) {
      if (c.nodeType === 1 && BLOCK_TAGS.test(c.tagName.toLowerCase())) {
        flush();
        var b = blockOf(c);
        if (b) parts.push(b);
      } else run += inlineOf(c);
    });
    flush();
    return parts.join('\n\n');
  }

  function listMd(el, ordered) {
    var num = ordered ? (parseInt(el.getAttribute('start'), 10) || 1) : 0;
    var lines = [];
    Array.prototype.forEach.call(el.children, function (li) {
      if (li.tagName.toLowerCase() !== 'li') return;
      var marker = ordered ? (num++) + '. ' : '- ';
      var pad = new Array(marker.length + 1).join(' ');
      // nội dung mục: đoạn văn + danh sách con (danh sách con nối bằng 1 dòng xuống)
      var segs = [], run = '';
      function flush() {
        var t = run.replace(/^\s+|\s+$/g, '');
        if (t) segs.push({ type: 'text', v: t });
        run = '';
      }
      Array.prototype.forEach.call(li.childNodes, function (c) {
        var tg = c.nodeType === 1 ? c.tagName.toLowerCase() : '';
        if (tg === 'ul' || tg === 'ol') { flush(); segs.push({ type: 'list', v: listMd(c, tg === 'ol') }); }
        else if (c.nodeType === 1 && BLOCK_TAGS.test(tg)) { flush(); var b = blockOf(c); if (b) segs.push({ type: 'text', v: b }); }
        else run += inlineOf(c);
      });
      flush();
      var body = '';
      segs.forEach(function (sg, k) {
        if (k === 0) body = sg.v;
        else body += (sg.type === 'list' && segs[k - 1].type === 'text' ? '\n' : '\n\n') + sg.v;
      });
      var ls = body.split('\n');
      lines.push(marker + ls[0]);
      for (var q = 1; q < ls.length; q++) lines.push(ls[q] === '' ? '' : pad + ls[q]);
    });
    return lines.join('\n');
  }

  function tableMd(el) {
    if (el.querySelector('[colspan],[rowspan],table table')) return el.outerHTML;
    var rows = Array.prototype.slice.call(el.rows || []);
    if (!rows.length) return '';
    var data = rows.map(function (r) {
      return Array.prototype.map.call(r.cells, function (c) {
        return { t: inlineChildren(c).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim(),
                 a: (c.getAttribute('align') || (/text-align:\s*(left|right|center)/i.exec(c.getAttribute('style') || '') || [])[1] || '').toLowerCase() };
      });
    });
    var cols = data.reduce(function (a, r) { return Math.max(a, r.length); }, 1);
    function line(r) {
      var cells = [];
      for (var k = 0; k < cols; k++) cells.push(r[k] ? r[k].t : '');
      return '| ' + cells.join(' | ') + ' |';
    }
    var align = [];
    for (var k = 0; k < cols; k++) {
      var a = '';
      data.forEach(function (r) { if (!a && r[k] && r[k].a) a = r[k].a; });
      align.push(a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---');
    }
    var out = [line(data[0]), '| ' + align.join(' | ') + ' |'];
    for (var i = 1; i < data.length; i++) out.push(line(data[i]));
    return out.join('\n');
  }

  function blockOf(el) {
    var tag = el.tagName.toLowerCase();
    var m = /^h([1-6])$/.exec(tag);
    if (m) {
      var t = inlineChildren(el).replace(/\s+/g, ' ').trim();
      return t ? new Array(+m[1] + 1).join('#') + ' ' + t : '';
    }
    switch (tag) {
      case 'p': return escLineStart(inlineChildren(el).replace(/^\s+|\s+$/g, ''));
      case 'ul': return listMd(el, false);
      case 'ol': return listMd(el, true);
      case 'hr': return '---';
      case 'pre': {
        var code = el.textContent.replace(/\n$/, '');
        var cl = el.querySelector('code');
        var lm = cl && /language-([\w+-]+)/.exec(cl.className || '');
        var run = (code.match(/`{3,}/g) || []).reduce(function (a, b) { return Math.max(a, b.length); }, 2);
        var f = new Array(run + 2).join('`');
        return f + (lm ? lm[1] : '') + '\n' + code + '\n' + f;
      }
      case 'blockquote':
        return blocksOf(el).split('\n').map(function (l) { return l ? '> ' + l : '>'; }).join('\n');
      case 'table': return tableMd(el);
      default: return blocksOf(el); // div, section, li lẻ, ...
    }
  }

  function fromHtml(html) {
    var doc = new DOMParser().parseFromString(String(html == null ? '' : html), 'text/html');
    doc.querySelectorAll('script,style,template').forEach(function (n) { n.remove(); });
    var md = blocksOf(doc.body).replace(/[ \t]+\n(?!\n)/g, function (m) { return m; }).replace(/\n{3,}/g, '\n\n').trim();
    return md ? md + '\n' : '';
  }

  root.MiniMd = { build: BUILD, toHtml: toHtml, fromHtml: fromHtml };
})(typeof window !== 'undefined' ? window : this);
