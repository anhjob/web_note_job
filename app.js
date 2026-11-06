/* =========================================================
 * Sổ ghi chú HTML – xử lý logic
 * Dữ liệu: lưu trong localStorage của trình duyệt (khóa KEY).
 * Mỗi ghi chú: { id, title, topic, content, created, updated }
 * content là mã HTML do người dùng nhập, luôn được "làm sạch"
 * (sanitize) trước khi hiển thị hoặc xuất ra tệp.
 * ========================================================= */
(function () {
  'use strict';

  var KEY = 'ghichu-html.v1';
  var NO_TOPIC = 'Chưa phân loại';
  var SAVE_DELAY = 500; // ms

  var notes = [];
  var currentId = null;
  var saveTimer = null;
  var collapsed = new Set(); // các chủ đề đang thu gọn trong danh sách

  // Cấu hình + trạng thái lưu
  var settings = { autoSave: true }; // bật/tắt tự động lưu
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
   'topicInput', 'topicList', 'toolbar', 'content', 'preview', 'toc', 'tocWrap',
   'status', 'btnDelete', 'btnExportHtml', 'themeSelect', 'fontSelect', 'sizeRange', 'sizeLabel',
   'btnSave', 'btnSettings', 'settingsDialog', 'btnCloseSettings', 'autoSaveToggle', 'fileInfo',
   'btnFileCreate', 'btnFileOpen', 'btnFileSaveNow', 'btnFileReconnect', 'btnFileUnlink',
   'fileSupportNote', 'fileIndicator'].forEach(function (id) { el[id] = $(id); });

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

    el.topicList.innerHTML = '';
    topics.forEach(function (t) { var o = document.createElement('option'); o.value = t; el.topicList.appendChild(o); });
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
    if (!getCurrent()) return;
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
  function exportHtml() {
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    var n = getCurrent();
    if (!n) return;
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
    var doc = '<!DOCTYPE html>\n<html lang="vi">\n<head>\n<meta charset="UTF-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + esc(titleOf(n)) + '</title>\n<style>' + css + '</style>\n</head>\n<body>\n' +
      '<h1 style="margin-bottom:0">' + esc(titleOf(n)) + '</h1>\n' +
      '<p class="meta">Chủ đề: ' + esc(topicOf(n)) + ' · Cập nhật: ' + esc(fmtDate(n.updated)) + '</p>\n' +
      toc + '\n<main>\n' + box.innerHTML + '\n</main>\n</body>\n</html>\n';
    download(slugify(titleOf(n)) + '.html', doc, 'text/html;charset=utf-8');
  }

  function exportAll() {
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    if (!notes.length) { alert('Chưa có ghi chú để sao lưu.'); return; }
    var payload = { app: 'ghichu-html', version: 1, exported: new Date().toISOString(), notes: notes };
    var stamp = new Date().toISOString().slice(0, 10);
    download('ghichu-sao-luu-' + stamp + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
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
  var THEMES = ['sang', 'dem', 'than', 'rung', 'tim', 'ruou', 'bien', 'hophach', 'anhdao', 'vutru', 'vutruxanh'];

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

  function initView() {
    var f = 'sans', s = SIZE_DEFAULT;
    try {
      f = localStorage.getItem(FONT_KEY) || f;
      s = localStorage.getItem(SIZE_KEY) || s;
    } catch (e) { /* dùng mặc định */ }
    applyFont(f);
    applySize(s);
  }

  el.fontSelect.addEventListener('change', function () {
    applyFont(el.fontSelect.value);
    try { localStorage.setItem(FONT_KEY, el.fontSelect.value); } catch (e) { /* chỉ áp dụng tạm thời */ }
  });
  el.sizeRange.addEventListener('input', function () {
    var n = applySize(el.sizeRange.value);
    try { localStorage.setItem(SIZE_KEY, String(n)); } catch (e) { /* chỉ áp dụng tạm thời */ }
  });

  /* ---------- Cấu hình: tự động lưu ---------- */
  var SETTINGS_KEY = 'ghichu-html.settings';

  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (s && typeof s.autoSave === 'boolean') settings.autoSave = s.autoSave;
    } catch (e) { /* dùng mặc định: bật tự động lưu */ }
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
  });
  el.btnSave.addEventListener('click', saveNow);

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
    renderFileUi();
    el.settingsDialog.showModal();
  }

  el.btnSettings.addEventListener('click', openSettings);
  el.btnCloseSettings.addEventListener('click', function () { el.settingsDialog.close(); });
  el.settingsDialog.addEventListener('click', function (ev) {
    if (ev.target === el.settingsDialog) el.settingsDialog.close(); // bấm ra ngoài hộp thoại
  });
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
  initView();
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
