/*!
 * أداة التعبئة التلقائية للدرجات — من إكسل إلى البوابة التعليمية
 * تعمل داخل صفحة رصد الدرجات في المتصفح (إشارة مرجعية Bookmarklet أو لصق في الـ Console).
 * لا ترسل أي بيانات لأي جهة: كل شيء يحدث داخل متصفحك فقط.
 */
(function () {
  'use strict';
  var TOOL_ID = 'grade-autofill-tool-host';
  var STORE_KEY = 'gradeAutofill.v1';

  var old = document.getElementById(TOOL_ID);
  if (old) { old.remove(); return; } // الضغط مرة ثانية يغلق الأداة

  /* ===================== أدوات مساعدة ===================== */
  var AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٫': '.' };
  function toLatinDigits(s) { return String(s == null ? '' : s).replace(/[\u0660-\u0669\u06F0-\u06F9\u066B]/g, function (c) { return AR_DIGITS[c]; }); }

  function normName(s) {
    return toLatinDigits(s)
      .replace(/[ً-ٰٟـ]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^؀-ۿa-zA-Z0-9]+/g, ' ')
      .replace(/(^|\s)(عبد|ابو)\s+/g, '$1$2')
      .split(' ')
      .filter(function (t) { return t && t !== 'بن' && t !== 'بنت' && t !== 'ابن'; })
      .join(' ')
      .toLowerCase();
  }
  function normId(s) { return toLatinDigits(s).replace(/\D+/g, ''); }

  function cleanGrade(v) {
    var t = toLatinDigits(v).trim();
    if (/^-?\d+(\.\d+)?$/.test(t.replace(',', '.'))) t = t.replace(',', '.');
    return t;
  }

  /* تحليل ما يُنسخ من إكسل (مفصول بـ Tab) أو CSV */
  function parseTable(text) {
    text = String(text || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!text.trim()) return [];
    var delim = text.indexOf('\t') >= 0 ? '\t' : (text.indexOf(';') >= 0 && text.indexOf(',') < 0 ? ';' : ',');
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    row.push(cell); rows.push(row);
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); })
      .map(function (r) { return r.map(function (x) { return String(x).trim(); }); });
  }

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.type === 'hidden') return false;
    var st = el.ownerDocument.defaultView.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
  }

  /* ===================== قراءة صفحة البوابة ===================== */
  function allDocs() {
    var docs = [document];
    (function walk(d) {
      var frames = d.querySelectorAll('iframe, frame');
      for (var i = 0; i < frames.length; i++) {
        try { var fd = frames[i].contentDocument; if (fd && fd.body) { docs.push(fd); walk(fd); } } catch (e) { /* إطار من نطاق آخر */ }
      }
    })(document);
    return docs;
  }

  var FIELD_SEL = 'input:not([type]), input[type=text], input[type=number], input[type=tel], input[type=search], select, textarea, [contenteditable=true]';

  function fieldsIn(row) {
    var list = Array.prototype.slice.call(row.querySelectorAll(FIELD_SEL));
    return list.filter(function (el) {
      if (el.closest('#' + TOOL_ID)) return false;
      if (!isVisible(el)) return false;
      // استبعاد خانات البحث والفلترة
      var hint = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (/search|filter|بحث/.test(hint)) return false;
      // استبعاد الصفوف المتداخلة: الحقل يجب أن يتبع هذا الصف مباشرة
      var r = el.closest('tr, [role=row]');
      return r === row;
    });
  }

  function headerLabelFor(el, row) {
    var td = el.closest('td, th, [role=cell], [role=gridcell]');
    var table = row.closest('table, [role=grid], [role=table]');
    if (!td || !table) return '';
    var idx = Array.prototype.indexOf.call(td.parentElement.children, td);
    var headRows;
    try { headRows = table.querySelectorAll('thead tr, tr:has(> th), [role=row]:has(> [role=columnheader])'); }
    catch (e) { headRows = table.querySelectorAll('thead tr, tr'); }
    var label = '';
    for (var i = headRows.length - 1; i >= 0 && !label; i--) {
      var hr = headRows[i];
      if (hr === row) continue;
      var col = 0, cells = hr.children;
      for (var j = 0; j < cells.length; j++) {
        var span = parseInt(cells[j].getAttribute('colspan') || '1', 10);
        if (idx >= col && idx < col + span) { label = cells[j].textContent.replace(/\s+/g, ' ').trim(); break; }
        col += span;
      }
    }
    return label;
  }

  function rowText(row) {
    var parts = [], w = row.ownerDocument.createTreeWalker(row, 4 /* NodeFilter.SHOW_TEXT */);
    for (var n = w.nextNode(); n; n = w.nextNode()) {
      if (n.parentElement && n.parentElement.closest('select, textarea, script, style, option, button')) continue;
      var t = n.nodeValue.trim();
      if (t) parts.push(t);
    }
    // نضيف قيم الحقول المقروءة فقط (بعض البوابات تضع الاسم أو الهوية في input للقراءة)
    row.querySelectorAll('input[readonly], input[disabled]').forEach(function (i) { if (i.type !== 'hidden' && i.value) parts.push(i.value); });
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function scanPage() {
    var rows = [];
    allDocs().forEach(function (d) {
      d.querySelectorAll('tr, [role=row]').forEach(function (tr) {
        if (tr.closest('#' + TOOL_ID)) return;
        var f = fieldsIn(tr);
        if (!f.length) return;
        var text = rowText(tr);
        if (!text) return;
        rows.push({ el: tr, fields: f, text: text, norm: normName(text), digits: (toLatinDigits(text).match(/\d{5,}/g) || []) });
      });
    });
    // تحديد أعمدة الدرجات بحسب ترتيب الحقل في الصف، مع عنوانه إن وجد
    var maxCols = 0, labels = [];
    rows.forEach(function (r) { maxCols = Math.max(maxCols, r.fields.length); });
    for (var k = 0; k < maxCols; k++) {
      var lab = '';
      for (var i = 0; i < rows.length && !lab; i++) if (rows[i].fields[k]) lab = headerLabelFor(rows[i].fields[k], rows[i].el);
      var sample = null;
      for (var j = 0; j < rows.length && !sample; j++) sample = rows[j].fields[k];
      var max = sample && sample.getAttribute ? sample.getAttribute('max') : null;
      labels.push({ index: k, label: lab || ('الخانة ' + (k + 1)), max: max, isSelect: sample && sample.tagName === 'SELECT' });
    }
    return { rows: rows, cols: labels };
  }

  /* ===================== المطابقة ===================== */
  function tokens(s) { return s.split(' ').filter(function (t) { return t.length > 1; }); }

  function nameScore(excelNorm, row) {
    if (!excelNorm) return 0;
    if (row.norm.indexOf(excelNorm) >= 0) return 1;
    var a = tokens(excelNorm), b = tokens(row.norm);
    if (!a.length) return 0;
    var hit = 0;
    a.forEach(function (t) { if (b.indexOf(t) >= 0) hit++; });
    // نشترط تطابق الاسم الأول + أغلب بقية الأجزاء
    if (b.indexOf(a[0]) < 0) return 0;
    return hit / a.length;
  }

  function match(students, page, mode, keyCol) {
    var res = [], used = new Set();
    students.forEach(function (st, i) {
      var best = null, bestScore = 0, second = 0;
      if (mode === 'order') {
        best = page.rows[i] || null; bestScore = best ? 1 : 0;
      } else if (mode === 'id') {
        var id = normId(st[keyCol]);
        if (id.length >= 4) page.rows.forEach(function (r) {
          if (r.digits.indexOf(id) >= 0 || normId(r.text).indexOf(id) >= 0) { if (!best) { best = r; bestScore = 1; } else second = 1; }
        });
      } else {
        var n = normName(st[keyCol]);
        page.rows.forEach(function (r) {
          var s = nameScore(n, r);
          if (s > bestScore) { second = bestScore; bestScore = s; best = r; }
          else if (s > second) second = s;
        });
        if (bestScore < 0.75) best = null;
      }
      var ambiguous = best && second && second === bestScore;
      if (best && used.has(best)) ambiguous = true;
      if (best && !ambiguous) used.add(best);
      res.push({ student: st, row: ambiguous ? null : best, score: bestScore, ambiguous: !!ambiguous, excelIndex: i });
    });
    return res;
  }

  /* ===================== الكتابة في الحقول ===================== */
  function setNativeValue(el, value) {
    var win = el.ownerDocument.defaultView;
    var proto = el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value); else el.value = value;
  }

  function writeField(el, value, fireChange) {
    var win = el.ownerDocument.defaultView;
    if (el.isContentEditable) {
      el.textContent = value;
    } else if (el.tagName === 'SELECT') {
      var v = normName(value), opt = null;
      for (var i = 0; i < el.options.length && !opt; i++) {
        var o = el.options[i];
        if (normName(o.value) === v || normName(o.textContent) === v) opt = o;
      }
      if (!opt) return 'لا يوجد خيار مطابق «' + value + '»';
      setNativeValue(el, opt.value);
    } else {
      el.focus && el.focus({ preventScroll: true });
      setNativeValue(el, value);
    }
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    if (fireChange) el.dispatchEvent(new win.Event('change', { bubbles: true }));
    el.dispatchEvent(new win.KeyboardEvent('keyup', { bubbles: true, key: 'Tab' }));
    if (fireChange) { el.dispatchEvent(new win.FocusEvent('blur')); el.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true })); }
    return null;
  }

  function mark(el, color) {
    if (!el) return;
    if (!el.dataset.gaOrigOutline) el.dataset.gaOrigOutline = el.style.outline || 'none';
    el.style.outline = color ? '3px solid ' + color : el.dataset.gaOrigOutline;
    el.style.outlineOffset = '-2px';
  }

  /* ===================== الواجهة ===================== */
  var host = document.createElement('div');
  host.id = TOOL_ID;
  host.style.cssText = 'position:fixed;top:12px;left:12px;z-index:2147483647;';
  document.documentElement.appendChild(host);
  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

  root.innerHTML =
    '<style>' +
    ':host{all:initial}' +
    '*{box-sizing:border-box;font-family:Tahoma,"Segoe UI",Arial,sans-serif}' +
    '.p{direction:rtl;width:430px;max-height:92vh;overflow:auto;background:#fff;color:#1d2433;border:1px solid #cfd6e0;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);font-size:13px;line-height:1.6}' +
    '.h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#0f6b5c;color:#fff;border-radius:12px 12px 0 0;cursor:move;position:sticky;top:0;z-index:2}' +
    '.h b{flex:1;font-size:14px}.h button{background:rgba(255,255,255,.15);color:#fff;border:0;border-radius:6px;width:26px;height:26px;cursor:pointer;font-size:14px}' +
    '.b{padding:12px}.s{border:1px solid #e3e8ef;border-radius:10px;padding:10px;margin-bottom:10px}' +
    '.s>h4{margin:0 0 6px;font-size:13px;color:#0f6b5c}' +
    'textarea{width:100%;height:110px;direction:rtl;border:1px solid #cfd6e0;border-radius:8px;padding:6px;font-size:12px;resize:vertical}' +
    'select,input[type=text]{border:1px solid #cfd6e0;border-radius:6px;padding:3px 6px;font-size:12px;background:#fff;color:#1d2433;max-width:100%}' +
    'label{display:flex;align-items:center;gap:6px;margin:3px 0;cursor:pointer}' +
    '.row{display:flex;align-items:center;gap:8px;margin:4px 0}.row>span{flex:1}' +
    '.btns{display:flex;gap:8px;flex-wrap:wrap}' +
    'button.a{flex:1;padding:8px 10px;border:0;border-radius:8px;cursor:pointer;font-weight:bold;font-size:13px}' +
    '.pri{background:#0f6b5c;color:#fff}.sec{background:#e8f1ef;color:#0f6b5c}.warn{background:#fdecec;color:#a32020}' +
    '.m{font-size:12px;color:#5b6577}.ok{color:#11743b}.bad{color:#b42318}.amb{color:#b26b00}' +
    '.log{max-height:170px;overflow:auto;background:#f7f9fb;border-radius:8px;padding:6px 8px;font-size:12px;white-space:pre-wrap}' +
    '.mini .b{display:none}.mini .p{width:auto}' +
    'table{width:100%;border-collapse:collapse;font-size:11px}td,th{border:1px solid #e3e8ef;padding:2px 4px;text-align:right}th{background:#f3f6f9}' +
    '</style>' +
    '<div class="w"><div class="p">' +
    '<div class="h" id="drag"><b>📋 تعبئة الدرجات من إكسل</b><button id="min" title="تصغير">–</button><button id="x" title="إغلاق">×</button></div>' +
    '<div class="b">' +
    '<div class="s"><h4>١) الصق بيانات الطلاب من إكسل</h4>' +
    '<div class="m">حدّد في إكسل عمود الاسم (أو رقم الهوية) وأعمدة الدرجات مع صف العناوين، ثم انسخ (Ctrl+C) والصق هنا (Ctrl+V).</div>' +
    '<textarea id="data" placeholder="الاسم&#9;المشاركة&#9;الواجبات&#9;الاختبار"></textarea>' +
    '<label><input type="checkbox" id="hdr" checked> الصف الأول يحتوي على العناوين</label>' +
    '<div class="m" id="dataInfo"></div></div>' +
    '<div class="s"><h4>٢) طريقة مطابقة الطالب</h4>' +
    '<div class="row"><span>المطابقة حسب</span><select id="mode"><option value="name">اسم الطالب</option><option value="id">رقم الهوية / السجل المدني</option><option value="order">ترتيب الصفوف (نفس الترتيب تمامًا)</option></select></div>' +
    '<div class="row"><span>عمود المفتاح في إكسل</span><select id="key"></select></div></div>' +
    '<div class="s"><h4>٣) ربط أعمدة إكسل بخانات البوابة</h4>' +
    '<div class="btns" style="margin-bottom:6px"><button class="a sec" id="scan">🔍 قراءة صفحة البوابة</button></div>' +
    '<div class="m" id="pageInfo">افتح صفحة رصد الدرجات ثم اضغط «قراءة صفحة البوابة».</div><div id="map"></div></div>' +
    '<div class="s"><h4>٤) خيارات</h4>' +
    '<label><input type="checkbox" id="skipFilled"> لا تغيّر الخانات المعبأة مسبقًا</label>' +
    '<label><input type="checkbox" id="skipEmpty" checked> تجاهل الخلايا الفارغة في إكسل</label>' +
    '<label><input type="checkbox" id="checkMax" checked> امنع الدرجة الأعلى من الحد الأقصى للخانة</label>' +
    '<label><input type="checkbox" id="fire" checked> إطلاق حدث التغيير (change) بعد كل خانة</label>' +
    '<div class="row"><span>تأخير بين كل خانة (ملّي ثانية)</span><input type="text" id="delay" value="40" style="width:60px"></div></div>' +
    '<div class="btns"><button class="a sec" id="preview">👁️ معاينة</button><button class="a pri" id="fill">✍️ تعبئة الدرجات</button><button class="a warn" id="clear" title="إزالة التظليل">⟲</button></div>' +
    '<div class="m" style="margin-top:8px">⚠️ الأداة لا تضغط زر «حفظ». راجع الدرجات ثم احفظ بنفسك.</div>' +
    '<div class="s" style="margin-top:10px"><h4>التقرير</h4><div class="log" id="log">—</div></div>' +
    '</div></div></div>';

  var $ = function (id) { return root.getElementById ? root.getElementById(id) : root.querySelector('#' + id); };
  var state = { table: [], headers: [], students: [], page: null, results: null };
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch (e) { saved = {}; }

  function save() {
    try {
      var mapping = {};
      root.querySelectorAll('select[data-col]').forEach(function (s) { mapping[s.getAttribute('data-label')] = s.value; });
      localStorage.setItem(STORE_KEY, JSON.stringify({
        mode: $('mode').value, key: $('key').value, mapping: Object.assign(saved.mapping || {}, mapping),
        skipFilled: $('skipFilled').checked, skipEmpty: $('skipEmpty').checked, checkMax: $('checkMax').checked,
        fire: $('fire').checked, delay: $('delay').value
      }));
    } catch (e) { /* التخزين غير متاح */ }
  }
  ['skipFilled', 'skipEmpty', 'checkMax', 'fire'].forEach(function (k) { if (k in saved) $(k).checked = saved[k]; });
  if (saved.delay) $('delay').value = saved.delay;
  if (saved.mode) $('mode').value = saved.mode;

  function log(lines) { $('log').innerHTML = lines.join('\n'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function guessKeyCol(headers, mode) {
    var re = mode === 'id' ? /هوي|سجل|مدني|إقام|اقام|رقم|id/i : /اسم|الطالب|name/i;
    for (var i = 0; i < headers.length; i++) if (re.test(headers[i])) return i;
    if (mode === 'id') {
      for (var c = 0; c < headers.length; c++) if (state.students.length && /^\d{8,}$/.test(normId(state.students[0][c]))) return c;
    }
    return 0;
  }

  function onData() {
    state.table = parseTable($('data').value);
    var hasHdr = $('hdr').checked;
    var width = state.table.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    state.headers = [];
    for (var i = 0; i < width; i++) state.headers.push(hasHdr && state.table[0] && state.table[0][i] ? state.table[0][i] : 'العمود ' + (i + 1));
    state.students = hasHdr ? state.table.slice(1) : state.table.slice();
    var opts = state.headers.map(function (h, i) { return '<option value="' + i + '">' + esc(h) + '</option>'; }).join('');
    $('key').innerHTML = opts;
    var k = (saved.key != null && saved.key < width && saved.mode === $('mode').value) ? saved.key : guessKeyCol(state.headers, $('mode').value);
    $('key').value = String(k);
    $('dataInfo').innerHTML = state.students.length ? '<span class="ok">✔ ' + state.students.length + ' طالب، ' + width + ' عمود</span>' : '';
    $('key').parentElement.style.display = $('mode').value === 'order' ? 'none' : '';
    renderMap();
  }

  function renderMap() {
    var page = state.page;
    if (!page) return;
    if (!page.cols.length) { $('map').innerHTML = ''; return; }
    var keyIdx = parseInt($('key').value, 10);
    var html = '<table><tr><th>خانة البوابة</th><th>عمود إكسل</th></tr>';
    page.cols.forEach(function (c) {
      var savedVal = saved.mapping && saved.mapping[c.label];
      var auto = -1;
      if (savedVal != null && savedVal !== '' && savedVal < state.headers.length) auto = savedVal;
      else {
        var cn = normName(c.label);
        state.headers.forEach(function (h, i) { if (auto < 0 && i !== keyIdx && cn && (normName(h) === cn || normName(h).indexOf(cn) >= 0 || cn.indexOf(normName(h)) >= 0)) auto = i; });
      }
      html += '<tr><td>' + esc(c.label) + (c.max ? ' <span class="m">(من ' + esc(c.max) + ')</span>' : '') + (c.isSelect ? ' <span class="m">[قائمة]</span>' : '') + '</td><td><select data-col="' + c.index + '" data-label="' + esc(c.label) + '"><option value="">— لا شيء —</option>' +
        state.headers.map(function (h, i) { return '<option value="' + i + '"' + (String(auto) === String(i) ? ' selected' : '') + '>' + esc(h) + '</option>'; }).join('') +
        '</select></td></tr>';
    });
    $('map').innerHTML = html + '</table>';
    root.querySelectorAll('select[data-col]').forEach(function (s) { s.addEventListener('change', save); });
  }

  function doScan() {
    clearMarks();
    state.page = scanPage();
    var n = state.page.rows.length;
    $('pageInfo').innerHTML = n
      ? '<span class="ok">✔ وُجد ' + n + ' صف طالب و ' + state.page.cols.length + ' خانة إدخال في كل صف.</span>'
      : '<span class="bad">✘ لم أجد جدول درجات قابل للتعبئة. تأكد أنك في صفحة الرصد وأن الخانات ظاهرة، ثم أعد المحاولة.</span>';
    renderMap();
    return n > 0;
  }

  function mapping() {
    var m = [];
    root.querySelectorAll('select[data-col]').forEach(function (s) { if (s.value !== '') m.push({ field: parseInt(s.getAttribute('data-col'), 10), col: parseInt(s.value, 10), label: s.getAttribute('data-label') }); });
    return m;
  }

  function ready() {
    if (!state.students.length) { log(['<span class="bad">الصق بيانات الطلاب أولًا.</span>']); return false; }
    if (!state.page || !state.page.rows.length) { if (!doScan()) { log(['<span class="bad">لم يتم العثور على خانات الدرجات في الصفحة.</span>']); return false; } }
    if (!mapping().length) { log(['<span class="bad">اختر عمود إكسل واحدًا على الأقل لخانة في البوابة (الخطوة ٣).</span>']); return false; }
    return true;
  }

  function runMatch() {
    // نعيد قراءة الصفحة كل مرة لأن البوابة قد تعيد بناء الجدول
    var prevMap = mapping();
    state.page = scanPage();
    renderMap();
    root.querySelectorAll('select[data-col]').forEach(function (s) {
      var p = prevMap.filter(function (x) { return x.label === s.getAttribute('data-label'); })[0];
      if (p) s.value = String(p.col);
    });
    state.results = match(state.students, state.page, $('mode').value, parseInt($('key').value, 10));
    return state.results;
  }

  function keyOf(st) { return $('mode').value === 'order' ? (st[0] || '') : (st[parseInt($('key').value, 10)] || ''); }

  function preview() {
    if (!ready()) return;
    clearMarks();
    var res = runMatch(), ok = 0, lines = [], matchedRows = new Set();
    res.forEach(function (r) {
      if (r.row) { ok++; matchedRows.add(r.row); mark(r.row.el, '#16a34a'); }
      else lines.push('<span class="' + (r.ambiguous ? 'amb' : 'bad') + '">' + (r.ambiguous ? '⚠ تشابه أسماء: ' : '✘ غير موجود في الصفحة: ') + esc(keyOf(r.student)) + '</span>');
    });
    var notIn = state.page.rows.filter(function (r) { return !matchedRows.has(r); });
    notIn.forEach(function (r) { mark(r.el, '#f59e0b'); });
    log(['<b>المعاينة:</b> <span class="ok">' + ok + ' طالب مطابق (أخضر)</span>، ' + (res.length - ok) + ' غير مطابق، ' + notIn.length + ' صف في الصفحة بلا بيانات (برتقالي).'].concat(lines,
      notIn.length && notIn.length <= 40 ? ['', '<b>صفوف في الصفحة بلا بيانات:</b>'].concat(notIn.map(function (r) { return '• ' + esc(r.text.slice(0, 60)); })) : []));
    save();
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function fill() {
    if (!ready()) return;
    clearMarks();
    var res = runMatch(), m = mapping();
    var opt = { skipFilled: $('skipFilled').checked, skipEmpty: $('skipEmpty').checked, checkMax: $('checkMax').checked, fire: $('fire').checked, delay: Math.max(0, parseInt(toLatinDigits($('delay').value), 10) || 0) };
    var filled = 0, skipped = 0, errors = [], missing = [];
    $('fill').disabled = true;
    for (var i = 0; i < res.length; i++) {
      var r = res[i];
      if (!r.row) { missing.push((r.ambiguous ? '⚠ تشابه أسماء: ' : '✘ ') + keyOf(r.student)); continue; }
      var rowOk = true;
      for (var j = 0; j < m.length; j++) {
        var el = r.row.fields[m[j].field];
        if (!el) continue;
        var v = cleanGrade(r.student[m[j].col]);
        if (v === '' && opt.skipEmpty) { skipped++; continue; }
        if (opt.skipFilled && String(el.value || el.textContent || '').trim() !== '' && el.tagName !== 'SELECT') { skipped++; continue; }
        var max = el.getAttribute && el.getAttribute('max');
        if (opt.checkMax && max !== null && max !== '' && !isNaN(parseFloat(v)) && parseFloat(v) > parseFloat(max)) {
          errors.push(keyOf(r.student) + ' — ' + m[j].label + ': ' + v + ' أكبر من ' + max); mark(el, '#dc2626'); rowOk = false; continue;
        }
        var err = writeField(el, v, opt.fire);
        if (err) { errors.push(keyOf(r.student) + ' — ' + m[j].label + ': ' + err); mark(el, '#dc2626'); rowOk = false; }
        else filled++;
        if (opt.delay) await sleep(opt.delay);
      }
      mark(r.row.el, rowOk ? '#16a34a' : '#dc2626');
    }
    $('fill').disabled = false;
    log(['<b class="ok">✔ تمت تعبئة ' + filled + ' خانة.</b>' + (skipped ? ' (تم تجاوز ' + skipped + ')' : ''),
      errors.length ? '<span class="bad">أخطاء: ' + errors.length + '</span>' : '',
      missing.length ? '<span class="bad">طلاب لم يُعثر عليهم: ' + missing.length + '</span>' : '',
      ''].concat(errors.map(function (e) { return '<span class="bad">• ' + esc(e) + '</span>'; }), missing.map(function (e) { return '<span class="amb">• ' + esc(e) + '</span>'; }),
      ['', '👈 راجع الدرجات في الصفحة ثم اضغط زر الحفظ في البوابة.']).filter(function (x, idx) { return x !== '' || idx > 3; }));
    save();
  }

  function clearMarks() {
    allDocs().forEach(function (d) { d.querySelectorAll('[data-ga-orig-outline]').forEach(function (el) { el.style.outline = el.dataset.gaOrigOutline === 'none' ? '' : el.dataset.gaOrigOutline; delete el.dataset.gaOrigOutline; }); });
  }

  /* أحداث */
  // نحتفظ بالبيانات الملصوقة في هذا التبويب فقط (حتى لو أعادت البوابة تحميل الصفحة عند التنقل بين الصفحات)
  try { var keep = sessionStorage.getItem(STORE_KEY + '.data'); if (keep) $('data').value = keep; } catch (e) { /* غير متاح */ }
  $('data').addEventListener('input', function () { try { sessionStorage.setItem(STORE_KEY + '.data', $('data').value); } catch (e) { /* غير متاح */ } onData(); });
  $('hdr').addEventListener('change', onData);
  $('mode').addEventListener('change', function () { $('key').value = String(guessKeyCol(state.headers, $('mode').value)); $('key').parentElement.style.display = $('mode').value === 'order' ? 'none' : ''; save(); });
  $('key').addEventListener('change', save);
  ['skipFilled', 'skipEmpty', 'checkMax', 'fire', 'delay'].forEach(function (k) { $(k).addEventListener('change', save); });
  $('scan').addEventListener('click', doScan);
  $('preview').addEventListener('click', preview);
  $('fill').addEventListener('click', fill);
  $('clear').addEventListener('click', function () { clearMarks(); log(['—']); });
  $('x').addEventListener('click', function () { clearMarks(); host.remove(); });
  $('min').addEventListener('click', function () { root.querySelector('.w').classList.toggle('mini'); });

  // سحب اللوحة
  (function () {
    var bar = $('drag'), sx, sy, ox, oy, on = false;
    bar.addEventListener('mousedown', function (e) { if (e.target.tagName === 'BUTTON') return; on = true; sx = e.clientX; sy = e.clientY; var r = host.getBoundingClientRect(); ox = r.left; oy = r.top; e.preventDefault(); });
    window.addEventListener('mousemove', function (e) { if (!on) return; host.style.left = Math.max(0, ox + e.clientX - sx) + 'px'; host.style.top = Math.max(0, oy + e.clientY - sy) + 'px'; });
    window.addEventListener('mouseup', function () { on = false; });
  })();

  onData();
  doScan();

  // للاختبار الآلي
  window.__gradeAutofill = { parseTable: parseTable, normName: normName, scanPage: scanPage, match: match };
})();
