/* =========================================================
 * web_note_job – xử lý logic
 * Dữ liệu: lưu trong localStorage của trình duyệt (khóa KEY).
 * Mỗi ghi chú: { id, title, topic, content, bg, bs, trashed, created, updated }
 * trashed > 0: ghi chú nằm trong thùng rác (giá trị = thời điểm xóa); 0: ghi chú bình thường
 * content là mã HTML (do người dùng nhập), luôn được "làm sạch"
 * (sanitize) trước khi hiển thị hoặc xuất ra tệp.
 * ========================================================= */
(function () {
  'use strict';

  /* Phát hiện các tệp (index.html, style.css, bootstrap-css.js, app.js) không cùng phiên bản. */
  var APP_BUILD = '2026-12-13.sched4';
  (function checkBuild() {
    try {
      var m = document.querySelector('meta[name="app-build"]');
      var c = getComputedStyle(document.documentElement).getPropertyValue('--build').replace(/["'\s]/g, '');
      var bad = [];
      if (!m || m.content !== APP_BUILD) bad.push('index.html');
      if (c !== APP_BUILD) bad.push('style.css');
      if (!window.BS_CSS) bad.push('bootstrap-css.js (chưa tải được)');
      else if (window.BS_BUILD !== APP_BUILD) bad.push('bootstrap-css.js');
      if (bad.length) {
        var d = document.createElement('div');
        d.setAttribute('role', 'alert');
        d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#b91c1c;color:#fff;padding:8px 12px;font:14px sans-serif;text-align:center';
        d.textContent = 'Tệp ' + bad.join(', ') + ' chưa cùng phiên bản với app.js (' + APP_BUILD + '). Hãy chép đè cả 4 tệp index.html, style.css, bootstrap-css.js, app.js rồi tải lại (Ctrl+F5).';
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
  var settings = { autoSave: true, defaultFont: 'sans', defaultSize: 12, dueDays: 3 }; // tự động lưu + phông/cỡ chữ mặc định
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
   'btnExportAll', 'btnImport', 'importFile', 'importDialog', 'btnCloseImport', 'importSummary', 'impModeReplace', 'impModeMerge', 'impReplaceHint', 'impAutoBackup', 'impMsg', 'impDo', 'impCancel', 'emptyState', 'editor', 'titleInput',
   'topicInput', 'topicMenu', 'btnTopicMenu', 'topicWrap', 'toolbar', 'content', 'preview', 'toc', 'tocWrap',
   'status', 'btnSelectMode', 'btnTrash', 'selDialog', 'btnCloseSel', 'selSearch', 'selTopic', 'selAll', 'selNone', 'selDelete', 'selCount', 'selList', 'trashDialog', 'btnCloseTrash',
   'trashSelectAll', 'trashClearSel', 'trashRestore', 'trashPurge', 'trashEmpty', 'trashCount', 'trashList', 'btnExportHtml', 'btnExportPdf', 'themeSelect', 'fontSelect', 'sizeRange', 'sizeLabel',
   'btnSave', 'btnSettings', 'settingsDialog', 'btnCloseSettings', 'autoSaveToggle', 'fileInfo',
   'btnFileCreate', 'btnFileOpen', 'btnFileSaveNow', 'btnFileReconnect', 'btnFileUnlink',
   'fileSupportNote', 'fileIndicator', 'btnLog', 'logDialog', 'btnCloseLog', 'logList',
   'logSelectAll', 'logClearSel', 'logDelete', 'logCount', 'splitter',
   'defFontSelect', 'defSizeRange', 'defSizeLabel', 'defFontSample', 'btnViewReset',
   'btnCollapse', 'btnExpand', 'split', 'paneCode', 'panePreview',
   'btnAbout', 'aboutDialog', 'btnCloseAbout', 'btnBg', 'bgPopover', 'previewScroll', 'btnBs', 'bsPopover', 'btnTools', 'toolsMenu', 'btnToTop', 'tocFab', 'tocPopover', 'tocPopList', 'btnDate', 'btnFloat', 'calPopover', 'calPrev', 'calNext', 'calTitle', 'calGrid', 'calHint', 'calToday',
   'tabNotes', 'tabSchedule', 'tabTopics', 'topicsPane', 'topicMgrInput', 'topicMgrAdd', 'topicMgrMsg', 'topicMgrBody', 'topicMgrEmpty', 'topicMgrCount', 'topicMgrShowAll', 'topicMgrHideAll', 'tabSchedBadge', 'dueDaysInput', 'schedulePane', 'schedBody', 'schedCount', 'schedEmpty'].forEach(function (id) { el[id] = $(id); });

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

  // Ghi chú cũ thiếu ngày tạo: lấy từ mã ghi chú (mã sinh bằng uid() = thời điểm tạo theo giờ máy, hệ cơ số 36), không có thì dùng ngày sửa cuối, cuối cùng mới là hiện tại
  function createdFromId(id, updated, now) {
    var m = /^([0-9a-z]{8})[0-9a-z]{6}$/.exec(String(id || ''));
    if (m) { var t = parseInt(m[1], 36); if (t > 946684800000 && t <= now + 86400000) return t; }
    return typeof updated === 'number' && updated > 0 ? updated : now;
  }

  function normalize(o) {
    var now = Date.now();
    var r = {
      id: o.id,
      title: o.title,
      topic: typeof o.topic === 'string' ? o.topic : '',
      content: o.content,
      bg: typeof o.bg === 'string' ? o.bg : '', // mã mẫu nền của trang HTML ('' = theo giao diện)
      trashed: typeof o.trashed === 'number' && o.trashed > 0 ? o.trashed : 0, // thời điểm chuyển vào thùng rác (0 = chưa xóa)
      bs: o.bs === true, // true: dùng Bootstrap cho ghi chú này (xem trước + tệp xuất)
      created: typeof o.created === 'number' && o.created > 0 ? o.created : createdFromId(o.id, o.updated, now),
      updated: typeof o.updated === 'number' ? o.updated : now
    };
    // ord (số, tùy chọn): thứ tự do người dùng sắp xếp tay trong nhóm chủ đề; thiếu = chưa sắp xếp tay
    if (typeof o.ord === 'number' && isFinite(o.ord)) r.ord = o.ord;
    return r;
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

  var restoring = false;   // đang phục hồi từ bản sao lưu: không cho ghi dữ liệu cũ đè lên dữ liệu vừa phục hồi

  function persist() {
    if (restoring) return true;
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

  // HTML tương ứng với nội dung đang gõ
  function editorHtml() {
    return el.content.value;
  }

  var syncAnnotate = null;  // gán ở module đồng bộ vị trí Mã HTML ↔ Xem trước

  function renderPreview() {
    var note = getCurrent();
    el.preview.innerHTML = note ? sanitize(editorHtml()) : '';
    el.preview.classList.toggle('bs-scope', !!(note && note.bs && window.BS_CSS)); // CSS Bootstrap chỉ áp dụng trong .bs-scope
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
    if (syncAnnotate) syncAnnotate();
  }

  // Nút nổi "📑 Mục lục" (góc phải dưới tab Xem trước): bấm để hiện danh sách mục lục của ghi chú,
  // chọn một mục để cuộn tới đúng tiêu đề đó.
  function closeTocPop() {
    el.tocPopover.hidden = true;
    el.btnToTop.setAttribute('aria-expanded', 'false');
  }
  function openTocPop() {
    el.tocPopList.innerHTML = '';
    var heads = el.preview.querySelectorAll('h1[id],h2[id],h3[id],h4[id]');
    if (!heads.length) {
      var li0 = document.createElement('li');
      li0.className = 'toc-empty';
      li0.textContent = 'Ghi chú chưa có tiêu đề (H1–H4) nên chưa có mục lục.';
      el.tocPopList.appendChild(li0);
    }
    heads.forEach(function (hd) {
      var li = document.createElement('li');
      li.className = 'lv' + hd.tagName.charAt(1);
      var a = document.createElement('a');
      a.href = '#' + hd.id;
      a.textContent = hd.textContent.trim() || '(trống)';
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        closeTocPop();
        hd.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      li.appendChild(a);
      el.tocPopList.appendChild(li);
    });
    el.tocPopover.hidden = false;
    el.btnToTop.setAttribute('aria-expanded', 'true');
    placeTocPop();
    var first = el.tocPopList.querySelector('a');
    if (first) first.focus({ preventScroll: true });
  }
  var tocDragged = false;   // vừa kéo thả: bỏ qua cú bấm kết thúc thao tác kéo
  el.btnToTop.addEventListener('click', function () {
    if (tocDragged) { tocDragged = false; return; }
    if (el.tocPopover.hidden) openTocPop(); else closeTocPop();
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.tocPopover.hidden && !ev.target.closest('.to-top-wrap')) closeTocPop();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !el.tocPopover.hidden) { closeTocPop(); el.btnToTop.focus(); }
  });

  /* ===== Nút nổi Mục lục: luôn nằm trên màn hình, kéo thả được (chuột, cảm ứng, bút) ===== */
  var TOCFAB_KEY = 'ghichu-html.tocFab';
  var tocPos = null;          // { right, top } tính bằng px so với mép phải/trên cửa sổ
  var fabOverlapHook = null;  // gán ở module nút nổi Aa: làm mờ nút Mục lục khi bị nút Aa/bảng định dạng đè lên

  // Mặc định: sát mép phải, gần đáy màn hình (không che bảng định dạng)
  function tocDefaultPos() { return { right: 10, top: Math.max(4, window.innerHeight - 120) }; }

  function clampTocPos(p) {
    var w = el.btnToTop.offsetWidth || 100, h = el.btnToTop.offsetHeight || 40;
    return {
      right: Math.min(Math.max(4, p.right), Math.max(4, window.innerWidth - w - 4)),
      top: Math.min(Math.max(4, p.top), Math.max(4, window.innerHeight - h - 4))
    };
  }
  function applyTocPos() {
    tocPos = clampTocPos(tocPos || tocDefaultPos());
    el.tocFab.style.right = tocPos.right + 'px';
    el.tocFab.style.top = tocPos.top + 'px';
    if (fabOverlapHook) fabOverlapHook();
  }
  // Hộp mục lục mở về phía còn nhiều chỗ: lên/xuống theo nửa trên/dưới, trái/phải theo vị trí nút
  function placeTocPop() {
    var r = el.btnToTop.getBoundingClientRect();
    var below = r.top + r.height / 2 < window.innerHeight / 2;
    var alignRight = r.left + r.width / 2 > window.innerWidth / 2;
    var p = el.tocPopover.style;
    p.top = below ? 'calc(100% + 8px)' : 'auto';
    p.bottom = below ? 'auto' : 'calc(100% + 8px)';
    // Ngang: căn mép trái hoặc phải của nút nếu đủ chỗ, không thì dịch cho vừa màn hình
    var pw = el.tocPopover.offsetWidth || 340, vw = window.innerWidth;
    var fitsLeftAligned = r.left + pw <= vw - 8, fitsRightAligned = r.right - pw >= 8;
    var useRight = (alignRight && fitsRightAligned) || (!fitsLeftAligned && fitsRightAligned);
    p.right = 'auto';
    p.left = '0';
    if (useRight) { p.left = 'auto'; p.right = '0'; }
    else if (!fitsLeftAligned) { p.left = (8 - r.left) + 'px'; }   // hẹp quá: sát mép trái màn hình
    var room = below ? window.innerHeight - r.bottom - 16 : r.top - 16;
    p.maxHeight = Math.max(160, Math.min(420, room)) + 'px';
  }
  // Chỉ hiện khi đang xem ghi chú và khung Xem trước đang bật
  function syncTocFab() {
    var show = !el.editor.hidden && panes.preview && document.querySelector('.main').getAttribute('data-view') === 'notes';
    el.tocFab.hidden = !show;
    if (!show) closeTocPop();
    else applyTocPos();
  }

  (function () {
    try {
      var s = JSON.parse(localStorage.getItem(TOCFAB_KEY) || 'null');
      if (s && isFinite(s.right) && isFinite(s.top)) tocPos = { right: s.right, top: s.top };
    } catch (e) { /* dùng vị trí mặc định */ }
    var drag = null;
    el.btnToTop.addEventListener('pointerdown', function (ev) {
      if (ev.button !== undefined && ev.button !== 0) return;
      var r = el.tocFab.getBoundingClientRect();
      drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, right0: window.innerWidth - r.right, top0: r.top, moved: false };
      try { el.btnToTop.setPointerCapture(ev.pointerId); } catch (e) { /* bỏ qua */ }
    });
    el.btnToTop.addEventListener('pointermove', function (ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;   // ngưỡng: phân biệt bấm và kéo
      if (!drag.moved) { drag.moved = true; closeTocPop(); el.tocFab.classList.add('dragging'); }
      tocPos = clampTocPos({ right: drag.right0 - dx, top: drag.top0 + dy });
      el.tocFab.style.right = tocPos.right + 'px';
      el.tocFab.style.top = tocPos.top + 'px';
      if (fabOverlapHook) fabOverlapHook();
      ev.preventDefault();
    });
    function endDrag(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      if (drag.moved) {
        tocDragged = true;                                   // chặn click sinh ra khi thả chuột
        setTimeout(function () { tocDragged = false; }, 0);
        el.tocFab.classList.remove('dragging');
        try { localStorage.setItem(TOCFAB_KEY, JSON.stringify(tocPos)); } catch (e) { /* chỉ áp dụng tạm thời */ }
      }
      try { el.btnToTop.releasePointerCapture(ev.pointerId); } catch (e) { /* bỏ qua */ }
      drag = null;
    }
    el.btnToTop.addEventListener('pointerup', endDrag);
    el.btnToTop.addEventListener('pointercancel', endDrag);
    // Nhấp đúp: đưa nút về mép phải (vị trí mặc định)
    el.btnToTop.addEventListener('dblclick', function () {
      closeTocPop();
      tocPos = tocDefaultPos();
      applyTocPos();
      try { localStorage.removeItem(TOCFAB_KEY); } catch (e) { /* bỏ qua */ }
    });
    // Alt + phím mũi tên: dịch chuyển nút khi đang focus (hỗ trợ bàn phím)
    el.btnToTop.addEventListener('keydown', function (ev) {
      var step = ev.shiftKey ? 40 : 12, d = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] }[ev.key];
      if (!d || !ev.altKey) return;
      ev.preventDefault();
      var base = tocPos || tocDefaultPos();
      tocPos = clampTocPos({ right: base.right + d[0], top: base.top + d[1] });
      applyTocPos();
      try { localStorage.setItem(TOCFAB_KEY, JSON.stringify(tocPos)); } catch (e) { /* bỏ qua */ }
    });
    window.addEventListener('resize', function () { if (!el.tocFab.hidden) { applyTocPos(); if (!el.tocPopover.hidden) placeTocPop(); } });
  })();

  /* ---------- Danh sách ghi chú + lọc chủ đề ---------- */
  function live() { return notes.filter(function (n) { return !n.trashed; }); }   // ghi chú chưa bị xóa
  function trashed() { return notes.filter(function (n) { return n.trashed; }); } // ghi chú trong thùng rác
  function newestLive() { return live().sort(function (x, y) { return y.updated - x.updated; })[0] || null; }

  function allTopics() {
    var set = new Set();
    live().forEach(function (n) { if (n.topic && n.topic.trim()) set.add(n.topic.trim()); });
    topicReg.created.forEach(function (t) { set.add(t); });          // chủ đề tạo sẵn (chưa có ghi chú) vẫn gợi ý được
    topicReg.hidden.forEach(function (t) { set.delete(t); });         // chủ đề đang ẩn: không hiện trong ô lọc/gợi ý
    return Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'vi'); });
  }

  function refreshTopics() {
    var topics = allTopics();
    var selected = el.topicFilter.value || '__all__';
    el.topicFilter.innerHTML = '';
    var optAll = new Option('Tất cả chủ đề', '__all__');
    el.topicFilter.add(optAll);
    topics.forEach(function (t) { el.topicFilter.add(new Option(t, t)); });
    var hasNone = live().some(function (n) { return !n.topic || !n.topic.trim(); });   // (chưa phân loại luôn hiện)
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

  // Chọn nhiều để xóa: thực hiện trong cửa sổ popup (selDialog), xem module bên dưới
  var selIds = new Set();    // id các ghi chú đang được tích chọn trong popup

  function renderList() {
    refreshSchedBadgeSoon();
    var q = el.searchInput.value.trim().toLowerCase();
    var filter = el.topicFilter.value || '__all__';
    var all = live().filter(function (n) { return !isTopicHidden(n.topic && n.topic.trim()) || n.id === currentId; });
    var hiddenN = live().length - all.length;
    var shown = all.filter(function (n) { return matches(n, q, filter); });
    el.noteCount.textContent = shown.length + ' / ' + all.length + ' ghi chú' + (hiddenN ? ' (ẩn ' + hiddenN + ' ghi chú của chủ đề đã ẩn)' : '');
    el.btnTrash.textContent = '🗑 Thùng rác (' + trashed().length + ')';
    var scrollTop0 = el.noteList.scrollTop;   // giữ vị trí cuộn khi vẽ lại (ví dụ sau khi di chuyển ghi chú)
    el.noteList.innerHTML = '';

    if (!shown.length) {
      var p = document.createElement('div');
      p.className = 'list-empty';
      p.textContent = all.length ? 'Không có ghi chú phù hợp.' : 'Chưa có ghi chú nào.';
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
      var gids = groups[topic].map(function (n) { return n.id; });
      sum.appendChild(document.createTextNode(topic + ' (' + groups[topic].length + ')'));
      det.appendChild(sum);
      var visIds = groups[topic].sort(noteCmp).map(function (x) { return x.id; });
      groups[topic].forEach(function (n, gi) {
        var t = document.createElement('span');
        t.className = 'n-title';
        t.textContent = titleOf(n);
        var d = document.createElement('span');
        d.className = 'n-date';
        d.textContent = fmtDate(n.updated);
        {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'note-item' + (n.id === currentId ? ' active' : '');
          btn.appendChild(t);
          btn.appendChild(d);
          btn.addEventListener('click', function () { openNote(n.id); });
          var row = document.createElement('div');
          row.className = 'note-row';
          row.setAttribute('data-note-id', n.id);
          row.appendChild(btn);
          // nút di chuyển ghi chú lên/xuống trong nhóm chủ đề (ở đầu/cuối nhóm thì nút tương ứng bị mờ)
          var mv = document.createElement('span');
          mv.className = 'move-btns';
          [[-1, '▲', 'Chuyển lên trên', gi === 0], [1, '▼', 'Chuyển xuống dưới', gi === groups[topic].length - 1]].forEach(function (m) {
            var mb = document.createElement('button');
            mb.type = 'button';
            mb.className = 'move-btn';
            mb.textContent = m[1];
            mb.title = m[2] + ': ' + titleOf(n);
            mb.setAttribute('aria-label', m[2] + ' ghi chú ' + titleOf(n));
            mb.setAttribute('data-move', String(m[0]));
            mb.disabled = m[3];
            mb.addEventListener('click', function (ev) { ev.stopPropagation(); moveNote(n.id, m[0], visIds); });
            mv.appendChild(mb);
          });
          row.appendChild(mv);
          det.appendChild(row);
        }
      });
      el.noteList.appendChild(det);
    });
    el.noteList.scrollTop = scrollTop0;
    if (pendingMoveFocus) {
      var pf = pendingMoveFocus; pendingMoveFocus = null;
      var fb = el.noteList.querySelector('[data-note-id="' + pf.id + '"] [data-move="' + pf.dir + '"]:not(:disabled)') ||
               el.noteList.querySelector('[data-note-id="' + pf.id + '"] .move-btn:not(:disabled)');
      if (fb) fb.focus();
    }
  }

  // Thứ tự trong một nhóm chủ đề: ghi chú đã được người dùng sắp xếp tay (có ord) theo ord tăng dần;
  // ghi chú chưa có ord (mới tạo / chưa từng sắp xếp) xếp lên đầu theo ngày cập nhật mới nhất.
  function noteCmp(a, b) {
    var ha = typeof a.ord === 'number', hb = typeof b.ord === 'number';
    if (!ha && !hb) return b.updated - a.updated;
    if (!ha) return -1;
    if (!hb) return 1;
    return (a.ord - b.ord) || (b.updated - a.updated);
  }
  var pendingMoveFocus = null;

  // Đổi chỗ ghi chú với ghi chú liền kề (đang hiển thị) cùng nhóm chủ đề. dir: -1 = lên, +1 = xuống.
  // Lần đầu: gán ord cho cả nhóm theo đúng thứ tự đang thấy để không xáo trộn. Không đổi ngày cập nhật của ghi chú.
  function moveNote(id, dir, visibleIds) {
    var n = notes.find(function (x) { return x.id === id; });
    if (!n || n.trashed) return;
    var topic = topicOf(n);
    var full = live().filter(function (x) { return topicOf(x) === topic; }).sort(noteCmp);
    var before = full.map(function (x) { return x.ord; });
    full.forEach(function (x, i) { x.ord = i; });
    var vis = full.filter(function (x) { return visibleIds.indexOf(x.id) !== -1; });
    var i = vis.findIndex(function (x) { return x.id === id; });
    var j = i + dir;
    if (i === -1 || j < 0 || j >= vis.length) {
      full.forEach(function (x, k) { if (before[k] === undefined) delete x.ord; else x.ord = before[k]; });
      return;
    }
    var tmp = vis[i].ord; vis[i].ord = vis[j].ord; vis[j].ord = tmp;
    pendingMoveFocus = { id: id, dir: dir };
    persist();
    renderList();
  }

  /* ---------- Mở / tạo / lưu / xóa ---------- */
  function showEditor(show) {
    el.editor.hidden = !show;
    el.emptyState.hidden = show;
    if (show) setView('notes');   // mở/tạo ghi chú thì quay về tab Ghi chú
    syncTocFab();
  }

  function openNote(id) {
    // Tắt tự động lưu: hỏi trước khi rời ghi chú đang có thay đổi chưa lưu
    if (currentId && currentId !== id && !ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) return;
    flushSave();
    var n = notes.find(function (x) { return x.id === id; });
    if (!n || n.trashed) { currentId = null; showEditor(false); renderList(); return; }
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
    var n = { id: uid(), title: 'Ghi chú mới', topic: topic, content: '', trashed: 0, bs: false, created: now, updated: now };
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
    updateSaveButton();
  }

  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; saveCurrent(); }
  }

  /* ---------- Xóa nhiều ghi chú → Thùng rác ---------- */
  // Mở lại ghi chú đang mở sau khi dữ liệu thay đổi từ bên ngoài (nhập/gộp file); nếu nó đã vào thùng rác thì mở ghi chú khác
  function reopenCurrent() {
    var c = getCurrent();
    if (c && !c.trashed) { openNote(currentId); return; }
    if (!currentId) return;
    currentId = null;
    var r = newestLive();
    if (r) openNote(r.id); else { showEditor(false); renderList(); }
  }

  // Chuyển các ghi chú vào thùng rác (có thể khôi phục)
  function trashNotes(ids) {
    var targets = notes.filter(function (n) { return !n.trashed && ids.indexOf(n.id) !== -1; });
    if (!targets.length) return;
    var curIn = !!currentId && targets.some(function (n) { return n.id === currentId; });
    if (curIn && !ensureSaved('Ghi chú đang mở có thay đổi chưa lưu.')) return;
    var names = targets.slice(0, 5).map(function (n) { return '• ' + titleOf(n); }).join('\n') + (targets.length > 5 ? '\n… và ' + (targets.length - 5) + ' ghi chú khác' : '');
    if (!confirm('Chuyển ' + targets.length + ' ghi chú vào thùng rác?\n\n' + names + '\n\nBạn có thể khôi phục hoặc xóa vĩnh viễn trong 🗑 Thùng rác.')) return;
    flushSave();
    var now = Date.now();
    targets.forEach(function (n) {
      n.trashed = now;
      n.updated = now; // để bản "đã xóa" thắng khi gộp với file lưu trữ / tệp nhập
      logEvent('xoa', 'Chuyển vào thùng rác: "' + titleOf(n) + '"', 'xoa-' + n.id);
    });
    persist();
    selIds.clear();
    if (curIn) { clearTimeout(saveTimer); saveTimer = null; dirty = false; currentId = null; updateSaveButton(); }
    refreshTopics();
    if (curIn) {
      var r = newestLive();
      if (r) openNote(r.id); else { showEditor(false); renderList(); }
    } else renderList();
    setStatus('Đã chuyển ' + targets.length + ' ghi chú vào thùng rác.');
  }

  /* ---------- Thùng rác ---------- */
  var trashSel = new Set();

  function snippetOf(n) {
    var txt = String(n.content || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return txt.length > 90 ? txt.slice(0, 90) + '…' : txt;
  }

  function updateTrashUi() {
    var all = trashed();
    var k = trashSel.size;
    el.trashCount.textContent = all.length + ' ghi chú · đã chọn ' + k;
    el.trashRestore.textContent = '↩ Khôi phục (' + k + ')';
    el.trashPurge.textContent = '✕ Xóa vĩnh viễn (' + k + ')';
    el.trashRestore.disabled = k === 0;
    el.trashPurge.disabled = k === 0;
    el.trashClearSel.disabled = k === 0;
    el.trashSelectAll.disabled = all.length === 0;
    el.trashEmpty.disabled = all.length === 0;
  }

  function renderTrash() {
    var all = trashed().sort(function (a, b) { return b.trashed - a.trashed; });
    var exist = new Set(all.map(function (n) { return n.id; }));
    trashSel = new Set(Array.from(trashSel).filter(function (id) { return exist.has(id); }));
    el.trashList.innerHTML = '';
    if (!all.length) {
      var p = document.createElement('div');
      p.className = 'list-empty';
      p.style.padding = '14px';
      p.textContent = 'Thùng rác trống.';
      el.trashList.appendChild(p);
      updateTrashUi();
      return;
    }
    all.forEach(function (n) {
      var row = document.createElement('label');
      row.className = 'trash-item';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = trashSel.has(n.id);
      cb.addEventListener('change', function () {
        if (cb.checked) trashSel.add(n.id); else trashSel.delete(n.id);
        updateTrashUi();
      });
      var main = document.createElement('span');
      main.className = 'trash-main';
      var t = document.createElement('div');
      t.className = 'trash-title';
      t.textContent = titleOf(n);
      var sn = document.createElement('div');
      sn.className = 'trash-snip';
      sn.textContent = snippetOf(n) || '(không có nội dung)';
      var mt = document.createElement('div');
      mt.className = 'trash-meta';
      mt.textContent = 'Chủ đề: ' + topicOf(n) + ' · Đã xóa lúc ' + fmtLogTime(n.trashed); // textContent: không coi nội dung là HTML
      main.appendChild(t);
      main.appendChild(sn);
      main.appendChild(mt);
      row.appendChild(cb);
      row.appendChild(main);
      el.trashList.appendChild(row);
    });
    updateTrashUi();
  }

  function restoreNotes(ids) {
    var targets = notes.filter(function (n) { return n.trashed && ids.indexOf(n.id) !== -1; });
    if (!targets.length) return;
    var now = Date.now();
    targets.forEach(function (n) {
      n.trashed = 0;
      n.updated = now;
      logEvent('khoiphuc', 'Khôi phục ghi chú "' + titleOf(n) + '"', 'kp-' + n.id);
    });
    persist();
    trashSel.clear();
    refreshTopics();
    renderList();
    renderTrash();
    if (!currentId) openNote(targets[0].id); // đang không mở ghi chú nào: mở luôn ghi chú vừa khôi phục
    setStatus('Đã khôi phục ' + targets.length + ' ghi chú.');
  }

  function purgeNotes(ids, all) {
    var targets = notes.filter(function (n) { return n.trashed && ids.indexOf(n.id) !== -1; });
    if (!targets.length) return;
    if (!confirm((all ? 'Dọn sạch thùng rác: xóa vĩnh viễn ' : 'Xóa vĩnh viễn ') + targets.length + ' ghi chú?\n\nKhông thể hoàn tác (nên Sao lưu JSON trước nếu cần).')) return;
    var gone = new Set(targets.map(function (n) { return n.id; }));
    targets.forEach(function (n) { logEvent('xoavv', 'Xóa vĩnh viễn: "' + titleOf(n) + '"', 'xvv-' + n.id); });
    notes = notes.filter(function (n) { return !gone.has(n.id); });
    persist();
    trashSel.clear();
    renderList();
    renderTrash();
    setStatus('Đã xóa vĩnh viễn ' + targets.length + ' ghi chú.');
  }

  /* ---------- Popup "Chọn để xóa" ---------- */
  var selShown = [];   // id các ghi chú đang hiển thị trong popup (theo bộ lọc riêng)

  function fillSelTopics() {
    var keep = el.selTopic.value || '__all__';
    var topics = {};
    live().forEach(function (n) { topics[topicOf(n)] = (topics[topicOf(n)] || 0) + 1; });
    el.selTopic.innerHTML = '';
    var o = document.createElement('option');
    o.value = '__all__'; o.textContent = 'Tất cả chủ đề (' + live().length + ')';
    el.selTopic.appendChild(o);
    Object.keys(topics).sort(function (x, y) {
      if (x === NO_TOPIC) return 1;
      if (y === NO_TOPIC) return -1;
      return x.localeCompare(y, 'vi');
    }).forEach(function (t) {
      var op = document.createElement('option');
      op.value = t; op.textContent = t + ' (' + topics[t] + ')';
      el.selTopic.appendChild(op);
    });
    var ok = Array.prototype.some.call(el.selTopic.options, function (x) { return x.value === keep; });
    el.selTopic.value = ok ? keep : '__all__';
  }

  function updateSelUi() {
    var n = selIds.size;
    el.selDelete.textContent = '🗑 Xóa đã chọn (' + n + ')';
    el.selDelete.disabled = n === 0;
    el.selNone.disabled = n === 0;
    el.selAll.disabled = selShown.length === 0;
    el.selCount.textContent = 'Hiển thị ' + selShown.length + ' · đã chọn ' + n;
  }

  function renderSel() {
    var q = el.selSearch.value.trim().toLowerCase();
    var filter = el.selTopic.value || '__all__';
    var all = live();
    selIds = new Set(Array.from(selIds).filter(function (id) { return all.some(function (x) { return x.id === id; }); }));
    var shown = all.filter(function (x) { return matches(x, q, filter); });
    selShown = shown.map(function (x) { return x.id; });
    el.selList.innerHTML = '';
    if (!shown.length) {
      var p = document.createElement('div');
      p.className = 'list-empty';
      p.style.padding = '14px';
      p.textContent = all.length ? 'Không có ghi chú phù hợp.' : 'Chưa có ghi chú nào.';
      el.selList.appendChild(p);
      updateSelUi();
      return;
    }
    var groups = {};
    shown.forEach(function (x) { (groups[topicOf(x)] = groups[topicOf(x)] || []).push(x); });
    var boxes = [];
    function syncGroups() {
      boxes.forEach(function (g) {
        var c = g.ids.filter(function (id) { return selIds.has(id); }).length;
        g.cb.checked = c === g.ids.length;
        g.cb.indeterminate = c > 0 && c < g.ids.length;
      });
    }
    Object.keys(groups).sort(function (x, y) {
      if (x === NO_TOPIC) return 1;
      if (y === NO_TOPIC) return -1;
      return x.localeCompare(y, 'vi');
    }).forEach(function (topic) {
      var ids = groups[topic].map(function (x) { return x.id; });
      var head = document.createElement('label');
      head.className = 'log-week-head';
      var gcb = document.createElement('input');
      gcb.type = 'checkbox';
      gcb.setAttribute('aria-label', 'Chọn tất cả ghi chú của chủ đề ' + topic);
      var gt = document.createElement('span');
      gt.className = 'log-week-title';
      gt.textContent = topic + ' (' + ids.length + ')';
      head.appendChild(gcb);
      head.appendChild(gt);
      el.selList.appendChild(head);
      var rowCbs = [];
      boxes.push({ cb: gcb, ids: ids });
      gcb.addEventListener('change', function () {
        ids.forEach(function (id) { if (gcb.checked) selIds.add(id); else selIds.delete(id); });
        rowCbs.forEach(function (c) { c.checked = gcb.checked; });
        updateSelUi();
      });
      groups[topic].sort(function (x, y) { return y.updated - x.updated; }).forEach(function (x) {
        var row = document.createElement('label');
        row.className = 'trash-item';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selIds.has(x.id);
        rowCbs.push(cb);
        cb.addEventListener('change', function () {
          if (cb.checked) selIds.add(x.id); else selIds.delete(x.id);
          syncGroups();
          updateSelUi();
        });
        var main = document.createElement('span');
        main.className = 'trash-main';
        var t = document.createElement('div');
        t.className = 'trash-title';
        t.textContent = titleOf(x);
        var sn = document.createElement('div');
        sn.className = 'trash-snip';
        sn.textContent = snippetOf(x) || '(không có nội dung)';
        var mt = document.createElement('div');
        mt.className = 'trash-meta';
        mt.textContent = 'Cập nhật lần cuối: ' + fmtDate(x.updated); // textContent: không coi nội dung là HTML
        main.appendChild(t); main.appendChild(sn); main.appendChild(mt);
        row.appendChild(cb); row.appendChild(main);
        el.selList.appendChild(row);
      });
    });
    syncGroups();
    updateSelUi();
  }

  el.btnSelectMode.addEventListener('click', function () {
    selIds.clear();
    el.selSearch.value = '';
    fillSelTopics();
    el.selTopic.value = '__all__';
    renderSel();
    openWin(el.selDialog);
  });
  el.btnCloseSel.addEventListener('click', function () { el.selDialog.close(); });
  el.selSearch.addEventListener('input', renderSel);
  el.selTopic.addEventListener('change', renderSel);
  el.selAll.addEventListener('click', function () { selShown.forEach(function (id) { selIds.add(id); }); renderSel(); });
  el.selNone.addEventListener('click', function () { selIds.clear(); renderSel(); });
  el.selDelete.addEventListener('click', function () {
    trashNotes(Array.from(selIds));
    // trashNotes có hỏi xác nhận: nếu đã xóa thì danh sách trong popup tự làm mới
    fillSelTopics();
    renderSel();
    if (!live().length) el.selDialog.close();
  });

  el.btnTrash.addEventListener('click', function () {
    trashSel.clear();
    renderTrash();
    openWin(el.trashDialog);
  });
  el.btnCloseTrash.addEventListener('click', function () { el.trashDialog.close(); });
  el.trashSelectAll.addEventListener('click', function () {
    trashed().forEach(function (n) { trashSel.add(n.id); });
    Array.prototype.forEach.call(el.trashList.querySelectorAll('input'), function (x) { x.checked = true; });
    updateTrashUi();
  });
  el.trashClearSel.addEventListener('click', function () {
    trashSel.clear();
    Array.prototype.forEach.call(el.trashList.querySelectorAll('input'), function (x) { x.checked = false; });
    updateTrashUi();
  });
  el.trashRestore.addEventListener('click', function () { restoreNotes(Array.from(trashSel)); });
  el.trashPurge.addEventListener('click', function () { purgeNotes(Array.from(trashSel), false); });
  el.trashEmpty.addEventListener('click', function () { purgeNotes(trashed().map(function (n) { return n.id; }), true); });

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
    if (!getCurrent() || !panes.code) return; // khung soạn thảo đang ẩn: không chèn vào chỗ không nhìn thấy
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
    var useBs = !!(n.bs && window.BS_CSS);
    if (useBs) css += window.BS_CSS; // Bootstrap (đã giới hạn trong .bs-scope) nhúng thẳng để tệp vẫn độc lập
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
      toc + '\n<main' + (useBs ? ' class="bs-scope"' : '') + '>\n' + box.innerHTML + '\n</main>\n</body>\n</html>\n';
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

  /* ---------- Sao lưu / Nhập (phục hồi) toàn bộ dữ liệu ----------
     Tệp sao lưu (JSON, version 2):
       notes   – mọi ghi chú, KỂ CẢ ghi chú trong thùng rác (giữ nguyên các trường: nền, Bootstrap, ngày tạo/sửa…)
       storage – mọi khóa localStorage còn lại của ứng dụng (tiền tố "ghichu-html."): nhật ký, cấu hình, giao diện,
                 bố cục khung, nút định dạng tự tạo/ẩn, vị trí nút nổi, cửa sổ popup, sắp xếp lịch…
     Không thể sao lưu: "file lưu trữ mặc định" (quyền truy cập file gắn với máy/trình duyệt) – phải chọn lại.
     Nhập có 2 chế độ: PHỤC HỒI (thay thế toàn bộ, đúng như lúc sao lưu) hoặc GỘP (chỉ thêm/cập nhật ghi chú). */
  var STORE_PREFIX = 'ghichu-html.';
  var BACKUP_APP = 'web_note_job';

  function appStorageKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(STORE_PREFIX) === 0 && k !== KEY && !/\.loi$/.test(k)) out.push(k);
      }
    } catch (e) { /* localStorage bị chặn: bản sao lưu chỉ có ghi chú */ }
    return out.sort();
  }

  function buildBackup() {
    var storage = {};
    appStorageKeys().forEach(function (k) {
      try { var v = localStorage.getItem(k); if (typeof v === 'string') storage[k] = v; } catch (e) { /* bỏ qua khóa này */ }
    });
    return {
      app: BACKUP_APP, type: 'backup', version: 2, exported: new Date().toISOString(),
      counts: { notes: live().length, trashed: trashed().length, storageKeys: Object.keys(storage).length },
      notes: notes, storage: storage
    };
  }

  function exportAll() {
    if (!ensureSaved('Ghi chú có thay đổi chưa lưu.')) return;
    var d = new Date(), z = pad2;
    var stamp = d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes());
    var b = buildBackup();
    download(BACKUP_APP + '-sao-luu-' + stamp + '.json', JSON.stringify(b, null, 2), 'application/json;charset=utf-8');
    logEvent('saoluu', 'Sao lưu toàn bộ dữ liệu (' + b.counts.notes + ' ghi chú' + (b.counts.trashed ? ', ' + b.counts.trashed + ' trong thùng rác' : '') +
             ', ' + b.counts.storageKeys + ' mục cấu hình/giao diện)');
    setStatus('Đã tải tệp sao lưu: ' + b.counts.notes + ' ghi chú' + (b.counts.trashed ? ' (+' + b.counts.trashed + ' trong thùng rác)' : '') + ', nhật ký và cấu hình.');
  }

  var pendingImport = null;   // { name, kind: 'full' | 'notes', notes, storage, exported, valid, invalid, trashed }

  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(String(reader.result).replace(/^﻿/, '')); }
      catch (e) { alert('Tệp không phải JSON hợp lệ: ' + e.message + '\nDữ liệu hiện tại không bị thay đổi.'); return; }
      var list = Array.isArray(data) ? data : (data && Array.isArray(data.notes) ? data.notes : null);
      if (!list) { alert('Không tìm thấy danh sách ghi chú trong tệp.\nDữ liệu hiện tại không bị thay đổi.'); return; }
      var full = !!(data && !Array.isArray(data) && data.storage && typeof data.storage === 'object' && !Array.isArray(data.storage));
      var storage = {};
      if (full) {
        Object.keys(data.storage).forEach(function (k) {
          // chỉ nhận khóa của ứng dụng, giá trị phải là chuỗi; bỏ qua khóa ghi chú và bản sao lỗi
          if (k.indexOf(STORE_PREFIX) === 0 && k.length < 200 && k !== KEY && !/\.loi$/.test(k) && typeof data.storage[k] === 'string') storage[k] = data.storage[k];
        });
      }
      var valid = list.filter(validNote);
      pendingImport = {
        name: file.name, kind: full ? 'full' : 'notes', notes: list, storage: storage,
        exported: data && data.exported ? String(data.exported) : '',
        valid: valid.length, invalid: list.length - valid.length,
        trashed: valid.filter(function (o) { return typeof o.trashed === 'number' && o.trashed > 0; }).length
      };
      if (!ensureSaved('Ghi chú hiện tại có thay đổi chưa lưu.')) { pendingImport = null; return; }
      openImportDialog();
    };
    reader.onerror = function () { alert('Không đọc được tệp.'); };
    reader.readAsText(file, 'utf-8');
  }

  function openImportDialog() {
    var p = pendingImport;
    if (!p) return;
    var lines = [];
    lines.push('Tệp: ' + p.name + (p.exported ? ' (sao lưu lúc ' + fmtDate(Date.parse(p.exported) || Date.now()) + ')' : ''));
    lines.push('Ghi chú: ' + p.valid + (p.trashed ? ' (trong đó ' + p.trashed + ' ở thùng rác)' : '') + (p.invalid ? ' · ' + p.invalid + ' mục không hợp lệ sẽ bị bỏ qua' : ''));
    if (p.kind === 'full') lines.push('Kèm theo: nhật ký, cấu hình, giao diện, bố cục, nút định dạng (' + Object.keys(p.storage).length + ' mục).');
    else lines.push('Tệp kiểu cũ: chỉ có ghi chú (không có nhật ký/cấu hình).');
    lines.push('Hiện trong máy: ' + live().length + ' ghi chú' + (trashed().length ? ' + ' + trashed().length + ' trong thùng rác' : '') + '.');
    el.importSummary.textContent = lines.join('\n');
    el.impReplaceHint.textContent = p.kind === 'full'
      ? 'Thay thế toàn bộ dữ liệu hiện tại bằng đúng nội dung tệp: ghi chú (kể cả thùng rác), nhật ký, cấu hình, giao diện, nút định dạng. Ghi chú chỉ có trong máy mà không có trong tệp sẽ mất. Trang sẽ tự tải lại.'
      : 'Thay thế toàn bộ ghi chú (kể cả thùng rác) bằng nội dung tệp. Ghi chú chỉ có trong máy mà không có trong tệp sẽ mất. Cấu hình hiện tại giữ nguyên.';
    el.impModeReplace.checked = p.kind === 'full';
    el.impModeMerge.checked = p.kind !== 'full';
    el.impAutoBackup.checked = true;
    el.impMsg.textContent = '';
    el.impDo.disabled = false;
    openWin(el.importDialog);
  }

  el.btnCloseImport.addEventListener('click', function () { el.importDialog.close(); });
  el.impCancel.addEventListener('click', function () { el.importDialog.close(); });
  el.importDialog.addEventListener('close', function () { if (!restoring) pendingImport = null; });
  el.impDo.addEventListener('click', function () { runImport(); });

  function runImport() {
    var p = pendingImport;
    if (!p) return;
    if (el.impModeMerge.checked) { importMerge(p); return; }
    importReplace(p);
  }

  function importMerge(p) {
    var r = mergeNotes(p.notes);
    persist();
    logEvent('nhap', 'Nhập (gộp) từ "' + p.name + '": thêm ' + r.added + ', cập nhật ' + r.updated + ', bỏ qua ' + r.skipped);
    refreshTopics();
    renderList();
    reopenCurrent();
    el.importDialog.close();
    alert('Đã gộp xong.\nThêm mới: ' + r.added + '\nCập nhật / khôi phục (bản trong tệp mới hơn): ' + r.updated +
          '\nBỏ qua (không hợp lệ hoặc bản trong máy mới hơn): ' + r.skipped + '\n\nCấu hình và nhật ký giữ nguyên.');
  }

  async function importReplace(p) {
    el.impDo.disabled = true;
    var prevNotes = notes;
    try {
      // Chuẩn hóa ghi chú trong tệp; trùng id thì giữ bản mới hơn
      var map = new Map();
      p.notes.filter(validNote).map(normalize).forEach(function (n) {
        var o = map.get(n.id);
        if (!o || n.updated > o.updated) map.set(n.id, n);
      });
      var restored = Array.from(map.values());

      if (el.impAutoBackup.checked) {
        // bản an toàn của dữ liệu HIỆN TẠI, tải về trước khi thay thế
        var d = new Date(), z = pad2;
        var b = buildBackup();
        download(BACKUP_APP + '-truoc-khi-phuc-hoi-' + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()) + '.json',
                 JSON.stringify(b, null, 2), 'application/json;charset=utf-8');
      }

      restoring = true;                         // từ đây không cho đường lưu nào ghi dữ liệu cũ đè lại
      clearTimeout(saveTimer); saveTimer = null; dirty = false;
      var snapshot = {};                        // để hoàn tác nếu ghi lỗi giữa chừng
      appStorageKeys().forEach(function (k) { snapshot[k] = localStorage.getItem(k); });
      var oldNotesRaw = localStorage.getItem(KEY);
      try {
        localStorage.setItem(KEY, JSON.stringify(restored));
        if (p.kind === 'full') {
          appStorageKeys().forEach(function (k) { if (!(k in p.storage)) localStorage.removeItem(k); });
          Object.keys(p.storage).forEach(function (k) { localStorage.setItem(k, p.storage[k]); });
          // ghi nhận việc phục hồi vào nhật ký đã phục hồi
          var lg = [];
          try { lg = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); if (!Array.isArray(lg)) lg = []; } catch (e) { lg = []; }
          var msg = 'Phục hồi từ "' + p.name + '": ' + restored.length + ' ghi chú';
          lg.push({ id: 'r' + Date.now().toString(36), ts: Date.now(), type: 'nhap', msg: msg, key: msg, count: 1 });
          localStorage.setItem(LOG_KEY, JSON.stringify(lg));
        }
      } catch (e) {
        // Hết dung lượng/ bị chặn: trả lại như cũ
        try {
          if (oldNotesRaw === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, oldNotesRaw);
          Object.keys(snapshot).forEach(function (k) { localStorage.setItem(k, snapshot[k]); });
        } catch (_) { /* bỏ qua */ }
        restoring = false;
        notes = prevNotes;
        el.impDo.disabled = false;
        el.impMsg.textContent = 'Không phục hồi được (' + e.message + '). Dữ liệu hiện tại đã được giữ nguyên.';
        return;
      }

      notes = restored;
      var fileNote = '';
      if (fileHandle && !fileBlocked) {
        // file lưu trữ đang nối: ghi ngay nội dung đã phục hồi để lần mở sau không "gộp ngược" ghi chú cũ từ file
        var okFile = await writeFileNow();
        if (!okFile) fileNote = '\n\nLƯU Ý: chưa ghi được vào file lưu trữ đã chọn. Lần mở sau ứng dụng có thể gộp lại ghi chú cũ từ file đó; hãy cấp quyền rồi bấm "Ghi ngay" trong Cấu hình.';
      }
      var summary = 'Đã phục hồi ' + restored.filter(function (n) { return !n.trashed; }).length + ' ghi chú' +
        (restored.some(function (n) { return n.trashed; }) ? ' (+' + restored.filter(function (n) { return n.trashed; }).length + ' trong thùng rác)' : '') +
        (p.kind === 'full' ? ', cùng nhật ký và cấu hình.' : '.') + fileNote;
      el.importDialog.close();
      if (p.kind === 'full') {
        try { sessionStorage.setItem('ghichu-html.restored', summary); } catch (e) { /* hiện ngay bên dưới */ }
        location.reload();                      // nạp lại để mọi thành phần đọc lại cấu hình đã phục hồi
      } else {
        restoring = false;
        currentId = null;
        logEvent('nhap', 'Nhập (thay thế ghi chú) từ "' + p.name + '": ' + restored.length + ' ghi chú');
        refreshTopics(); renderList();
        if (live().length) openNote(newestLive().id); else showEditor(false);
        alert(summary);
      }
    } catch (e) {
      restoring = false;
      notes = prevNotes;
      el.impDo.disabled = false;
      el.impMsg.textContent = 'Lỗi khi phục hồi: ' + e.message + '. Hãy kiểm tra dữ liệu hiện tại.';
    }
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
  var LOG_TYPES = { tao: 'Tạo', luu: 'Lưu', xoa: 'Xóa', khoiphuc: 'Khôi phục', xoavv: 'Xóa vĩnh viễn', xuat: 'Xuất', saoluu: 'Sao lưu',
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
  makeWindow(el.selDialog, { w: 780, fill: true });
  makeWindow(el.trashDialog, { w: 780, fill: true });
  makeWindow(el.aboutDialog, { w: 400 });
  makeWindow(el.importDialog, { w: 560 });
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
    trash: function () { el.btnTrash.click(); },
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
    syncTocFab();
    Array.prototype.forEach.call(document.querySelectorAll('.pane-toggle'), function (b) {
      var k = b.getAttribute('data-pane');
      var other = k === 'code' ? 'preview' : 'code';
      var onlyThis = panes[k] && !panes[other]; // khung duy nhất còn lại: không cho ẩn
      b.setAttribute('aria-pressed', String(panes[k]));
      b.disabled = onlyThis;
      b.title = onlyThis ? 'Cần giữ lại ít nhất một khung' : (panes[k] ? 'Ẩn khung này' : 'Hiện khung này');
    });
    // Khung Mã HTML đang ẩn thì các nút chèn thẻ bị vô hiệu
    Array.prototype.forEach.call(el.toolbar.querySelectorAll('button[data-tag], button[data-cust]'), function (b) {
      
      b.disabled = !panes.code;
    });
    el.btnBs.disabled = !panes.code || !window.BS_CSS;
    el.btnDate.disabled = !panes.code;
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

  // Giữ popover trong màn hình: giới hạn chiều cao theo khoảng trống bên dưới, phần dư cuộn bên trong
  function fitPopover(pop) {
    pop.style.maxHeight = '';
    var r = pop.getBoundingClientRect();
    var room = window.innerHeight - r.top - 12;
    if (r.bottom > window.innerHeight - 12) { pop.style.maxHeight = Math.max(180, room) + 'px'; pop.style.overflowY = 'auto'; }
  }

  function closeBg() {
    el.bgPopover.hidden = true;
    el.btnBg.setAttribute('aria-expanded', 'false');
  }
  function openBg() {
    closeBs();
    el.bgPopover.hidden = false;
    el.bgPopover.style.left = '0px';
    el.btnBg.setAttribute('aria-expanded', 'true');
    // Nếu bảng tràn khỏi mép phải màn hình thì dịch sang trái
    var r = el.bgPopover.getBoundingClientRect();
    var over = r.right - (window.innerWidth - 8);
    if (over > 0) el.bgPopover.style.left = -over + 'px';
    fitPopover(el.bgPopover);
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


  /* ===== Lịch (chọn ngày hoàn thành) + tab Lịch làm việc =====
     Đoạn chữ được bôi đen rồi bấm 🕒 Ngày sẽ được bọc thành:
       <span class="task">đoạn chữ <time datetime="2026-11-20">📅 20/11/2026</time></span>
     Tab Lịch làm việc đọc lại các thẻ này từ nội dung ghi chú (không có kho dữ liệu riêng),
     nên luôn khớp với ghi chú, tệp sao lưu, tệp lưu trữ và thùng rác. */
  var CAL_DOW = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  var calYear = 0, calMonth = 0;          // tháng đang xem (0–11)
  var calSel = { s: 0, e: 0, text: '' };  // vùng chọn trong ô soạn thảo tại lúc mở lịch

  function z2(n) { return (n < 10 ? '0' : '') + n; }
  function isoDate(y, m, d) { return y + '-' + z2(m + 1) + '-' + z2(d); }
  function fmtDay(ts) { var d = new Date(ts); return z2(d.getDate()) + '/' + z2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function vnDate(iso) { var p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }

  // Gom công việc từ mọi ghi chú chưa xóa; ghi chú đang mở dùng nội dung đang gõ (chưa cần lưu)
  function collectTasks() {
    var list = [];
    live().forEach(function (n) {
      var cur = n.id === currentId;                       // ghi chú đang mở: lấy tiêu đề/chủ đề/nội dung đang gõ
      var html = cur ? editorHtml() : n.content;
      var head = cur ? { title: el.titleInput.value, topic: el.topicInput.value } : n;
      if (!html || html.indexOf('task') === -1) return;
      var doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('span.task').forEach(function (sp, k) {
        var t = sp.querySelector('time[datetime]');
        var d = t ? t.getAttribute('datetime').slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
        var c = sp.cloneNode(true);
        c.querySelectorAll('time').forEach(function (x) { x.remove(); });
        var text = c.textContent.replace(/\s+/g, ' ').trim();
        list.push({ noteId: n.id, k: k, memo: sp.getAttribute('data-note') || '', done: sp.getAttribute('data-done') === '1', text: text || '(không có chữ)', date: d, title: titleOf(head), topic: topicOf(head), created: n.created || 0, updated: n.updated || 0 });
      });
    });
    list.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : (y.updated - x.updated); });
    return list;
  }

  var SCHED_SORT_KEY = 'ghichu-html.schedSort';
  var schedSort = { key: 'date', dir: 'asc' };
  try {
    var ss = JSON.parse(localStorage.getItem(SCHED_SORT_KEY) || 'null');
    if (ss && ['no', 'text', 'date', 'done', 'note', 'ndate'].indexOf(ss.key) !== -1 && (ss.dir === 'asc' || ss.dir === 'desc')) schedSort = ss;
  } catch (e) { /* dùng thứ tự mặc định */ }

  // Sắp xếp danh sách công việc; khi bằng nhau giữ thứ tự mặc định (ngày hoàn thành → ghi chú mới cập nhật trước)
  function sortTasks(items) {
    var base = items.slice(); // collectTasks đã trả về theo thứ tự mặc định
    var idx = new Map(); base.forEach(function (t, i) { idx.set(t, i); });
    var key = schedSort.key, sign = schedSort.dir === 'asc' ? 1 : -1;
    function cmp(x, y) {
      var r = 0;
      if (key === 'text') r = x.text.localeCompare(y.text, 'vi');
      else if (key === 'date') r = x.date < y.date ? -1 : x.date > y.date ? 1 : 0;
      else if (key === 'done') r = (x.done ? 1 : 0) - (y.done ? 1 : 0);
      else if (key === 'ndate') r = x.created - y.created;
      else if (key === 'note') r = x.title.localeCompare(y.title, 'vi') || x.topic.localeCompare(y.topic, 'vi');
      else if (key === 'no') r = idx.get(x) - idx.get(y);
      return r * sign || (idx.get(x) - idx.get(y)) * (key === 'no' ? sign : 1);
    }
    return base.sort(cmp);
  }

  function renderSortHeader() {
    Array.prototype.forEach.call(document.querySelectorAll('#schedHead th[data-sort]'), function (th) {
      var on = th.getAttribute('data-sort') === schedSort.key;
      th.setAttribute('aria-sort', on ? (schedSort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      th.querySelector('.sort-ind').textContent = on ? (schedSort.dir === 'asc' ? ' ▲' : ' ▼') : '';
    });
  }

  // Đánh dấu xong/chưa xong: ghi vào chính đoạn <span class="task"> trong ghi chú (data-done="1")
  function setTaskDone(noteId, k, done) {
    var n = notes.find(function (x) { return x.id === noteId; });
    if (!n) return false;
    var cur = noteId === currentId;
    var src = cur ? el.content.value : n.content;
    var before = { content: n.content, updated: n.updated };
    var i = -1, hit = false;
    var out = String(src).replace(/<span\s+class="task"([^>]*)>/g, function (m, attrs) {
      i++;
      if (i !== k) return m;
      hit = true;
      return '<span class="task"' + (done ? ' data-done="1"' : '') + attrs.replace(/\s*data-done="[^"]*"/, '') + '>';
    });
    function revert() {
      if (cur) el.content.value = src; else { n.content = before.content; n.updated = before.updated; }
    }
    if (!hit) return false;
    if (cur) el.content.value = out;
    else {
      n.content = out;
      n.updated = Date.now();
    }
    var chk = collectTasks().filter(function (t) { return t.noteId === noteId && t.k === k; })[0];
    if (!chk || chk.done !== done) { revert(); return false; }   // không khớp: hoàn tác, không làm hỏng ghi chú
    if (cur) { renderPreview(); markChanged(); }
    else { persist(); renderList(); }
    return true;
  }

  // ----- Hạn công việc: quá hạn / sắp đến hạn (trong vòng settings.dueDays ngày kể từ hôm nay) -----
  function todayIso() { var d = new Date(); return isoDate(d.getFullYear(), d.getMonth(), d.getDate()); }
  function dueLimitIso() { var d = new Date(); d.setDate(d.getDate() + settings.dueDays); return isoDate(d.getFullYear(), d.getMonth(), d.getDate()); }
  // 'over' = chưa xong và đã quá hạn; 'soon' = chưa xong, hạn từ hôm nay đến hôm nay + dueDays; '' = còn xa hoặc đã xong
  function dueState(t, today, limit) {
    if (t.done) return '';
    if (t.date < today) return 'over';
    return t.date <= limit ? 'soon' : '';
  }
  // Con số trên tab "Lịch làm việc" = số việc chưa xong đã quá hạn + sắp đến hạn; chuyển đỏ nếu có việc quá hạn
  function refreshSchedBadge() {
    var today = todayIso(), limit = dueLimitIso(), over = 0, soon = 0;
    collectTasks().forEach(function (t) { var st = dueState(t, today, limit); if (st === 'over') over++; else if (st === 'soon') soon++; });
    var total = over + soon, b = el.tabSchedBadge;
    b.hidden = total === 0;
    b.textContent = total > 99 ? '99+' : String(total);
    b.classList.toggle('over', over > 0);
    var tip = soon + ' việc sắp đến hạn (trong ' + settings.dueDays + ' ngày tới)' + (over ? ' · ' + over + ' việc quá hạn' : '');
    b.title = tip;
    b.setAttribute('aria-label', tip);
    el.tabSchedule.title = total ? tip : 'Lịch làm việc: không có việc sắp đến hạn';
  }
  var badgeTimer = null;
  function refreshSchedBadgeSoon() { clearTimeout(badgeTimer); badgeTimer = setTimeout(refreshSchedBadge, 350); }



  /* ----- Ghi chú ngắn của từng công việc (lưu trong thuộc tính data-note của <span class="task">) ----- */
  var schedSel = new Set();      // các công việc đang được chọn: 'noteId:k'
  function escAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '&#10;'); }
  function setTaskNote(noteId, k, text) {
    var n = notes.find(function (x) { return x.id === noteId; });
    if (!n) return false;
    var cur = noteId === currentId, src = cur ? el.content.value : n.content, i = -1, hit = false;
    var out = String(src).replace(/<span\s+class="task"([^>]*)>/g, function (m, attrs) {
      i++;
      if (i !== k) return m;
      hit = true;
      return '<span class="task"' + attrs.replace(/\s*data-note="[^"]*"/, '') + (text ? ' data-note="' + escAttr(text) + '"' : '') + '>';
    });
    if (!hit) return false;
    var before = { content: n.content, updated: n.updated };
    if (cur) el.content.value = out; else { n.content = out; n.updated = Date.now(); }
    var chk = collectTasks().filter(function (t) { return t.noteId === noteId && t.k === k; })[0];
    if (!chk || chk.memo !== text) {                                  // không khớp: hoàn tác, không làm hỏng ghi chú
      if (cur) el.content.value = src; else { n.content = before.content; n.updated = before.updated; }
      return false;
    }
    if (cur) { renderPreview(); markChanged(); }
    else if (!persist()) { n.content = before.content; n.updated = before.updated; return false; }
    else renderList();
    return true;
  }

  /* ----- Chọn và xóa nhiều công việc ----- */
  // Bỏ đánh dấu công việc: <span class="task">chữ <time>…</time></span> → chữ (chữ được giữ lại, ngày và ghi chú ngắn bị bỏ)
  function unwrapTasks(src, ks) {
    var re = /<span\s+class="task"[^>]*>/g, m, i = -1, starts = [];
    while ((m = re.exec(src)) !== null) { i++; if (ks.has(i)) starts.push(m.index); }
    var out = src, removed = 0;
    for (var q = starts.length - 1; q >= 0; q--) {            // từ cuối về đầu để vị trí phía trước không bị lệch
      var st = starts[q], tag = /^<span\s+class="task"[^>]*>/.exec(out.slice(st));
      if (!tag) continue;
      var from = st + tag[0].length, sp = /<span\b[^>]*>|<\/span\s*>/gi, depth = 1, mm, close = -1, closeLen = 0;
      sp.lastIndex = from;
      while ((mm = sp.exec(out)) !== null) {
        if (mm[0].charAt(1) === '/') { depth--; if (!depth) { close = mm.index; closeLen = mm[0].length; break; } }
        else if (!/\/\s*>$/.test(mm[0])) depth++;
      }
      if (close < 0) continue;
      var inner = out.slice(from, close).replace(/[ \t]*<time\b[^>]*>[\s\S]*?<\/time>/gi, '');
      out = out.slice(0, st) + inner + out.slice(close + closeLen);
      removed++;
    }
    return { text: out, removed: removed };
  }
  function deleteSelectedTasks() {
    var keys = Array.from(schedSel);
    if (!keys.length) return;
    var byNote = {};
    keys.forEach(function (k) { var p = k.split(':'); (byNote[p[0]] = byNote[p[0]] || new Set()).add(+p[1]); });
    if (!confirm('Xóa ' + keys.length + ' công việc đã chọn khỏi Lịch làm việc?\n\nChữ trong ghi chú được giữ lại; chỉ bỏ ngày hạn, trạng thái hoàn thành và ghi chú ngắn của công việc. Thao tác này không thể hoàn tác (nên Sao lưu JSON trước nếu cần).')) return;
    var before = collectTasks().length, plan = [], total = 0;
    Object.keys(byNote).forEach(function (id) {
      var n = notes.find(function (x) { return x.id === id; });
      if (!n) return;
      var cur = id === currentId, src = cur ? el.content.value : n.content, r = unwrapTasks(src, byNote[id]);
      if (r.removed) { plan.push({ n: n, cur: cur, src: src, out: r.text, content: n.content, updated: n.updated }); total += r.removed; }
    });
    plan.forEach(function (p) { if (p.cur) el.content.value = p.out; else { p.n.content = p.out; p.n.updated = Date.now(); } });
    function revert() { plan.forEach(function (p) { if (p.cur) el.content.value = p.src; else { p.n.content = p.content; p.n.updated = p.updated; } }); }
    if (collectTasks().length !== before - total || total !== keys.length) { revert(); setStatus('Không xóa được: không khớp đúng các đoạn công việc trong ghi chú (có thể đã bị sửa tay). Dữ liệu được giữ nguyên.'); return; }
    var curPlan = plan.filter(function (p) { return p.cur; })[0];
    if (curPlan) { renderPreview(); markChanged(); clearTimeout(saveTimer); saveTimer = null; saveCurrent(); if (dirty) { revert(); renderPreview(); setStatus('Không lưu được thay đổi (bộ nhớ trình duyệt đầy hoặc bị chặn).'); return; } }
    if (plan.some(function (p) { return !p.cur; })) {
      if (!persist()) { revert(); if (curPlan) renderPreview(); setStatus('Không lưu được thay đổi (bộ nhớ trình duyệt đầy hoặc bị chặn).'); return; }
      renderList();
    }
    schedSel.clear();
    logEvent('xoa', 'Xóa ' + total + ' công việc khỏi Lịch làm việc', 'xoa-viec-' + Date.now());
    setStatus('Đã xóa ' + total + ' công việc khỏi Lịch làm việc.');
    renderSchedule();
  }
  function updateSchedSel(items) {
    var n = schedSel.size, all = el.schedBody.querySelectorAll('.c-sel input'), sa = document.getElementById('schedSelAll');
    var btn = document.getElementById('schedDelete');
    btn.disabled = n === 0;
    document.getElementById('schedSelCount').textContent = n ? '(' + n + ')' : '';
    sa.checked = items.length > 0 && n >= items.length;
    sa.indeterminate = n > 0 && n < items.length;
    sa.disabled = items.length === 0;
  }
  document.getElementById('schedDelete').addEventListener('click', deleteSelectedTasks);
  document.getElementById('schedSelAll').addEventListener('change', function () {
    var on = this.checked;
    schedSel.clear();
    if (on) collectTasks().forEach(function (t) { schedSel.add(t.noteId + ':' + t.k); });
    renderSchedule();
  });

  // Ô "Ghi chú": tên ghi chú (bấm để mở) + chủ đề, kèm nút ✏ để sửa ngay tại ô
  function fillNoteCell(td, it) {
    td.textContent = '';
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'sched-link';
    b.textContent = it.title;
    b.title = 'Mở ghi chú này';
    b.addEventListener('click', function () { setView('notes'); openNote(it.noteId); });
    var sub = document.createElement('div');
    sub.className = 'sched-topic';
    sub.textContent = 'Chủ đề: ' + it.topic;
    var ed = document.createElement('button');
    ed.type = 'button'; ed.className = 'sched-edit'; ed.textContent = '✏';
    ed.title = 'Sửa tên ghi chú và chủ đề'; ed.setAttribute('aria-label', 'Sửa ghi chú: ' + it.title);
    ed.addEventListener('click', function () { editNoteCell(td, it); });
    td.appendChild(b); td.appendChild(sub);
    if (it.memo) {
      var mm = document.createElement('div'); mm.className = 'sched-memo'; mm.textContent = it.memo;   // textContent: không bị coi là HTML
      mm.title = 'Bấm để sửa ghi chú ngắn'; mm.addEventListener('click', function () { editNoteCell(td, it, true); });
      td.appendChild(mm);
    } else {
      var ad = document.createElement('button'); ad.type = 'button'; ad.className = 'sched-memo-add'; ad.textContent = '＋ ghi chú ngắn';
      ad.addEventListener('click', function () { editNoteCell(td, it, true); });
      td.appendChild(ad);
    }
    td.appendChild(ed);
  }
  function editNoteCell(td, it, focusMemo) {
    var n = notes.find(function (x) { return x.id === it.noteId; });
    if (!n) return;
    var cur = n.id === currentId;
    var t0 = cur ? el.titleInput.value : (n.title || ''), p0 = cur ? el.topicInput.value.trim() : (n.topic || '').trim();
    td.textContent = '';
    var f = document.createElement('div'); f.className = 'sched-note-form';
    function field(lab, val, list) {
      var l = document.createElement('label'); l.textContent = lab;
      var i = document.createElement('input'); i.type = 'text'; i.value = val; i.maxLength = 200;
      if (list) i.setAttribute('list', list);
      l.appendChild(i); f.appendChild(l); return i;
    }
    var it1 = field('Tên ghi chú', t0), dl = document.createElement('datalist'); dl.id = 'schedTopicList';
    live().map(function (x) { return (x.topic || '').trim(); }).filter(function (x, i2, ar) { return x && ar.indexOf(x) === i2; }).sort().forEach(function (tp) {
      var o = document.createElement('option'); o.value = tp; dl.appendChild(o);
    });
    var it2 = field('Chủ đề (để trống = ' + NO_TOPIC + ')', p0, 'schedTopicList');
    var ml = document.createElement('label'); ml.textContent = 'Ghi chú ngắn của công việc này';
    var mt = document.createElement('textarea'); mt.value = it.memo || ''; mt.maxLength = 1000; mt.rows = 4; mt.placeholder = 'Nhập ghi chú ngắn… (Enter = xuống dòng)';
    ml.appendChild(mt); f.appendChild(ml);
    var hint = document.createElement('div'); hint.className = 'kbd-hint'; hint.textContent = 'Enter: xuống dòng · Ctrl+Enter: lưu · Esc: hủy'; f.appendChild(hint);
    var acts = document.createElement('div'); acts.className = 'acts';
    var ok = document.createElement('button'); ok.type = 'button'; ok.className = 'btn primary'; ok.textContent = '✔ Lưu';
    var no = document.createElement('button'); no.type = 'button'; no.className = 'btn'; no.textContent = '✕ Hủy';
    acts.appendChild(ok); acts.appendChild(no); f.appendChild(acts); f.appendChild(dl);
    td.appendChild(f);
    if (focusMemo) { mt.focus(); mt.setSelectionRange(mt.value.length, mt.value.length); } else { it1.focus(); it1.select(); }
    function cancel() { fillNoteCell(td, it); }
    function save() {
      var nt = it1.value.trim(), np = it2.value.trim(), nm = mt.value.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
      var metaChanged = !(nt === t0.trim() && np === p0), memoChanged = nm !== (it.memo || '');
      if (!metaChanged && !memoChanged) { cancel(); return; }
      if (memoChanged && !setTaskNote(it.noteId, it.k, nm)) { setStatus('Không lưu được ghi chú ngắn: không tìm thấy đúng đoạn công việc trong ghi chú (có thể đã bị sửa tay).'); return; }
      if (metaChanged) {
        if (!applyNoteMeta(it.noteId, nt, np)) { setStatus('Không lưu được thay đổi ghi chú (bộ nhớ trình duyệt đầy hoặc bị chặn).'); return; }
      } else if (it.noteId === currentId) { clearTimeout(saveTimer); saveTimer = null; saveCurrent(); }
      setStatus('Đã cập nhật ghi chú "' + (nt || '(Không tiêu đề)') + '"');
      renderSchedule();
    }
    ok.addEventListener('click', save); no.addEventListener('click', cancel);
    f.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey || ev.target !== mt)) { ev.preventDefault(); save(); }   // trong ô ghi chú ngắn: Enter = xuống dòng
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    });
  }
  // Ghi tên + chủ đề mới vào ghi chú (ghi chú đang mở: đi qua ô nhập và lưu như bình thường)
  function applyNoteMeta(noteId, title, topic) {
    var n = notes.find(function (x) { return x.id === noteId; });
    if (!n) return false;
    if (noteId === currentId) {
      var ot = el.titleInput.value, op = el.topicInput.value;
      el.titleInput.value = title; el.topicInput.value = topic;
      clearTimeout(saveTimer); saveTimer = null;
      saveCurrent();
      if (dirty) { el.titleInput.value = ot; el.topicInput.value = op; return false; }
      return true;
    }
    var before = { title: n.title, topic: n.topic, updated: n.updated };
    n.title = title; n.topic = topic; n.updated = Date.now();
    if (!persist()) { n.title = before.title; n.topic = before.topic; n.updated = before.updated; return false; }
    logEvent('luu', 'Sửa tên/chủ đề ghi chú "' + titleOf(n) + '" (từ Lịch làm việc)', 'luu-' + n.id);
    refreshTopics(); renderList();
    return true;
  }

  var schedColsApply = null;   // gán ở module đổi độ rộng cột

  // Ô "Ngày ghi chú": ngày tạo (dd/mm/yyyy) + nút ✏ để sửa ngày này. Giữ nguyên giờ-phút-giây gốc, chỉ đổi ngày.
  function parseVnDay(s) {
    var m = /^\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})\s*$/.exec(s);
    if (!m) return null;
    var d = +m[1], mo = +m[2], y = +m[3], t = new Date(y, mo - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d || y < 1990) return null;   // loại ngày không có thật (31/02…)
    return { d: d, mo: mo, y: y };
  }
  function fillDateCell(td, it) {
    td.textContent = '';
    td.classList.add('c-ndate-cell');
    var sp = document.createElement('span'); sp.className = 'nd-text';
    sp.textContent = it.created ? fmtDay(it.created) : '';
    if (it.created) td.title = 'Tạo lúc ' + z2(new Date(it.created).getHours()) + ':' + z2(new Date(it.created).getMinutes()) + ':' + z2(new Date(it.created).getSeconds()) + ' ' + fmtDay(it.created);
    var b = document.createElement('button'); b.type = 'button'; b.className = 'sched-edit nd-edit'; b.textContent = '✏';
    b.title = 'Sửa ngày tạo ghi chú'; b.setAttribute('aria-label', 'Sửa ngày ghi chú: ' + it.title);
    b.addEventListener('click', function () { editDateCell(td, it); });
    td.appendChild(sp); td.appendChild(b);
  }
  function editDateCell(td, it) {
    var n = notes.find(function (x) { return x.id === it.noteId; });
    if (!n) return;
    td.textContent = ''; td.removeAttribute('title');
    var f = document.createElement('div'); f.className = 'sched-note-form';
    var l = document.createElement('label'); l.textContent = 'Ngày (dd/mm/yyyy)';
    var i = document.createElement('input'); i.type = 'text'; i.inputMode = 'numeric'; i.maxLength = 10; i.placeholder = 'dd/mm/yyyy'; i.value = fmtDay(n.created);
    l.appendChild(i); f.appendChild(l);
    var err = document.createElement('div'); err.className = 'kbd-hint nd-err'; err.setAttribute('role', 'alert'); f.appendChild(err);
    var acts = document.createElement('div'); acts.className = 'acts';
    var ok = document.createElement('button'); ok.type = 'button'; ok.className = 'btn primary'; ok.textContent = '✔'; ok.title = 'Lưu ngày';
    var no = document.createElement('button'); no.type = 'button'; no.className = 'btn'; no.textContent = '✕'; no.title = 'Hủy';
    acts.appendChild(ok); acts.appendChild(no); f.appendChild(acts); td.appendChild(f);
    i.focus(); i.select();
    function cancel() { fillDateCell(td, it); }
    function save() {
      var p = parseVnDay(i.value);
      if (!p) { err.textContent = 'Ngày không hợp lệ. Nhập dạng dd/mm/yyyy, ví dụ 05/03/2026.'; i.focus(); return; }
      var old = new Date(n.created), t = new Date(p.y, p.mo - 1, p.d, old.getHours(), old.getMinutes(), old.getSeconds(), old.getMilliseconds());
      if (t.getTime() > Date.now() + 86400000) { err.textContent = 'Ngày tạo không thể ở tương lai.'; i.focus(); return; }
      if (fmtDay(t.getTime()) === fmtDay(n.created)) { cancel(); return; }
      var before = n.created;
      n.created = t.getTime();
      if (!persist()) { n.created = before; err.textContent = 'Không lưu được (bộ nhớ trình duyệt đầy hoặc bị chặn).'; return; }
      logEvent('luu', 'Sửa ngày tạo ghi chú "' + titleOf(n) + '": ' + fmtDay(before) + ' → ' + fmtDay(n.created), 'ngay-' + n.id);
      setStatus('Đã đổi ngày ghi chú "' + titleOf(n) + '" thành ' + fmtDay(n.created));
      renderSchedule();
    }
    ok.addEventListener('click', save); no.addEventListener('click', cancel);
    i.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); save(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    });
    i.addEventListener('input', function () { err.textContent = ''; });
  }

  function renderSchedule() {
    if (schedColsApply) schedColsApply();
    var items = sortTasks(collectTasks());
    var dueToday = todayIso(), dueLimit = dueLimitIso();
    el.schedBody.innerHTML = '';
    el.schedEmpty.hidden = items.length > 0;
    var nd = items.filter(function (t) { return t.done; }).length;
    el.schedCount.textContent = items.length ? items.length + ' công việc · ' + nd + ' đã hoàn thành' : '';
    renderSortHeader();
    refreshSchedBadge();
    var valid = new Set(items.map(function (t) { return t.noteId + ':' + t.k; }));
    schedSel.forEach(function (k) { if (!valid.has(k)) schedSel.delete(k); });   // bỏ chọn những việc không còn tồn tại
    items.forEach(function (it, i) {
      var tr = document.createElement('tr');
      var due = dueState(it, dueToday, dueLimit);
      if (it.done) tr.className = 'sched-done';
      else if (due) tr.className = 'sched-' + due;
      function cell(cls, text) { var td = document.createElement('td'); if (cls) td.className = cls; td.textContent = text; tr.appendChild(td); return td; }
      var key = it.noteId + ':' + it.k;
      var tdSel = document.createElement('td'); tdSel.className = 'c-sel';
      var sc = document.createElement('input'); sc.type = 'checkbox'; sc.className = 'sched-cb'; sc.checked = schedSel.has(key);
      sc.setAttribute('aria-label', 'Chọn công việc: ' + it.text);
      sc.addEventListener('change', function () { if (sc.checked) schedSel.add(key); else schedSel.delete(key); tr.classList.toggle('sched-row-sel', sc.checked); updateSchedSel(items); });
      tdSel.appendChild(sc); tr.appendChild(tdSel);
      if (schedSel.has(key)) tr.classList.add('sched-row-sel');
      cell('c-no', String(i + 1));
      var tdText = document.createElement('td');
      tdText.className = 'c-text';
      var bt = document.createElement('button');
      bt.type = 'button'; bt.className = 'sched-text';
      bt.textContent = it.text;                      // textContent: nội dung người dùng không bị coi là HTML
      bt.title = 'Bấm để đến đoạn này trong ghi chú';
      bt.addEventListener('click', function () { gotoTask(it.noteId, it.k); });
      tdText.appendChild(bt);
      tr.appendChild(tdText);
      cell('c-date', vnDate(it.date));
      var tdDone = document.createElement('td');
      tdDone.className = 'c-done';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = it.done;
      cb.className = 'sched-cb';
      cb.setAttribute('aria-label', 'Đã hoàn thành: ' + it.text);
      cb.addEventListener('change', function () {
        if (!setTaskDone(it.noteId, it.k, cb.checked)) {
          cb.checked = !cb.checked;
          setStatus('Không cập nhật được trạng thái: không tìm thấy đúng đoạn công việc trong ghi chú (có thể đã bị sửa tay).');
          return;
        }
        renderSchedule();
      });
      tdDone.appendChild(cb);
      tr.appendChild(tdDone);
      var td = document.createElement('td');
      td.className = 'sched-note-cell';
      fillNoteCell(td, it);
      tr.appendChild(td);
      var tdN = cell('c-ndate', '');
      fillDateCell(tdN, it);
      el.schedBody.appendChild(tr);
    });
    updateSchedSel(items);
  }

  document.getElementById('schedHead').addEventListener('click', function (ev) {
    var b = ev.target.closest('.sort-btn');
    if (!b) return;
    var k = b.getAttribute('data-sort');
    schedSort = (schedSort.key === k) ? { key: k, dir: schedSort.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: 'asc' };
    try { localStorage.setItem(SCHED_SORT_KEY, JSON.stringify(schedSort)); } catch (e) { /* chỉ áp dụng tạm thời */ }
    renderSchedule();
  });

  // Từ bảng Lịch làm việc: mở ghi chú chứa công việc, chọn đúng đoạn trong ô soạn thảo và cuộn Xem trước tới đoạn đó
  function gotoTask(noteId, k) {
    setView('notes');
    if (noteId !== currentId) openNote(noteId);
    if (noteId !== currentId) return;               // không mở được (ví dụ người dùng hủy khi hỏi lưu)
    window.requestAnimationFrame(function () {
      // 1) Xem trước: cuộn tới đoạn và nhấp nháy
      var spans = el.preview.querySelectorAll('span.task');
      var sp = spans[k];
      if (sp && panes.preview) {
        sp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        sp.classList.remove('task-flash');
        void sp.offsetWidth;
        sp.classList.add('task-flash');
        setTimeout(function () { sp.classList.remove('task-flash'); }, 2200);
      }
      // 2) Ô soạn thảo: bôi đen đúng đoạn <span class="task">…</span> và cuộn tới đó
      if (panes.code) {
        var ta = el.content, re = /<span\s+class="task"[^>]*>/g, m, i = -1, start = -1;
        while ((m = re.exec(ta.value)) !== null) { i++; if (i === k) { start = m.index; break; } }
        if (start >= 0) {
          var close = ta.value.indexOf('</span>', start);
          var end = close >= 0 ? close + 7 : start + m[0].length;
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(start, end);
          // đưa vùng chọn vào giữa khung: đo số dòng hiển thị bằng một bản sao ẩn của ô soạn thảo
          var mir = document.createElement('div'), cs = getComputedStyle(ta);
          ['fontFamily', 'fontSize', 'lineHeight', 'letterSpacing', 'whiteSpace', 'wordBreak', 'overflowWrap', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderLeftWidth', 'borderRightWidth', 'boxSizing'].forEach(function (p) { mir.style[p] = cs[p]; });
          mir.style.position = 'absolute'; mir.style.visibility = 'hidden'; mir.style.top = '0'; mir.style.left = '-9999px';
          mir.style.width = ta.clientWidth + 'px'; mir.style.height = 'auto';
          mir.style.whiteSpace = 'pre-wrap'; mir.style.overflowWrap = 'break-word';
          mir.textContent = ta.value.slice(0, start);
          var mark = document.createElement('span'); mark.textContent = '\u200b'; mir.appendChild(mark);
          document.body.appendChild(mir);
          var y = mark.offsetTop;
          document.body.removeChild(mir);
          ta.scrollTop = Math.max(0, y - ta.clientHeight / 3);
        }
      }
      setStatus('Đã chuyển tới công việc trong ghi chú.');
    });
  }

  function setView(v) {
    var main = document.querySelector('.main');
    if (!main || main.getAttribute('data-view') === v) { if (v === 'schedule') renderSchedule(); if (v === 'topics') renderTopicsTab(); return; }
    main.setAttribute('data-view', v);
    [['tabNotes', v === 'notes'], ['tabSchedule', v === 'schedule'], ['tabTopics', v === 'topics']].forEach(function (p) {
      el[p[0]].classList.toggle('active', p[1]);
      el[p[0]].setAttribute('aria-selected', String(p[1]));
    });
    if (v === 'schedule') renderSchedule();
    if (v === 'topics') renderTopicsTab(); else editingTopic = null;
    syncTocFab();
  }
  el.tabNotes.addEventListener('click', function () { setView('notes'); });
  el.tabSchedule.addEventListener('click', function () { setView('schedule'); });
  el.tabTopics.addEventListener('click', function () { setView('topics'); });

  function renderCal() {
    var months = collectTasks().reduce(function (o, t) { o[t.date] = (o[t.date] || 0) + 1; return o; }, {});
    el.calTitle.textContent = 'Tháng ' + (calMonth + 1) + ' / ' + calYear;
    el.calGrid.innerHTML = '';
    CAL_DOW.forEach(function (d) {
      var s = document.createElement('div'); s.className = 'cal-dow'; s.setAttribute('role', 'columnheader'); s.textContent = d; el.calGrid.appendChild(s);
    });
    var first = new Date(calYear, calMonth, 1);
    var offset = (first.getDay() + 6) % 7;                 // thứ Hai là cột đầu
    var days = new Date(calYear, calMonth + 1, 0).getDate();
    var today = new Date(), tIso = isoDate(today.getFullYear(), today.getMonth(), today.getDate());
    for (var i = 0; i < offset; i++) { var e = document.createElement('div'); e.className = 'cal-empty'; el.calGrid.appendChild(e); }
    for (var d = 1; d <= days; d++) {
      var iso = isoDate(calYear, calMonth, d);
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'cal-day';
      b.setAttribute('data-date', iso);
      b.textContent = String(d);
      var n = months[iso];
      if (iso === tIso) b.classList.add('today');
      if (n) { b.classList.add('has-task'); b.title = n + ' công việc đã hẹn ngày này'; }
      b.setAttribute('aria-label', 'Ngày ' + d + ' tháng ' + (calMonth + 1) + ' năm ' + calYear + (iso === tIso ? ' (hôm nay)' : ''));
      el.calGrid.appendChild(b);
    }
  }

  function closeCal() {
    el.calPopover.hidden = true;
    el.btnDate.setAttribute('aria-expanded', 'false');
  }
  function openCal() {
    var ta = el.content;
    calSel = { s: ta.selectionStart, e: ta.selectionEnd, text: ta.value.slice(ta.selectionStart, ta.selectionEnd) };
    var t = new Date();
    calYear = t.getFullYear(); calMonth = t.getMonth();
    var preview = calSel.text.replace(/\s+/g, ' ').trim();
    el.calHint.classList.toggle('warn', !preview);
    el.calHint.textContent = preview
      ? 'Công việc: “' + (preview.length > 60 ? preview.slice(0, 60) + '…' : preview) + '”'
      : 'Chưa bôi đen chữ: chỉ chèn ngày, không đưa vào Lịch làm việc.';
    renderCal();
    el.calPopover.hidden = false;
    el.calPopover.style.left = '0px';
    el.btnDate.setAttribute('aria-expanded', 'true');
    var r = el.calPopover.getBoundingClientRect();
    var over = r.right - (window.innerWidth - 8);
    if (over > 0) el.calPopover.style.left = -over + 'px';
    fitPopover(el.calPopover);
  }

  function insertDate(iso) {
    var ta = el.content;
    var s = calSel.s, e = calSel.e;
    var time = '<time datetime="' + iso + '">📅 ' + vnDate(iso) + '</time>';
    var hasText = calSel.text.replace(/\s+/g, ' ').trim() !== '';
    // Có chữ bôi đen: bọc thành một công việc (HTML nội tuyến); không có: chỉ chèn ngày
    var out = hasText ? '<span class="task">' + calSel.text.replace(/\s+$/, '') + ' ' + time + '</span>' : time;
    ta.focus();
    ta.setRangeText(out, s, e, 'end');
    afterEdit();
    setStatus(hasText ? 'Đã thêm công việc hạn ' + vnDate(iso) + ' vào Lịch làm việc.' : 'Đã chèn ngày ' + vnDate(iso) + ' (chưa bôi đen chữ nên không vào Lịch làm việc).');
  }

  el.btnDate.addEventListener('click', function () {
    if (!getCurrent() || !panes.code) return;
    if (el.calPopover.hidden) openCal(); else closeCal();
  });
  el.calPrev.addEventListener('click', function () { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } renderCal(); });
  el.calNext.addEventListener('click', function () { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } renderCal(); });
  el.calToday.addEventListener('click', function () {
    var t = new Date();
    closeCal();
    insertDate(isoDate(t.getFullYear(), t.getMonth(), t.getDate()));
  });
  el.calGrid.addEventListener('click', function (ev) {
    var b = ev.target.closest('.cal-day');
    if (!b) return;
    closeCal();
    insertDate(b.getAttribute('data-date'));
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.calPopover.hidden && !ev.target.closest('.cal-wrap')) closeCal();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !el.calPopover.hidden) { closeCal(); el.btnDate.focus(); }
  });

  /* ---------- Bootstrap: chèn nhanh thành phần ---------- */
  // CSS Bootstrap (bootstrap-css.js) nằm trong biến BS_CSS, đã giới hạn trong .bs-scope; chèn một lần vào trang.
  if (window.BS_CSS) {
    var bsStyle = document.createElement('style');
    bsStyle.id = 'bsStyle';
    bsStyle.textContent = window.BS_CSS;
    document.head.appendChild(bsStyle);
  }

  function bsTable() {
    var input = prompt('Kích thước bảng (số hàng x số cột, gồm hàng tiêu đề), ví dụ 4x3:', '4x3');
    if (input === null) return null;
    var m = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/i.exec(input);
    if (!m) { alert('Định dạng chưa đúng. Hãy nhập dạng 4x3.'); return null; }
    var rows = parseInt(m[1], 10), cols = parseInt(m[2], 10);
    if (rows < 1 || cols < 1 || rows > 30 || cols > 12) { alert('Số hàng 1–30, số cột 1–12.'); return null; }
    var th = '', td = '', c, r, body = '';
    for (c = 1; c <= cols; c++) { th += '<th>Cột ' + c + '</th>'; td += '<td></td>'; }
    for (r = 1; r < rows; r++) body += '      <tr>' + td + '</tr>\n';
    return '<div class="table-responsive mb-3">\n  <table class="table table-striped table-bordered table-hover">\n    <thead>\n      <tr>' + th +
      '</tr>\n    </thead>\n    <tbody>\n' + body + '    </tbody>\n  </table>\n</div>';
  }

  function simple(tpl, def, inline) { return { tpl: tpl, def: def, inline: !!inline }; }
  function alertItem(kind, label, chip) {
    var o = simple('<div class="alert alert-' + kind + '" role="alert">{sel}</div>', 'Nội dung thông báo');
    o.label = label; o.chip = chip; return o;
  }
  function btnItem(cls, label, chip) {
    var o = simple('<a class="btn ' + cls + '" href="{url}" role="button">{sel}</a>', 'Nút bấm', true);
    o.label = label; o.chip = chip; o.ask = 'url'; return o;
  }
  function badgeItem(kind, label, chip) {
    var o = simple('<span class="badge text-bg-' + kind + '">{sel}</span>', 'Nhãn', true);
    o.label = label; o.chip = chip; return o;
  }
  function blockItem(label, tpl, def) { var o = simple(tpl, def); o.label = label; return o; }

  var BS_GROUPS = [
    { title: 'Thông báo (alert)', items: [
      alertItem('info', 'Thông tin', '#0dcaf0'), alertItem('success', 'Thành công', '#198754'),
      alertItem('warning', 'Cảnh báo', '#ffc107'), alertItem('danger', 'Nguy hiểm', '#dc3545')] },
    { title: 'Nút (button)', items: [
      btnItem('btn-primary', 'Nút chính', '#0d6efd'), btnItem('btn-success', 'Nút xanh lá', '#198754'),
      btnItem('btn-outline-primary', 'Nút viền', '#0d6efd')] },
    { title: 'Nhãn (badge)', items: [
      badgeItem('primary', 'Nhãn xanh', '#0d6efd'), badgeItem('success', 'Nhãn xanh lá', '#198754'),
      badgeItem('danger', 'Nhãn đỏ', '#dc3545')] },
    { title: 'Khối nội dung', items: [
      blockItem('Thẻ (card)', '<div class="card mb-3" style="max-width: 24rem;">\n  <div class="card-header">Tiêu đề thẻ</div>\n  <div class="card-body">\n    <h5 class="card-title">Tiêu đề</h5>\n    <p class="card-text">{sel}</p>\n  </div>\n</div>', 'Nội dung thẻ.'),
      { label: 'Danh sách', list: true },
      blockItem('Thanh tiến độ', '<div class="progress mb-3" role="progressbar" aria-valuenow="60" aria-valuemin="0" aria-valuemax="100">\n  <div class="progress-bar" style="width: 60%">{sel}</div>\n</div>', '60%'),
      blockItem('Trích dẫn đẹp', '<figure>\n  <blockquote class="blockquote">\n    <p>{sel}</p>\n  </blockquote>\n  <figcaption class="blockquote-footer">Nguồn trích dẫn</figcaption>\n</figure>', 'Nội dung trích dẫn.'),
      blockItem('Đoạn nổi bật', '<p class="lead">{sel}</p>', 'Đoạn văn nổi bật, chữ lớn hơn bình thường.')] },
    { title: 'Bố cục', items: [
      blockItem('Lưới 2 cột', '<div class="container-fluid mb-3">\n  <div class="row g-2">\n    <div class="col-md-6"><div class="p-2 border rounded">{sel}</div></div>\n    <div class="col-md-6"><div class="p-2 border rounded">Cột 2</div></div>\n  </div>\n</div>', 'Cột 1'),
      blockItem('Lưới 3 cột', '<div class="container-fluid mb-3">\n  <div class="row g-2">\n    <div class="col-md-4"><div class="p-2 border rounded">{sel}</div></div>\n    <div class="col-md-4"><div class="p-2 border rounded">Cột 2</div></div>\n    <div class="col-md-4"><div class="p-2 border rounded">Cột 3</div></div>\n  </div>\n</div>', 'Cột 1'),
      { label: 'Bảng Bootstrap', table: true },
      { label: 'Hình đáp ứng', img: true }] }
  ];

  function buildBsPopover() {
    var pop = el.bsPopover;
    pop.innerHTML = '';
    var lab = document.createElement('label');
    lab.className = 'bs-switch';
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'bsToggle';
    var tx = document.createElement('span');
    tx.innerHTML = '<b>Dùng Bootstrap cho ghi chú này</b><small>Bật để Xem trước và tệp .html/PDF có định dạng Bootstrap (tệp xuất nhúng thêm ~260 KB CSS).</small>';
    lab.appendChild(cb);
    lab.appendChild(tx);
    pop.appendChild(lab);
    BS_GROUPS.forEach(function (g, gi) {
      var h = document.createElement('h4');
      h.textContent = g.title;
      pop.appendChild(h);
      var grid = document.createElement('div');
      grid.className = 'bs-items';
      g.items.forEach(function (it, ii) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'bs-item';
        b.setAttribute('data-bs-item', gi + ':' + ii);
        if (it.chip) b.style.setProperty('--chip', it.chip);
        var dot = document.createElement('i');
        var nm = document.createElement('span');
        nm.textContent = it.label;
        b.appendChild(dot);
        b.appendChild(nm);
        grid.appendChild(b);
      });
      pop.appendChild(grid);
    });
    cb.addEventListener('change', function () { setNoteBs(cb.checked); });
  }

  function syncBsToggle() {
    var n = getCurrent();
    var cb = document.getElementById('bsToggle');
    if (cb) cb.checked = !!(n && n.bs);
  }

  function setNoteBs(on) {
    var n = getCurrent();
    if (!n || !window.BS_CSS) return;
    n.bs = !!on;
    renderPreview();
    syncBsToggle();
    markChanged();
  }

  function bsInsert(it) {
    var n = getCurrent();
    if (!n || !panes.code) return;
    var ta = el.content;
    var sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    var text;
    if (it.table) {
      text = bsTable();
      if (text === null) return;
    } else if (it.list) {
      var lines = (sel || 'Mục 1\nMục 2\nMục 3').split(/\r?\n/).filter(function (l) { return l.trim(); });
      text = '<ul class="list-group mb-3">\n' + lines.map(function (l) { return '  <li class="list-group-item">' + l.trim() + '</li>'; }).join('\n') + '\n</ul>';
    } else if (it.img) {
      var src = prompt('Đường dẫn hình ảnh (URL hoặc tên tệp, ví dụ anh/hinh1.png):');
      if (!src) return;
      var alt = prompt('Mô tả ngắn cho hình (alt):', '') || '';
      text = '<img class="img-fluid rounded" src="' + esc(src.trim()) + '" alt="' + esc(alt) + '">';
      it = { inline: true };
    } else {
      var url = '';
      if (it.ask === 'url') {
        url = prompt('Địa chỉ liên kết của nút (URL):', 'https://');
        if (url === null) return;
      }
      text = it.tpl.replace('{url}', function () { return esc(url.trim() || '#'); }).replace('{sel}', function () { return sel || it.def; });
    }
    if (it.inline) insertText(text);
    else insertText(text + '\n');
    if (!n.bs) setNoteBs(true); // dùng thành phần Bootstrap thì tự bật Bootstrap cho ghi chú
  }

  function closeBs() {
    el.bsPopover.hidden = true;
    el.btnBs.setAttribute('aria-expanded', 'false');
  }
  function placeBsPop() {
    var pop = el.bsPopover; if (pop.hidden) return;
    var fr = el.btnBs.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
    var below = vh - fr.bottom - 12, above = fr.top - 12, useBelow = below >= Math.min(above, 420) || below >= above;
    pop.style.maxHeight = Math.max(160, Math.min(640, (useBelow ? below : above) - 6)) + 'px';
    var pr = pop.getBoundingClientRect();
    var left = Math.max(8, Math.min(fr.right - pr.width, vw - pr.width - 8));   // canh phải theo nút, không tràn màn hình
    var top = useBelow ? fr.bottom + 6 : Math.max(8, fr.top - 6 - pr.height);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function openBs() {
    closeBg();
    syncBsToggle();
    el.bsPopover.hidden = false;
    el.btnBs.setAttribute('aria-expanded', 'true');
    placeBsPop();
  }

  buildBsPopover();
  if (!window.BS_CSS) { el.btnBs.disabled = true; el.btnBs.title = 'Thiếu tệp bootstrap-css.js – hãy đặt tệp này cùng thư mục với index.html'; }
  el.btnBs.addEventListener('click', function () { if (el.bsPopover.hidden) openBs(); else closeBs(); });
  el.bsPopover.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-bs-item]');
    if (!b) return;
    var p = b.getAttribute('data-bs-item').split(':');
    closeBs();
    bsInsert(BS_GROUPS[+p[0]].items[+p[1]]);
  });
  document.addEventListener('pointerdown', function (ev) {
    if (!el.bsPopover.hidden && !ev.target.closest('.bs-wrap')) closeBs();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !el.bsPopover.hidden) { closeBs(); el.btnBs.focus(); }
  });


  /* --- Di chuyển nút nổi 🅱 Bootstrap (kéo thả; Alt+mũi tên; nhấp đúp để về chỗ cũ) --- */
  (function () {
    var wrap = document.getElementById('bsWrap'), btn = el.btnBs, KEY = 'ghichu-html.bsPos';
    var pos = null, dragged = false, drag = null;
    try { var sv = JSON.parse(localStorage.getItem(KEY) || 'null'); if (sv && isFinite(sv.left) && isFinite(sv.top)) pos = { left: +sv.left, top: +sv.top }; } catch (e) { pos = null; }
    function clamp(p) { return { left: Math.max(0, Math.min(p.left, window.innerWidth - 44)), top: Math.max(0, Math.min(p.top, window.innerHeight - 44)) }; }
    function apply() {
      if (pos) { pos = clamp(pos); wrap.classList.add('moved'); wrap.style.left = pos.left + 'px'; wrap.style.top = pos.top + 'px'; }
      else { wrap.classList.remove('moved'); wrap.style.left = ''; wrap.style.top = ''; }
      placeBsPop();
    }
    function save() { try { if (pos) localStorage.setItem(KEY, JSON.stringify(pos)); else localStorage.removeItem(KEY); } catch (e) { /* bỏ qua */ } }
    btn.addEventListener('pointerdown', function (e) {
      if (e.button || btn.disabled) return;
      var r = btn.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, l: r.left, t: r.top, moved: false };
      try { btn.setPointerCapture(e.pointerId); } catch (x) { /* bỏ qua */ }
    });
    btn.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true; wrap.classList.add('dragging');
      pos = clamp({ left: drag.l + dx, top: drag.t + dy });
      wrap.classList.add('moved'); wrap.style.left = pos.left + 'px'; wrap.style.top = pos.top + 'px'; placeBsPop();
    });
    function end(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      if (drag.moved) { dragged = true; save(); setTimeout(function () { dragged = false; }, 0); }
      wrap.classList.remove('dragging'); drag = null;
    }
    btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
    // chặn click mở menu ngay sau khi kéo (đăng ký ở pha capture, chạy trước trình xử lý mở menu)
    btn.addEventListener('click', function (e) { if (dragged) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    btn.addEventListener('dblclick', function () { pos = null; save(); apply(); });
    btn.addEventListener('keydown', function (e) {
      if (!e.altKey || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
      e.preventDefault();
      var r = btn.getBoundingClientRect(), s = e.shiftKey ? 40 : 10;
      pos = clamp({ left: r.left + (e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0), top: r.top + (e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0) });
      apply(); save();
    });
    window.addEventListener('resize', apply);
    window.addEventListener('scroll', placeBsPop, true);
    apply();
  })();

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
    live().forEach(function (n) { var t = n.topic && n.topic.trim(); if (t) counts[t] = (counts[t] || 0) + 1; });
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
    var dd = parseInt(s.dueDays, 10);
    settings.dueDays = isNaN(dd) ? 3 : Math.min(365, Math.max(0, dd));   // số ngày coi là "sắp đến hạn"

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
  // Nút Lưu luôn hiện cạnh nhóm Xuất: mờ + không bấm được khi không có thay đổi; sáng khi có thay đổi chưa lưu
  // (tự động lưu bật: sáng trong thời gian chờ lưu ~0,5 giây; tắt tự động lưu: sáng đến khi bấm Lưu)
  function updateSaveButton() {
    var pending = (dirty || !!saveTimer) && !!getCurrent();
    el.btnSave.hidden = false;
    el.btnSave.disabled = !pending;
    el.btnSave.className = 'btn btn-save' + (pending ? ' btn-primary' : '');
    el.btnSave.textContent = '💾 Lưu';
    el.btnSave.title = pending ? 'Lưu ghi chú (Ctrl+S)' : 'Không có thay đổi cần lưu';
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
      else if (incoming.updated > notes[idx].updated || (notes[idx].trashed && !incoming.trashed && incoming.updated >= notes[idx].updated)) { notes[idx] = incoming; updated++; } // thêm: đưa lại ghi chú đã bị chuyển vào thùng rác sau lần sao lưu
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

  /* ---------- Cấu hình: số ngày "sắp đến hạn" của Lịch làm việc ---------- */
  el.dueDaysInput.addEventListener('change', function () {
    var v = parseInt(el.dueDaysInput.value, 10);
    if (isNaN(v)) v = settings.dueDays;
    v = Math.min(365, Math.max(0, v));
    el.dueDaysInput.value = v;
    if (v === settings.dueDays) return;
    settings.dueDays = v;
    saveSettings();
    refreshSchedBadge();
    if (el.schedulePane && !el.schedulePane.hidden) renderSchedule();
    logEvent('cauhinh', 'Số ngày sắp đến hạn của Lịch làm việc: ' + v);
  });
  // Qua ngày mới hoặc quay lại tab trình duyệt: tính lại
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshSchedBadge(); });
  setInterval(refreshSchedBadge, 60000);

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
    reopenCurrent();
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
    el.dueDaysInput.value = settings.dueDays;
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
  el.content.addEventListener('input', function () { renderPreview(); markChanged(); refreshSchedBadgeSoon(); });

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

  /* ---------- Cấu hình nút trong popup định dạng (⚙ Cấu hình) ----------
     Lưu riêng ở localStorage 'ghichu-html.toolbtns': { hidden: [khóa nút đang ẩn], custom: [nút tự tạo] }.
     Nút có sẵn chỉ ẨN/HIỆN (không xóa hẳn để luôn khôi phục được); nút tự tạo có thể sửa/xóa.
     Nút tự tạo gồm: icon, tên gợi ý, loại (thẻ HTML | Bootstrap), mã mẫu có {sel} = chữ đang bôi đen. */
  (function () {
    var TB_KEY = 'ghichu-html.toolbtns';
    var cfg = { hidden: [], custom: [] };
    var editingId = null;

    function cleanCustom(c) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string') return null;
      var icon = String(c.icon || '').trim().slice(0, 8), title = String(c.title || '').trim().slice(0, 60), tpl = String(c.tpl || '');
      if (!icon || !title || !tpl.trim()) return null;
      return { id: c.id, icon: icon, title: title, kind: c.kind === 'bs' ? 'bs' : 'html', tpl: tpl.slice(0, 5000), def: String(c.def || '').slice(0, 200) };
    }
    function load() {
      try {
        var o = JSON.parse(localStorage.getItem(TB_KEY) || 'null');
        if (o && typeof o === 'object') {
          if (Array.isArray(o.hidden)) cfg.hidden = o.hidden.filter(function (k) { return typeof k === 'string'; });
          if (Array.isArray(o.custom)) cfg.custom = o.custom.map(cleanCustom).filter(Boolean);
        }
      } catch (e) { /* dùng mặc định */ }
    }
    function save() {
      try { localStorage.setItem(TB_KEY, JSON.stringify(cfg)); }
      catch (e) { alert('Không lưu được cấu hình nút (trình duyệt chặn bộ nhớ). Thay đổi chỉ có tác dụng đến khi tải lại trang.'); }
    }

    // Danh sách nút có sẵn (đọc từ giao diện hiện có để không phải khai báo lặp)
    function builtins() {
      var out = [];
      Array.prototype.forEach.call(el.toolbar.querySelectorAll('button[data-tag]'), function (b) {
        out.push({ key: 'h:' + b.getAttribute('data-tag'), group: 'Thẻ HTML', label: b.textContent.trim(), title: b.title, nodes: [b] });
      });
      var cal = el.toolbar.querySelector('.cal-wrap'), bg = el.toolbar.querySelector('.bg-wrap'), bs = el.toolbar.querySelector('.bs-wrap');
      if (cal) out.push({ key: 'x:date', group: 'Thẻ HTML', label: '🕒 Ngày', title: 'Chọn ngày hoàn thành', nodes: [cal] });
      if (bg) out.push({ key: 'x:bg', group: 'Nâng cao', label: '🎨 Nền', title: 'Màu nền trang HTML', nodes: [bg] });
      if (bs) out.push({ key: 'x:bs', group: 'Nâng cao', label: '🅱 Bootstrap', title: 'Menu chèn thành phần Bootstrap', nodes: [bs] });
      BS_GROUPS.forEach(function (g, gi) {
        g.items.forEach(function (it, ii) {
          var b = el.bsPopover.querySelector('[data-bs-item="' + gi + ':' + ii + '"]');
          if (b) out.push({ key: 'b:' + it.label, group: 'Mẫu trong menu Bootstrap – ' + g.title, label: it.label, title: it.label, nodes: [b] });
        });
      });
      return out;
    }

    // Nhóm nút tự tạo trong thanh định dạng
    var grp = document.createElement('div');
    grp.className = 'tb-group';
    grp.id = 'tbCustom';
    grp.setAttribute('role', 'group');
    grp.setAttribute('aria-label', 'Nút tự tạo');
    el.toolbar.insertBefore(grp, el.toolbar.querySelector('.tb-advanced'));

    function isHidden(key) { return cfg.hidden.indexOf(key) !== -1; }

    function applyToolbar() {
      builtins().forEach(function (b) {
        var off = isHidden(b.key);
        b.nodes.forEach(function (n) { n.classList.toggle('tb-off', off); });
      });
      // tiêu đề nhóm trong menu Bootstrap: ẩn khi mọi mẫu của nhóm đều ẩn
      Array.prototype.forEach.call(el.bsPopover.querySelectorAll('h4'), function (h) {
        var grid = h.nextElementSibling, any = false;
        if (grid) Array.prototype.forEach.call(grid.children, function (c) { if (!c.classList.contains('tb-off')) any = true; });
        h.classList.toggle('tb-off', !any);
      });
      grp.innerHTML = '';
      cfg.custom.forEach(function (c) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'tb-custom';
        b.setAttribute('data-cust', c.id);
        b.textContent = c.icon;
        b.title = c.title + (c.kind === 'bs' ? ' (Bootstrap)' : ' (thẻ HTML)');
        b.setAttribute('aria-label', c.title);
        b.disabled = !panes.code;
        b.classList.toggle('tb-off', isHidden('c:' + c.id));
        grp.appendChild(b);
      });
      var anyShown = cfg.custom.some(function (c) { return !isHidden('c:' + c.id); });
      grp.classList.toggle('tb-off', !anyShown);
    }

    function insertCustom(c) {
      var n = getCurrent();
      if (!n || !panes.code) return;
      var ta = el.content;
      var sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      insertText(c.tpl.replace(/\{sel\}/g, function () { return sel || c.def; }));
      if (c.kind === 'bs' && !n.bs) setNoteBs(true); // nút Bootstrap: tự bật Bootstrap cho ghi chú
    }
    el.toolbar.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-cust]');
      if (!b) return;
      var id = b.getAttribute('data-cust');
      var c = cfg.custom.filter(function (x) { return x.id === id; })[0];
      if (c) insertCustom(c);
    });

    /* ----- Giao diện trong hộp Cấu hình ----- */
    var $ = function (id) { return document.getElementById(id); };
    var listEl = $('tbCfgList');

    function mkRow(key, labelText, titleText, extra) {
      var row = document.createElement('div');
      row.className = 'tbcfg-row';
      var lab = document.createElement('label');
      lab.className = 'tbcfg-show';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !isHidden(key);
      cb.setAttribute('data-key', key);
      cb.setAttribute('aria-label', 'Hiện nút ' + (titleText || labelText));
      var ic = document.createElement('span');
      ic.className = 'tbcfg-icon';
      ic.textContent = labelText;
      var nm = document.createElement('span');
      nm.className = 'tbcfg-name';
      nm.textContent = titleText || '';
      lab.appendChild(cb); lab.appendChild(ic); lab.appendChild(nm);
      row.appendChild(lab);
      if (extra) row.appendChild(extra);
      return row;
    }

    function renderList() {
      listEl.innerHTML = '';
      var lastGroup = null;
      function head(t) { var h = document.createElement('h4'); h.className = 'tbcfg-head'; h.textContent = t; listEl.appendChild(h); }
      builtins().forEach(function (b) {
        if (b.group !== lastGroup) { head(b.group); lastGroup = b.group; }
        listEl.appendChild(mkRow(b.key, b.label, b.title));
      });
      head('Nút tự tạo');
      if (!cfg.custom.length) {
        var e = document.createElement('p'); e.className = 'hint'; e.textContent = 'Chưa có nút tự tạo. Điền biểu mẫu bên dưới để thêm.'; listEl.appendChild(e);
      }
      cfg.custom.forEach(function (c) {
        var acts = document.createElement('span');
        acts.className = 'tbcfg-acts';
        var kind = document.createElement('small'); kind.className = 'tbcfg-kind'; kind.textContent = c.kind === 'bs' ? 'Bootstrap' : 'HTML';
        var be = document.createElement('button'); be.type = 'button'; be.className = 'btn'; be.textContent = 'Sửa'; be.setAttribute('data-edit', c.id);
        var bd = document.createElement('button'); bd.type = 'button'; bd.className = 'btn btn-danger'; bd.textContent = 'Xóa'; bd.setAttribute('data-del', c.id);
        acts.appendChild(kind); acts.appendChild(be); acts.appendChild(bd);
        listEl.appendChild(mkRow('c:' + c.id, c.icon, c.title, acts));
      });
    }

    listEl.addEventListener('change', function (ev) {
      var cb = ev.target.closest('input[data-key]');
      if (!cb) return;
      var k = cb.getAttribute('data-key'), i = cfg.hidden.indexOf(k);
      if (cb.checked && i !== -1) cfg.hidden.splice(i, 1);
      if (!cb.checked && i === -1) cfg.hidden.push(k);
      save(); applyToolbar();
    });
    listEl.addEventListener('click', function (ev) {
      var bd = ev.target.closest('[data-del]'), be = ev.target.closest('[data-edit]');
      if (bd) {
        var id = bd.getAttribute('data-del');
        var c = cfg.custom.filter(function (x) { return x.id === id; })[0];
        if (!c || !confirm('Xóa nút "' + c.title + '"? Các ghi chú đã chèn bằng nút này không bị ảnh hưởng.')) return;
        cfg.custom = cfg.custom.filter(function (x) { return x.id !== id; });
        cfg.hidden = cfg.hidden.filter(function (k) { return k !== 'c:' + id; });
        if (editingId === id) resetForm();
        save(); applyToolbar(); renderList();
      } else if (be) {
        var c2 = cfg.custom.filter(function (x) { return x.id === be.getAttribute('data-edit'); })[0];
        if (!c2) return;
        editingId = c2.id;
        $('tbcIcon').value = c2.icon; $('tbcTitle').value = c2.title; $('tbcKind').value = c2.kind; $('tbcTpl').value = c2.tpl; $('tbcDef').value = c2.def;
        $('tbcSave').textContent = '💾 Lưu thay đổi'; $('tbcCancel').hidden = false;
        $('tbcIcon').focus();
      }
    });

    function resetForm() {
      editingId = null;
      ['tbcIcon', 'tbcTitle', 'tbcTpl', 'tbcDef'].forEach(function (id) { $(id).value = ''; });
      $('tbcKind').value = 'html';
      $('tbcSave').textContent = '＋ Thêm nút';
      $('tbcCancel').hidden = true;
      $('tbcMsg').textContent = '';
    }
    $('tbcCancel').addEventListener('click', resetForm);
    $('tbcSave').addEventListener('click', function () {
      var msg = $('tbcMsg');
      var icon = $('tbcIcon').value.trim(), title = $('tbcTitle').value.trim(), tpl = $('tbcTpl').value;
      if (!icon) { msg.textContent = 'Hãy nhập icon (ký tự hoặc emoji, tối đa 8 ký tự).'; $('tbcIcon').focus(); return; }
      if (!title) { msg.textContent = 'Hãy nhập tên gợi ý cho nút.'; $('tbcTitle').focus(); return; }
      if (!tpl.trim()) { msg.textContent = 'Hãy nhập mã thẻ mẫu, ví dụ <mark>{sel}</mark>.'; $('tbcTpl').focus(); return; }
      var kind = $('tbcKind').value === 'bs' ? 'bs' : 'html';
      var obj = cleanCustom({ id: editingId || ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), icon: icon, title: title, kind: kind, tpl: tpl, def: $('tbcDef').value });
      if (!obj) { msg.textContent = 'Dữ liệu không hợp lệ.'; return; }
      if (editingId) cfg.custom = cfg.custom.map(function (x) { return x.id === editingId ? obj : x; });
      else cfg.custom.push(obj);
      var wasEdit = !!editingId;
      save(); applyToolbar(); renderList(); resetForm();
      msg.textContent = wasEdit ? 'Đã lưu thay đổi.' : 'Đã thêm nút "' + obj.title + '" vào popup định dạng.';
    });
    $('tbCfgShowAll').addEventListener('click', function () { cfg.hidden = []; save(); applyToolbar(); renderList(); });
    $('tbCfgHideAll').addEventListener('click', function () {
      cfg.hidden = builtins().map(function (b) { return b.key; }).concat(cfg.custom.map(function (c) { return 'c:' + c.id; }));
      save(); applyToolbar(); renderList();
    });

    // Xuất / nhập cấu hình nút ra tệp JSON
    $('tbCfgExport').addEventListener('click', function () {
      var payload = { app: 'web_note_job', type: 'toolbtns', version: 1, exported: new Date().toISOString(), hidden: cfg.hidden, custom: cfg.custom };
      var d = new Date(), pad = function (x) { return (x < 10 ? '0' : '') + x; };
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
      a.download = 'web_note_job-nut-dinh-dang-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      $('tbcMsg').textContent = 'Đã xuất ' + cfg.custom.length + ' nút tự tạo và ' + cfg.hidden.length + ' nút đang ẩn.';
    });
    $('tbCfgImport').addEventListener('click', function () { $('tbCfgFile').value = ''; $('tbCfgFile').click(); });
    $('tbCfgFile').addEventListener('change', function () {
      var f = $('tbCfgFile').files[0], msg = $('tbcMsg');
      if (!f) return;
      var r = new FileReader();
      r.onerror = function () { msg.textContent = 'Không đọc được tệp.'; };
      r.onload = function () {
        var o;
        try { o = JSON.parse(String(r.result).replace(/^\uFEFF/, '')); } catch (e) { msg.textContent = 'Tệp không phải JSON hợp lệ. Cấu hình hiện tại giữ nguyên.'; return; }
        if (!o || typeof o !== 'object' || o.type !== 'toolbtns' || !Array.isArray(o.hidden) || !Array.isArray(o.custom)) {
          msg.textContent = 'Tệp không phải cấu hình nút của web_note_job (thiếu type "toolbtns", hidden, custom). Cấu hình hiện tại giữ nguyên.'; return;
        }
        var custom = o.custom.map(cleanCustom).filter(Boolean), skipped = o.custom.length - custom.length;
        var seen = {}; custom = custom.filter(function (c) { if (seen[c.id]) return false; seen[c.id] = 1; return true; });
        var hidden = o.hidden.filter(function (k) { return typeof k === 'string' && k.length < 200; });
        if (!confirm('Nhập cấu hình từ "' + f.name + '"?\n\n• ' + custom.length + ' nút tự tạo, ' + hidden.length + ' nút ẩn' +
            (skipped ? '\n• ' + skipped + ' mục không hợp lệ sẽ bị bỏ qua' : '') +
            '\n\nCấu hình nút hiện tại (' + cfg.custom.length + ' nút tự tạo) sẽ bị thay thế.')) { msg.textContent = 'Đã hủy nhập.'; return; }
        cfg.custom = custom; cfg.hidden = hidden;
        save(); applyToolbar(); renderList(); resetForm();
        msg.textContent = 'Đã nhập ' + custom.length + ' nút tự tạo và ' + hidden.length + ' nút ẩn' + (skipped ? ' (bỏ qua ' + skipped + ' mục lỗi)' : '') + '.';
      };
      r.readAsText(f, 'utf-8');
    });

    load();
    applyToolbar();
    renderList();
    resetForm();
    el.btnSettings.addEventListener('click', function () { renderList(); });
  })();


  /* ---------- Tô nền các thẻ HTML trong ô soạn thảo ----------
     <textarea> không tô màu từng đoạn được, nên đặt một lớp <pre> nằm SAU ô nhập, cùng phông/cỡ chữ/khoảng đệm,
     chữ trong suốt; chỉ các thẻ <...> và chú thích <!-- --> được bọc <mark> có màu nền. Chữ vẫn do textarea vẽ
     (nên bút/bàn phím/IME/chọn chữ hoạt động như cũ). Lớp này đồng bộ cuộn và độ rộng thanh cuộn. */
  (function () {
    var ta = el.content;
    var wrap = document.createElement('div');
    wrap.className = 'code-wrap';
    var pre = document.createElement('pre');
    pre.className = 'hl';
    pre.setAttribute('aria-hidden', 'true');
    ta.parentNode.insertBefore(wrap, ta);
    wrap.appendChild(pre);
    wrap.appendChild(ta);
    var TAG_RE = /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z][^<>]*(?:>|$)/g;
    function esc(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    function sync() {
      var v = ta.value, out = '', last = 0, m;
      TAG_RE.lastIndex = 0;
      while ((m = TAG_RE.exec(v))) {
        out += esc(v.slice(last, m.index)) + '<mark class="' + (m[0].charAt(1) === '!' ? 'hl-cmt' : 'hl-tag') + '">' + esc(m[0]) + '</mark>';
        last = m.index + m[0].length;
        if (m[0].length === 0) TAG_RE.lastIndex++;
      }
      pre.innerHTML = out + esc(v.slice(last)) + (v.charAt(v.length - 1) === '\n' ? ' ' : '');   // dòng trống cuối (sau Enter) vẫn chiếm chỗ như trong textarea
      pre.style.paddingRight = (12 + Math.max(0, ta.offsetWidth - ta.clientWidth)) + 'px';   // thanh cuộn của textarea chiếm chỗ
      pre.scrollTop = ta.scrollTop;
    }
    // Gán .value / setRangeText bằng mã (mở ghi chú, bọc thẻ, chèn mẫu…) không phát sinh sự kiện input: bắt riêng
    var desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    Object.defineProperty(ta, 'value', { configurable: true, get: function () { return desc.get.call(ta); },
      set: function (x) { desc.set.call(ta, x); sync(); } });
    var srt = ta.setRangeText;
    ta.setRangeText = function () { var r = srt.apply(ta, arguments); sync(); return r; };
    ta.addEventListener('input', sync);
    ta.addEventListener('scroll', function () { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; });
    if (window.ResizeObserver) new ResizeObserver(sync).observe(ta); else window.addEventListener('resize', sync);
    sync();
  })();

  /* ---------- Tab "Quản lý chủ đề" ----------
     Chủ đề vốn chỉ là chuỗi gắn với từng ghi chú. Thêm một sổ chủ đề riêng ('ghichu-html.topics'):
       created – chủ đề tạo sẵn (có thể chưa có ghi chú nào)
       hidden  – chủ đề bị ẩn: ghi chú thuộc chủ đề đó không hiện ở danh sách bên trái và chủ đề không hiện trong ô lọc / gợi ý
                 (ghi chú KHÔNG bị xóa; ghi chú đang mở vẫn hiện để không "biến mất" khi đang sửa; Lịch làm việc không bị ảnh hưởng)
     Xóa chủ đề: các ghi chú thuộc chủ đề (kể cả trong thùng rác) chuyển sang "Chưa phân loại", ghi chú không bị xóa. */
  var TOPICS_KEY = 'ghichu-html.topics';
  var topicReg = { created: [], hidden: [] };
  var TOPIC_MAX = 60;
  var editingTopic = null;   // tên chủ đề đang được sửa trong bảng (null = không có)

  function loadTopicReg() {
    try {
      var o = JSON.parse(localStorage.getItem(TOPICS_KEY) || 'null');
      if (o && typeof o === 'object') {
        var clean = function (a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string' && x.trim() && x.length <= 200; }).map(function (x) { return x.trim(); }) : []; };
        topicReg.created = Array.from(new Set(clean(o.created)));
        topicReg.hidden = Array.from(new Set(clean(o.hidden)));
      }
    } catch (e) { /* dùng mặc định */ }
  }
  function saveTopicReg() {
    try { localStorage.setItem(TOPICS_KEY, JSON.stringify(topicReg)); }
    catch (e) { setStatus('Không lưu được danh sách chủ đề: ' + e.message, true); }
  }
  function isTopicHidden(name) { return !!name && topicReg.hidden.indexOf(name) !== -1; }
  // Gom theo tên không phân biệt hoa/thường để tránh tạo trùng "Tin 7" và "tin 7"
  function sameTopic(a, b) { return a.toLowerCase() === b.toLowerCase(); }

  // Mọi chủ đề: từ ghi chú (kể cả thùng rác) + chủ đề tạo sẵn
  function topicStats() {
    var map = new Map();
    function touch(name) { if (!map.has(name)) map.set(name, { name: name, live: 0, trash: 0, created: false }); return map.get(name); }
    notes.forEach(function (n) {
      var t = n.topic && n.topic.trim();
      if (!t) return;
      var o = touch(t);
      if (n.trashed) o.trash++; else o.live++;
    });
    topicReg.created.forEach(function (t) { touch(t).created = true; });
    return Array.from(map.values()).sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
  }

  function renderTopicsTab() {
    var rows = topicStats();
    el.topicMgrBody.innerHTML = '';
    el.topicMgrEmpty.hidden = rows.length > 0;
    var hiddenCount = 0;
    rows.forEach(function (r, i) {
      var hid = isTopicHidden(r.name);
      if (hid) hiddenCount++;
      var tr = document.createElement('tr');
      if (hid) tr.className = 'tm-hidden';
      function cell(cls, text) { var td = document.createElement('td'); td.className = cls; td.textContent = text; tr.appendChild(td); return td; }
      cell('c-no', String(i + 1));
      if (editingTopic === r.name) {
        var tdE = document.createElement('td');
        tdE.className = 'tm-name tm-editing';
        var inp = document.createElement('input');
        inp.type = 'text'; inp.className = 'input tm-edit-input'; inp.maxLength = TOPIC_MAX; inp.value = r.name; inp.autocomplete = 'off';
        inp.setAttribute('data-edit-input', r.name);
        inp.setAttribute('aria-label', 'Tên mới của chủ đề ' + r.name);
        tdE.appendChild(inp);
        tr.appendChild(tdE);
      } else cell('tm-name', r.name);
      cell('tm-count', r.live + (r.trash ? ' (+' + r.trash + ' ở thùng rác)' : ''));
      var tdShow = document.createElement('td');
      tdShow.className = 'tm-show';
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = !hid;
      cb.setAttribute('data-topic', r.name);
      cb.setAttribute('aria-label', (hid ? 'Hiện' : 'Ẩn') + ' chủ đề ' + r.name);
      var lb = document.createElement('span'); lb.className = 'tm-state'; lb.textContent = hid ? 'Đang ẩn' : 'Đang hiện';
      tdShow.appendChild(cb); tdShow.appendChild(lb);
      tr.appendChild(tdShow);
      var tdDel = document.createElement('td');
      tdDel.className = 'tm-acts';
      function iconBtn(cls, text, attr, val, title) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'btn tm-ib ' + cls; b.textContent = text; b.setAttribute(attr, val); b.title = title; b.setAttribute('aria-label', title);
        tdDel.appendChild(b); return b;
      }
      if (editingTopic === r.name) {
        iconBtn('tm-ok', '✔', 'data-save-topic', r.name, 'Lưu tên mới (Enter)');
        iconBtn('', '✖', 'data-cancel-topic', r.name, 'Hủy sửa (Esc)');
      } else {
        iconBtn('', '✏', 'data-edit-topic', r.name, 'Sửa tên chủ đề "' + r.name + '"');
        iconBtn('btn-danger', '🗑', 'data-del-topic', r.name, 'Xóa chủ đề "' + r.name + '" (ghi chú chuyển sang "' + NO_TOPIC + '")');
      }
      tr.appendChild(tdDel);
      el.topicMgrBody.appendChild(tr);
    });
    el.topicMgrCount.textContent = rows.length + ' chủ đề' + (hiddenCount ? ' · ' + hiddenCount + ' đang ẩn' : '');
  }

  function afterTopicChange() {
    saveTopicReg();
    refreshTopics();
    renderList();
    renderTopicsTab();
  }

  function createTopic(raw) {
    var name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!name) return 'Hãy nhập tên chủ đề.';
    if (name.length > TOPIC_MAX) return 'Tên chủ đề tối đa ' + TOPIC_MAX + ' ký tự.';
    if (sameTopic(name, NO_TOPIC)) return '"' + NO_TOPIC + '" là mục có sẵn dành cho ghi chú chưa có chủ đề.';
    var exist = topicStats().filter(function (t) { return sameTopic(t.name, name); })[0];
    if (exist) return 'Chủ đề "' + exist.name + '" đã có.';
    topicReg.created.push(name);
    logEvent('cauhinh', 'Tạo chủ đề "' + name + '"');
    afterTopicChange();
    return '';
  }

  function deleteTopic(name) {
    var st = topicStats().filter(function (t) { return t.name === name; })[0];
    if (!st) return;
    if (editingTopic === name) editingTopic = null;
    var cur = getCurrent();
    var curIn = cur && cur.topic.trim() === name;
    var msg = 'Xóa chủ đề "' + name + '"?\n';
    if (st.live || st.trash) msg += '\n• ' + st.live + ' ghi chú' + (st.trash ? ' (+' + st.trash + ' trong thùng rác)' : '') + ' thuộc chủ đề này sẽ chuyển sang "' + NO_TOPIC + '". Ghi chú KHÔNG bị xóa.';
    else msg += '\nChủ đề chưa có ghi chú nào.';
    if (!confirm(msg)) return;
    if (curIn && !ensureSaved('Ghi chú đang mở có thay đổi chưa lưu.')) return;
    var now = Date.now(), changed = 0;
    notes.forEach(function (n) {
      if (n.topic && n.topic.trim() === name) { n.topic = ''; n.updated = now; changed++; }
    });
    topicReg.created = topicReg.created.filter(function (t) { return t !== name; });
    topicReg.hidden = topicReg.hidden.filter(function (t) { return t !== name; });
    if (changed) persist();
    if (curIn) el.topicInput.value = '';
    logEvent('xoa', 'Xóa chủ đề "' + name + '"' + (changed ? ' (' + changed + ' ghi chú chuyển sang ' + NO_TOPIC + ')' : ''));
    afterTopicChange();
    setStatus('Đã xóa chủ đề "' + name + '".');
  }

  // Đổi tên chủ đề: mọi ghi chú (kể cả trong thùng rác) mang tên cũ chuyển sang tên mới; trạng thái ẩn đi theo tên mới.
  // Trả về chuỗi lỗi, hoặc '' nếu thành công.
  function renameTopic(oldName, raw) {
    var name = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!name) return 'Tên chủ đề không được để trống.';
    if (name.length > TOPIC_MAX) return 'Tên chủ đề tối đa ' + TOPIC_MAX + ' ký tự.';
    if (sameTopic(name, NO_TOPIC)) return '"' + NO_TOPIC + '" là mục có sẵn dành cho ghi chú chưa có chủ đề.';
    if (name === oldName) return '';        // không đổi gì
    var dup = topicStats().filter(function (t) { return t.name !== oldName && sameTopic(t.name, name); })[0];
    if (dup) return 'Đã có chủ đề "' + dup.name + '". Hãy chọn tên khác.';
    var cur = getCurrent();
    var curIn = cur && cur.topic.trim() === oldName;
    if (curIn && !ensureSaved('Ghi chú đang mở có thay đổi chưa lưu.')) return 'Đã hủy vì ghi chú đang mở chưa lưu.';
    var now = Date.now(), changed = 0;
    notes.forEach(function (n) {
      if (n.topic && n.topic.trim() === oldName) { n.topic = name; n.updated = now; changed++; }
    });
    topicReg.created = topicReg.created.map(function (t) { return t === oldName ? name : t; });
    topicReg.hidden = topicReg.hidden.map(function (t) { return t === oldName ? name : t; });
    if (changed) persist();
    if (curIn) el.topicInput.value = name;
    if (collapsed.has(oldName)) { collapsed.delete(oldName); collapsed.add(name); }
    var wasFilter = el.topicFilter.value === oldName;
    logEvent('cauhinh', 'Đổi tên chủ đề "' + oldName + '" → "' + name + '"' + (changed ? ' (' + changed + ' ghi chú)' : ''));
    afterTopicChange();
    if (wasFilter && Array.prototype.some.call(el.topicFilter.options, function (o) { return o.value === name; })) { el.topicFilter.value = name; renderList(); }
    setStatus('Đã đổi tên chủ đề thành "' + name + '".');
    return '';
  }

  function startEditTopic(name) {
    editingTopic = name;
    el.topicMgrMsg.textContent = '';
    renderTopicsTab();
    var inp = el.topicMgrBody.querySelector('.tm-edit-input');
    if (inp) { inp.focus(); inp.select(); }
  }
  function cancelEditTopic() { editingTopic = null; renderTopicsTab(); }
  function commitEditTopic(oldName) {
    var inp = el.topicMgrBody.querySelector('.tm-edit-input');
    var err = renameTopic(oldName, inp ? inp.value : '');
    if (err) {
      el.topicMgrMsg.textContent = err;
      el.topicMgrMsg.classList.add('error');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    editingTopic = null;
    renderTopicsTab();
    el.topicMgrMsg.classList.remove('error');
    el.topicMgrMsg.textContent = 'Đã lưu tên chủ đề.';
  }

  function setTopicHidden(name, hide) {
    var i = topicReg.hidden.indexOf(name);
    if (hide && i === -1) topicReg.hidden.push(name);
    if (!hide && i !== -1) topicReg.hidden.splice(i, 1);
    logEvent('cauhinh', (hide ? 'Ẩn' : 'Hiện') + ' chủ đề "' + name + '"');
    afterTopicChange();
  }

  el.topicMgrBody.addEventListener('change', function (ev) {
    var cb = ev.target.closest('input[data-topic]');
    if (cb) setTopicHidden(cb.getAttribute('data-topic'), !cb.checked);
  });
  el.topicMgrBody.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-del-topic]');
    if (b) { deleteTopic(b.getAttribute('data-del-topic')); return; }
    var e = ev.target.closest('[data-edit-topic]');
    if (e) { startEditTopic(e.getAttribute('data-edit-topic')); return; }
    var sv = ev.target.closest('[data-save-topic]');
    if (sv) { commitEditTopic(sv.getAttribute('data-save-topic')); return; }
    if (ev.target.closest('[data-cancel-topic]')) cancelEditTopic();
  });
  el.topicMgrBody.addEventListener('keydown', function (ev) {
    var inp = ev.target.closest('.tm-edit-input');
    if (!inp) return;
    if (ev.key === 'Enter') { ev.preventDefault(); commitEditTopic(inp.getAttribute('data-edit-input')); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancelEditTopic(); }
  });
  function submitNewTopic() {
    var err = createTopic(el.topicMgrInput.value);
    el.topicMgrMsg.textContent = err || 'Đã tạo chủ đề "' + el.topicMgrInput.value.replace(/\s+/g, ' ').trim() + '".';
    el.topicMgrMsg.classList.toggle('error', !!err);
    if (!err) el.topicMgrInput.value = '';
    el.topicMgrInput.focus();
  }
  el.topicMgrAdd.addEventListener('click', submitNewTopic);
  el.topicMgrInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submitNewTopic(); } });
  el.topicMgrShowAll.addEventListener('click', function () { topicReg.hidden = []; afterTopicChange(); });
  el.topicMgrHideAll.addEventListener('click', function () {
    topicReg.hidden = topicStats().map(function (t) { return t.name; });
    afterTopicChange();
  });

  /* ---------- Phím Tab trong ô soạn thảo mã HTML = 3 dấu cách ----------
     Tab thường chỉ chuyển focus sang ô khác; ở đây chèn "   " (3 dấu cách) tại con trỏ (thay chữ đang bôi đen).
     Shift+Tab và Ctrl/Alt/Cmd+Tab giữ nguyên hành vi mặc định, nên vẫn rời được ô bằng Shift+Tab (tránh "bẫy" bàn phím).
     execCommand('insertText') giữ được lịch sử Hoàn tác (Ctrl+Z); nếu trình duyệt không hỗ trợ thì chèn trực tiếp. */
  var TAB_SPACES = '   ';
  el.content.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Tab' || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
    ev.preventDefault();
    var ta = el.content, done = false;
    try { done = document.execCommand('insertText', false, TAB_SPACES); } catch (e) { done = false; }
    if (!done) {
      ta.setRangeText(TAB_SPACES, ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));   // cập nhật Xem trước, nút Lưu, tô nền thẻ
    }
  });

  /* ---------- Bàn phím ảo (⌨): nút nổi kéo thả được, gõ vào ô đang chọn ---------- */
  (function () {
    var wrap = document.getElementById('kbWrap'), fab = document.getElementById('kbFab'), panel = document.getElementById('kbPanel');
    var keysBox = document.getElementById('kbKeys'), msg = document.getElementById('kbMsg');
    var nativeBtn = document.getElementById('kbNative'), closeBtn = document.getElementById('kbClose');
    if (!wrap || !fab || !panel) return;
    var POS = 'ghichu-html.kbPos', NAT = 'ghichu-html.kbNative';
    var layer = 'abc', shift = 0 /* 0 tắt · 1 một lần · 2 khóa */, lastShiftAt = 0, target = null, dragged = false;

    function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } }

    /* ----- ô nhập đang chọn ----- */
    function isTextField(n) {
      if (!n || n.nodeType !== 1 || wrap.contains(n)) return false;
      if (n.tagName === 'TEXTAREA') return true;
      if (n.tagName !== 'INPUT') return false;
      return /^(text|search|number|url|email|tel|password)?$/.test(n.getAttribute('type') || '');
    }
    document.addEventListener('focusin', function (e) { if (isTextField(e.target)) target = e.target; });
    function curTarget() {
      var t = target;
      if (!t || !document.contains(t) || t.disabled || t.readOnly || !t.offsetParent) t = null;
      if (!t) { var c = document.getElementById('content'); if (c && c.offsetParent && !c.disabled) t = c; }
      return t;
    }
    function say(t) { msg.textContent = t || ''; }

    /* ----- chèn / xóa / di chuyển con trỏ ----- */
    function insertText(text, caretOffset) {
      var t = curTarget(); if (!t) { say('Chưa có ô nhập nào để gõ. Hãy bấm vào một ô nhập trước.'); return; }
      say(''); t.focus();
      var start = t.selectionStart, ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      if (!ok || t.selectionStart === start && text) {   /* dự phòng nếu execCommand không chạy */
        if (t.value.slice(start, start + text.length) !== text || t.selectionStart === start) {
          t.setRangeText(text, start, t.selectionEnd, 'end');
          t.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      if (caretOffset != null) { var p = start + caretOffset; t.setSelectionRange(p, p); }
    }
    function backspace() {
      var t = curTarget(); if (!t) { say('Chưa có ô nhập nào để gõ.'); return; }
      t.focus();
      if (t.selectionStart === t.selectionEnd && t.selectionStart === 0) return;
      var ok = false; try { ok = document.execCommand('delete'); } catch (e) { ok = false; }
      if (!ok) {
        var s = t.selectionStart, e2 = t.selectionEnd;
        if (s === e2) s = Math.max(0, s - 1);
        t.setRangeText('', s, e2, 'end'); t.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    function enter() {
      var t = curTarget(); if (!t) { say('Chưa có ô nhập nào để gõ.'); return; }
      if (t.tagName === 'TEXTAREA') insertText('\n');
      else { t.focus(); ['keydown', 'keyup'].forEach(function (n) { t.dispatchEvent(new KeyboardEvent(n, { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })); }); }
    }
    function moveCaret(dir) {
      var t = curTarget(); if (!t) return;
      t.focus();
      var v = t.value, p = (dir === 'right' || dir === 'down' || dir === 'end') ? t.selectionEnd : t.selectionStart;
      if (dir === 'left') p = t.selectionStart === t.selectionEnd ? Math.max(0, p - 1) : t.selectionStart;
      else if (dir === 'right') p = t.selectionStart === t.selectionEnd ? Math.min(v.length, p + 1) : t.selectionEnd;
      else if (dir === 'home') p = v.lastIndexOf('\n', t.selectionStart - 1) + 1;
      else if (dir === 'end') { var q = v.indexOf('\n', t.selectionEnd); p = q < 0 ? v.length : q; }
      else if (dir === 'up' || dir === 'down') {
        var s = t.selectionStart, ls = v.lastIndexOf('\n', s - 1) + 1, col = s - ls;
        if (dir === 'up') { if (ls === 0) p = 0; else { var pls = v.lastIndexOf('\n', ls - 2) + 1; p = Math.min(pls + col, ls - 1); } }
        else { var le = v.indexOf('\n', t.selectionEnd); if (le < 0) p = v.length; else { var ne = v.indexOf('\n', le + 1); if (ne < 0) ne = v.length; p = Math.min(le + 1 + col, ne); } }
      }
      t.setSelectionRange(p, p);
    }

    /* ----- định nghĩa các lớp phím ----- */
    var VI_ROWS = [
      'à á ả ã ạ ă ằ ắ ẳ ẵ ặ â ầ ấ ẩ ẫ ậ'.split(' '),
      'è é ẻ ẽ ẹ ê ề ế ể ễ ệ ì í ỉ ĩ ị đ'.split(' '),
      'ò ó ỏ õ ọ ô ồ ố ổ ỗ ộ ơ ờ ớ ở ỡ ợ'.split(' '),
      'ù ú ủ ũ ụ ư ừ ứ ử ữ ự ỳ ý ỷ ỹ ỵ'.split(' ')
    ];
    var ABC_ROWS = ['1234567890'.split(''), 'qwertyuiop'.split(''), 'asdfghjkl'.split(''), 'zxcvbnm'.split('')];
    var SYM_ROWS = [
      '1234567890'.split(''),
      '. , ; : ! ? \' " ( ) [ ] { }'.split(' '),
      '+ - * / = % & | \\ _ @ # $ ^ ~ `'.split(' ')
    ];
    /* [nhãn, nội dung; '|' = vị trí con trỏ sau khi chèn] */
    var SNIPS = [
      ['<>', '<|>'], ['</>', '</|>'], ['<p>', '<p>|</p>'], ['<br>', '<br>'], ['<b>', '<b>|</b>'], ['<i>', '<i>|</i>'],
      ['<div>', '<div class="|"></div>'], ['<span>', '<span class="|"></span>'], ['<ul>', '<ul>\n   <li>|</li>\n</ul>'],
      ['<a>', '<a href="|"></a>'], ['<img>', '<img src="|" alt="">'], ['class=""', 'class="|"'], ['style=""', 'style="|"'], ['&nbsp;', '&nbsp;'], ['<!-- -->', '<!-- | -->']
    ];

    function mk(label, cls, fn, opts) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'kb-key' + (cls ? ' ' + cls : ''); b.textContent = label;
      opts = opts || {};
      if (opts.aria) b.setAttribute('aria-label', opts.aria);
      if (opts.on) b.classList.add('on');
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });   /* giữ nguyên con trỏ ở ô đang soạn */
      if (opts.repeat) {
        var tm = null, iv = null;
        var stop = function () { clearTimeout(tm); clearInterval(iv); tm = iv = null; };
        b.addEventListener('pointerdown', function (e) { if (e.button) return; fn(); stop(); tm = setTimeout(function () { iv = setInterval(fn, 60); }, 400); });
        ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (n) { b.addEventListener(n, stop); });
        b.addEventListener('click', function (e) { if (e.detail === 0) fn(); });   /* kích hoạt bằng bàn phím thật */
      } else b.addEventListener('click', function () { fn(); });
      return b;
    }
    function addRow(cls) { var r = document.createElement('div'); r.className = 'kb-row' + (cls ? ' ' + cls : ''); keysBox.appendChild(r); return r; }
    function up(ch) { return shift ? ch.toUpperCase() : ch; }
    function afterChar() { if (shift === 1) { shift = 0; render(); } }
    function charKey(row, ch, raw) {
      var label = raw ? ch : up(ch);
      row.appendChild(mk(label, '', function () { insertText(label); if (!raw) afterChar(); }));
    }
    function shiftKey(row, cls) {
      row.appendChild(mk(shift === 2 ? '⇪' : '⇧', 'fn w15 ' + (cls || ''), function () {
        var now = Date.now();
        if (shift === 2) shift = 0; else if (shift === 1 && now - lastShiftAt < 350) shift = 2; else shift = shift ? 0 : 1;
        lastShiftAt = now; render();
      }, { on: shift > 0, aria: shift === 2 ? 'Khóa chữ hoa đang bật' : (shift ? 'Chữ hoa một lần đang bật' : 'Chữ hoa') }));
    }
    function bottomRow() {
      var r = addRow();
      r.appendChild(mk('⇥ Tab', 'fn w15', function () { insertText('   '); }, { aria: 'Tab (3 dấu cách)' }));
      r.appendChild(mk('Dấu cách', 'fn w5', function () { insertText(' '); }));
      ['left:◀', 'up:▲', 'down:▼', 'right:▶'].forEach(function (s) { var p = s.split(':'); r.appendChild(mk(p[1], 'fn', function () { moveCaret(p[0]); }, { repeat: true, aria: 'Con trỏ ' + p[0] })); });
      r.appendChild(mk('Home', 'fn', function () { moveCaret('home'); }));
      r.appendChild(mk('End', 'fn', function () { moveCaret('end'); }));
      r.appendChild(mk('⏎', 'fn w15', enter, { aria: 'Xuống dòng' }));
    }
    function render() {
      keysBox.textContent = '';
      Array.prototype.forEach.call(panel.querySelectorAll('.kb-layer'), function (b) {
        var on = b.getAttribute('data-layer') === layer; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      var r;
      if (layer === 'abc') {
        ABC_ROWS.forEach(function (row, i) {
          r = addRow();
          if (i === 3) shiftKey(r);
          row.forEach(function (ch) { charKey(r, ch, i === 0); });
          if (i === 3) r.appendChild(mk('⌫', 'fn w15', backspace, { repeat: true, aria: 'Xóa lùi' }));
        });
        r = addRow();
        [',', '.', '-', '_', '(', ')', '"', "'", '/', ':', ';', '='].forEach(function (ch) { charKey(r, ch, true); });
      } else if (layer === 'vi') {
        VI_ROWS.forEach(function (row) { r = addRow(); row.forEach(function (ch) { charKey(r, ch); }); });
        r = addRow(); shiftKey(r);
        'a e o u i y d'.split(' ').forEach(function (ch) { charKey(r, ch); });
        r.appendChild(mk('⌫', 'fn w15', backspace, { repeat: true, aria: 'Xóa lùi' }));
      } else {
        SYM_ROWS.forEach(function (row) { r = addRow(); row.forEach(function (ch) { charKey(r, ch, true); }); if (row === SYM_ROWS[2]) r.appendChild(mk('⌫', 'fn w15', backspace, { repeat: true, aria: 'Xóa lùi' })); });
        for (var i = 0; i < SNIPS.length; i += 5) {
          r = addRow();
          SNIPS.slice(i, i + 5).forEach(function (s) {
            var idx = s[1].indexOf('|'), txt = s[1].replace('|', '');
            r.appendChild(mk(s[0], 'code', function () { insertText(txt, idx < 0 ? null : idx); }, { aria: 'Chèn ' + s[0] }));
          });
        }
      }
      bottomRow();
    }
    panel.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.kb-layer') : null;
      if (b) { layer = b.getAttribute('data-layer'); render(); }
    });
    panel.addEventListener('mousedown', function (e) { if (!(e.target.closest && e.target.closest('input,textarea'))) e.preventDefault(); });

    /* ----- chặn bàn phím hệ thống (thử nghiệm): inputmode="none" ----- */
    var natOn = lsGet(NAT) === '1', natMarked = [];
    function applyNative() {
      natMarked.forEach(function (n) { if (n.getAttribute('data-kb-im') !== null) { n.removeAttribute('inputmode'); n.removeAttribute('data-kb-im'); } });
      natMarked = [];
      nativeBtn.setAttribute('aria-pressed', natOn ? 'true' : 'false');
      if (!natOn || panel.hidden) return;
      Array.prototype.forEach.call(document.querySelectorAll('textarea, input'), function (n) {
        if (isTextField(n) && !n.hasAttribute('inputmode')) { n.setAttribute('inputmode', 'none'); n.setAttribute('data-kb-im', '1'); natMarked.push(n); }
      });
    }
    nativeBtn.addEventListener('click', function () { natOn = !natOn; lsSet(NAT, natOn ? '1' : '0'); applyNative(); say(natOn ? 'Đã chặn bàn phím hệ thống (áp dụng khi bàn phím ảo đang mở).' : 'Đã bật lại bàn phím hệ thống.'); });

    /* ----- vị trí nút (kéo thả) và bảng phím ----- */
    var pos = null;
    try { var sp = JSON.parse(lsGet(POS) || 'null'); if (sp && isFinite(sp.left) && isFinite(sp.top)) pos = { left: +sp.left, top: +sp.top }; } catch (e) { pos = null; }
    function clampPos(p) {
      return { left: Math.max(0, Math.min(p.left, window.innerWidth - 44)), top: Math.max(0, Math.min(p.top, window.innerHeight - 44)) };
    }
    function placePanel() {
      if (panel.hidden) return;
      var fr = fab.getBoundingClientRect(), pw = panel.offsetWidth, ph = panel.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      var left = Math.max(8, Math.min(fr.left, vw - pw - 8));
      var top = (fr.top - ph - 8 >= 8) ? fr.top - ph - 8 : fr.bottom + 8;       /* ưu tiên hiện phía trên nút; hết chỗ thì hiện phía dưới */
      if (top + ph > vh - 4) top = Math.max(4, vh - ph - 4);
      panel.style.left = left + 'px'; panel.style.top = top + 'px';
    }
    function applyPos() {
      if (pos) { pos = clampPos(pos); wrap.style.left = pos.left + 'px'; wrap.style.top = pos.top + 'px'; }
      else { wrap.style.left = ''; wrap.style.top = ''; }
      placePanel();
    }
    function savePos() { if (pos) lsSet(POS, JSON.stringify(pos)); }
    function resetPos() { pos = null; lsSet(POS, null); applyPos(); }

    var drag = null;
    fab.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      var r = wrap.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, l: r.left, t: r.top, moved: false };
      try { fab.setPointerCapture(e.pointerId); } catch (x) { /* bỏ qua */ }
    });
    fab.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true; wrap.classList.add('dragging');
      pos = clampPos({ left: drag.l + dx, top: drag.t + dy });
      wrap.style.left = pos.left + 'px'; wrap.style.top = pos.top + 'px'; placePanel();
    });
    function endDrag(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      if (drag.moved) { dragged = true; savePos(); setTimeout(function () { dragged = false; }, 0); }
      wrap.classList.remove('dragging'); drag = null;
    }
    fab.addEventListener('pointerup', endDrag); fab.addEventListener('pointercancel', endDrag);
    fab.addEventListener('mousedown', function (e) { e.preventDefault(); });      /* bấm nút ⌨ không làm mất con trỏ ở ô soạn */
    fab.addEventListener('click', function () { if (dragged) return; toggle(); });
    fab.addEventListener('dblclick', function () { resetPos(); });
    fab.addEventListener('keydown', function (e) {
      if (!e.altKey || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
      e.preventDefault();
      var r = wrap.getBoundingClientRect(), s = e.shiftKey ? 40 : 10;
      pos = clampPos({ left: r.left + (e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0), top: r.top + (e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0) });
      applyPos(); savePos();
    });
    window.addEventListener('resize', applyPos);

    /* ----- mở / đóng ----- */
    function setOpen(on) {
      panel.hidden = !on; fab.setAttribute('aria-expanded', on ? 'true' : 'false'); fab.classList.toggle('on', on);
      if (on) { render(); placePanel(); say(''); }
      applyNative();
    }
    function toggle() { setOpen(panel.hidden); }
    closeBtn.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden && !e.defaultPrevented) { setOpen(false); } });

    wrap.hidden = false;
    applyPos();
    render();
  })();

  /* ---------- Đồng bộ vị trí: Mã HTML ↔ Xem trước ----------
     Quét các thẻ mở/đóng trong mã nguồn để biết mỗi phần tử của Xem trước nằm ở đoạn [s, e) nào của mã.
     Ghép theo thứ tự xuất hiện (bỏ qua thẻ bị lọc như script/style/form và thẻ do trình duyệt tự thêm như tbody). */
  (function () {
    var KEY = 'ghichu-html.syncView';
    var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1 };
    var DROP = { script: 1, style: 1, iframe: 1, frame: 1, frameset: 1, object: 1, embed: 1, noscript: 1, template: 1, form: 1 };   // sanitize() xóa cả nội dung
    var IGNORE = { html: 1, head: 1, body: 1, title: 1, meta: 1, link: 1, base: 1 };
    var map = [], on = true, lock = false, lockTimer = null, curNode = null, timer = null;
    try { on = localStorage.getItem(KEY) !== '0'; } catch (e) { on = true; }
    var btn = document.getElementById('btnSync');

    function scan(src) {
      var re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g, m, items = [], stack = [];
      while ((m = re.exec(src))) {
        if (m[0].charAt(1) === '!' || !m[2]) continue;
        var name = m[2].toLowerCase(), end = m.index + m[0].length;
        if (!m[1]) {
          if (DROP[name]) {   // nhảy qua đến thẻ đóng tương ứng
            var cm = new RegExp('</' + name + '\\s*>', 'ig'); cm.lastIndex = end;
            var c = cm.exec(src); re.lastIndex = c ? c.index + c[0].length : src.length;
            continue;
          }
          if (IGNORE[name]) continue;
          var it = { name: name, s: m.index, tagEnd: end, e: src.length };
          items.push(it);
          if (!VOID[name] && !/\/\s*$/.test(m[3])) stack.push(it); else it.e = end;
        } else {
          for (var k = stack.length - 1; k >= 0; k--) {
            if (stack[k].name === name) {
              for (var q = stack.length - 1; q > k; q--) stack[q].e = m.index;   // phần tử chưa đóng bị đóng ngầm
              stack[k].e = end; stack.length = k; break;
            }
          }
        }
      }
      return items;
    }

    syncAnnotate = function () {
      map = [];
      if (!getCurrent()) return;
      var items = scan(el.content.value), nodes = el.preview.querySelectorAll('*'), j = 0;
      items.forEach(function (it) {
        for (var k = j; k < Math.min(nodes.length, j + 3); k++) {
          if (nodes[k].tagName.toLowerCase() === it.name) { map.push({ node: nodes[k], s: it.s, e: it.e, tagEnd: it.tagEnd }); j = k + 1; return; }
        }
      });
      curNode = null;
    };

    function visible(n) { return n && n.offsetParent !== null; }
    function ready() { return on && visible(el.content) && visible(el.preview) && map.length; }
    function setLock() { lock = true; clearTimeout(lockTimer); lockTimer = setTimeout(function () { lock = false; }, 250); }

    /* --- Mã HTML → Xem trước --- */
    function codeToPreview() {
      if (lock || !ready()) return;
      var pos = el.content.selectionStart, best = null;
      for (var i = 0; i < map.length; i++) { var m = map[i]; if (m.s <= pos && pos < m.e) best = m; else if (m.s > pos) break; }
      if (!best) return;
      var n = best.node;
      if (curNode !== n) { if (curNode) curNode.classList.remove('sync-cur'); n.classList.add('sync-cur'); curNode = n; }
      var sc = el.previewScroll, sr = sc.getBoundingClientRect(), r = n.getBoundingClientRect(), pad = 24;
      if (r.top < sr.top + pad || r.bottom > sr.bottom - pad) {
        var d = r.top - sr.top - (r.height > sc.clientHeight - 2 * pad ? pad : (sc.clientHeight - r.height) / 3);
        sc.scrollTop += d;
      }
    }
    function codeToPreviewSoon() { clearTimeout(timer); timer = setTimeout(codeToPreview, 60); }

    /* --- vị trí dọc của con trỏ trong textarea (đo bằng một khung gương) --- */
    function caretTop(ta, pos) {
      var cs = getComputedStyle(ta), d = document.createElement('div');
      ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderLeftWidth', 'borderRightWidth', 'boxSizing'].forEach(function (p) { d.style[p] = cs[p]; });
      d.style.position = 'absolute'; d.style.visibility = 'hidden'; d.style.top = '0'; d.style.left = '-9999px'; d.style.width = ta.clientWidth + 'px'; d.style.boxSizing = 'border-box';
      if (cs.whiteSpace === 'normal') d.style.whiteSpace = 'pre-wrap';
      d.textContent = ta.value.slice(0, pos);
      var s = document.createElement('span'); s.textContent = '​'; d.appendChild(s);
      document.body.appendChild(d);
      var top = s.offsetTop, lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
      document.body.removeChild(d);
      return { top: top, h: lh };
    }

    /* --- Xem trước → Mã HTML --- */
    function previewToCode(ev) {
      if (!ready() || !ev.target.closest) return;
      var t = ev.target, hit = null;
      while (t && t !== el.preview) {
        for (var i = 0; i < map.length; i++) if (map[i].node === t) { hit = map[i]; break; }
        if (hit) break; t = t.parentNode;
      }
      if (!hit) return;
      var src = el.content.value, a = hit.s, b = hit.tagEnd;
      // Bấm vào chữ: cố gắng tìm đúng đoạn chữ đó trong mã (bỏ qua nếu không khớp, ví dụ có &nbsp;)
      var sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.anchorNode && sel.anchorNode.nodeType === 3) {
        var tx = sel.anchorNode.nodeValue, o = sel.anchorOffset, from = Math.max(0, o - 6), frag = tx.slice(from, o + 6);
        if (frag.trim().length >= 3) {
          var at = src.indexOf(frag, hit.tagEnd);
          if (at >= 0 && at < hit.e) { a = at + (o - from); b = a; }
        }
      }
      setLock(); el.content.setSelectionRange(a, b);
      if (curNode !== hit.node) { if (curNode) curNode.classList.remove('sync-cur'); hit.node.classList.add('sync-cur'); curNode = hit.node; }
      var ta = el.content, ct = caretTop(ta, a);
      if (ct.top < ta.scrollTop + ct.h || ct.top > ta.scrollTop + ta.clientHeight - 2 * ct.h) ta.scrollTop = Math.max(0, ct.top - ta.clientHeight / 3);
    }

    el.content.addEventListener('keyup', codeToPreviewSoon);
    el.content.addEventListener('click', codeToPreviewSoon);
    el.content.addEventListener('input', codeToPreviewSoon);
    document.addEventListener('selectionchange', function () { if (document.activeElement === el.content) codeToPreviewSoon(); });
    el.preview.addEventListener('click', previewToCode);

    function paint() {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!on && curNode) { curNode.classList.remove('sync-cur'); curNode = null; }
    }
    btn.addEventListener('click', function () {
      on = !on; try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* bỏ qua */ } paint(); if (on) codeToPreviewSoon();
    });
    paint(); syncAnnotate();
  })();


  /* ---------- Lịch làm việc: kéo chuột đổi độ rộng cột ---------- */
  (function () {
    var KEY = 'ghichu-html.schedCols';
    var DEF = { no: 56, text: 240, date: 130, done: 110, note: 210 };     // cột "Ngày ghi chú" (cuối) tự giãn phần còn lại
    var MIN = 44, LAST_MIN = 120, widths = {};
    var table = document.getElementById('schedTable'), colgroup = document.getElementById('schedCols'), head = document.getElementById('schedHead');
    if (!table || !colgroup || !head) return;
    try { var sv = JSON.parse(localStorage.getItem(KEY) || 'null'); if (sv && typeof sv === 'object') Object.keys(DEF).forEach(function (k) { if (isFinite(sv[k]) && sv[k] >= MIN && sv[k] < 3000) widths[k] = Math.round(sv[k]); }); } catch (e) { widths = {}; }
    function w(k) { return widths[k] || DEF[k]; }
    function apply() {
      var sum = 0, last = null;
      Array.prototype.forEach.call(colgroup.children, function (c) {
        var k = c.getAttribute('data-col');
        if (DEF[k]) { c.style.width = w(k) + 'px'; sum += w(k); } else if (k === 'sel') { c.style.width = '44px'; sum += 44; } else last = c;
      });
      var box = table.parentElement ? table.parentElement.clientWidth : 0;
      var lw = Math.max(LAST_MIN, box - sum - 2);                 // cột cuối lấp phần còn trống của khung
      if (last) last.style.width = lw + 'px';
      table.style.width = (sum + lw) + 'px';
    }
    schedColsApply = apply;
    function save() { try { localStorage.setItem(KEY, JSON.stringify(widths)); } catch (e) { /* chỉ áp dụng tạm thời */ } }
    function rm() { try { localStorage.removeItem(KEY); } catch (e) { /* bỏ qua */ } }
    Array.prototype.forEach.call(head.children, function (th, i) {
      var k = colgroup.children[i] && colgroup.children[i].getAttribute('data-col');
      if (!k || !DEF[k]) return;                       // cột cuối không có tay nắm (tự giãn)
      var g = document.createElement('span');
      g.className = 'col-grip'; g.tabIndex = 0; g.setAttribute('role', 'separator'); g.setAttribute('aria-orientation', 'vertical');
      g.setAttribute('aria-label', 'Kéo để đổi độ rộng cột ' + th.textContent.replace(/[▲▼↑↓]/g, '').trim() + ' (mũi tên trái/phải; nhấp đúp để về mặc định)');
      g.title = 'Kéo để đổi độ rộng cột · nhấp đúp: về mặc định';
      th.appendChild(g);
      var d = null;
      g.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        d = { id: e.pointerId, x: e.clientX, w0: th.getBoundingClientRect().width };
        try { g.setPointerCapture(e.pointerId); } catch (x) { /* bỏ qua */ }
        g.classList.add('active'); document.body.classList.add('col-resizing'); e.preventDefault();
      });
      g.addEventListener('pointermove', function (e) {
        if (!d || e.pointerId !== d.id) return;
        widths[k] = Math.max(MIN, Math.min(2000, Math.round(d.w0 + e.clientX - d.x))); apply();
      });
      function end(e) {
        if (!d || (e && e.pointerId !== d.id)) return;
        d = null; g.classList.remove('active'); document.body.classList.remove('col-resizing'); save();
      }
      g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
      g.addEventListener('dblclick', function () { delete widths[k]; apply(); if (Object.keys(widths).length) save(); else rm(); });
      g.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        widths[k] = Math.max(MIN, Math.min(2000, w(k) + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 40 : 10))); apply(); save();
      });
    });
    window.addEventListener('resize', apply);
    apply();
  })();

  /* ---------- Khởi động ---------- */
  initTheme();
  loadSettings(); // nạp cấu hình (gồm phông/cỡ chữ mặc định) trước khi áp dụng giao diện chữ
  initView();
  initSidebar();
  initCollapsed();
  initPanes();
  loadLogs();
  loadTopicReg();
  initSettings();
  load();
  refreshTopics();
  renderList();
  if (live().length) {
    openNote(newestLive().id);
  } else {
    showEditor(false);
  }
  el.dueDaysInput.value = settings.dueDays;
  refreshSchedBadge();
  try {
    var rs = sessionStorage.getItem('ghichu-html.restored');
    if (rs) { sessionStorage.removeItem('ghichu-html.restored'); setStatus(rs.split('\n')[0]); setTimeout(function () { alert(rs); }, 50); }
  } catch (e) { /* bỏ qua */ }
  initFile(); // nhớ lại file lưu trữ mặc định (nếu có) – chạy nền, không chặn giao diện

  /* ===== Menu "Công cụ" (cột trái): chọn để xóa, thùng rác, sao lưu, nhập, nhật ký ===== */
  (function () {
    function closeTools() {
      el.toolsMenu.hidden = true;
      el.btnTools.setAttribute('aria-expanded', 'false');
    }
    function openTools() {
      el.toolsMenu.hidden = false;
      el.btnTools.setAttribute('aria-expanded', 'true');
    }
    el.btnTools.addEventListener('click', function () { if (el.toolsMenu.hidden) openTools(); else closeTools(); });
    // Bấm một mục: menu tự đóng (mục vẫn chạy chức năng riêng của nó)
    el.toolsMenu.addEventListener('click', function (ev) {
      if (ev.target.closest('.menu-item')) closeTools();
    });
    document.addEventListener('pointerdown', function (ev) {
      if (!el.toolsMenu.hidden && !ev.target.closest('.tools-wrap')) closeTools();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !el.toolsMenu.hidden) { closeTools(); el.btnTools.focus(); }
    });
  })();

  /* ===== Nút nổi "Aa": hiện/ẩn bảng nhóm nút định dạng =====
     Bảng không tự đóng khi bấm vào ô soạn thảo (để bôi đen chữ rồi bấm H1, B… nhiều lần liên tiếp);
     đóng bằng nút Aa, phím Esc hoặc khi ghi chú bị ẩn. */
  (function () {
    var KEY = 'ghichu-html.floatTools';
    function innerPopOpen() {
      return !el.bgPopover.hidden || !el.bsPopover.hidden || !el.calPopover.hidden;
    }
    function apply(open, save) {
      el.toolbar.hidden = !open;
      el.btnFloat.classList.toggle('on', open);
      el.btnFloat.setAttribute('aria-expanded', String(open));
      var t = open ? 'Ẩn bảng định dạng' : 'Hiện bảng định dạng';
      el.btnFloat.title = open ? 'Ẩn nhóm nút định dạng' : 'Định dạng: hiện nhóm nút H1, H2, B, I, bảng, ảnh…';
      el.btnFloat.setAttribute('aria-label', t);
      if (save) { try { localStorage.setItem(KEY, open ? '1' : '0'); } catch (e) { /* chỉ áp dụng tạm thời */ } }
    }
    var start = false;
    try { start = localStorage.getItem(KEY) === '1'; } catch (e) { /* mặc định: đóng */ }
    apply(start, false);
    el.btnFloat.addEventListener('click', function () {
      if (floatDragged) { floatDragged = false; return; }   // vừa kéo thả: không coi là bấm mở/đóng
      apply(el.toolbar.hidden, true);
      placeFloat();
    });

    /* --- Di chuyển nút Aa (kéo thả nút hoặc thanh ⠿ trên bảng; Alt+mũi tên; nhấp đúp nút để về chỗ cũ) ---
       Chưa kéo: giữ cách dán góc trên phải khung soạn thảo. Đã kéo: .float-wrap chuyển sang position:fixed
       với { right, top } lưu ở localStorage để lần sau mở lại đúng vị trí. */
    var POS_KEY = 'ghichu-html.floatPos';
    var wrap = el.btnFloat.parentElement;
    var fpos = null, floatDragged = false;
    try {
      var sv = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (sv && isFinite(sv.right) && isFinite(sv.top)) fpos = { right: sv.right, top: sv.top };
    } catch (e) { /* dùng vị trí mặc định */ }
    var grip = document.createElement('div');
    grip.className = 'float-grip';
    grip.textContent = '⠿ kéo để di chuyển ⠿';
    grip.title = 'Kéo để di chuyển nhóm nút định dạng';
    el.toolbar.insertBefore(grip, el.toolbar.firstChild);

    function clampFloat(p) {
      var w = wrap.offsetWidth || 44, h = wrap.offsetHeight || 44;
      return { right: Math.min(Math.max(4, p.right), Math.max(4, window.innerWidth - w - 4)),
               top: Math.min(Math.max(4, p.top), Math.max(4, window.innerHeight - h - 4)) };
    }
    function placeFloat() {
      if (!fpos) { wrap.classList.remove('moved'); wrap.style.right = ''; wrap.style.top = ''; if (fabOverlapHook) fabOverlapHook(); return; }
      wrap.classList.add('moved');
      fpos = clampFloat(fpos);       // bảng mở ra to hơn nên có thể phải dịch vào cho vừa màn hình
      wrap.style.right = fpos.right + 'px';
      wrap.style.top = fpos.top + 'px';
      if (fabOverlapHook) fabOverlapHook();
    }
    function saveFloatPos() {
      try { if (fpos) localStorage.setItem(POS_KEY, JSON.stringify(fpos)); else localStorage.removeItem(POS_KEY); } catch (e) { /* tạm thời */ }
    }
    function startDrag(handle, isBtn) {
      var drag = null;
      handle.addEventListener('pointerdown', function (ev) {
        if (ev.button !== undefined && ev.button !== 0) return;
        var r = wrap.getBoundingClientRect();
        drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, right0: window.innerWidth - r.right, top0: r.top, moved: false };
        try { handle.setPointerCapture(ev.pointerId); } catch (e) { /* bỏ qua */ }
      });
      handle.addEventListener('pointermove', function (ev) {
        if (!drag || ev.pointerId !== drag.id) return;
        var dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;   // ngưỡng: phân biệt bấm và kéo
        if (!drag.moved) { drag.moved = true; wrap.classList.add('dragging'); }
        fpos = { right: drag.right0 - dx, top: drag.top0 + dy };
        placeFloat();
        ev.preventDefault();
      });
      function end(ev) {
        if (!drag || ev.pointerId !== drag.id) return;
        if (drag.moved) {
          if (isBtn) { floatDragged = true; setTimeout(function () { floatDragged = false; }, 0); }  // chặn click sinh ra khi thả
          wrap.classList.remove('dragging');
          saveFloatPos();
        }
        drag = null;
      }
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    }
    startDrag(el.btnFloat, true);
    startDrag(grip, false);
    el.btnFloat.addEventListener('dblclick', function () { fpos = null; placeFloat(); saveFloatPos(); });
    [el.btnFloat, grip].forEach(function (h) {
      h.tabIndex = h === grip ? 0 : h.tabIndex;
      h.addEventListener('keydown', function (ev) {
        var step = ev.shiftKey ? 40 : 12, d = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] }[ev.key];
        if (!d || !ev.altKey) return;
        ev.preventDefault();
        var r = wrap.getBoundingClientRect(), base = fpos || { right: window.innerWidth - r.right, top: r.top };
        fpos = { right: base.right + d[0], top: base.top + d[1] };
        placeFloat(); saveFloatPos();
      });
    });
    window.addEventListener('resize', function () { if (fpos) placeFloat(); });
    // Nút Mục lục (nằm ngoài vùng xếp chồng của khung soạn thảo) có thể đè lên nút Aa/bảng đã kéo tới gần:
    // khi hai vùng chồng nhau thì làm mờ Mục lục và bỏ nhận chuột để không che nút Aa.
    function overlap(a, b) { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }
    fabOverlapHook = function () {
      var hit = false;
      if (!el.tocFab.hidden && wrap.classList.contains('moved')) hit = overlap(wrap.getBoundingClientRect(), el.tocFab.getBoundingClientRect());
      el.tocFab.classList.toggle('under-float', hit);
    };
    placeFloat();
    fabOverlapHook();
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || el.toolbar.hidden || innerPopOpen()) return;
      if (!ev.target.closest || !ev.target.closest('.float-wrap')) return;
      apply(false, true);
      el.btnFloat.focus();
    }, true); // pha capture: kiểm tra trước khi popover bên trong tự đóng bằng cùng phím Esc
  })();


})();
