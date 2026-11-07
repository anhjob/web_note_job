/* =========================================================
 * Sổ ghi chú HTML – xử lý logic
 * Dữ liệu: lưu trong localStorage của trình duyệt (khóa KEY).
 * Mỗi ghi chú: { id, title, topic, content, created, updated }
 * content là mã HTML do người dùng nhập, luôn được "làm sạch"
 * (sanitize) trước khi hiển thị hoặc xuất ra tệp.
 * ========================================================= */
(function () {
  'use strict';

  /* Phát hiện 3 tệp (index.html, style.css, app.js) không cùng phiên bản. */
  var APP_BUILD = '2026-11-07.pdf1';
  (function checkBuild() {
    try {
      var m = document.querySelector('meta[name="app-build"]');
      var c = getComputedStyle(document.documentElement).getPropertyValue('--build').replace(/["'\s]/g, '');
      var bad = [];
      if (!m || m.content !== APP_BUILD) bad.push('index.html');
      if (c !== APP_BUILD) bad.push('style.css');
      if (bad.length) {
        var d = document.createElement('div');
        d.setAttribute('role', 'alert');
        d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#b91c1c;color:#fff;padding:8px 12px;font:14px sans-serif;text-align:center';
        d.textContent = 'Tệp ' + bad.join(', ') + ' chưa cùng phiên bản với app.js (' + APP_BUILD + '). Hãy chép đè cả 3 tệp index.html, style.css, app.js rồi tải lại (Ctrl+F5).';
        document.body.appendChild(d);
      }
    } catch (e) { /* bỏ qua */ }
  })();

  var KEY = 'ghichu-html.v1';
  var NO_TOPIC = 'Chưa phân loại';
  var SAVE_DELAY = 500; // ms

  var notes = [];
  var currentId = null;
  var saveTimer = null;
  var collapsed = new Set(); // các chủ đề đang thu gọn trong danh sách

  // Cấu hình + trạng thái lưu
  var settings = { autoSave: true, defaultFont: 'sans', defaultSize: 12 }; // tự động lưu + phông/cỡ chữ mặc định
  var dirty = false;                 // có thay đổi chưa lưu (chỉ dùng khi tắt tự động lưu)

  // File lưu trữ mặc định (File System Access API)
  var fileHandle = null;   // FileSystemFileHandle đang liên kết
  var fileState = 'none';  // none | ok | permission | error
  var fileMsg = '';
  var fileBlocked = false; // true: không được ghi đè file (file lỗi định dạng / không đọc được)
  var fileTimer = null;
  var lastFileSave = 0;

  function $(id) { return document.getElementById(id); }
  var el = {};
  ['searchInput', 'topicFilter', 'noteList', 'noteCount', 'btnNew', 'btnEmptyNew',
   'btnExportAll', 'btnImport', 'importFile', 'emptyState', 'editor', 'titleInput',
   'topicInput', 'topicMenu', 'btnTopicMenu', 'topicWrap', 'toolbar', 'content', 'preview', 'toc', 'tocWrap',
   'status', 'btnDelete', 'btnExportHtml', 'btnExportPdf', 'themeSelect', 'fontSelect', 'sizeRange', 'sizeLabel',
   'btnSave', 'btnSettings', 'settingsDialog', 'btnCloseSettings', 'autoSaveToggle', 'fileInfo',
   'btnFileCreate', 'btnFileOpen', 'btnFileSaveNow', 'btnFileReconnect', 'btnFileUnlink',
   'fileSupportNote', 'fileIndicator', 'btnLog', 'logDialog', 'btnCloseLog', 'logList',
   'logSelectAll', 'logClearSel', 'logDelete', 'logCount', 'splitter',
   'defFontSelect', 'defSizeRange', 'defSizeLabel', 'defFontSample', 'btnViewReset',
   'btnCollapse', 'btnExpand', 'split', 'paneCode', 'panePreview',
   'btnAbout', 'aboutDialog', 'btnCloseAbout', 'btnBg', 'bgPopover', 'previewScroll'].forEach(function (id) { el[id] = $(id); });

  /* ---------- Tiện ích ---------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(ts) {
    try { return new Date(ts).toLocaleString('vi-VN'); } catch (e) { return ''; }
  }

  function slugify(s) {
    var r = String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return r || 'ghi-chu';
  }

  function setStatus(msg, isError) {
    el.status.textContent = msg;
    el.status.className = 'status' + (isError ? ' error' : '');
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function topicOf(n) { return n.topic && n.topic.trim() ? n.topic.trim() : NO_TOPIC; }
  function titleOf(n) { return n.title && n.title.trim() ? n.title.trim() : '(Không tiêu đề)'; }
  function getCurrent() { return notes.find(function (n) { return n.id === currentId; }) || null; }

  /* ---------- Lưu / đọc dữ liệu ---------- */
  function validNote(o) {
    return o && typeof o === 'object' && typeof o.id === 'string' &&
      typeof o.title === 'string' && typeof o.content === 'string';
  }

  function normalize(o) {
    var now = Date.now();
    return {
      id: o.id,
      title: o.title,
      topic: typeof o.topic === 'string' ? o.topic : '',
      content: o.content,
      bg: typeof o.bg === 'string' ? o.bg : '', // mã mẫu nền của trang HTML ('' = theo giao diện)
      created: typeof o.created === 'number' ? o.created : now,
      updated: typeof o.updated === 'number' ? o.updated : now
    };
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {
      setStatus('Trình duyệt không cho phép lưu dữ liệu (localStorage). Hãy dùng nút Sao lưu để giữ ghi chú.', true);
      return;
    }
    if (!raw) return;
    try {
      var data = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('Sai định dạng');
      notes = data.filter(validNote).map(normalize);
    } catch (e) {
      // Giữ bản gốc bị lỗi sang khóa khác để không mất dữ liệu
      try { localStorage.setItem(KEY + '.loi', raw); } catch (_) { /* bỏ qua */ }
      notes = [];
      alert('Dữ liệu ghi chú đã lưu bị lỗi định dạng và không đọc được.\n' +
            'Bản gốc được giữ trong localStorage với khóa "' + KEY + '.loi".');
    }
  }

  function persist() {
    var ok = true;
    try {
      localStorage.setItem(KEY, JSON.stringify(notes));
    } catch (e) {
      ok = false;
      setStatus('Không lưu được: ' + e.message + ' – hãy dùng Sao lưu (JSON).', true);
    }
    scheduleFileWrite(); // nếu đã chọn file lưu trữ thì ghi thêm ra file
    return ok;
  }

  /* ---------- Làm sạch HTML (chống chạy script) ---------- */
  function sanitize(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,iframe,frame,frameset,object,embed,link,meta,base,form,noscript,template')
      .forEach(function (n) { n.remove(); });
    doc.querySelectorAll('*').forEach(function (node) {
      Array.prototype.slice.call(node.attributes).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        var val = attr.value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
        if (name.indexOf('on') === 0 || name === 'srcdoc') {
          node.removeAttribute(attr.name);
        } else if (['href', 'src', 'xlink:href', 'action', 'formaction', 'poster'].indexOf(name) !== -1 &&
                   /^(javascript|vbscript|data:text|data:application)/.test(val)) {
          node.removeAttribute(attr.name);
        }
      });
    });
    return doc.body.innerHTML;
  }

  /* ---------- Mục lục tự động từ h1–h4 ---------- */
  function buildToc(root) {
    var items = [];
    root.querySelectorAll('h1,h2,h3,h4').forEach(function (h, i) {
      h.id = 'muc-' + (i + 1);
      items.push({ id: h.id, level: parseInt(h.tagName.charAt(1), 10), text: h.textContent.trim() || '(trống)' });
    });
    return items;
  }

  function renderPreview() {
    var note = getCurrent();
    el.preview.innerHTML = note ? sanitize(el.content.value) : '';
    // Liên kết mở ở tab mới để không thoát khỏi ứng dụng
    el.preview.querySelectorAll('a[href]').forEach(function (a) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    });
    var items = buildToc(el.preview);
    el.toc.innerHTML = '';
    items.forEach(function (it) {
      var li = document.createElement('li');
      li.className = 'lv' + it.level;
      var a = document.createElement('a');
      a.href = '#' + it.id;
      a.textContent = it.text;
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        var target = document.getElementById(it.id);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      li.appendChild(a);
      el.toc.appendChild(li);
    });
    el.tocWrap.hidden = items.length === 0;
  }

  /* ---------- Danh sách ghi chú + lọc chủ đề ---------- */
  function allTopics() {
    var set = new Set();
    notes.forEach(function (n) { if (n.topic && n.topic.trim()) set.add(n.topic.trim()); });
    return Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'vi'); });
  }

  function refreshTopics() {
    var topics = allTopics();
    var selected = el.topicFilter.value || '__all__';
    el.topicFilter.innerHTML = '';
    var optAll = new Option('Tất cả chủ đề', '__all__');
    el.topicFilter.add(optAll);
    topics.forEach(function (t) { el.topicFilter.add(new Option(t, t)); });
    var hasNone = notes.some(function (n) { return !n.topic || !n.topic.trim(); });
    if (hasNone) el.topicFilter.add(new Option(NO_TOPIC, '__none__'));
    var exists = Array.prototype.some.call(el.topicFilter.options, function (o) { return o.value === selected; });
    el.topicFilter.value = exists ? selected : '__all__';

    if (!el.topicMenu.hidden) renderTopicMenu(topicTyped);
  }

  function matches(n, q, filter) {
    if (filter === '__none__' && n.topic && n.topic.trim()) return false;
    if (filter !== '__all__' && filter !== '__none__' && n.topic.trim() !== filter) return false;
    if (!q) return true;
    var text = (n.title + ' ' + n.topic + ' ' + n.content.replace(/<[^>]*>/g, ' ')).toLowerCase();
    return text.indexOf(q) !== -1;
  }

  function renderList() {
    var q = el.searchInput.value.trim().toLowerCase();
    var filter = el.topicFilter.value || '__all__';
    var shown = notes.filter(function (n) { return matches(n, q, filter); });
    el.noteCount.textContent = shown.length + ' / ' + notes.length + ' ghi chú';
    el.noteList.innerHTML = '';

    if (!shown.length) {
      var p = document.createElement('div');
      p.className = 'list-empty';
      p.textContent = notes.length ? 'Không có ghi chú phù hợp.' : 'Chưa có ghi chú nào.';
      el.noteList.appendChild(p);
      return;
    }

    var groups = {};
    shown.forEach(function (n) { (groups[topicOf(n)] = groups[topicOf(n)] || []).push(n); });
    Object.keys(groups).sort(function (a, b) {
      if (a === NO_TOPIC) return 1;
      if (b === NO_TOPIC) return -1;
      return a.localeCompare(b, 'vi');
    }).forEach(function (topic) {
      var det = document.createElement('details');
      det.className = 'topic-group';
      det.open = !collapsed.has(topic);
      det.addEventListener('toggle', function () {
        if (det.open) collapsed.delete(topic); else collapsed.add(topic);
      });
      var sum = document.createElement('summary');
      sum.textContent = topic + ' (' + groups[topic].length + ')';
      det.appendChild(sum);
      groups[topic].sort(function (a, b) { return b.updated - a.updated; }).forEach(function (n) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'note-item' + (n.id === currentId ? ' active' : '');
        var t = document.createElement('span');
        t.className = 'n-title';
        t.textContent = titleOf(n);
        var d = document.createElement('span');
        d.className = 'n-date';
        d.textContent = fmtDate(n.updated);
        btn.appendChild(t);
        btn.appendChild(d);
        btn.addEventListener('click', function () { openNote(n.id); });
        det.appendChild(btn);
      });
      el.noteList.appendChild(det);
    });
  }

  /* ---------- Mở / tạo / lưu / xóa ---------- */
  function showEditor(show) {
    el.editor.hidden = !show;
    el.emptyState.hidden = show;
  }

  function openNote(id) {
    // Tắt tự động lưu: hỏi trước khi rời ghi chú đang có thay đổi chưa lưu
    if (currentId && currentId !== id && !ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) return;
    flushSave();
    var n = notes.find(function (x) { return x.id === id; });
    if (!n) { currentId = null; showEditor(false); renderList(); return; }
    currentId = id;
    el.titleInput.value = n.title;
    el.topicInput.value = n.topic;
    el.content.value = n.content;
    showEditor(true);
    applyNoteBg(n.bg);
    renderPreview();
    renderList();
    setStatus('Cập nhật lần cuối: ' + fmtDate(n.updated));
    dirty = false;
    updateSaveButton();
  }

  function newNote() {
    if (!ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) return;
    flushSave();
    var filter = el.topicFilter.value;
    var topic = (filter && filter.charAt(0) !== '_') ? filter : '';
    var now = Date.now();
    var n = { id: uid(), title: 'Ghi chú mới', topic: topic, content: '', created: now, updated: now };
    notes.unshift(n);
    persist();
    logEvent('tao', 'Tạo ghi chú mới' + (topic ? ' (chủ đề "' + topic + '")' : ''), 'tao-' + n.id);
    refreshTopics();
    openNote(n.id);
    el.titleInput.focus();
    el.titleInput.select();
  }

  function saveCurrent() {
    var n = getCurrent();
    if (!n) return;
    n.title = el.titleInput.value;
    n.topic = el.topicInput.value.trim();
    n.content = el.content.value;
    n.updated = Date.now();
    if (persist()) {
      dirty = false;
      logEvent('luu', 'Lưu ghi chú "' + titleOf(n) + '"', 'luu-' + n.id); // lưu liên tiếp được gộp thành 1 dòng
      setStatus('Đã lưu lúc ' + new Date(n.updated).toLocaleTimeString('vi-VN'));
    }
    updateSaveButton();
    refreshTopics();
    renderList();
  }

  function scheduleSave() {
    setStatus('Đang lưu…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveTimer = null; saveCurrent(); }, SAVE_DELAY);
  }

  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; saveCurrent(); }
  }

  function deleteCurrent() {
    var n = getCurrent();
    if (!n) return;
    if (!confirm('Xóa ghi chú "' + titleOf(n) + '"?\nThao tác này không thể hoàn tác (nên Sao lưu JSON trước nếu cần).')) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    dirty = false;
    logEvent('xoa', 'Xóa ghi chú "' + titleOf(n) + '"', 'xoa-' + n.id);
    notes = notes.filter(function (x) { return x.id !== n.id; });
    persist();
    currentId = null;
    refreshTopics();
    if (notes.length) openNote(notes[0].id); else { showEditor(false); renderList(); }
  }

  /* ---------- Chèn thẻ HTML vào vùng soạn thảo ---------- */
  function afterEdit() {
    el.content.focus();
    renderPreview();
    markChanged();
  }

  // Bọc phần đang chọn bằng open ... close; giữ nguyên vùng chọn bên trong
  function wrapSelection(open, close, placeholder) {
    var ta = el.content;
    var s = ta.selectionStart, e = ta.selectionEnd;
    var sel = ta.value.slice(s, e) || placeholder || '';
    ta.setRangeText(open + sel + close, s, e, 'end');
    ta.selectionStart = s + open.length;
    ta.selectionEnd = s + open.length + sel.length;
    afterEdit();
  }

  function insertText(text) {
    var ta = el.content;
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    afterEdit();
  }

  function listHtml(tag) {
    var ta = el.content;
    var sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    var lines = (sel || 'Mục 1\nMục 2\nMục 3').split(/\r?\n/).filter(function (l) { return l.trim(); });
    var html = '<' + tag + '>\n' + lines.map(function (l) { return '  <li>' + l.trim() + '</li>'; }).join('\n') +
      '\n</' + tag + '>\n';
    ta.setRangeText(html, ta.selectionStart, ta.selectionEnd, 'end');
    afterEdit();
  }

  function tableHtml() {
    var input = prompt('Kích thước bảng (số hàng x số cột), ví dụ 3x3:', '3x3');
    if (input === null) return;
    var m = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/i.exec(input);
    if (!m) { alert('Định dạng chưa đúng. Hãy nhập dạng 3x3.'); return; }
    var rows = parseInt(m[1], 10), cols = parseInt(m[2], 10);
    if (rows < 1 || cols < 1 || rows > 30 || cols > 12) { alert('Số hàng 1–30, số cột 1–12.'); return; }
    var h = '<table>\n  <thead>\n    <tr>';
    for (var c = 1; c <= cols; c++) h += '<th>Cột ' + c + '</th>';
    h += '</tr>\n  </thead>\n  <tbody>\n';
    for (var r = 1; r < rows; r++) {
      h += '    <tr>';
      for (var k = 1; k <= cols; k++) h += '<td></td>';
      h += '</tr>\n';
    }
    h += '  </tbody>\n</table>\n';
    insertText(h);
  }

  var BLOCK = ['h1', 'h2', 'h3', 'p', 'blockquote', 'pre'];
  var PLACEHOLDER = { h1: 'Tiêu đề lớn', h2: 'Tiêu đề phần', h3: 'Tiêu đề nhỏ', p: 'Nội dung đoạn văn',
    strong: 'in đậm', em: 'in nghiêng', u: 'gạch chân', mark: 'tô sáng', sub: '2', sup: '2',
    blockquote: 'Nội dung trích dẫn', code: 'mã', pre: 'khối mã' };

  function handleTool(tag) {
    if (!getCurrent() || !panes.code) return; // khung Mã HTML đang ẩn: không chèn vào chỗ không nhìn thấy
    switch (tag) {
      case 'ul': case 'ol': listHtml(tag); break;
      case 'table': tableHtml(); break;
      case 'hr': insertText('<hr>\n'); break;
      case 'br': insertText('<br>\n'); break;
      case 'a': {
        var url = prompt('Địa chỉ liên kết (URL):', 'https://');
        if (!url) return;
        wrapSelection('<a href="' + esc(url.trim()) + '">', '</a>', url.trim());
        break;
      }
      case 'img': {
        var src = prompt('Đường dẫn hình ảnh (URL hoặc tên tệp, ví dụ anh/hinh1.png):');
        if (!src) return;
        var alt = prompt('Mô tả ngắn cho hình (alt):', '') || '';
        insertText('<img src="' + esc(src.trim()) + '" alt="' + esc(alt) + '">\n');
        break;
      }
      default:
        if (BLOCK.indexOf(tag) !== -1) wrapSelection('<' + tag + '>', '</' + tag + '>\n', PLACEHOLDER[tag]);
        else wrapSelection('<' + tag + '>', '</' + tag + '>', PLACEHOLDER[tag]);
    }
  }

  /* ---------- Xuất / nhập ---------- */
  /* Tạo toàn bộ văn bản HTML của ghi chú (dùng chung cho xuất .html và xuất PDF). */
  function buildExportDoc(n, forPrint) {
    var box = document.createElement('div');
    box.innerHTML = sanitize(n.content);
    var items = buildToc(box);
    var toc = items.length
      ? '<nav class="toc"><strong>Mục lục</strong><ul>' + items.map(function (i) {
          return '<li class="lv' + i.level + '"><a href="#' + i.id + '">' + esc(i.text) + '</a></li>';
        }).join('') + '</ul></nav>'
      : '';
    var css = 'body{font-family:"Segoe UI",Arial,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;line-height:1.65;color:#1f2937}' +
      '.meta{color:#6b7280;font-size:.85rem}.toc{background:#f7f9fd;border:1px solid #dde2ec;border-radius:8px;padding:8px 14px;margin:1rem 0}' +
      '.toc ul{list-style:none;margin:4px 0 0;padding:0}.toc a{color:#2563eb;text-decoration:none}' +
      '.lv2{padding-left:16px}.lv3{padding-left:32px}.lv4{padding-left:48px}' +
      'img{max-width:100%;height:auto}table{border-collapse:collapse}th,td{border:1px solid #c9d1e0;padding:6px 10px}th{background:#eef2fa}' +
      'blockquote{margin:.8em 0;padding:.4em 1em;border-left:4px solid #93b4f8;background:#f4f7fe}' +
      'pre{background:#1f2937;color:#e5e7eb;padding:12px;border-radius:8px;overflow-x:auto}code{background:#eef1f6;padding:1px 5px;border-radius:4px}pre code{background:none;padding:0}mark{background:#fde68a}';
    var bgp = bgPreset(n.bg);
    if (bgp) css += bgExportCss(bgp); // nền + màu chữ theo mẫu nền đã chọn
    if (forPrint) {
      // In/PDF: giữ nguyên màu nền, tránh ngắt trang giữa bảng/ảnh/khối mã, ngắt dòng cho khối mã dài
      css += (bgp ? '@page{size:A4;margin:0}body{padding:14mm!important}' : '@page{size:A4;margin:14mm}') + // có nền: bỏ lề giấy để nền phủ kín trang
        '*{-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        'html{background-attachment:scroll!important}body{margin:0 auto;max-width:none}' +
        'h1,h2,h3,h4{break-after:avoid;page-break-after:avoid}' +
        'pre,table,blockquote,img,tr{break-inside:avoid;page-break-inside:avoid}' +
        'pre{white-space:pre-wrap;word-break:break-word;overflow:visible}';
    }
    return '<!DOCTYPE html>\n<html lang="vi">\n<head>\n<meta charset="UTF-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + esc(titleOf(n)) + '</title>\n<style>' + css + '</style>\n</head>\n<body>\n' +
      '<h1 style="margin-bottom:0">' + esc(titleOf(n)) + '</h1>\n' +
      '<p class="meta">Chủ đề: ' + esc(topicOf(n)) + ' · Cập nhật: ' + esc(fmtDate(n.updated)) + '</p>\n' +
      toc + '\n<main>\n' + box.innerHTML + '\n</main>\n</body>\n</html>\n';
  }

  function exportHtml() {
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    var n = getCurrent();
    if (!n) return;
    download(slugify(titleOf(n)) + '.html', buildExportDoc(n, false), 'text/html;charset=utf-8');
    logEvent('xuat', 'Xuất .html: "' + titleOf(n) + '"');
  }

  /* Xuất PDF: không cần thư viện ngoài. Dựng cùng nội dung như tệp .html trong khung ẩn rồi gọi
     hộp thoại in của trình duyệt; người dùng chọn "Lưu thành PDF" (Chrome/Edge) hoặc Chia sẻ → Lưu vào Tệp (iPad). */
  var pdfBusy = false;
  function exportPdf() {
    if (pdfBusy) return;
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    var n = getCurrent();
    if (!n) return;
    pdfBusy = true;
    var oldTitle = document.title;
    var frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      document.title = oldTitle;
      if (frame.parentNode) frame.parentNode.removeChild(frame);
      pdfBusy = false;
    }
    frame.onload = function () {
      var w = frame.contentWindow;
      try {
        document.title = titleOf(n); // tên tệp PDF gợi ý lấy từ tiêu đề
        w.addEventListener('afterprint', cleanup);
        w.focus();
        w.print();
        logEvent('xuat', 'Xuất PDF: "' + titleOf(n) + '"');
      } catch (e) {
        alert('Không mở được hộp thoại in: ' + e.message);
        cleanup();
        return;
      }
      setTimeout(cleanup, 60000); // dự phòng nếu trình duyệt không phát sự kiện afterprint
    };
    frame.srcdoc = buildExportDoc(n, true);
    document.body.appendChild(frame);
  }

  function exportAll() {
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    if (!notes.length) { alert('Chưa có ghi chú để sao lưu.'); return; }
    var payload = { app: 'ghichu-html', version: 1, exported: new Date().toISOString(), notes: notes };
    var stamp = new Date().toISOString().slice(0, 10);
    download('ghichu-sao-luu-' + stamp + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    logEvent('saoluu', 'Sao lưu JSON (' + notes.length + ' ghi chú)');
  }

  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(String(reader.result).replace(/^\uFEFF/, '')); }
      catch (e) { alert('Tệp không phải JSON hợp lệ: ' + e.message); return; }
      var list = Array.isArray(data) ? data : (data && Array.isArray(data.notes) ? data.notes : null);
      if (!list) { alert('Không tìm thấy danh sách ghi chú trong tệp.'); return; }
      if (!ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) return;
      var r = mergeNotes(list);
      var added = r.added, updated = r.updated, skipped = r.skipped;
      persist();
      logEvent('nhap', 'Nhập JSON: thêm ' + added + ', cập nhật ' + updated + ', bỏ qua ' + skipped);
      refreshTopics();
      renderList();
      if (currentId) openNote(currentId);
      alert('Nhập xong.\nThêm mới: ' + added + '\nCập nhật (bản trong tệp mới hơn): ' + updated +
            '\nBỏ qua (không hợp lệ hoặc bản trong máy mới hơn): ' + skipped);
    };
    reader.onerror = function () { alert('Không đọc được tệp.'); };
    reader.readAsText(file, 'utf-8');
  }

  /* ---------- Theme màu ---------- */
  var THEME_KEY = 'ghichu-html.theme';
  var THEMES = ['sang', 'dem', 'than', 'rung', 'tim', 'ruou', 'bien', 'hophach', 'anhdao', 'vutru', 'vutruxanh',
    'vutru-cucquang', 'vutru-hoanghon', 'vutru-holden', 'vutru-tinhvanhong', 'vutru-bac'];

  function applyTheme(t) {
    if (THEMES.indexOf(t) === -1) t = 'sang';
    document.documentElement.setAttribute('data-theme', t);
    el.themeSelect.value = t;
  }

  function initTheme() {
    var t = 'sang';
    try { t = localStorage.getItem(THEME_KEY) || 'sang'; } catch (e) { /* dùng mặc định */ }
    applyTheme(t);
  }

  el.themeSelect.addEventListener('change', function () {
    applyTheme(el.themeSelect.value);
    try { localStorage.setItem(THEME_KEY, el.themeSelect.value); } catch (e) { /* không lưu được: chỉ áp dụng tạm thời */ }
  });

  /* ---------- Phông chữ và cỡ chữ (vùng soạn thảo + xem trước) ---------- */
  var FONT_KEY = 'ghichu-html.font';
  var SIZE_KEY = 'ghichu-html.size';
  var SIZE_MIN = 12, SIZE_MAX = 28, SIZE_DEFAULT = 12; // đơn vị pt
  var FONTS = {
    sans: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    times: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif',
    verdana: 'Verdana, Tahoma, Geneva, sans-serif',
    palatino: '"Palatino Linotype", "Book Antiqua", Palatino, serif',
    mono: 'Consolas, "Courier New", monospace'
  };

  function applyFont(key) {
    if (!Object.prototype.hasOwnProperty.call(FONTS, key)) key = 'sans';
    document.documentElement.style.setProperty('--note-font', FONTS[key]);
    el.fontSelect.value = key;
  }

  // Trả về cỡ chữ đã được ép vào khoảng 12–28pt
  function applySize(value) {
    var n = parseInt(value, 10);
    if (isNaN(n)) n = SIZE_DEFAULT;
    n = Math.min(SIZE_MAX, Math.max(SIZE_MIN, n));
    document.documentElement.style.setProperty('--note-size', n + 'pt');
    el.sizeRange.value = n;
    el.sizeLabel.textContent = n + 'pt';
    return n;
  }

  // Khi mở ứng dụng: dùng phông/cỡ chữ MẶC ĐỊNH (đặt trong ⚙ Cấu hình, đã nạp bởi loadSettings).
  // Chọn trên thanh công cụ chỉ đổi tạm thời cho lần mở này, không ghi nhớ.
  function initView() {
    applyFont(settings.defaultFont);
    applySize(settings.defaultSize);
  }

  el.fontSelect.addEventListener('change', function () { applyFont(el.fontSelect.value); });
  el.sizeRange.addEventListener('input', function () { applySize(el.sizeRange.value); });
  el.btnViewReset.addEventListener('click', function () {
    applyFont(settings.defaultFont);
    applySize(settings.defaultSize);
  });

  /* ---------- Nhật ký (log) theo tuần ---------- */
  // Mỗi mục: { id, ts, type, msg, key, count }. Lưu trong localStorage, tối đa LOG_MAX mục.
  // Các thao tác cùng loại + cùng khóa (key) xảy ra liên tiếp trong 5 phút được gộp thành 1 dòng
  // (tăng count) để tự động lưu không làm tràn nhật ký.
  var LOG_KEY = 'ghichu-html.log.v1';
  var LOG_MAX = 2000;
  var LOG_MERGE_MS = 5 * 60 * 1000;
  var LOG_TYPES = { tao: 'Tạo', luu: 'Lưu', xoa: 'Xóa', xuat: 'Xuất', saoluu: 'Sao lưu',
                    nhap: 'Nhập', cauhinh: 'Cấu hình', file: 'File', loi: 'Lỗi' };
  var logs = [];
  var logSel = new Set();        // id các mục đang được chọn
  var logCollapsed = new Set();  // khóa các tuần đang thu gọn
  var logWeekBoxes = [];         // [{ cb, ids }] để cập nhật ô chọn cả tuần

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function dmy(d) { return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function fmtLogTime(ts) {
    var d = new Date(ts);
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + ' ' +
           pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  // Tuần ISO 8601 (thứ Hai là ngày đầu tuần), theo giờ địa phương
  function weekInfo(ts) {
    var d = new Date(ts);
    var monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    var sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    var thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
    var isoYear = thursday.getFullYear();
    var jan4 = new Date(isoYear, 0, 4);
    var week1Monday = new Date(isoYear, 0, 4 - ((jan4.getDay() + 6) % 7));
    var week = 1 + Math.round((monday - week1Monday) / (7 * 86400000));
    return { key: isoYear + '-W' + pad2(week), year: isoYear, week: week, from: monday, to: sunday };
  }

  function loadLogs() {
    try {
      var a = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      logs = Array.isArray(a) ? a.filter(function (e) {
        return e && typeof e.id === 'string' && typeof e.ts === 'number' && typeof e.msg === 'string';
      }).map(function (e) {
        return { id: e.id, ts: e.ts, type: typeof e.type === 'string' ? e.type : 'file', msg: e.msg,
                 key: typeof e.key === 'string' ? e.key : e.msg, count: e.count > 1 ? e.count : 1 };
      }) : [];
    } catch (e) { logs = []; }
  }

  function saveLogs() {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logs)); }
    catch (e) {
      // Hết dung lượng: bỏ nửa cũ nhất rồi thử lại một lần
      logs = logs.slice(Math.floor(logs.length / 2));
      try { localStorage.setItem(LOG_KEY, JSON.stringify(logs)); } catch (_) { /* nhật ký không quan trọng bằng dữ liệu */ }
    }
  }

  // Ghi một dòng nhật ký. Không bao giờ được làm hỏng thao tác chính nên bọc try/catch.
  function logEvent(type, msg, key) {
    try {
      var now = Date.now();
      key = key || msg;
      var last = logs[logs.length - 1];
      if (last && last.type === type && last.key === key && now - last.ts < LOG_MERGE_MS) {
        last.count = (last.count || 1) + 1;
        last.ts = now;
        last.msg = msg;
      } else {
        logs.push({ id: uid(), ts: now, type: type, msg: msg, key: key, count: 1 });
        if (logs.length > LOG_MAX) logs = logs.slice(logs.length - LOG_MAX);
      }
      saveLogs();
    } catch (e) { /* bỏ qua */ }
  }

  function updateLogUi() {
    var n = logSel.size;
    el.logCount.textContent = logs.length + ' mục · đã chọn ' + n;
    el.logDelete.textContent = 'Xóa đã chọn (' + n + ')';
    el.logDelete.disabled = n === 0;
    el.logClearSel.disabled = n === 0;
    el.logSelectAll.disabled = logs.length === 0;
    logWeekBoxes.forEach(function (w) {
      var sel = w.ids.filter(function (id) { return logSel.has(id); }).length;
      w.cb.checked = sel === w.ids.length;
      w.cb.indeterminate = sel > 0 && sel < w.ids.length;
    });
  }

  function renderLog() {
    var exist = new Set(logs.map(function (e) { return e.id; }));
    logSel = new Set(Array.from(logSel).filter(function (id) { return exist.has(id); }));
    el.logList.innerHTML = '';
    logWeekBoxes = [];

    if (!logs.length) {
      var p = document.createElement('div');
      p.className = 'list-empty';
      p.style.padding = '14px';
      p.textContent = 'Chưa có nhật ký nào.';
      el.logList.appendChild(p);
      updateLogUi();
      return;
    }

    var weeks = {};
    logs.forEach(function (e) {
      var w = weekInfo(e.ts);
      if (!weeks[w.key]) weeks[w.key] = { info: w, items: [] };
      weeks[w.key].items.push(e);
    });

    Object.keys(weeks).sort().reverse().forEach(function (key) {
      var wk = weeks[key];
      var items = wk.items.slice().reverse(); // mới nhất ở trên
      var ids = items.map(function (e) { return e.id; });

      var box = document.createElement('div');
      box.className = 'log-week';
      var head = document.createElement('div');
      head.className = 'log-week-head';
      var body = document.createElement('div');
      body.hidden = logCollapsed.has(key);

      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.title = 'Chọn cả tuần';
      cb.setAttribute('aria-label', 'Chọn tất cả mục của tuần ' + wk.info.week + '/' + wk.info.year);
      cb.addEventListener('change', function () {
        ids.forEach(function (id) { if (cb.checked) logSel.add(id); else logSel.delete(id); });
        body.querySelectorAll('input[type="checkbox"]').forEach(function (x) { x.checked = cb.checked; });
        updateLogUi();
      });

      var title = document.createElement('button');
      title.type = 'button';
      title.className = 'log-week-title';
      title.textContent = 'Tuần ' + wk.info.week + '/' + wk.info.year + ' (' + dmy(wk.info.from) + ' – ' + dmy(wk.info.to) + ')';
      title.addEventListener('click', function () {
        body.hidden = !body.hidden;
        if (body.hidden) logCollapsed.add(key); else logCollapsed.delete(key);
      });

      var cnt = document.createElement('span');
      cnt.className = 'log-week-count';
      cnt.textContent = items.length + ' mục';
      head.appendChild(cb);
      head.appendChild(title);
      head.appendChild(cnt);

      items.forEach(function (e) {
        var row = document.createElement('label');
        row.className = 'log-item';
        var icb = document.createElement('input');
        icb.type = 'checkbox';
        icb.checked = logSel.has(e.id);
        icb.addEventListener('change', function () {
          if (icb.checked) logSel.add(e.id); else logSel.delete(e.id);
          updateLogUi();
        });
        var t = document.createElement('span');
        t.className = 'log-time';
        t.textContent = fmtLogTime(e.ts);
        var ty = document.createElement('span');
        ty.className = 'log-type log-type-' + e.type;
        ty.textContent = LOG_TYPES[e.type] || e.type;
        var m = document.createElement('span');
        m.className = 'log-msg';
        m.textContent = e.msg + (e.count > 1 ? ' (×' + e.count + ')' : ''); // textContent: tiêu đề ghi chú không bị coi là HTML
        row.appendChild(icb);
        row.appendChild(t);
        row.appendChild(ty);
        row.appendChild(m);
        body.appendChild(row);
      });

      box.appendChild(head);
      box.appendChild(body);
      el.logList.appendChild(box);
      logWeekBoxes.push({ cb: cb, ids: ids });
    });
    updateLogUi();
  }

  el.btnLog.addEventListener('click', function () {
    logSel.clear();
    renderLog();
    openWin(el.logDialog);
  });
  el.btnCloseLog.addEventListener('click', function () { el.logDialog.close(); });
  el.logSelectAll.addEventListener('click', function () {
    logs.forEach(function (e) { logSel.add(e.id); });
    el.logList.querySelectorAll('input[type="checkbox"]').forEach(function (x) { x.checked = true; });
    updateLogUi();
  });
  el.logClearSel.addEventListener('click', function () {
    logSel.clear();
    el.logList.querySelectorAll('input[type="checkbox"]').forEach(function (x) { x.checked = false; });
    updateLogUi();
  });
  el.logDelete.addEventListener('click', function () {
    var n = logSel.size;
    if (!n) return;
    if (!confirm('Xóa ' + n + ' mục nhật ký đã chọn?\nThao tác này không thể hoàn tác.')) return;
    logs = logs.filter(function (e) { return !logSel.has(e.id); });
    logSel.clear();
    saveLogs();
    renderLog();
  });

  /* ---------- Popup: kéo di chuyển, đổi kích thước, phóng to/thu nhỏ ---------- */
  // Mỗi <dialog> có: thanh tiêu đề kéo được, 8 tay nắm đổi kích thước, nút ⛶/❐ (nhấp đúp tiêu đề cũng được).
  // Vị trí + kích thước được nhớ theo từng popup (localStorage) và luôn bị giới hạn trong màn hình.
  var WIN_MIN_W = 320, WIN_MIN_H = 200;
  var WIN_KEEP = 80;  // tối thiểu 80px của popup phải còn nằm trong màn hình (để còn kéo lại được)
  var WIN_DEFAULT = {};
  var WIN_LIST = [];

  function winPx(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }

  function clampWin(dlg) {
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = Math.min(Math.max(winPx(dlg.style.width) || dlg.offsetWidth || WIN_MIN_W, WIN_MIN_W), vw);
    dlg.style.width = w + 'px';
    if (dlg.style.height) {
      dlg.style.height = Math.min(Math.max(winPx(dlg.style.height), WIN_MIN_H), vh) + 'px';
    }
    dlg.style.left = Math.min(Math.max(winPx(dlg.style.left), WIN_KEEP - w), vw - WIN_KEEP) + 'px';
    dlg.style.top = Math.min(Math.max(winPx(dlg.style.top), 0), vh - 40) + 'px';
  }

  function saveWin(dlg) {
    try {
      localStorage.setItem('ghichu-html.win.' + dlg.id, JSON.stringify({
        l: winPx(dlg.style.left), t: winPx(dlg.style.top), w: winPx(dlg.style.width),
        h: dlg.style.height ? winPx(dlg.style.height) : null
      }));
    } catch (e) { /* bỏ qua */ }
  }

  function syncMaxBtn(dlg) {
    var b = dlg.querySelector('.win-btn');
    if (!b) return;
    var mx = dlg.classList.contains('is-max');
    b.textContent = mx ? '❐' : '⛶';
    b.title = mx ? 'Thu nhỏ (về kích thước trước đó)' : 'Phóng to toàn màn hình';
    b.setAttribute('aria-label', b.title);
  }

  function openWin(dlg) {
    var cfg = WIN_DEFAULT[dlg.id] || {};
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('ghichu-html.win.' + dlg.id) || 'null'); } catch (e) { saved = null; }
    if (saved && !(saved.w > 0)) saved = null;
    if (!dlg.open) dlg.showModal();
    dlg.classList.remove('is-max');
    syncMaxBtn(dlg);
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = saved ? saved.w : Math.min(cfg.w || 580, vw - 24);
    var h = saved ? saved.h : (cfg.fill ? Math.min(Math.round(vh * 0.78), 680) : null);
    dlg.style.margin = '0';
    dlg.style.right = 'auto';
    dlg.style.bottom = 'auto';
    dlg.style.width = w + 'px';
    dlg.style.height = h ? h + 'px' : ''; // popup Cấu hình: chiều cao tự theo nội dung cho đến khi bạn kéo đổi
    var eh = h || dlg.offsetHeight || 420;
    dlg.style.left = (saved && isFinite(saved.l) ? saved.l : (vw - w) / 2) + 'px';
    dlg.style.top = (saved && isFinite(saved.t) ? saved.t : Math.max(10, (vh - eh) / 2)) + 'px';
    clampWin(dlg);
  }

  function makeWindow(dlg, cfg) {
    WIN_DEFAULT[dlg.id] = cfg || {};
    WIN_LIST.push(dlg);
    var head = dlg.querySelector('.dialog-head');
    var maxBtn = document.createElement('button');
    maxBtn.type = 'button';
    maxBtn.className = 'btn win-btn';
    head.insertBefore(maxBtn, head.querySelector('button'));
    syncMaxBtn(dlg);

    function toggleMax() {
      dlg.classList.toggle('is-max');
      syncMaxBtn(dlg);
      if (!dlg.classList.contains('is-max')) clampWin(dlg);
    }
    maxBtn.addEventListener('click', toggleMax);
    head.addEventListener('dblclick', function (ev) { if (!ev.target.closest('button')) toggleMax(); });

    // Cử chỉ kéo chung: onMove(dx, dy) tính từ lúc bắt đầu nhấn chuột
    function gesture(ev, onMove) {
      if (ev.button || dlg.classList.contains('is-max')) return;
      ev.preventDefault();
      var x0 = ev.clientX, y0 = ev.clientY;
      function move(e) { onMove(e.clientX - x0, e.clientY - y0); }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        document.body.style.userSelect = '';
        saveWin(dlg);
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
      document.body.style.userSelect = 'none';
    }

    // Di chuyển: kéo thanh tiêu đề
    head.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('button')) return;
      var l0 = winPx(dlg.style.left), t0 = winPx(dlg.style.top);
      gesture(ev, function (dx, dy) {
        dlg.style.left = (l0 + dx) + 'px';
        dlg.style.top = (t0 + dy) + 'px';
        clampWin(dlg);
      });
    });

    // Đổi kích thước: 4 cạnh + 4 góc
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].forEach(function (dir) {
      var h = document.createElement('div');
      h.className = 'rz rz-' + dir;
      dlg.appendChild(h);
      h.addEventListener('pointerdown', function (ev) {
        var vw = window.innerWidth, vh = window.innerHeight;
        var w0 = winPx(dlg.style.width) || dlg.offsetWidth;
        var h0 = winPx(dlg.style.height) || dlg.offsetHeight || WIN_MIN_H;
        var l0 = winPx(dlg.style.left), t0 = winPx(dlg.style.top);
        gesture(ev, function (dx, dy) {
          var w = w0, hh = h0, l = l0, t = t0;
          if (dir.indexOf('e') !== -1) w = Math.max(WIN_MIN_W, Math.min(w0 + dx, vw - l0));
          if (dir.indexOf('w') !== -1) { w = Math.max(WIN_MIN_W, w0 - dx); l = l0 + (w0 - w); }
          if (dir.indexOf('s') !== -1) hh = Math.max(WIN_MIN_H, Math.min(h0 + dy, vh - t0));
          if (dir.indexOf('n') !== -1) {
            hh = Math.max(WIN_MIN_H, h0 - dy); t = t0 + (h0 - hh);
            if (t < 0) { hh += t; t = 0; }
          }
          dlg.style.width = w + 'px';
          dlg.style.height = hh + 'px';
          dlg.style.left = l + 'px';
          dlg.style.top = t + 'px';
          clampWin(dlg);
        });
      });
    });

    // Bấm ra ngoài (phần nền tối) để đóng. Chỉ đóng khi cả lúc nhấn lẫn lúc thả đều ở nền,
    // để kéo/đổi kích thước rồi thả chuột ra ngoài popup không bị đóng nhầm.
    var downOnBackdrop = false;
    dlg.addEventListener('pointerdown', function (ev) { downOnBackdrop = ev.target === dlg; }, true);
    dlg.addEventListener('click', function (ev) {
      if (ev.target === dlg && downOnBackdrop) dlg.close();
      downOnBackdrop = false;
    });
    dlg.addEventListener('close', function () { dlg.classList.remove('is-max'); syncMaxBtn(dlg); });
  }

  makeWindow(el.settingsDialog, { w: 580 });
  makeWindow(el.logDialog, { w: 780, fill: true });
  makeWindow(el.aboutDialog, { w: 400 });
  el.btnAbout.addEventListener('click', function () { openWin(el.aboutDialog); });
  el.btnCloseAbout.addEventListener('click', function () { el.aboutDialog.close(); });

  /* ---------- Cột trái: kéo thanh chia để đổi độ rộng ---------- */
  var SIDEBAR_KEY = 'ghichu-html.sidebarW';
  var SIDEBAR_DEFAULT = 300, SIDEBAR_MIN = 220;
  var sidebarWanted = SIDEBAR_DEFAULT; // độ rộng người dùng chọn
  var sidebarShown = SIDEBAR_DEFAULT;  // độ rộng đang hiển thị (đã giới hạn theo cỡ cửa sổ)

  function sidebarMax() { return Math.max(SIDEBAR_MIN, Math.min(640, window.innerWidth - 360)); }

  function applySidebar(w, save) {
    w = Math.round(Math.min(sidebarMax(), Math.max(SIDEBAR_MIN, w)));
    sidebarShown = w;
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    el.splitter.setAttribute('aria-valuemin', String(SIDEBAR_MIN));
    el.splitter.setAttribute('aria-valuemax', String(sidebarMax()));
    el.splitter.setAttribute('aria-valuenow', String(w));
    if (save) {
      sidebarWanted = w;
      try { localStorage.setItem(SIDEBAR_KEY, String(w)); } catch (e) { /* chỉ áp dụng tạm thời */ }
    }
  }

  function initSidebar() {
    var w = SIDEBAR_DEFAULT;
    try {
      var s = parseInt(localStorage.getItem(SIDEBAR_KEY), 10);
      if (s > 0) w = s;
    } catch (e) { /* dùng mặc định */ }
    sidebarWanted = w;
    applySidebar(w, false);
  }

  el.splitter.addEventListener('pointerdown', function (ev) {
    if (ev.button) return;
    ev.preventDefault();
    var x0 = ev.clientX, w0 = sidebarShown;
    el.splitter.classList.add('dragging');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    function move(e) { applySidebar(w0 + (e.clientX - x0), false); }
    function up() {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      el.splitter.classList.remove('dragging');
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      applySidebar(sidebarShown, true);
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  el.splitter.addEventListener('keydown', function (ev) {
    var step = ev.shiftKey ? 48 : 16;
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); applySidebar(sidebarShown - step, true); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); applySidebar(sidebarShown + step, true); }
    else if (ev.key === 'Home') { ev.preventDefault(); applySidebar(SIDEBAR_DEFAULT, true); }
  });
  el.splitter.addEventListener('dblclick', function () { applySidebar(SIDEBAR_DEFAULT, true); });

  // Cửa sổ trình duyệt đổi cỡ: giữ popup và cột trái trong giới hạn hợp lý
  window.addEventListener('resize', function () {
    WIN_LIST.forEach(function (d) { if (d.open && !d.classList.contains('is-max')) clampWin(d); });
    applySidebar(sidebarWanted, false);
  });

  /* ---------- Cột trái: thu nhỏ thành thanh biểu tượng ---------- */
  var COLLAPSE_KEY = 'ghichu-html.sidebarCollapsed';
  var sidebarCollapsed = false;

  function applyCollapsed(v, save) {
    sidebarCollapsed = !!v;
    if (sidebarCollapsed) document.documentElement.setAttribute('data-sidebar', 'collapsed');
    else document.documentElement.removeAttribute('data-sidebar');
    el.btnCollapse.setAttribute('aria-expanded', String(!sidebarCollapsed));
    el.btnExpand.setAttribute('aria-expanded', String(!sidebarCollapsed));
    el.splitter.tabIndex = sidebarCollapsed ? -1 : 0;
    if (save) {
      try { localStorage.setItem(COLLAPSE_KEY, sidebarCollapsed ? '1' : '0'); } catch (e) { /* chỉ áp dụng tạm thời */ }
    }
  }

  function initCollapsed() {
    var v = false;
    try { v = localStorage.getItem(COLLAPSE_KEY) === '1'; } catch (e) { /* mặc định: đầy đủ */ }
    applyCollapsed(v, false);
  }

  el.btnCollapse.addEventListener('click', function () { applyCollapsed(true, true); el.btnExpand.focus(); });
  el.btnExpand.addEventListener('click', function () { applyCollapsed(false, true); el.btnCollapse.focus(); });

  // Các nút trên thanh biểu tượng dùng lại đúng chức năng của nút ở dạng đầy đủ
  var RAIL_ACTIONS = {
    'new': function () { el.btnNew.click(); },
    search: function () { applyCollapsed(false, true); el.searchInput.focus(); },
    settings: function () { el.btnSettings.click(); },
    log: function () { el.btnLog.click(); },
    backup: function () { el.btnExportAll.click(); },
    'import': function () { el.btnImport.click(); },
    about: function () { el.btnAbout.click(); }
  };
  Array.prototype.forEach.call(document.querySelectorAll('[data-rail]'), function (b) {
    b.addEventListener('click', function () {
      var f = RAIL_ACTIONS[b.getAttribute('data-rail')];
      if (f) f();
    });
  });

  /* ---------- Ẩn/hiện khung Mã HTML và Xem trước ---------- */
  var PANES_KEY = 'ghichu-html.panes';
  var panes = { code: true, preview: true };

  function applyPanes(save) {
    el.paneCode.hidden = !panes.code;
    el.panePreview.hidden = !panes.preview;
    el.split.classList.toggle('one', !(panes.code && panes.preview));
    Array.prototype.forEach.call(document.querySelectorAll('.pane-toggle'), function (b) {
      var k = b.getAttribute('data-pane');
      var other = k === 'code' ? 'preview' : 'code';
      var onlyThis = panes[k] && !panes[other]; // khung duy nhất còn lại: không cho ẩn
      b.setAttribute('aria-pressed', String(panes[k]));
      b.disabled = onlyThis;
      b.title = onlyThis ? 'Cần giữ lại ít nhất một khung' : (panes[k] ? 'Ẩn khung này' : 'Hiện khung này');
    });
    // Khung Mã HTML đang ẩn thì các nút chèn thẻ bị vô hiệu
    Array.prototype.forEach.call(el.toolbar.querySelectorAll('button[data-tag]'), function (b) { b.disabled = !panes.code; });
    if (save) {
      try { localStorage.setItem(PANES_KEY, JSON.stringify(panes)); } catch (e) { /* chỉ áp dụng tạm thời */ }
    }
  }

  function initPanes() {
    try {
      var p = JSON.parse(localStorage.getItem(PANES_KEY) || 'null');
      if (p && typeof p.code === 'boolean' && typeof p.preview === 'boolean' && (p.code || p.preview)) {
        panes.code = p.code;
        panes.preview = p.preview;
      }
    } catch (e) { /* dùng mặc định: hiện cả hai */ }
    applyPanes(false);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.pane-toggle'), function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-pane');
      var other = k === 'code' ? 'preview' : 'code';
      if (panes[k] && !panes[other]) return; // luôn giữ lại ít nhất một khung
      panes[k] = !panes[k];
      applyPanes(true);
    });
  });

  /* ---------- Màu nền của trang HTML (mỗi ghi chú một nền) ---------- */
  // 15 mẫu: 5 sáng, 5 tối, 5 tối vũ trụ. Nền áp dụng cho khung Xem trước và cho tệp .html xuất ra.
  // Mỗi mẫu có tone (light/dark) để chữ, liên kết, bảng, trích dẫn đổi màu theo cho dễ đọc.
  function glow(w, h, x, y, c) {
    return { i: 'radial-gradient(ellipse ' + w + '% ' + h + '% at ' + x + '% ' + y + '%,' + c + ',transparent 70%)', s: '100% 100%', r: 'no-repeat' };
  }
  function dots(tile, list) {
    return list.map(function (d) {
      return { i: 'radial-gradient(' + d[0] + ',' + d[1] + ',transparent)', s: tile, r: 'repeat' };
    });
  }
  var STARS = dots('320px 280px', [['1px 1px at 20px 30px', '#fff'], ['1.5px 1.5px at 90px 120px', '#cfe3ff'],
      ['1px 1px at 160px 70px', '#fff'], ['1px 1px at 230px 190px', '#ffe8c7'],
      ['1.5px 1.5px at 300px 40px', '#fff'], ['1px 1px at 60px 240px', '#d9ccff']])
    .concat(dots('420px 360px', [['1.5px 1.5px at 50px 80px', '#fff'], ['2px 2px at 200px 160px', '#bcd0ff'],
      ['1px 1px at 340px 60px', '#fff'], ['2px 2px at 140px 300px', '#ffd6f0']]));
  var MINI_STARS = dots('44px 30px', [['1px 1px at 8px 7px', '#fff'], ['1px 1px at 30px 14px', '#fff'],
      ['1px 1px at 18px 24px', '#cfe3ff'], ['1px 1px at 38px 4px', '#fff']]);

  var BG_GROUPS = [{ key: 'sang', title: 'Nền sáng' }, { key: 'toi', title: 'Nền tối' }, { key: 'vt', title: 'Nền tối vũ trụ' }];
  var BG_PRESETS = [
    { id: 'sang1', g: 'sang', name: 'Trắng', tone: 'light', color: '#ffffff' },
    { id: 'sang2', g: 'sang', name: 'Kem giấy', tone: 'light', color: '#fbf6e9' },
    { id: 'sang3', g: 'sang', name: 'Xanh bạc hà', tone: 'light', color: '#e9f7f0' },
    { id: 'sang4', g: 'sang', name: 'Xanh trời nhạt', tone: 'light', color: '#e8f1fc' },
    { id: 'sang5', g: 'sang', name: 'Hồng phấn', tone: 'light', color: '#fdecef' },
    { id: 'toi1', g: 'toi', name: 'Than chì', tone: 'dark', color: '#1b1d22' },
    { id: 'toi2', g: 'toi', name: 'Xanh đêm', tone: 'dark', color: '#0f172a' },
    { id: 'toi3', g: 'toi', name: 'Rừng đêm', tone: 'dark', color: '#0f1f1a' },
    { id: 'toi4', g: 'toi', name: 'Tím than', tone: 'dark', color: '#1a1530' },
    { id: 'toi5', g: 'toi', name: 'Nâu cà phê', tone: 'dark', color: '#231a14' },
    { id: 'vt1', g: 'vt', name: 'Tinh vân tím', tone: 'dark', color: '#04020d', glows: [
      glow(60, 45, 18, 12, 'rgba(124,58,237,.38)'), glow(55, 50, 85, 20, 'rgba(14,165,233,.24)'),
      glow(70, 55, 70, 95, 'rgba(236,72,153,.22)'), glow(50, 40, 5, 90, 'rgba(59,130,246,.22)')] },
    { id: 'vt2', g: 'vt', name: 'Thiên hà xanh', tone: 'dark', color: '#020a1c', glows: [
      glow(60, 45, 15, 10, 'rgba(37,99,235,.42)'), glow(55, 50, 88, 18, 'rgba(6,182,212,.28)'),
      glow(70, 55, 65, 98, 'rgba(14,116,144,.32)'), glow(50, 40, 4, 92, 'rgba(56,189,248,.2)')] },
    { id: 'vt3', g: 'vt', name: 'Cực quang', tone: 'dark', color: '#030d12', glows: [
      glow(80, 40, 30, 5, 'rgba(16,185,129,.4)'), glow(70, 45, 80, 15, 'rgba(45,212,191,.28)'),
      glow(60, 50, 50, 100, 'rgba(59,130,246,.24)'), glow(45, 35, 8, 60, 'rgba(167,139,250,.18)')] },
    { id: 'vt4', g: 'vt', name: 'Hoàng hôn sao', tone: 'dark', color: '#0b0414', glows: [
      glow(90, 45, 50, 105, 'rgba(249,115,22,.42)'), glow(65, 45, 15, 100, 'rgba(236,72,153,.34)'),
      glow(60, 40, 85, 90, 'rgba(168,85,247,.3)'), glow(50, 35, 70, 5, 'rgba(59,130,246,.16)')] },
    { id: 'vt5', g: 'vt', name: 'Hố đen', tone: 'dark', color: '#010103',
      top: [glow(12, 10, 50, 50, 'rgba(0,0,0,1)')], glows: [
      glow(40, 34, 50, 50, 'rgba(251,146,60,.34)'), glow(85, 75, 50, 50, 'rgba(99,102,241,.16)')] }
  ];

  function bgPreset(id) {
    if (!id) return null;
    for (var i = 0; i < BG_PRESETS.length; i++) if (BG_PRESETS[i].id === id) return BG_PRESETS[i];
    return null; // mã lạ/không tồn tại: coi như "theo giao diện"
  }

  // Ghép các lớp nền (sao + tinh vân + màu nền gốc) thành các thuộc tính CSS dạng danh sách
  function bgSpec(p, mini) {
    var layers = p.glows ? (p.top || []).concat(mini ? MINI_STARS : STARS, p.glows) : [];
    if (!layers.length) return { color: p.color, image: 'none', size: 'auto', repeat: 'repeat' };
    return {
      color: p.color,
      image: layers.map(function (l) { return l.i; }).join(','),
      size: layers.map(function (l) { return l.s; }).join(','),
      repeat: layers.map(function (l) { return l.r; }).join(',')
    };
  }

  function setBgStyle(node, spec) {
    node.style.backgroundColor = spec.color;
    node.style.backgroundImage = spec.image;
    node.style.backgroundSize = spec.size;
    node.style.backgroundRepeat = spec.repeat;
  }

  // CSS bổ sung cho tệp .html xuất ra (nền + màu chữ phù hợp với nền sáng/tối)
  function bgExportCss(p) {
    var s = bgSpec(p, false);
    var css = 'html{background-color:' + s.color + ';background-image:' + s.image + ';background-size:' + s.size +
      ';background-repeat:' + s.repeat + ';background-attachment:fixed;min-height:100%}';
    if (p.tone === 'dark') {
      css += 'body{color:#e8eaf2}a{color:#8ab4ff}.meta{color:#a3abc2}.toc{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.2)}' +
        '.toc a{color:#8ab4ff}th,td{border-color:rgba(255,255,255,.3)}th{background:rgba(255,255,255,.1)}' +
        'blockquote{background:rgba(255,255,255,.07);border-left-color:#5b8def}code{background:rgba(255,255,255,.12)}' +
        'pre{background:rgba(0,0,0,.5)}mark{background:#7a6410;color:#fff4c2}';
    } else {
      css += '.toc{background:rgba(0,0,0,.04)}th,td{border-color:rgba(0,0,0,.28)}th{background:rgba(0,0,0,.06)}' +
        'blockquote{background:rgba(0,0,0,.04)}code{background:rgba(0,0,0,.07)}';
    }
    return css;
  }

  function markBgSelected(id) {
    Array.prototype.forEach.call(el.bgPopover.querySelectorAll('[data-bg]'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-bg') === (id || '')));
    });
  }

  // Áp nền cho khung Xem trước (id rỗng/không hợp lệ: theo giao diện)
  function applyNoteBg(id) {
    var p = bgPreset(id), node = el.previewScroll;
    if (p) {
      setBgStyle(node, bgSpec(p, false));
      node.setAttribute('data-bg-tone', p.tone);
    } else {
      node.removeAttribute('data-bg-tone');
      node.style.backgroundColor = '';
      node.style.backgroundImage = '';
      node.style.backgroundSize = '';
      node.style.backgroundRepeat = '';
    }
    markBgSelected(p ? p.id : '');
  }

  function setNoteBg(id) {
    var n = getCurrent();
    if (!n) return;
    n.bg = bgPreset(id) ? id : '';
    applyNoteBg(n.bg);
    markChanged(); // lưu cùng cơ chế với tiêu đề/nội dung (tự động lưu hoặc nút Lưu)
  }

  function buildBgPopover() {
    var pop = el.bgPopover;
    pop.innerHTML = '';
    var def = document.createElement('button');
    def.type = 'button';
    def.className = 'bg-default';
    def.setAttribute('data-bg', '');
    def.textContent = '↺ Theo giao diện (mặc định)';
    pop.appendChild(def);
    BG_GROUPS.forEach(function (g) {
      var h = document.createElement('h4');
      h.textContent = g.title;
      pop.appendChild(h);
      var grid = document.createElement('div');
      grid.className = 'bg-grid';
      BG_PRESETS.filter(function (p) { return p.g === g.key; }).forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'bg-opt';
        b.setAttribute('data-bg', p.id);
        b.setAttribute('aria-label', 'Nền ' + p.name);
        var sw = document.createElement('span');
        sw.className = 'bg-swatch';
        setBgStyle(sw, bgSpec(p, true));
        var nm = document.createElement('span');
        nm.textContent = p.name;
        b.appendChild(sw);
        b.appendChild(nm);
        grid.appendChild(b);
      });
      pop.appendChild(grid);
    });
  }

  function closeBg() {
    el.bgPopover.hidden = true;
    el.btnBg.setAttribute('aria-expanded', 'false');
  }
  function openBg() {
    el.bgPopover.hidden = false;
    el.bgPopover.style.left = '0px';
    el.btnBg.setAttribute('aria-expanded', 'true');
    // Nếu bảng tràn khỏi mép phải màn hình thì dịch sang trái
    var r = el.bgPopover.getBoundingClientRect();
    var over = r.right - (window.innerWidth - 8);
    if (over > 0) el.bgPopover.style.left = -over + 'px';
  }

  buildBgPopover();
  el.btnBg.addEventListener('click', function () { if (el.bgPopover.hidden) openBg(); else closeBg(); });
  el.bgPopover.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-bg]');
    if (!b) return;
    setNoteBg(b.getAttribute('data-bg'));
    closeBg();
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.bgPopover.hidden && !ev.target.closest('.bg-wrap')) closeBg();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !el.bgPopover.hidden) { closeBg(); el.btnBg.focus(); }
  });

  /* ---------- Chọn / nhập chủ đề (combobox) ---------- */
  var topicTyped = false;   // true: đang lọc theo chữ người dùng gõ; false: hiện toàn bộ
  var topicActive = -1;
  function topicItems() { return Array.prototype.slice.call(el.topicMenu.querySelectorAll('.topic-item')); }
  function setTopicActive(i) {
    var items = topicItems();
    items.forEach(function (it, k) { it.classList.toggle('active', k === i); });
    topicActive = i;
    if (items[i]) items[i].scrollIntoView({ block: 'nearest' });
  }
  function renderTopicMenu(filtered) {
    var q = el.topicInput.value.trim();
    var ql = q.toLowerCase();
    var counts = {};
    notes.forEach(function (n) { var t = n.topic && n.topic.trim(); if (t) counts[t] = (counts[t] || 0) + 1; });
    var list = allTopics().filter(function (t) { return !filtered || !ql || t.toLowerCase().indexOf(ql) !== -1; });
    var menu = el.topicMenu;
    menu.innerHTML = '';
    function add(cls, text, value, extra) {
      var d = document.createElement('div');
      d.className = 'topic-item ' + cls;
      d.setAttribute('role', 'option');
      d.setAttribute('data-topic', value);
      d.textContent = text;
      if (extra) { var s = document.createElement('span'); s.className = 'topic-count'; s.textContent = extra; d.appendChild(s); }
      if (value === q && cls === 'topic-existing') d.classList.add('current');
      menu.appendChild(d);
    }
    var exact = allTopics().some(function (t) { return t.toLowerCase() === ql; });
    if (q && !exact) add('topic-new', '＋ Tạo chủ đề mới “' + q + '”', q);
    list.forEach(function (t) { add('topic-existing', t, t, String(counts[t])); });
    if (!list.length && !(q && !exact)) {
      var e = document.createElement('div'); e.className = 'topic-empty'; e.textContent = 'Chưa có chủ đề nào. Hãy gõ tên chủ đề rồi bấm Enter.'; menu.appendChild(e);
    }
    if (q) add('topic-clear', '✕ Bỏ chủ đề (không phân loại)', '');
    topicActive = -1;
  }
  function openTopicMenu(filtered) {
    topicTyped = !!filtered;
    renderTopicMenu(topicTyped);
    el.topicMenu.hidden = false;
    el.topicInput.setAttribute('aria-expanded', 'true');
  }
  function closeTopicMenu() {
    el.topicMenu.hidden = true;
    el.topicInput.setAttribute('aria-expanded', 'false');
    topicActive = -1;
  }
  function pickTopic(value) {
    el.topicInput.value = value;
    closeTopicMenu();
    markChanged();
  }
  el.btnTopicMenu.addEventListener('click', function () {
    if (el.topicMenu.hidden) openTopicMenu(false); else closeTopicMenu();
  });
  el.topicInput.addEventListener('focus', function () { if (el.topicMenu.hidden) openTopicMenu(false); });
  el.topicInput.addEventListener('input', function () { openTopicMenu(true); });
  el.topicInput.addEventListener('keydown', function (ev) {
    var items = topicItems();
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (el.topicMenu.hidden) openTopicMenu(topicTyped);
      items = topicItems();
      if (!items.length) return;
      var d = ev.key === 'ArrowDown' ? 1 : -1;
      setTopicActive(topicActive < 0 ? (d > 0 ? 0 : items.length - 1) : (topicActive + d + items.length) % items.length);
    } else if (ev.key === 'Enter') {
      if (!el.topicMenu.hidden) {
        ev.preventDefault();
        if (items[topicActive]) pickTopic(items[topicActive].getAttribute('data-topic'));
        else pickTopic(el.topicInput.value.trim());
      }
    } else if (ev.key === 'Tab') { closeTopicMenu(); }
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !el.topicMenu.hidden) { ev.preventDefault(); closeTopicMenu(); }
  });
  el.topicMenu.addEventListener('click', function (ev) {
    var it = ev.target.closest('.topic-item');
    if (it) pickTopic(it.getAttribute('data-topic'));
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.topicMenu.hidden && !ev.target.closest('#topicWrap')) closeTopicMenu();
  });

  /* ---------- Cấu hình: tự động lưu ---------- */
  var SETTINGS_KEY = 'ghichu-html.settings';

  function loadSettings() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch (e) { s = {}; }
    if (typeof s.autoSave === 'boolean') settings.autoSave = s.autoSave;

    // Phông/cỡ chữ mặc định: ưu tiên giá trị đặt trong Cấu hình; chưa có thì lấy lựa chọn đã lưu của
    // phiên bản trước (để không mất thiết lập cũ); cuối cùng mới dùng mặc định gốc (Sans, 12pt).
    var legacyFont = null, legacySize = null;
    try { legacyFont = localStorage.getItem(FONT_KEY); legacySize = localStorage.getItem(SIZE_KEY); } catch (e) { /* bỏ qua */ }
    var f = typeof s.defaultFont === 'string' ? s.defaultFont : legacyFont;
    settings.defaultFont = Object.prototype.hasOwnProperty.call(FONTS, f) ? f : 'sans';
    var n = parseInt(s.defaultSize != null ? s.defaultSize : legacySize, 10);
    settings.defaultSize = isNaN(n) ? SIZE_DEFAULT : Math.min(SIZE_MAX, Math.max(SIZE_MIN, n));
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* bỏ qua */ }
  }

  // Nút Lưu chỉ hiện khi tắt tự động lưu; nổi bật khi còn thay đổi chưa lưu
  function updateSaveButton() {
    el.btnSave.hidden = settings.autoSave;
    el.btnSave.className = 'btn' + (dirty ? ' btn-primary' : '');
    el.btnSave.textContent = dirty ? '💾 Lưu *' : '💾 Lưu';
  }

  function saveNow() {
    if (!getCurrent()) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    saveCurrent();
  }

  // Gọi mỗi khi người dùng sửa tiêu đề, chủ đề hoặc nội dung
  function markChanged() {
    if (settings.autoSave) { scheduleSave(); return; }
    dirty = true;
    updateSaveButton();
    setStatus('● Có thay đổi chưa lưu – bấm Lưu hoặc Ctrl+S');
  }

  // Trước thao tác làm mất/đổi dữ liệu đang soạn. Trả về false nếu người dùng chọn dừng lại.
  function ensureSaved(msg) {
    if (settings.autoSave) { flushSave(); return true; }
    if (!dirty || !getCurrent()) return true;
    if (!confirm(msg + '\nOK = Lưu rồi tiếp tục.\nHủy = dừng lại, không làm gì.')) return false;
    saveCurrent();
    return !dirty; // lưu lỗi thì dirty vẫn true -> dừng
  }

  // Gộp danh sách ghi chú vào dữ liệu hiện tại: bản mới hơn thắng, không xóa ghi chú nào
  function mergeNotes(list) {
    var added = 0, updated = 0, skipped = 0;
    list.forEach(function (o) {
      if (!validNote(o)) { skipped++; return; }
      var incoming = normalize(o);
      var idx = notes.findIndex(function (n) { return n.id === incoming.id; });
      if (idx === -1) { notes.push(incoming); added++; }
      else if (incoming.updated > notes[idx].updated) { notes[idx] = incoming; updated++; }
      else skipped++; // bản trong máy mới hơn hoặc bằng: giữ nguyên
    });
    return { added: added, updated: updated, skipped: skipped };
  }

  function initSettings() {
    loadSettings();
    renderDefaultsUi();
    el.autoSaveToggle.checked = settings.autoSave;
    updateSaveButton();
    renderFileUi();
  }

  el.autoSaveToggle.addEventListener('change', function () {
    if (el.autoSaveToggle.checked) {
      setStatus('Đã bật tự động lưu.');
      settings.autoSave = true;
      if (dirty && getCurrent()) saveCurrent(); // đang có thay đổi chưa lưu -> lưu ngay
      dirty = false;
    } else {
      flushSave(); // lưu nốt thay đổi đang chờ (nếu có) trước khi tắt
      settings.autoSave = false;
      setStatus('Đã tắt tự động lưu – hãy bấm Lưu hoặc Ctrl+S.');
    }
    saveSettings();
    updateSaveButton();
    logEvent('cauhinh', 'Tự động lưu: ' + (settings.autoSave ? 'bật' : 'tắt'));
  });
  el.btnSave.addEventListener('click', saveNow);

  /* ---------- Cấu hình: phông chữ và cỡ chữ mặc định ---------- */
  // Danh sách phông lấy từ ô chọn trên thanh công cụ để hai nơi luôn giống nhau
  Array.prototype.forEach.call(el.fontSelect.options, function (o) {
    el.defFontSelect.add(new Option(o.textContent, o.value));
  });

  function renderDefaultsUi() {
    el.defFontSelect.value = settings.defaultFont;
    el.defSizeRange.value = settings.defaultSize;
    el.defSizeLabel.textContent = settings.defaultSize + 'pt';
    el.defFontSample.style.fontFamily = FONTS[settings.defaultFont];
    el.defFontSample.style.fontSize = settings.defaultSize + 'pt';
  }

  el.defFontSelect.addEventListener('change', function () {
    var v = el.defFontSelect.value;
    settings.defaultFont = Object.prototype.hasOwnProperty.call(FONTS, v) ? v : 'sans';
    saveSettings();
    applyFont(settings.defaultFont); // áp dụng ngay cho vùng soạn thảo
    renderDefaultsUi();
  });
  el.defSizeRange.addEventListener('input', function () {
    settings.defaultSize = applySize(el.defSizeRange.value); // applySize ép về 12–28pt
    saveSettings();
    renderDefaultsUi();
  });

  /* ---------- Cấu hình: file lưu trữ mặc định (File System Access API) ---------- */
  var FILE_SUPPORTED = typeof window.showOpenFilePicker === 'function' &&
                       typeof window.showSaveFilePicker === 'function';
  var FILE_TYPES = [{ description: 'Ghi chú (JSON)', accept: { 'application/json': ['.json'] } }];
  var DB_NAME = 'ghichu-html', DB_STORE = 'kv', DB_KEY = 'fileHandle';
  var fileWrite = Promise.resolve(false); // hàng đợi ghi file (ghi lần lượt, không chồng nhau)

  // IndexedDB nhỏ gọn để nhớ file đã chọn giữa các lần mở trang
  function idbRun(mode, fn) {
    return new Promise(function (resolve, reject) {
      var open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = function () { open.result.createObjectStore(DB_STORE); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () {
        var db = open.result;
        var tx = db.transaction(DB_STORE, mode);
        var req = fn(tx.objectStore(DB_STORE));
        tx.oncomplete = function () { db.close(); resolve(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      };
    });
  }

  function buildPayload() {
    return { app: 'ghichu-html', version: 1, exported: new Date().toISOString(), notes: notes };
  }

  function setFileState(state, msg) {
    fileState = state;
    fileMsg = msg || '';
    if (state === 'error') {
      logEvent('loi', 'File "' + (fileHandle ? fileHandle.name : '') + '": ' + String(msg || '').replace(/\s*\n\s*/g, ' '));
    }
    renderFileUi();
  }

  function renderFileUi() {
    var has = !!fileHandle;
    var name = has ? fileHandle.name : '';
    var time = lastFileSave ? new Date(lastFileSave).toLocaleTimeString('vi-VN') : '';
    var cls = 'file-indicator', label, info;

    if (!FILE_SUPPORTED) {
      label = '📄 Trình duyệt chưa hỗ trợ ghi file';
      info = 'Chưa chọn file lưu trữ.';
    } else if (!has) {
      label = '📄 Chưa chọn file lưu trữ';
      info = 'Chưa chọn file lưu trữ.';
    } else if (fileState === 'permission') {
      cls += ' warn';
      label = '⚠ ' + name + ' – bấm để cấp quyền';
      info = 'File: ' + name + '\nTrạng thái: cần cấp lại quyền ghi.';
    } else if (fileState === 'error') {
      cls += ' error';
      label = '⚠ ' + name + ' – có lỗi';
      info = 'File: ' + name + '\nTrạng thái: lỗi.';
    } else {
      label = '📄 ' + name + (time ? ' · đã ghi ' + time : '');
      info = 'File: ' + name + '\nTrạng thái: đã kết nối' + (time ? ', ghi lần cuối lúc ' + time : '') + '.';
    }
    if (fileMsg) info += '\n' + fileMsg;

    el.fileIndicator.className = cls;
    el.fileIndicator.textContent = label;
    el.fileIndicator.title = label;
    el.fileInfo.textContent = info;
    el.btnFileCreate.disabled = !FILE_SUPPORTED;
    el.btnFileOpen.disabled = !FILE_SUPPORTED;
    el.btnFileSaveNow.disabled = !has || fileBlocked;
    el.btnFileUnlink.disabled = !has;
    el.btnFileReconnect.hidden = !(has && (fileState === 'permission' || fileState === 'error'));
    el.fileSupportNote.hidden = FILE_SUPPORTED;
  }

  function scheduleFileWrite() {
    if (!fileHandle || fileBlocked) return;
    clearTimeout(fileTimer);
    fileTimer = setTimeout(function () { fileTimer = null; writeFileNow(); }, 400);
  }

  // Ghi toàn bộ ghi chú ra file đã chọn. Trả về Promise<boolean>.
  function writeFileNow() {
    if (!fileHandle || fileBlocked) return Promise.resolve(false);
    clearTimeout(fileTimer);
    fileTimer = null;
    var h = fileHandle;
    fileWrite = fileWrite.then(function () { return doWrite(h); });
    return fileWrite;
  }

  async function doWrite(h) {
    if (h !== fileHandle) return false; // đã đổi/ngắt file trong lúc chờ
    try {
      if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        setFileState('permission', 'Cần cấp lại quyền ghi file.');
        return false;
      }
      var w = await h.createWritable(); // ghi vào bản tạm, chỉ thay file gốc khi close() thành công
      await w.write(JSON.stringify(buildPayload(), null, 2));
      await w.close();
      lastFileSave = Date.now();
      setFileState('ok', '');
      return true;
    } catch (e) {
      setFileState('error', 'Không ghi được file: ' + e.message);
      return false;
    }
  }

  // Đọc file rồi gộp vào ghi chú. Ném lỗi nếu file có nội dung nhưng không đúng định dạng
  // (khi đó tuyệt đối không ghi đè file).
  async function mergeFromHandle(h) {
    var file = await h.getFile();
    var text = (await file.text()).replace(/^﻿/, '');
    if (!text.trim()) return { added: 0, updated: 0, skipped: 0, empty: true };
    var data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error('File không phải JSON hợp lệ (' + e.message + ').'); }
    var list = Array.isArray(data) ? data : (data && Array.isArray(data.notes) ? data.notes : null);
    if (!list) throw new Error('File không chứa danh sách ghi chú.');
    var r = mergeNotes(list);
    r.empty = false;
    return r;
  }

  function afterMerge() {
    refreshTopics();
    renderList();
    if (currentId && getCurrent()) openNote(currentId);
  }

  async function linkHandle(h) {
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') {
      throw new Error('Chưa được cấp quyền ghi vào file này.');
    }
    var r = await mergeFromHandle(h); // lỗi định dạng -> dừng tại đây, chưa đổi gì
    fileHandle = h;
    fileBlocked = false;
    try {
      await idbRun('readwrite', function (s) { return s.put(h, DB_KEY); });
    } catch (e) {
      alert('Không lưu được liên kết file trong trình duyệt (' + (e && e.message) + ').\n' +
            'Ứng dụng vẫn ghi vào file trong lần mở này, nhưng sau khi tải lại trang bạn phải chọn lại file.');
    }
    afterMerge();
    persist();
    await writeFileNow();
    return r;
  }

  async function chooseFile(mode) { // mode: 'create' | 'open'
    var h;
    try {
      if (mode === 'open') {
        var picked = await window.showOpenFilePicker({ types: FILE_TYPES, multiple: false });
        h = picked[0];
      } else {
        h = await window.showSaveFilePicker({ suggestedName: 'ghichu-du-lieu.json', types: FILE_TYPES });
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // người dùng bấm Hủy
      alert('Không mở được hộp thoại chọn file: ' + (e && e.message));
      return;
    }
    if (!ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) return;
    try {
      var r = await linkHandle(h);
      logEvent('file', 'Kết nối file lưu trữ "' + h.name + '" (' + (mode === 'open' ? 'chọn file có sẵn' : 'tạo file mới') + ')');
      alert('Đã kết nối file "' + h.name + '".\n' + (r.empty
        ? 'File đang trống – đã ghi toàn bộ ghi chú vào file.'
        : 'Đã gộp dữ liệu từ file: thêm ' + r.added + ', cập nhật ' + r.updated + ', giữ nguyên ' + r.skipped +
          '.\nFile đã được cập nhật theo dữ liệu hiện tại.'));
    } catch (e) {
      alert('Không thể dùng file này: ' + (e && e.message));
    }
  }

  // Sau khi mở lại trình duyệt, quyền ghi file bị thu hồi: cần người dùng bấm để cấp lại
  async function reconnectFile() {
    if (!fileHandle) return;
    try {
      if ((await fileHandle.requestPermission({ mode: 'readwrite' })) !== 'granted') {
        setFileState('permission', 'Chưa được cấp quyền ghi file.');
        return;
      }
      await mergeFromHandle(fileHandle);
      fileBlocked = false;
      afterMerge();
      persist();
      await writeFileNow();
    } catch (e) {
      fileBlocked = true;
      setFileState('error', e.message + '\nỨng dụng sẽ KHÔNG ghi đè file này. Hãy chọn file khác hoặc ngắt kết nối.');
    }
  }

  async function unlinkFile() {
    if (!fileHandle) return;
    if (!confirm('Ngắt kết nối file "' + fileHandle.name + '"?\nFile trên máy được giữ nguyên; ghi chú vẫn lưu trong trình duyệt.')) return;
    clearTimeout(fileTimer);
    fileTimer = null;
    logEvent('file', 'Ngắt kết nối file lưu trữ "' + fileHandle.name + '"');
    fileHandle = null;
    fileBlocked = false;
    lastFileSave = 0;
    try { await idbRun('readwrite', function (s) { return s.delete(DB_KEY); }); } catch (e) { /* bỏ qua */ }
    setFileState('none', '');
  }

  // Khởi động: nhớ lại file đã chọn; nếu còn quyền thì gộp dữ liệu từ file rồi ghi lại
  async function initFile() {
    renderFileUi();
    if (!FILE_SUPPORTED) return;
    try { fileHandle = (await idbRun('readonly', function (s) { return s.get(DB_KEY); })) || null; }
    catch (e) { fileHandle = null; }
    if (!fileHandle) { renderFileUi(); return; }
    try {
      if ((await fileHandle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        setFileState('permission', 'Cần cấp quyền để tiếp tục ghi vào file.');
        return;
      }
      await mergeFromHandle(fileHandle);
      afterMerge();
      persist();
      await writeFileNow();
    } catch (e) {
      fileBlocked = true;
      setFileState('error', e.message + '\nỨng dụng sẽ KHÔNG ghi đè file này. Hãy chọn file khác hoặc ngắt kết nối.');
    }
  }

  function openSettings() {
    el.autoSaveToggle.checked = settings.autoSave;
    renderDefaultsUi();
    renderFileUi();
    openWin(el.settingsDialog);
  }

  el.btnSettings.addEventListener('click', openSettings);
  el.btnCloseSettings.addEventListener('click', function () { el.settingsDialog.close(); });
  el.fileIndicator.addEventListener('click', function () {
    if (fileHandle && fileState === 'permission') reconnectFile(); else openSettings();
  });
  el.btnFileCreate.addEventListener('click', function () { chooseFile('create'); });
  el.btnFileOpen.addEventListener('click', function () { chooseFile('open'); });
  el.btnFileReconnect.addEventListener('click', reconnectFile);
  el.btnFileUnlink.addEventListener('click', unlinkFile);
  el.btnFileSaveNow.addEventListener('click', async function () {
    if (dirty && getCurrent()) saveCurrent(); // tắt tự động lưu: lưu thay đổi đang soạn trước
    await writeFileNow();
  });

  /* ---------- Gắn sự kiện ---------- */
  el.btnNew.addEventListener('click', newNote);
  el.btnEmptyNew.addEventListener('click', newNote);
  el.btnDelete.addEventListener('click', deleteCurrent);
  el.btnExportHtml.addEventListener('click', exportHtml);
  el.btnExportPdf.addEventListener('click', exportPdf);
  el.btnExportAll.addEventListener('click', exportAll);
  el.btnImport.addEventListener('click', function () { el.importFile.click(); });
  el.importFile.addEventListener('change', function () {
    if (el.importFile.files && el.importFile.files[0]) importFile(el.importFile.files[0]);
    el.importFile.value = '';
  });

  el.searchInput.addEventListener('input', renderList);
  el.topicFilter.addEventListener('change', renderList);

  el.titleInput.addEventListener('input', markChanged);
  el.topicInput.addEventListener('input', markChanged);
  el.content.addEventListener('input', function () { renderPreview(); markChanged(); });

  el.toolbar.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-tag]');
    if (btn) handleTool(btn.getAttribute('data-tag'));
  });

  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      if (getCurrent()) { clearTimeout(saveTimer); saveTimer = null; saveCurrent(); }
    }
  });

  window.addEventListener('beforeunload', function (ev) {
    flushSave();
    // Tắt tự động lưu mà còn thay đổi chưa lưu: để trình duyệt cảnh báo
    if (!settings.autoSave && dirty) { ev.preventDefault(); ev.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) flushSave(); });

  /* ---------- Khởi động ---------- */
  initTheme();
  loadSettings(); // nạp cấu hình (gồm phông/cỡ chữ mặc định) trước khi áp dụng giao diện chữ
  initView();
  initSidebar();
  initCollapsed();
  initPanes();
  loadLogs();
  initSettings();
  load();
  refreshTopics();
  renderList();
  if (notes.length) {
    var first = notes.slice().sort(function (a, b) { return b.updated - a.updated; })[0];
    openNote(first.id);
  } else {
    showEditor(false);
  }
  initFile(); // nhớ lại file lưu trữ mặc định (nếu có) – chạy nền, không chặn giao diện
})();
