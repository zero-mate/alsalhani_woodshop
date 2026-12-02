let activeTab = 'home';
let currentCustomerId = null;
let allCustomers = [];
let budgetTransactions = [];
let appSettings = {
  workshop_name: 'معمل الصالحاني',
  workshop_phone: '',
  workshop_address: '',
  exchange_rate: '15000',
  show_syp_converted: '1',
  theme: 'dark',
  github_repo: '',
  github_branch: 'main',
  local_version: 'محلي'
};

const PART_COLORS = ['#e8c067','#80cbc4','#90caf9','#ce93d8','#a5d6a7','#f48fb1','#ffcc80','#bcaaa4','#81d4fa','#c5e1a5'];
const TODAY = new Date().toISOString().slice(0, 10);
const THIS_MONTH = TODAY.slice(0, 7);
const NAME_RE = /^[\u0600-\u06FFa-zA-Z\s]+$/;
const PHONE_RE = /^[0-9+\-\s]{7,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TAB_TITLES = {
  home: '',
  cutlist: 'تقطيع الألواح — سم',
  customers: 'الزبائن والفواتير',
  'customer-detail': 'تفاصيل الزبون والفاتورة',
  budget: 'الميزانية اليومية والشهرية',
  settings: 'الإعدادات والتحديث'
};

document.addEventListener('DOMContentLoaded', async () => {
  initDates();
  bindEvents();
  clearCutlist(false);
  await loadSettings();
  await refreshCurrentTab();
  setTimeout(() => {
    const sp = document.getElementById('splashScreen');
    if (sp) sp.classList.add('splash-hide');
    document.body.classList.add('app-ready');
  }, 950);
});

function initDates() {
  document.getElementById('budgetMonth').value = THIS_MONTH;
  document.getElementById('ordDate').value = TODAY;
  document.getElementById('payDate').value = TODAY;
  document.getElementById('txDate').value = TODAY;
  document.getElementById('homeDateLabel').textContent = 'الشهر: ' + THIS_MONTH;

  const now = new Date();
  ['custMonthFilter', 'cdMonthFilter'].forEach(selId => {
    const sel = document.getElementById(selId);
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const val = d.toISOString().slice(0, 7);
      const opt = document.createElement('option');
      opt.value = val; opt.textContent = val;
      sel.appendChild(opt);
    }
  });
}

function bindEvents() {
  document.getElementById('brandHome').addEventListener('click', () => switchTab('home'));
  document.getElementById('btnBackHome').addEventListener('click', () => switchTab('home'));
  document.getElementById('btnBackToCustomers').addEventListener('click', () => switchTab('customers'));
  document.getElementById('btnGlobalRefresh').addEventListener('click', () => refreshCurrentTab(true));

  document.querySelectorAll('.home-card[data-goto]').forEach(card => {
    card.addEventListener('click', () => switchTab(card.dataset.goto));
  });
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => toggleModal(btn.dataset.close, false));
  });

  // CutList
  document.getElementById('btnAddStock').addEventListener('click', () => addStockRow());
  document.getElementById('btnAddPart').addEventListener('click', () => addPartRow());
  document.getElementById('btnRunCutlist').addEventListener('click', runCutList);
  document.getElementById('btnClearCutlist').addEventListener('click', () => clearCutlist(true));
  document.getElementById('btnSaveCutlist').addEventListener('click', saveCutlistProject);
  document.getElementById('btnPrintCutlist').addEventListener('click', () => window.print());

  // Customers
  document.getElementById('btnRefreshCustomers').addEventListener('click', () => loadCustomers(true));
  document.getElementById('btnRefreshDetail').addEventListener('click', () => openCustomerDetail(currentCustomerId, true));
  document.getElementById('btnOpenCustModal').addEventListener('click', () => { hideErr('errCustomer'); toggleModal('modalCustomer', true); });
  document.getElementById('btnOpenOrderModal').addEventListener('click', () => { hideErr('errOrder'); toggleModal('modalOrder', true); });
  document.getElementById('btnOpenPayModal').addEventListener('click', () => { hideErr('errPayment'); toggleModal('modalPayment', true); });
  document.getElementById('btnPrintInvoice').addEventListener('click', () => window.print());
  document.getElementById('btnDelCustomer').addEventListener('click', deleteCurrentCustomer);
  document.getElementById('btnSaveDiscount').addEventListener('click', saveCustomerDiscount);
  document.getElementById('cdDiscountPercent').addEventListener('input', e => {
    const v = parseFloat(e.target.value) || 0;
    if (v > 0) document.getElementById('cdDiscountEnabled').checked = true;
  });

  document.getElementById('custSearch').addEventListener('input', renderCustomersGrid);
  document.getElementById('custMonthFilter').addEventListener('change', () => loadCustomers());
  document.getElementById('cdMonthFilter').addEventListener('change', () => openCustomerDetail(currentCustomerId));

  document.getElementById('ordQty').addEventListener('input', calcOrderTotal);
  document.getElementById('ordUnit').addEventListener('input', calcOrderTotal);

  // Budget
  document.getElementById('btnRefreshBudget').addEventListener('click', () => loadBudget(true));
  document.getElementById('budgetMonth').addEventListener('change', () => loadBudget());
  document.getElementById('btnOpenTxModal').addEventListener('click', () => openTxModal(null));

  // Forms
  document.getElementById('formCustomer').addEventListener('submit', submitCustomer);
  document.getElementById('formOrder').addEventListener('submit', submitOrder);
  document.getElementById('formPayment').addEventListener('submit', submitPayment);
  document.getElementById('formTx').addEventListener('submit', submitTx);
  document.getElementById('formSettings').addEventListener('submit', saveSettings);

  // Backup & GitHub
  document.getElementById('btnCreateBackup').addEventListener('click', createBackup);
  document.getElementById('btnCheckUpdate').addEventListener('click', checkGithubUpdate);
  document.getElementById('btnApplyUpdate').addEventListener('click', applyGithubUpdate);
  document.getElementById('setTheme').addEventListener('change', e => {
    document.documentElement.setAttribute('data-theme', e.target.value);
  });
}

async function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tabName));
  const isHome = tabName === 'home';
  document.getElementById('btnBackHome').classList.toggle('hidden', isHome);
  document.getElementById('topbarSectionTitle').textContent = TAB_TITLES[tabName] || '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  await refreshCurrentTab(false);
}

async function refreshCurrentTab(notify = false) {
  try {
    if (activeTab === 'home') await loadHome();
    else if (activeTab === 'cutlist') await loadCutlistProjects();
    else if (activeTab === 'customers') await loadCustomers();
    else if (activeTab === 'customer-detail' && currentCustomerId) await openCustomerDetail(currentCustomerId);
    else if (activeTab === 'budget') await loadBudget();
    else if (activeTab === 'settings') { await loadSettings(); await loadBackups(); }
    if (notify) showToast('تم تحديث البيانات');
  } catch (e) {
    showToast(e.message || 'تعذر التحديث');
  }
}

// دالة API مصلّحة تفصل action عن query parameters بـ URLSearchParams
async function api(action, method = 'GET', body = null, params = {}) {
  const qs = new URLSearchParams({ action, ...params });
  const opts = { method, headers: { 'Content-Type': 'application/json' }, cache: 'no-store' };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await fetch(`/api?${qs.toString()}`, opts);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'حدث خطأ في العملية');
  return data;
}

// ==================== أدوات التحقق من المدخلات ====================
function validateNameField(val, label) {
  const s = String(val || '').trim();
  if (!s) return `${label} مطلوب`;
  if (!NAME_RE.test(s)) return `${label} يجب أن يحتوي على أحرف ومسافات فقط بدون أرقام أو رموز`;
  return null;
}
function validatePhoneField(val) {
  const s = String(val || '').trim();
  if (s && !PHONE_RE.test(s)) return 'رقم الهاتف يجب أن يحتوي على أرقام فقط (7 إلى 20 خانة)';
  return null;
}
function validateDateField(val) {
  const s = String(val || '').trim();
  if (!DATE_RE.test(s) || isNaN(Date.parse(s))) return 'يرجى إدخال تاريخ صحيح بصيغة YYYY-MM-DD';
  return null;
}
function validatePosNum(val, label) {
  const n = Number(val);
  if (val === '' || isNaN(n) || n <= 0) return `${label} يجب أن يكون رقماً أكبر من صفر`;
  return null;
}
function showErr(id, msgs) {
  const el = document.getElementById(id);
  const list = Array.isArray(msgs) ? msgs : [msgs];
  if (list.length > 1) {
    el.innerHTML = '<ul>' + list.map(m => '<li>' + escapeHtml(m) + '</li>').join('') + '</ul>';
  } else {
    el.textContent = list[0] || '';
  }
  el.classList.remove('hidden');
}
function hideErr(id) {
  const el = document.getElementById(id);
  el.classList.add('hidden');
  el.innerHTML = '';
}
function setInvalid(elId, isBad) {
  const el = document.getElementById(elId);
  if (el) el.classList.toggle('input-invalid', Boolean(isBad));
}
function validateNonNegNum(val, label) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  if (isNaN(n) || n < 0) return `${label} يجب أن يكون رقماً صحيحاً غير سالب`;
  return null;
}

function getRate() { return Math.max(1, parseFloat(appSettings.exchange_rate) || 15000); }
function showSypEq() { return appSettings.show_syp_converted !== '0'; }
function fmtMoney(val, cur) {
  const n = Number(val || 0);
  if (cur === 'USD') return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Math.round(n).toLocaleString('en-US') + ' ل.س';
}
function fmtSypEq(usdVal) {
  if (!showSypEq()) return '';
  return '≈ ' + Math.round(Number(usdVal || 0) * getRate()).toLocaleString('en-US') + ' ل.س';
}
function toggleModal(id, show) { document.getElementById(id).classList.toggle('hidden', !show); }
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2800);
}
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
}

// ==================== 0. الرئيسية ====================
async function loadHome() {
  const res = await api('get_home_summary', 'GET', null, { month: THIS_MONTH });
  document.getElementById('hNetUSD').textContent = fmtMoney(res.net_USD, 'USD');
  document.getElementById('hNetUSD_eq').textContent = fmtSypEq(res.net_USD);
  document.getElementById('hCustBalUSD').textContent = fmtMoney(res.cust_balance_USD, 'USD');
  document.getElementById('hCustBalUSD_eq').textContent = fmtSypEq(res.cust_balance_USD);
  document.getElementById('hIncUSD').textContent = fmtMoney(res.income_USD, 'USD');
  document.getElementById('hIncUSD_eq').textContent = fmtSypEq(res.income_USD);
  document.getElementById('hActiveOrders').textContent = res.active_orders;
}

// ==================== 1. CutList Optimizer + Clear + تقدير النقص ====================
function clearCutlist(notify = true) {
  document.querySelector('#stockTable tbody').innerHTML = '';
  document.querySelector('#partsTable tbody').innerHTML = '';
  addStockRow('', '', 1);
  addPartRow('', '', '', 1, true);
  document.getElementById('clProjectName').value = '';
  document.getElementById('clSheetsUsed').textContent = '0';
  document.getElementById('clUsedArea').textContent = '0%';
  document.getElementById('clWastePct').textContent = '0%';
  document.getElementById('clCutsInfo').textContent = '0';
  document.getElementById('clPlacedCount').textContent = '0 / 0';
  document.getElementById('clShortageBox').classList.add('hidden');
  document.getElementById('clSheetsOutput').innerHTML = '<div class="card empty-state">أدخل أبعاد الألواح والقطع بالسنتيمتر ثم اضغط "احسب التقطيع".</div>';
  if (notify) showToast('تم مسح الشاشة');
}

function addStockRow(len = '', wid = '', qty = 1) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input type="number" class="s-len" value="${len}" min="1" step="0.1" placeholder="244"></td>
    <td><input type="number" class="s-wid" value="${wid}" min="1" step="0.1" placeholder="122"></td>
    <td><input type="number" class="s-qty" value="${qty}" min="1" step="1"></td>
    <td><button type="button" class="del-row">×</button></td>
  `;
  tr.querySelector('.del-row').addEventListener('click', () => tr.remove());
  document.querySelector('#stockTable tbody').appendChild(tr);
}

function addPartRow(label = '', len = '', wid = '', qty = 1, canRotate = true) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input type="text" class="p-lbl" value="${escapeHtml(label)}" placeholder="اسم القطعة"></td>
    <td><input type="number" class="p-len" value="${len}" min="1" step="0.1" placeholder="سم"></td>
    <td><input type="number" class="p-wid" value="${wid}" min="1" step="0.1" placeholder="سم"></td>
    <td><input type="number" class="p-qty" value="${qty}" min="1" step="1"></td>
    <td style="text-align:center"><input type="checkbox" class="p-rot" ${canRotate ? 'checked' : ''}></td>
    <td><button type="button" class="del-row">×</button></td>
  `;
  tr.querySelector('.del-row').addEventListener('click', () => tr.remove());
  document.querySelector('#partsTable tbody').appendChild(tr);
}

function collectCutlistInputs() {
  const stock = [];
  document.querySelectorAll('#stockTable tbody tr').forEach(tr => {
    const l = parseFloat(tr.querySelector('.s-len').value);
    const w = parseFloat(tr.querySelector('.s-wid').value);
    const q = parseInt(tr.querySelector('.s-qty').value, 10) || 1;
    if (l > 0 && w > 0 && q > 0) stock.push({ l, w, q });
  });
  const parts = [];
  document.querySelectorAll('#partsTable tbody tr').forEach((tr, idx) => {
    const label = tr.querySelector('.p-lbl').value.trim() || `قطعة ${idx + 1}`;
    const l = parseFloat(tr.querySelector('.p-len').value);
    const w = parseFloat(tr.querySelector('.p-wid').value);
    const q = parseInt(tr.querySelector('.p-qty').value, 10) || 1;
    const canRotate = tr.querySelector('.p-rot').checked;
    if (l > 0 && w > 0 && q > 0) {
      parts.push({ label, l, w, q, canRotate, color: PART_COLORS[idx % PART_COLORS.length] });
    }
  });
  const kerfMm = Math.max(0, parseFloat(document.getElementById('clKerf').value) || 0);
  return { stock, parts, kerfMm, kerfCm: kerfMm / 10, allowRotation: document.getElementById('clRotate').checked, cutDirection: document.getElementById('clDirection').value };
}

function packIntoSheets(items, sheetSpecs, kerfCm, allowRotation, cutDirection) {
  const packedSheets = [];
  const remaining = items.map(x => ({ ...x }));
  for (const sp of sheetSpecs) {
    if (!remaining.length) break;
    const sheet = { l: sp.l, w: sp.w, placed: [], cutsCount: 0, cutLength: 0, freeRects: [{ x: 0, y: 0, w: sp.l, h: sp.w }] };
    for (let i = 0; i < remaining.length; i++) {
      const part = remaining[i];
      const fit = findBestGuillotineRect(sheet.freeRects, part.l, part.w, allowRotation && part.canRotate);
      if (fit) {
        sheet.placed.push({ x: fit.rect.x, y: fit.rect.y, w: fit.pw, h: fit.ph, label: part.label, rotated: fit.rotated, color: part.color });
        const cm = splitGuillotineRect(sheet.freeRects, fit.index, fit.pw, fit.ph, kerfCm, cutDirection);
        sheet.cutsCount += cm.cuts; sheet.cutLength += cm.length;
        remaining.splice(i, 1); i--;
      }
    }
    if (sheet.placed.length > 0) packedSheets.push(sheet);
  }
  return { packedSheets, remaining };
}

function runCutList() {
  const { stock, parts, kerfCm, allowRotation, cutDirection } = collectCutlistInputs();
  if (!stock.length || !parts.length) { showToast('أدخل لوحاً واحداً وقطعة واحدة بأبعاد صحيحة'); return; }

  const items = [];
  parts.forEach(p => { for (let i = 0; i < p.q; i++) items.push({ label: p.label, l: p.l, w: p.w, canRotate: p.canRotate, color: p.color, area: p.l * p.w }); });
  items.sort((a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || b.area - a.area);

  const availableSheets = [];
  stock.forEach(s => { for (let i = 0; i < s.q; i++) availableSheets.push({ l: s.l, w: s.w }); });

  const { packedSheets, remaining } = packIntoSheets(items, availableSheets, kerfCm, allowRotation, cutDirection);

  let totalSheetArea = 0, totalUsedArea = 0, placedCount = 0, totalCuts = 0, totalCutLen = 0;
  packedSheets.forEach(s => {
    totalSheetArea += s.l * s.w;
    totalCuts += s.cutsCount;
    totalCutLen += s.cutLength;
    s.placed.forEach(p => { totalUsedArea += p.w * p.h; placedCount++; });
  });

  const usedPct = totalSheetArea > 0 ? ((totalUsedArea / totalSheetArea) * 100).toFixed(1) : 0;
  const wastePct = totalSheetArea > 0 ? (100 - usedPct).toFixed(1) : 0;

  document.getElementById('clSheetsUsed').textContent = packedSheets.length;
  document.getElementById('clUsedArea').textContent = usedPct + '%';
  document.getElementById('clWastePct').textContent = wastePct + '%';
  document.getElementById('clCutsInfo').textContent = `${totalCuts} (${Math.round(totalCutLen)} سم)`;
  document.getElementById('clPlacedCount').textContent = `${placedCount} / ${items.length}`;

  // تقدير النقص الدقيق إذا لم تتسع جميع القطع
  const shortageBox = document.getElementById('clShortageBox');
  if (remaining.length > 0) {
    const primarySheet = stock[0];
    const missingAreaCm2 = remaining.reduce((acc, p) => acc + (p.l * p.w), 0);
    const missingAreaM2 = (missingAreaCm2 / 10000).toFixed(2);
    // محاكاة افتراضية لحساب العدد الدقيق للألواح الإضافية المطلوبة
    const extraSpecs = Array.from({ length: 50 }, () => ({ l: primarySheet.l, w: primarySheet.w }));
    const sim = packIntoSheets(remaining, extraSpecs, kerfCm, allowRotation, cutDirection);
    const extraNeeded = sim.packedSheets.length;
    const oversized = sim.remaining;

    let estText = '';
    if (oversized.length > 0) {
      estText = `يوجد ${oversized.length} قطعة أبعادها أكبر من قياس اللوح (${primarySheet.l}×${primarySheet.w} سم) ولا يمكن قصها من هذا اللوح.`;
    } else {
      estText = `تقدير النقص: تحتاج إلى ${extraNeeded} لوح إضافي بقياس (${primarySheet.l} × ${primarySheet.w} سم) — المساحة الناقصة: ${Math.round(missingAreaCm2).toLocaleString('en-US')} سم² (${missingAreaM2} م²).`;
    }

    shortageBox.classList.remove('hidden');
    shortageBox.innerHTML = `
      <h4>تنبيه نقص ألواح — لم تتسع ${remaining.length} قطعة</h4>
      <div class="shortage-estimate">${estText}</div>
      <div class="muted">القطع المتبقية بدون لوح:</div>
      <div class="shortage-list">
        ${remaining.map(p => `<span class="shortage-tag">${escapeHtml(p.label)} (${p.l}×${p.w} سم)</span>`).join('')}
      </div>
    `;
  } else {
    shortageBox.classList.add('hidden');
  }

  const out = document.getElementById('clSheetsOutput');
  if (!packedSheets.length) {
    out.innerHTML = '<div class="card empty-state">لم تتسع أي قطعة في الألواح المدخلة.</div>';
    return;
  }

  out.innerHTML = packedSheets.map((s, idx) => {
    const sWaste = (100 - (s.placed.reduce((a, p) => a + p.w * p.h, 0) / (s.l * s.w)) * 100).toFixed(1);
    const rectsSvg = s.placed.map(p => {
      const fs = Math.max(3, Math.min(p.w, p.h) * 0.16, 4.5);
      return `<g><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${p.color}" stroke="#111" stroke-width="0.6"/><text x="${p.x+p.w/2}" y="${p.y+p.h/2-fs*0.4}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" fill="#111" font-weight="700">${escapeHtml(p.label)}</text><text x="${p.x+p.w/2}" y="${p.y+p.h/2+fs*0.85}" font-size="${fs*0.85}" text-anchor="middle" dominant-baseline="middle" fill="#222">${p.w}×${p.h} سم${p.rotated?' ↻':''}</text></g>`;
    }).join('');
    return `<div class="sheet-card"><div class="sheet-card-header"><strong>لوح #${idx+1} (${s.l} × ${s.w} سم)</strong><span>القطع: ${s.placed.length} | القصات: ${s.cutsCount} | الهدر: ${sWaste}%</span></div><svg class="sheet-svg" viewBox="0 0 ${s.l} ${s.w}" preserveAspectRatio="xMidYMid meet"><defs><pattern id="hatch${idx}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" stroke="#3a3228" stroke-width="1"/></pattern></defs><rect x="0" y="0" width="${s.l}" height="${s.w}" fill="url(#hatch${idx})"/>${rectsSvg}</svg></div>`;
  }).join('');
}

function findBestGuillotineRect(freeRects, pw, ph, allowRotation) {
  let best = null, bestScore = Infinity;
  freeRects.forEach((r, idx) => {
    if (pw <= r.w + 1e-6 && ph <= r.h + 1e-6) { const sc = Math.min(r.w - pw, r.h - ph); if (sc < bestScore) { bestScore = sc; best = { index: idx, rect: r, pw, ph, rotated: false }; } }
    if (allowRotation && ph <= r.w + 1e-6 && pw <= r.h + 1e-6) { const sc = Math.min(r.w - ph, r.h - pw); if (sc < bestScore) { bestScore = sc; best = { index: idx, rect: r, pw: ph, ph: pw, rotated: true }; } }
  });
  return best;
}

function splitGuillotineRect(freeRects, index, pw, ph, kerf, direction) {
  const r = freeRects.splice(index, 1)[0];
  const rightW = r.w - pw - kerf, bottomH = r.h - ph - kerf;
  let cuts = 0, length = 0, vert = (rightW * r.h > r.w * bottomH);
  if (direction === 'width') vert = true;
  if (direction === 'length') vert = false;
  if (vert) {
    if (rightW > 0.1) { freeRects.push({ x: r.x + pw + kerf, y: r.y, w: rightW, h: r.h }); cuts++; length += r.h; }
    if (bottomH > 0.1) { freeRects.push({ x: r.x, y: r.y + ph + kerf, w: pw, h: bottomH }); cuts++; length += pw; }
  } else {
    if (bottomH > 0.1) { freeRects.push({ x: r.x, y: r.y + ph + kerf, w: r.w, h: bottomH }); cuts++; length += r.w; }
    if (rightW > 0.1) { freeRects.push({ x: r.x + pw + kerf, y: r.y, w: rightW, h: ph }); cuts++; length += ph; }
  }
  return { cuts, length };
}

async function saveCutlistProject() {
  const name = document.getElementById('clProjectName').value.trim();
  if (!name) { showToast('اكتب اسم المشروع أولاً'); return; }
  const { stock, parts, kerfMm, allowRotation, cutDirection } = collectCutlistInputs();
  if (!stock.length || !parts.length) { showToast('أدخل الألواح والقطع قبل الحفظ'); return; }
  try {
    await api('save_cutlist', 'POST', { name, kerf: kerfMm, allow_rotation: allowRotation, cut_direction: cutDirection, stock, parts });
    document.getElementById('clProjectName').value = '';
    await loadCutlistProjects();
    showToast('تم حفظ مشروع التقطيع');
  } catch (e) { showToast(e.message); }
}

async function loadCutlistProjects() {
  const res = await api('get_cutlists');
  const container = document.getElementById('savedCutlists');
  container.innerHTML = '';
  if (!res.projects.length) { container.innerHTML = '<span class="muted">لا يوجد مشاريع محفوظة</span>'; return; }
  res.projects.forEach(p => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.innerHTML = `${escapeHtml(p.name)} <span class="chip-del">×</span>`;
    chip.addEventListener('click', () => applyCutlistProject(p));
    chip.querySelector('.chip-del').addEventListener('click', async e => {
      e.stopPropagation();
      await api('delete_cutlist', 'POST', { id: p.id });
      await loadCutlistProjects();
    });
    container.appendChild(chip);
  });
}

function applyCutlistProject(p) {
  document.getElementById('clKerf').value = p.kerf;
  document.getElementById('clRotate').checked = Number(p.allow_rotation) === 1;
  document.getElementById('clDirection').value = p.cut_direction || 'optimal';
  document.querySelector('#stockTable tbody').innerHTML = '';
  document.querySelector('#partsTable tbody').innerHTML = '';
  JSON.parse(p.stock_json || '[]').forEach(s => addStockRow(s.l, s.w, s.q));
  JSON.parse(p.parts_json || '[]').forEach(pt => addPartRow(pt.label, pt.l, pt.w, pt.q, pt.canRotate !== false));
  runCutList();
}

// ==================== 2. قائمة الزبائن الكاملة + صفحة التفاصيل ====================
async function loadCustomers(notify = false) {
  const month = document.getElementById('custMonthFilter').value || 'all';
  const res = await api('get_customers', 'GET', null, { month });
  allCustomers = res.customers;
  renderCustomersGrid();
  if (notify) showToast('تم تحديث قائمة الزبائن');
}

function renderCustomersGrid() {
  const q = document.getElementById('custSearch').value.trim().toLowerCase();
  const filtered = allCustomers.filter(c => c.name.toLowerCase().includes(q) || (c.phone || '').includes(q));
  const grid = document.getElementById('customersGrid');
  grid.innerHTML = '';

  if (!filtered.length) {
    grid.innerHTML = '<div class="card empty-state" style="grid-column:1/-1">لا يوجد زبائن مسجلين بعد. اضغط "+ زبون جديد" للبدء.</div>';
    return;
  }

  filtered.forEach(c => {
    const card = document.createElement('div');
    card.className = 'customer-card';
    const discBadge = c.discount_enabled && c.discount_percent > 0 ? `<span class="pill-badge gold-pill">حسم ${c.discount_percent}%</span>` : '';
    card.innerHTML = `
      <div class="cust-card-head">
        <div>
          <h3>${escapeHtml(c.name)}</h3>
          <div class="muted">${escapeHtml([c.phone, c.address].filter(Boolean).join(' — ') || 'بدون هاتف')}</div>
        </div>
        ${discBadge}
      </div>
      <div class="cust-card-stats">
        <div><span class="muted">الطلبات:</span> <strong>${c.orders_count}</strong></div>
        <div><span class="muted">الإجمالي:</span> <strong>${fmtMoney(c.billed_USD, 'USD')}</strong></div>
        <div><span class="muted">المدفوع:</span> <strong class="text-success">${fmtMoney(c.paid_USD, 'USD')}</strong></div>
        <div><span class="muted">المتبقي:</span> <strong class="text-gold">${fmtMoney(c.balance_USD, 'USD')}</strong></div>
      </div>
    `;
    card.addEventListener('click', () => {
      currentCustomerId = c.id;
      document.getElementById('cdMonthFilter').value = document.getElementById('custMonthFilter').value || 'all';
      switchTab('customer-detail');
    });
    grid.appendChild(card);
  });
}

async function openCustomerDetail(id, notify = false) {
  if (!id) return;
  currentCustomerId = id;
  const month = document.getElementById('cdMonthFilter').value || 'all';
  const res = await api('get_customer_statement', 'GET', null, { customer_id: id, month });
  const c = res.customer;

  document.getElementById('cdName').textContent = c.name;
  document.getElementById('cdPhone').textContent = [c.phone, c.address].filter(Boolean).join(' — ');
  document.getElementById('printWorkshopName').textContent = appSettings.workshop_name || 'معمل الصالحاني';
  document.getElementById('printWorkshopMeta').textContent = [appSettings.workshop_phone, appSettings.workshop_address].filter(Boolean).join(' | ');
  document.getElementById('printCustName').textContent = c.name;
  document.getElementById('printPeriod').textContent = month === 'all' ? 'كامل الحساب' : month;
  document.getElementById('printDate').textContent = TODAY;

  // إعدادات المبلغ المطلوب الكامل والحسم
  document.getElementById('cdAgreedTotal').value = Number(c.agreed_total) > 0 ? c.agreed_total : '';
  document.getElementById('cdDiscountEnabled').checked = Number(c.discount_enabled) === 1;
  document.getElementById('cdDiscountPercent').value = c.discount_percent || 0;

  document.getElementById('printOrdersCount').textContent = res.orders.length;

  const t = res.totals;
  document.getElementById('cdSubUSD').textContent = fmtMoney(t.subtotal, 'USD');
  const sourceNote = t.using_agreed ? ' (مبلغ متفق عليه)' : ' (مجموع الطلبات)';
  document.getElementById('cdDiscUSDLabel').textContent = t.discount > 0
    ? `حسم ${c.discount_percent}%: -${fmtMoney(t.discount, 'USD')}${sourceNote}`
    : `بدون حسم${sourceNote}`;
  document.getElementById('cdBilledUSD').textContent = fmtMoney(t.billed, 'USD');
  document.getElementById('cdBilledUSD_eq').textContent = fmtSypEq(t.billed);
  document.getElementById('cdPaidUSD').textContent = fmtMoney(t.paid, 'USD');
  document.getElementById('cdBalUSD').textContent = fmtMoney(t.balance, 'USD');
  document.getElementById('cdBalUSD_eq').textContent = fmtSypEq(t.balance);

  const oBody = document.getElementById('cdOrdersBody');
  oBody.innerHTML = '';
  if (!res.orders.length) {
    oBody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center">لا يوجد طلبات في هذه الفترة</td></tr>';
  } else {
    res.orders.forEach(o => {
      const tr = document.createElement('tr');
      const eqHtml = o.currency === 'SYP'
        ? `<div class="syp-eq">= ${fmtMoney(o.usd_amount, 'USD')}</div>`
        : (showSypEq() ? `<div class="syp-eq">${fmtSypEq(o.usd_amount)}</div>` : '');
      tr.innerHTML = `
        <td>${o.order_date}</td>
        <td><strong>${escapeHtml(o.title)}</strong></td>
        <td>${escapeHtml([o.wood_type, o.dimensions].filter(Boolean).join(' | ') || '-')}</td>
        <td>${o.quantity}</td>
        <td>${fmtMoney(o.unit_price, o.currency)}</td>
        <td><strong>${fmtMoney(o.total_amount, o.currency)}</strong>${eqHtml}</td>
        <td class="no-print">
          <select style="width:auto;padding:3px 6px;">
            <option value="pending" ${o.status==='pending'?'selected':''}>قيد الانتظار</option>
            <option value="in_progress" ${o.status==='in_progress'?'selected':''}>قيد العمل</option>
            <option value="completed" ${o.status==='completed'?'selected':''}>منجز</option>
          </select>
        </td>
        <td class="no-print"><button class="del-row" type="button">×</button></td>
      `;
      tr.querySelector('select').addEventListener('change', async e => {
        await api('update_order_status', 'POST', { id: o.id, status: e.target.value });
        showToast('تم تحديث حالة الطلب');
      });
      tr.querySelector('.del-row').addEventListener('click', async () => {
        await api('delete_order', 'POST', { id: o.id });
        await openCustomerDetail(currentCustomerId);
      });
      oBody.appendChild(tr);
    });
  }

  const pBody = document.getElementById('cdPaymentsBody');
  pBody.innerHTML = '';
  if (!res.payments.length) {
    pBody.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center">لا يوجد دفعات مسجلة</td></tr>';
  } else {
    res.payments.forEach(p => {
      const tr = document.createElement('tr');
      const pEq = p.currency === 'SYP'
        ? `<div class="syp-eq">= ${fmtMoney(p.usd_amount, 'USD')}</div>`
        : (showSypEq() ? `<div class="syp-eq">${fmtSypEq(p.usd_amount)}</div>` : '');
      tr.innerHTML = `<td>${p.payment_date}</td><td><strong>${fmtMoney(p.amount, p.currency)}</strong>${pEq}</td><td>${escapeHtml(p.notes || '-')}</td><td class="no-print"><button class="del-row" type="button">×</button></td>`;
      tr.querySelector('.del-row').addEventListener('click', async () => {
        await api('delete_payment', 'POST', { id: p.id });
        await openCustomerDetail(currentCustomerId);
      });
      pBody.appendChild(tr);
    });
  }

  // ملخص الدفعات حسب الشهر
  const mpBody = document.getElementById('cdMonthlyPaymentsBody');
  mpBody.innerHTML = res.monthly_payments.length ? res.monthly_payments.map(m => `
    <tr>
      <td><strong>${m.month}</strong></td>
      <td>${m.count}</td>
      <td class="text-success"><strong>${fmtMoney(m.USD, 'USD')}</strong></td>
      <td class="muted">${fmtSypEq(m.USD) || '-'}</td>
    </tr>
  `).join('') : '<tr><td colspan="4" class="muted" style="text-align:center">لا يوجد دفعات بعد</td></tr>';

  if (notify) showToast('تم تحديث بيانات الزبون');
}

async function saveCustomerDiscount() {
  const agreedRaw = document.getElementById('cdAgreedTotal').value.trim();
  const agreed = agreedRaw === '' ? 0 : parseFloat(agreedRaw);
  const pct = parseFloat(document.getElementById('cdDiscountPercent').value) || 0;
  let enabled = document.getElementById('cdDiscountEnabled').checked;
  if (isNaN(agreed) || agreed < 0) { showToast('المبلغ المطلوب الكامل يجب أن يكون رقماً غير سالب'); return; }
  if (pct < 0 || pct > 100) { showToast('نسبة الحسم يجب أن تكون بين 0 و 100'); return; }
  if (pct > 0 && !enabled) {
    enabled = true;
    document.getElementById('cdDiscountEnabled').checked = true;
  }
  try {
    await api('update_customer_discount', 'POST', {
      customer_id: currentCustomerId,
      agreed_total: agreed,
      discount_enabled: enabled,
      discount_percent: pct
    });
    await openCustomerDetail(currentCustomerId);
    showToast('تم حفظ المبلغ وتطبيق الحسم بنجاح');
  } catch (e) { showToast(e.message); }
}

async function submitCustomer(e) {
  e.preventDefault();
  hideErr('errCustomer');
  const name = document.getElementById('newCustName').value;
  const phone = document.getElementById('newCustPhone').value;
  const address = document.getElementById('newCustAddress').value;
  const agreed = document.getElementById('newCustAgreed').value;

  const eName = validateNameField(name, 'اسم الزبون');
  const ePhone = validatePhoneField(phone);
  const eAgreed = validateNonNegNum(agreed, 'المبلغ المطلوب الكامل');
  setInvalid('newCustName', eName);
  setInvalid('newCustPhone', ePhone);
  setInvalid('newCustAgreed', eAgreed);

  const errs = [eName, ePhone, eAgreed].filter(Boolean);
  if (errs.length) { showErr('errCustomer', errs); return; }

  try {
    const res = await api('add_customer', 'POST', { name, phone, address, agreed_total: agreed || 0 });
    toggleModal('modalCustomer', false); e.target.reset();
    currentCustomerId = res.id;
    await loadCustomers();
    showToast('تمت إضافة الزبون بنجاح');
  } catch (ex) { showErr('errCustomer', ex.message); }
}

async function deleteCurrentCustomer() {
  if (!currentCustomerId) return;
  await api('delete_customer', 'POST', { id: currentCustomerId });
  currentCustomerId = null;
  showToast('تم حذف الزبون');
  await switchTab('customers');
}

function calcOrderTotal() {
  const q = parseFloat(document.getElementById('ordQty').value) || 0;
  const u = parseFloat(document.getElementById('ordUnit').value) || 0;
  if (u > 0) document.getElementById('ordTotal').value = (q * u).toFixed(2);
}

async function submitOrder(e) {
  e.preventDefault();
  hideErr('errOrder');
  const title = document.getElementById('ordTitle').value.trim();
  const qty = document.getElementById('ordQty').value;
  const unit = document.getElementById('ordUnit').value;
  const total = document.getElementById('ordTotal').value;
  const odate = document.getElementById('ordDate').value;

  const eTitle = !title ? 'وصف الطلب مطلوب' : null;
  const eQty = validatePosNum(qty, 'الكمية');
  const eTot = validatePosNum(total, 'الإجمالي');
  const eDate = validateDateField(odate);
  setInvalid('ordTitle', eTitle); setInvalid('ordQty', eQty); setInvalid('ordTotal', eTot); setInvalid('ordDate', eDate);
  const errs = [eTitle, eQty, eTot, eDate].filter(Boolean);
  if (errs.length) { showErr('errOrder', errs); return; }

  try {
    await api('add_order', 'POST', {
      customer_id: currentCustomerId, title,
      wood_type: document.getElementById('ordWood').value,
      dimensions: document.getElementById('ordDim').value,
      quantity: qty, unit_price: unit || 0, total_amount: total,
      currency: document.getElementById('ordCurrency').value,
      order_date: odate
    });
    toggleModal('modalOrder', false); e.target.reset();
    document.getElementById('ordQty').value = 1; document.getElementById('ordDate').value = TODAY;
    await openCustomerDetail(currentCustomerId);
    showToast('تمت إضافة الطلب');
  } catch (ex) { showErr('errOrder', ex.message); }
}

async function submitPayment(e) {
  e.preventDefault();
  hideErr('errPayment');
  const amount = document.getElementById('payAmount').value;
  const pdate = document.getElementById('payDate').value;
  const eAmt = validatePosNum(amount, 'مبلغ الدفعة');
  const eDate = validateDateField(pdate);
  setInvalid('payAmount', eAmt); setInvalid('payDate', eDate);
  const errs = [eAmt, eDate].filter(Boolean);
  if (errs.length) { showErr('errPayment', errs); return; }

  try {
    await api('add_payment', 'POST', {
      customer_id: currentCustomerId, amount,
      currency: document.getElementById('payCurrency').value,
      payment_date: pdate,
      notes: document.getElementById('payNotes').value,
      add_to_budget: document.getElementById('payAddBudget').checked
    });
    toggleModal('modalPayment', false); e.target.reset();
    document.getElementById('payDate').value = TODAY;
    await openCustomerDetail(currentCustomerId);
    showToast('تم تسجيل الدفعة');
  } catch (ex) { showErr('errPayment', ex.message); }
}

// ==================== 3. الميزانية اليومية والشهرية (إضافة + تعديل) ====================
async function loadBudget(notify = false) {
  const month = document.getElementById('budgetMonth').value || THIS_MONTH;
  const res = await api('get_budget', 'GET', null, { month });
  const s = res.summary;
  budgetTransactions = res.transactions;

  document.getElementById('bIncUSD').textContent = fmtMoney(s.income_USD, 'USD');
  document.getElementById('bIncUSD_eq').textContent = fmtSypEq(s.income_USD);
  document.getElementById('bExpUSD').textContent = fmtMoney(s.expense_USD, 'USD');
  document.getElementById('bExpUSD_eq').textContent = fmtSypEq(s.expense_USD);
  document.getElementById('bNetUSD').textContent = fmtMoney(s.net_USD, 'USD');
  document.getElementById('bNetUSD_eq').textContent = fmtSypEq(s.net_USD);
  document.getElementById('bTxCount').textContent = res.transactions.length;

  document.getElementById('bDailyBody').innerHTML = res.daily.length ? res.daily.map(d => `
    <tr>
      <td><strong>${d.date}</strong></td>
      <td class="text-success">${fmtMoney(d.income_USD, 'USD')}</td>
      <td class="text-danger">${fmtMoney(d.expense_USD, 'USD')}</td>
      <td><strong>${fmtMoney(d.net_USD, 'USD')}</strong></td>
    </tr>
  `).join('') : '<tr><td colspan="4" class="muted" style="text-align:center">لا يوجد حركات هذا الشهر</td></tr>';

  const tBody = document.getElementById('bTxBody');
  tBody.innerHTML = '';
  if (!res.transactions.length) {
    tBody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center">لا يوجد حركات مسجلة</td></tr>';
  } else {
    res.transactions.forEach(t => {
      const tr = document.createElement('tr');
      const eqHtml = t.currency === 'SYP'
        ? `<div class="syp-eq">= ${fmtMoney(t.usd_amount, 'USD')}</div>`
        : (showSypEq() ? `<div class="syp-eq">${fmtSypEq(t.usd_amount)}</div>` : '');
      tr.innerHTML = `
        <td>${t.tx_date}</td>
        <td><span class="badge ${t.type==='income'?'badge-income':'badge-expense'}">${t.type==='income'?'دخل':'مصروف'}</span></td>
        <td>${escapeHtml(t.category)}</td>
        <td>${escapeHtml(t.description || '-')}</td>
        <td><strong>${fmtMoney(t.amount, t.currency)}</strong>${eqHtml}</td>
        <td style="white-space:nowrap">
          <button class="edit-row" type="button">تعديل</button>
          <button class="del-row" type="button">×</button>
        </td>
      `;
      tr.querySelector('.edit-row').addEventListener('click', () => openTxModal(t));
      tr.querySelector('.del-row').addEventListener('click', async () => {
        await api('delete_transaction', 'POST', { id: t.id });
        await loadBudget();
      });
      tBody.appendChild(tr);
    });
  }
  if (notify) showToast('تم تحديث الميزانية');
}

function openTxModal(tx = null) {
  hideErr('errTx');
  if (tx) {
    document.getElementById('modalTxTitle').textContent = 'تعديل حركة مالية';
    document.getElementById('txEditId').value = tx.id;
    document.getElementById('txType').value = tx.type;
    document.getElementById('txCat').value = tx.category;
    document.getElementById('txAmount').value = tx.amount;
    document.getElementById('txCurrency').value = tx.currency;
    document.getElementById('txDate').value = tx.tx_date;
    document.getElementById('txDesc').value = tx.description || '';
  } else {
    document.getElementById('modalTxTitle').textContent = 'إضافة حركة مالية';
    document.getElementById('txEditId').value = '';
    document.getElementById('formTx').reset();
    document.getElementById('txDate').value = TODAY;
  }
  toggleModal('modalTx', true);
}

async function submitTx(e) {
  e.preventDefault();
  hideErr('errTx');
  const editId = document.getElementById('txEditId').value;
  const category = document.getElementById('txCat').value;
  const amount = document.getElementById('txAmount').value;
  const tx_date = document.getElementById('txDate').value;

  const eCat = validateNameField(category, 'التصنيف');
  const eAmt = validatePosNum(amount, 'المبلغ');
  const eDate = validateDateField(tx_date);
  setInvalid('txCat', eCat); setInvalid('txAmount', eAmt); setInvalid('txDate', eDate);
  const errs = [eCat, eAmt, eDate].filter(Boolean);
  if (errs.length) { showErr('errTx', errs); return; }

  const payload = {
    type: document.getElementById('txType').value,
    category, amount,
    currency: document.getElementById('txCurrency').value,
    tx_date,
    description: document.getElementById('txDesc').value
  };
  try {
    if (editId) {
      await api('update_transaction', 'POST', { id: editId, ...payload });
      showToast('تم تعديل الحركة المالية');
    } else {
      await api('add_transaction', 'POST', payload);
      showToast('تمت إضافة الحركة المالية');
    }
    toggleModal('modalTx', false);
    await loadBudget();
  } catch (ex) { showErr('errTx', ex.message); }
}

// ==================== 4. الإعدادات والنسخ الاحتياطي وتحديث GitHub ====================
async function loadSettings() {
  const res = await api('get_settings');
  appSettings = { ...appSettings, ...res.settings };
  const name = appSettings.workshop_name || 'معمل الصالحاني';
  document.getElementById('headerWorkshopName').textContent = name;
  document.getElementById('homeTitle').textContent = name;
  document.getElementById('homeRateBadge').textContent = `1$ = ${Number(getRate()).toLocaleString('en-US')} ل.س`;
  document.getElementById('setWorkshopName').value = name;
  document.getElementById('setWorkshopPhone').value = appSettings.workshop_phone || '';
  document.getElementById('setWorkshopAddress').value = appSettings.workshop_address || '';
  document.getElementById('setExchangeRate').value = appSettings.exchange_rate || '15000';
  document.getElementById('setShowSyp').checked = showSypEq();
  const theme = appSettings.theme === 'light' ? 'light' : 'dark';
  document.getElementById('setTheme').value = theme;
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('setGithubRepo').value = appSettings.github_repo || '';
  document.getElementById('setGithubBranch').value = appSettings.github_branch || 'main';
  document.getElementById('localVersionBadge').textContent = 'الإصدار: ' + (appSettings.local_version || 'محلي');
}

async function saveSettings(e) {
  e.preventDefault();
  hideErr('errSettings');
  const wname = document.getElementById('setWorkshopName').value;
  const wphone = document.getElementById('setWorkshopPhone').value;
  const rate = document.getElementById('setExchangeRate').value;
  const eName = validateNameField(wname, 'اسم المعمل');
  const ePhone = validatePhoneField(wphone);
  const eRate = validatePosNum(rate, 'سعر الصرف');
  setInvalid('setWorkshopName', eName); setInvalid('setWorkshopPhone', ePhone); setInvalid('setExchangeRate', eRate);
  const errs = [eName, ePhone, eRate].filter(Boolean);
  if (errs.length) { showErr('errSettings', errs); return; }

  try {
    await api('save_settings', 'POST', {
      workshop_name: wname,
      workshop_phone: wphone,
      workshop_address: document.getElementById('setWorkshopAddress').value,
      exchange_rate: rate,
      show_syp_converted: document.getElementById('setShowSyp').checked ? '1' : '0',
      theme: document.getElementById('setTheme').value,
      github_repo: document.getElementById('setGithubRepo').value,
      github_branch: document.getElementById('setGithubBranch').value || 'main'
    });
    await loadSettings();
    showToast('تم حفظ الإعدادات بنجاح');
  } catch (ex) { showErr('errSettings', ex.message); }
}

async function createBackup() {
  try {
    const res = await api('create_backup', 'POST', {});
    showToast('تم حفظ النسخة: ' + res.filename);
    await loadBackups();
  } catch (e) { showToast(e.message); }
}

async function loadBackups() {
  const res = await api('list_backups');
  const box = document.getElementById('backupsList');
  box.innerHTML = '';
  if (!res.backups.length) { box.innerHTML = '<div class="muted">لا يوجد نسخ احتياطية بعد.</div>'; return; }
  res.backups.forEach(b => {
    const row = document.createElement('div');
    row.className = 'backup-row';
    row.innerHTML = `<div><strong>${escapeHtml(b.name)}</strong><div class="muted">${b.date} — ${b.size_kb} KB</div></div><button class="btn btn-outline btn-sm" type="button">استعادة</button>`;
    row.querySelector('button').addEventListener('click', async () => {
      await api('restore_backup', 'POST', { filename: b.name });
      showToast('تمت استعادة النسخة بنجاح');
      await refreshCurrentTab();
    });
    box.appendChild(row);
  });
}

async function checkGithubUpdate() {
  const repo = document.getElementById('setGithubRepo').value.trim();
  const branch = document.getElementById('setGithubBranch').value.trim() || 'main';
  const statusEl = document.getElementById('githubStatus');
  statusEl.textContent = 'جاري الفحص...';
  try {
    await api('save_settings', 'POST', { github_repo: repo, github_branch: branch });
    const res = await api('check_github_update', 'POST', { github_repo: repo, github_branch: branch });
    statusEl.textContent = res.has_update
      ? `يتوفر تحديث جديد (${res.remote_sha}): ${res.commit_message}`
      : `التطبيق على آخر إصدار (${res.remote_sha}).`;
  } catch (e) { statusEl.textContent = 'خطأ: ' + e.message; }
}

async function applyGithubUpdate() {
  const repo = document.getElementById('setGithubRepo').value.trim();
  const branch = document.getElementById('setGithubBranch').value.trim() || 'main';
  const statusEl = document.getElementById('githubStatus');
  statusEl.textContent = 'جاري تحميل التحديث...';
  try {
    await api('save_settings', 'POST', { github_repo: repo, github_branch: branch });
    const res = await api('apply_github_update', 'POST', { github_repo: repo, github_branch: branch });
    statusEl.textContent = res.message;
    await loadSettings();
    showToast('تم تحديث التطبيق بنجاح');
  } catch (e) { statusEl.textContent = 'فشل التحديث: ' + e.message; }
}
