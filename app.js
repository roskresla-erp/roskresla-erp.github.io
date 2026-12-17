const YANDEX_RU_API_URL = 'https://' + 'functions.' + 'yandexcloud.net/' + 'd4eksbbkpcobf854mvo7';

let state = {
  user: null, workshops: [], shifts: [], workers: [], models: [], variants: [], allowances: [], tasks: [],
  materials: [], bom: [], fgStock: [], salesOrders: [], pieceRates: [],
  modalWorker: null, modalSlot: 1, editingTask: null, editingOrderId: null, pollTimer: null
};

function buildUrl(path) {
  const parts = path.split('?');
  const tableOrRpc = parts.shift();
  const queryPart = parts.join('?');
  return YANDEX_RU_API_URL + '?p=' + encodeURIComponent(tableOrRpc) + (queryPart ? '&' + queryPart : '');
}

async function sbFetch(path, options) {
  const opts = options || {};
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
  const res = await fetch(buildUrl(path), Object.assign({}, opts, { headers }));
  const txt = await res.text();
  let data = null;
  try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = txt; }
  if (!res.ok) throw new Error((data && data.message) ? data.message : ('Ошибка HTTP ' + res.status));
  return data;
}

function el(id) { return document.getElementById(id); }

function getCachedCatalog() {
  try {
    const raw = localStorage.getItem('mes_catalog_cache_v3');
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function setCachedCatalog(data) {
  try { localStorage.setItem('mes_catalog_cache_v3', JSON.stringify(data)); } catch (e) {}
}

function getSavedUserId() {
  try { return localStorage.getItem('mes_saved_user_id'); } catch (e) { return null; }
}

function setSavedUserId(id) {
  try {
    if (id) localStorage.setItem('mes_saved_user_id', String(id));
    else localStorage.removeItem('mes_saved_user_id');
  } catch (e) {}
}

function isStaffManager(u) {
  return u && (u.role === 'admin' || u.role === 'otk');
}

function roleLabel(role) {
  if (role === 'admin') return 'Руководитель';
  if (role === 'otk') return 'ОТК / Старший мастер';
  if (role === 'driver') return 'Водитель-логист';
  return 'Мастер цеха';
}

function applyCatalogData(data) {
  state.workshops = data.workshops || [];
  state.shifts = data.shifts || [];
  state.workers = data.workers || [];
  state.models = data.models || [];
  state.variants = data.variants || [];
  state.allowances = data.allowances || [];

    const wOpts = state.workshops.map(w => '<option value="' + w.id + '">' + w.name + '</option>').join('');
  if (el('selWorkshop')) el('selWorkshop').innerHTML = wOpts;
  if (el('catWorkshop')) el('catWorkshop').innerHTML = wOpts;
  if (el('catWWorkshop')) el('catWWorkshop').innerHTML = wOpts;
  if (el('selShift')) el('selShift').innerHTML = state.shifts.map(s => '<option value="' + s.id + '">' + s.name + '</option>').join('');

  const mOpts = state.models.map(m => '<option value="' + m.id + '">' + m.name + '</option>').join('');
  if (el('mModel')) el('mModel').innerHTML = mOpts;
  if (el('catModel')) el('catModel').innerHTML = mOpts;
  if (el('bomModel')) el('bomModel').innerHTML = mOpts;

  if (el('prWorkshop')) el('prWorkshop').innerHTML = wOpts;
  if (el('prModel')) {
    el('prModel').innerHTML = mOpts;
    onPrModelChange();
  }
  if (el('prWorker')) {
    const wList = state.workers.filter(w => w.role === 'worker');
    el('prWorker').innerHTML = '<option value="">Все мастера цеха</option>' +
      wList.map(w => '<option value="' + w.id + '">' + w.name + '</option>').join('');
  }
}

async function refreshCatalog(forceRender) {
  const res = await Promise.all([
    sbFetch('workshops?is_active=eq.true&order=id'),
    sbFetch('shifts?order=sort_order'),
    sbFetch('workers?is_active=eq.true&order=name'),
    sbFetch('chair_models?is_active=eq.true&order=name'),
    sbFetch('model_variants?order=variant_name'),
    sbFetch('worker_allowed_models')
  ]);
  const data = {
    workshops: res.at(0) || [], shifts: res.at(1) || [], workers: res.at(2) || [],
    models: res.at(3) || [], variants: res.at(4) || [], allowances: res.at(5) || []
  };
  setCachedCatalog(data);
  if (forceRender) applyCatalogData(data);
  return data;
}

function enterAppAs(found) {
  state.user = found;
  setSavedUserId(found.id);
  el('loginView').classList.add('hidden');
  el('appView').classList.remove('hidden');

  const isMgr = isStaffManager(found);
  const isDriver = found.role === 'driver';
  const isWorker = found.role === 'worker';

  el('userBadge').innerHTML = '👤 <b>' + found.name + '</b> • <span style="color:#93c5fd;">' + roleLabel(found.role) + '</span>';

  el('nav-schedule').classList.toggle('hidden', isDriver);
  el('nav-fg').classList.toggle('hidden', isWorker || isDriver);
  el('nav-logistics').classList.toggle('hidden', isWorker);
  el('nav-mat').classList.toggle('hidden', !isMgr);
  el('nav-report').classList.toggle('hidden', isDriver);
  el('nav-forecast').classList.toggle('hidden', !isMgr);
  el('nav-catalog').classList.toggle('hidden', !isMgr);

  el('nav-report').innerText = isWorker ? '📊 Моя статистика и ЗП' : '📊 Отчет, ЗП и ABC';

  el('selWorkshop').disabled = isWorker;
  el('btnCopyYesterday').classList.toggle('hidden', found.role !== 'admin');
  el('btnRollover').classList.toggle('hidden', !isMgr);
  el('btnAutoPlan').classList.toggle('hidden', found.role !== 'admin');

  startDriverGeoTracking();

  if (found.workshop_id) el('selWorkshop').value = found.workshop_id;
  if (found.default_shift_id) el('selShift').value = found.default_shift_id;
  if (isMgr) renderCatalogWorkers();
  if (isMgr) loadPieceRates();

  if (isDriver) switchTab('logistics');
  else switchTab('schedule');

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (!state.user) return;
    if (!el('tab-schedule').classList.contains('hidden')) loadTasks();
    else if (!el('tab-logistics').classList.contains('hidden')) loadLogistics();
  }, 10000);
}

async function bootstrap() {
  const todayIso = new Date().toISOString().slice(0, 10);
  el('selDate').value = todayIso;
  if (el('logDate')) el('logDate').value = todayIso;
  setReportPeriodPreset('month', true);

  const cached = getCachedCatalog();
  if (cached) applyCatalogData(cached);

  const savedId = getSavedUserId();
  if (savedId) {
    if (cached && cached.workers) {
      const quickUser = cached.workers.find(w => String(w.id) === String(savedId));
      if (quickUser) enterAppAs(quickUser);
    }
    try {
      const fresh = await refreshCatalog(!state.user);
      const freshUser = fresh.workers.find(w => String(w.id) === String(savedId));
      if (freshUser && !state.user) enterAppAs(freshUser);
      else if (!freshUser && state.user) doLogout();
    } catch (e) {}
  } else {
    refreshCatalog(true).catch(() => {});
  }
}

async function doLogin() {
  const pin = el('pinInp').value.trim();
  const btn = el('btnLogin');
  el('loginErr').innerText = '';
  if (!pin) return;

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Вход...';
  try {
    let found = state.workers.find(w => w.pin_code === pin);
    if (!found) {
      const users = await sbFetch('workers?pin_code=eq.' + encodeURIComponent(pin) + '&is_active=eq.true');
      found = (users && users.length) ? users.at(0) : null;
    }
    if (!found) { el('loginErr').innerText = 'Неверный PIN-код или доступ закрыт'; return; }
    if (!state.workshops.length) await refreshCatalog(true);
    else refreshCatalog(false).catch(() => {});
    enterAppAs(found);
  } catch (err) {
    el('loginErr').innerText = 'Ошибка сети: ' + err.message;
  } finally {
    btn.disabled = false;
    btn.innerText = 'Войти в систему';
  }
}

function doLogout() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  if (geoWatchTimer) clearInterval(geoWatchTimer);
  setSavedUserId(null);
  state.user = null;
  el('pinInp').value = '';
  el('appView').classList.add('hidden');
  el('loginView').classList.remove('hidden');
}

function switchTab(tab) {
  ['schedule', 'fg', 'logistics', 'mat', 'report', 'forecast', 'catalog'].forEach(t => {
    const box = el('tab-' + t);
    const nav = el('nav-' + t);
    if (box) box.classList.toggle('hidden', t !== tab);
    if (nav) nav.className = 'btn ' + (t === tab ? 'btn-primary' : 'btn-dark');
  });
  if (tab === 'schedule') loadTasks();
  if (tab === 'fg') loadFgAndOrders();
  if (tab === 'logistics') loadLogistics();
  if (tab === 'mat') loadMaterialsAndBom();
  if (tab === 'report' || tab === 'forecast') loadAnalytics();
  if (tab === 'catalog') { renderCatalogWorkers(); loadPieceRates(); }
}

function shiftDate(days) {
  const d = new Date(el('selDate').value);
  d.setDate(d.getDate() + days);
  el('selDate').value = d.toISOString().slice(0, 10);
  loadTasks();
}

async function loadTasks() {
  try {
    const rows = await sbFetch('tasks?work_date=eq.' + el('selDate').value + '&workshop_id=eq.' + el('selWorkshop').value + '&shift_id=eq.' + el('selShift').value + '&status=eq.active&order=slot_index');
    state.tasks = rows || [];
    renderWorkersGrid();
  } catch (err) { console.error(err); }
}
function fmtTimeHm(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch (e) { return ''; }
}

function renderWorkersGrid() {
  const wId = Number(el('selWorkshop').value);
  let list = state.workers.filter(w => w.role === 'worker' && w.workshop_id === wId);
  if (state.user.role === 'worker') list = list.filter(w => w.id === state.user.id);
  if (!list.length) {
    el('workersGrid').innerHTML = '<div class="card" style="padding:20px;color:#64748b;">Нет назначенных мастеров или заданий на эту смену.</div>';
    return;
  }

  const isAdmin = state.user.role === 'admin';
  const canOtk = isAdmin || state.user.role === 'otk';
  const isWorker = state.user.role === 'worker';

  el('workersGrid').innerHTML = list.map(w => {
    const wTasks = state.tasks
      .filter(t => t.worker_id === w.id)
      .sort((a, b) => Number(a.slot_index) - Number(b.slot_index));

    const planSum = wTasks.reduce((s, t) => s + Number(t.plan_qty || 1), 0);
    const accSum = wTasks.reduce((s, t) => s + Number(t.accepted_qty || 0), 0);
    const normTxt = w.max_per_day ? ' <span style="color:#1d4ed8;font-weight:700;">(Норма: ' + w.max_per_day + ')</span>' : '';

    let slotsHtml = wTasks.map((t, idx) => {
      const mName = (state.models.find(m => m.id === t.model_id) || {}).name || '—';
      const vName = (state.variants.find(v => v.id === t.variant_id) || {}).variant_name || '—';
      const pQty = Number(t.plan_qty || 1);
      const sQty = Number(t.started_qty || 0);
      const dQty = Number(t.done_qty || 0);
      const aQty = Number(t.accepted_qty || 0);

      const isAccepted = aQty >= pQty;
      const isDone = !isAccepted && dQty >= pQty;
      const isStarted = !isAccepted && !isDone && sQty > 0;

      let bg = '#f8fafc;border-color:#cbd5e1';
      if (isAccepted) bg = '#dcfce7;border-color:#4ade80';
      else if (isDone) bg = '#e0f2fe;border-color:#38bdf8';
      else if (isStarted) bg = '#fef9c3;border-color:#facc15';

      let statusBadge = '';
      if (isAccepted) {
        statusBadge = '<span style="background:#bbf7d0;color:#14532d;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;">✅ Принято ОТК</span>';
      } else if (isDone) {
        statusBadge = '<span style="background:#bae6fd;color:#0369a1;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;">🏁 Выполнено' + (t.completed_at ? ' в ' + fmtTimeHm(t.completed_at) : '') + ' — ждёт ОТК</span>';
      } else if (isStarted) {
        statusBadge = '<span style="background:#fef08a;color:#854d0e;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;">🔨 В работе' + (t.started_at ? ' с ' + fmtTimeHm(t.started_at) : '') + '</span>';
      } else {
        statusBadge = '<span style="background:#e2e8f0;color:#475569;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:600;">⏳ Ожидает старта</span>';
      }

      const note = t.carryover_note ? '<span style="background:#fde68a;color:#78350f;padding:1px 6px;border-radius:4px;font-size:11px;margin-left:4px;">' + t.carryover_note + '</span>' : '';
      const qtyTag = pQty > 1 ? ' <span style="background:#fff;border:1px solid #cbd5e1;padding:1px 6px;border-radius:5px;font-size:11px;">' + pQty + ' шт.</span>' : '';

      let workerBtnsHtml = '';
      if (isWorker && !isAccepted) {
        if (!isStarted && !isDone) {
          workerBtnsHtml =
            '<div class="no-print" style="margin-top:10px;display:flex;gap:8px;">' +
              '<button class="btn btn-primary" style="flex:1;padding:9px 12px;font-size:13px;" onclick="setSlotUnitStage(\'' + t.id + '\',\'started\')">▶️ Принял в работу</button>' +
              '<button class="btn btn-green" style="flex:1;padding:9px 12px;font-size:13px;" onclick="setSlotUnitStage(\'' + t.id + '\',\'done\')">✅ Выполнил</button>' +
            '</div>';
        } else if (isStarted) {
          workerBtnsHtml =
            '<div class="no-print" style="margin-top:10px;display:flex;gap:8px;">' +
              '<button class="btn btn-green" style="flex:1;padding:9px 12px;font-size:13px;" onclick="setSlotUnitStage(\'' + t.id + '\',\'done\')">✅ Выполнил (сдать в ОТК)</button>' +
              '<button class="btn btn-light" style="padding:9px 10px;font-size:12px;" onclick="setSlotUnitStage(\'' + t.id + '\',\'reset\')" title="Вернуть в ожидание">↩️</button>' +
            '</div>';
        } else if (isDone) {
          workerBtnsHtml =
            '<div class="no-print" style="margin-top:8px;display:flex;justify-content:flex-end;">' +
              '<button class="btn btn-light" style="padding:4px 10px;font-size:11px;" onclick="setSlotUnitStage(\'' + t.id + '\',\'started\')">↩️ Вернуть в работу</button>' +
            '</div>';
        }
      }

            let otkRowHtml = '';
      if (canOtk || isAdmin) {
        let otkBtn = '';
        if (canOtk) {
          if (isAccepted) {
            otkBtn = '<button class="btn btn-light" style="padding:4px 10px;font-size:12px;" onclick="changeAcc(\'' + t.id + '\',0,' + pQty + ')">↩️ Снять приёмку ОТК</button>';
          } else if (isDone) {
            otkBtn = '<button class="btn btn-green" style="padding:5px 12px;font-size:12px;" onclick="changeAcc(\'' + t.id + '\',' + pQty + ',' + pQty + ')">✅ Принять ОТК</button>';
          } else {
            otkBtn = '<button class="btn btn-light" disabled style="padding:4px 10px;font-size:11px;color:#94a3b8;" title="Мастер ещё не отметил выполнение">⏳ Ждёт выполнения</button>';
          }
        }
        const editBtn = isAdmin
          ? '<button class="btn btn-light" style="padding:4px 9px;font-size:11px;" onclick="openModal(' + w.id + ',' + t.slot_index + ',\'' + t.id + '\')">Изменить</button>'
          : '';
        otkRowHtml =
          '<div class="no-print" style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(0,0,0,0.08);display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<div>' + otkBtn + '</div>' +
            '<div>' + editBtn + '</div>' +
          '</div>';
      }

      return '<div style="padding:11px;border:1px solid ' + bg + ';border-radius:10px;margin-bottom:9px;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">' +
          '<div><b>#' + (idx + 1) + '. ' + mName + '</b>' + qtyTag + note + '<div style="font-size:12px;color:#475569;margin-top:2px;">' + vName + '</div></div>' +
          '<div>' + statusBadge + '</div>' +
        '</div>' +
        workerBtnsHtml +
        otkRowHtml +
      '</div>';
    }).join('');

    if (isAdmin) {
      const usedSlots = new Set(wTasks.map(x => Number(x.slot_index)));
      let nextFreeSlot = 1;
      while (usedSlots.has(nextFreeSlot)) nextFreeSlot++;
      slotsHtml += '<button onclick="openModal(' + w.id + ',' + nextFreeSlot + ',null)" class="no-print" style="width:100%;text-align:center;padding:8px 10px;border:1px dashed #94a3b8;border-radius:8px;background:transparent;color:#475569;cursor:pointer;font-size:12px;font-weight:600;">+ Назначить кресло (Слот #' + nextFreeSlot + ')</button>';
    } else if (!slotsHtml) {
      slotsHtml = '<div style="font-size:12px;color:#64748b;padding:6px 0;">На эту смену заданий пока нет.</div>';
    }

    return '<div class="card" style="overflow:hidden;">' +
      '<div style="padding:12px 14px;border-bottom:1px solid #e2e8f0;background:' + (w.color_hex || '#ebf3fa') + ';">' +
        '<div style="font-weight:700;font-size:15px;">' + w.name + '</div>' +
        '<div style="font-size:12px;color:#334155;">План: <b>' + planSum + '</b> шт. | Принято ОТК: <b style="color:#15803d;">' + accSum + '</b> шт.' + normTxt + '</div>' +
      '</div>' +
      '<div style="padding:12px;">' + slotsHtml + '</div>' +
    '</div>';
  }).join('');
}

async function setSlotUnitStage(taskId, stage) {
  const task = state.tasks.find(t => String(t.id) === String(taskId));
  if (!task) return;

  const pQty = Number(task.plan_qty || 1);
  const nowIso = new Date().toISOString();
  const backup = {
    started_qty: task.started_qty,
    done_qty: task.done_qty,
    started_at: task.started_at,
    completed_at: task.completed_at
  };

  let patch = {};
  if (stage === 'started') {
    patch = { started_qty: pQty, done_qty: 0, started_at: task.started_at || nowIso, completed_at: null };
  } else if (stage === 'done') {
    patch = { started_qty: pQty, done_qty: pQty, started_at: task.started_at || nowIso, completed_at: nowIso };
  } else {
    patch = { started_qty: 0, done_qty: 0, started_at: null, completed_at: null };
  }

  Object.assign(task, patch);
  renderWorkersGrid();

  try {
    await sbFetch('tasks?id=eq.' + taskId, { method: 'PATCH', body: JSON.stringify(patch) });
  } catch (err) {
    Object.assign(task, backup);
    renderWorkersGrid();
    alert('Ошибка обновления статуса: ' + err.message);
  }
}

async function changeAcc(taskId, nextVal, maxVal) {
  const clamped = Math.max(0, Math.min(maxVal, nextVal));
  const task = state.tasks.find(t => String(t.id) === String(taskId));
  if (clamped > 0 && task && Number(task.done_qty || 0) < Number(task.plan_qty || 1)) {
    alert('Приёмка ОТК невозможна, пока мастер не нажал «Выполнил»!');
    return;
  }
  const prevAcc = task ? task.accepted_qty : 0;

  const patch = { accepted_qty: clamped };
  if (task) { Object.assign(task, patch); renderWorkersGrid(); }
  try {
    await sbFetch('tasks?id=eq.' + taskId, { method: 'PATCH', body: JSON.stringify(patch) });
  } catch (err) {
    if (task) {
      task.accepted_qty = prevAcc;
      renderWorkersGrid();
    }
    alert('Ошибка приёмки: ' + err.message);
  }
}

function getTaskModalEls() {
  const mSel = el('mModel') || el('modalModel') || document.querySelector('#taskModal select:first-of-type');
  const allSels = document.querySelectorAll('#taskModal select');
  const vSel = el('mVariant') || el('modalVariant') || (allSels.length > 1 ? allSels.item(1) : null);
  const qInp = el('mQty') || el('modalQty') || document.querySelector('#taskModal input[type="number"]');
  const delBtn = el('btnDelTask') || el('modalDelBtn') || document.querySelector('#taskModal .btn-red');
  const errBox = el('modalErr') || el('taskModalErr');
  return { mSel, vSel, qInp, delBtn, errBox };
}

function openModal(workerId, slot, taskId) {
  state.modalWorker = state.workers.find(w => w.id === workerId);
  state.modalSlot = slot;
  state.editingTask = taskId ? state.tasks.find(t => String(t.id) === String(taskId)) : null;

  const { mSel, vSel, qInp, delBtn, errBox } = getTaskModalEls();
  if (el('modalTitle')) el('modalTitle').innerText = state.editingTask ? 'Изменить задание' : 'Новое задание (Слот #' + slot + ')';
  if (el('modalWorkerName')) el('modalWorkerName').innerText = 'Мастер: ' + (state.modalWorker ? state.modalWorker.name : '');
  if (errBox) errBox.innerText = '';

  const allowedIds = state.allowances.filter(a => a.worker_id === workerId).map(a => a.model_id);
  const availModels = allowedIds.length ? state.models.filter(m => allowedIds.includes(m.id)) : state.models;
  if (mSel) {
    mSel.innerHTML = '<option value="">— Выберите модель кресла —</option>' +
      availModels.map(m => '<option value="' + m.id + '">' + m.name + '</option>').join('');
  }

  if (state.editingTask) {
    if (mSel) mSel.value = state.editingTask.model_id;
    onModalModelChange();
    if (vSel) vSel.value = state.editingTask.variant_id;
    if (qInp) qInp.value = state.editingTask.plan_qty;
    if (delBtn) delBtn.classList.remove('hidden');
  } else {
    if (mSel) mSel.value = '';
    onModalModelChange();
    if (qInp) qInp.value = 1;
    if (delBtn) delBtn.classList.add('hidden');
  }
  if (el('taskModal')) el('taskModal').classList.remove('hidden');
}

function closeModal() {
  if (el('taskModal')) el('taskModal').classList.add('hidden');
}

function onModalModelChange() {
  const { mSel, vSel } = getTaskModalEls();
  if (!mSel || !vSel) return;
  const mId = Number(mSel.value);
  if (!mId) {
    vSel.innerHTML = '<option value="">— Сначала выберите модель —</option>';
    return;
  }
  const vs = state.variants.filter(v => v.model_id === mId);
  vSel.innerHTML = '<option value="">— Выберите обивку и цвет —</option>' +
    vs.map(v => '<option value="' + v.id + '">' + v.variant_name + '</option>').join('');
}

async function saveTask() {
  const { mSel, vSel, qInp, errBox } = getTaskModalEls();
  const mId = mSel ? Number(mSel.value) : 0;
  const vId = vSel ? Number(vSel.value) : 0;
  const qty = qInp ? Number(qInp.value) : 1;
  if (!mId || !vId || qty < 1) {
    if (errBox) errBox.innerText = 'Заполните все поля';
    else alert('Выберите модель, обивку и количество!');
    return;
  }

  const used = state.tasks.filter(t => t.worker_id === state.modalWorker.id && (!state.editingTask || String(t.id) !== String(state.editingTask.id)))
    .reduce((s, t) => s + Number(t.plan_qty || 1), 0);
  if (state.modalWorker.max_per_day && (used + qty) > state.modalWorker.max_per_day) {
    const msg = 'Превышена дневная норма (' + state.modalWorker.max_per_day + ' шт.)!';
    if (errBox) errBox.innerText = msg; else alert(msg);
    return;
  }

  if (state.editingTask) {
    const taskRef = state.editingTask;
    const backup = { model_id: taskRef.model_id, variant_id: taskRef.variant_id, plan_qty: taskRef.plan_qty };
    taskRef.model_id = mId; taskRef.variant_id = vId; taskRef.plan_qty = qty;
    closeModal();
    renderWorkersGrid();

    try {
      await sbFetch('rpc/update_task_with_reason', {
        method: 'POST',
        body: JSON.stringify({ p_task_id: taskRef.id, p_model_id: mId, p_variant_id: vId, p_plan_qty: qty, p_reason: 'Корректировка плана', p_actor: state.user.name })
      });
    } catch (err) {
      Object.assign(taskRef, backup);
      renderWorkersGrid();
      alert('Ошибка изменения: ' + err.message);
    }
  } else {
    const count = Math.max(1, Math.min(30, qty));
    const occupiedSlots = new Set(
      state.tasks.filter(t => t.worker_id === state.modalWorker.id).map(t => Number(t.slot_index))
    );
    const freeSlots = [];
    let candidate = Math.max(1, Number(state.modalSlot || 1));
    while (freeSlots.length < count) {
      if (!occupiedSlots.has(candidate)) {
        freeSlots.push(candidate);
        occupiedSlots.add(candidate);
      }
      candidate++;
    }

    const nowIso = new Date().toISOString();
    const tempItems = freeSlots.map((sl, i) => ({
      id: 'temp_' + Date.now() + '_' + i,
      work_date: el('selDate').value,
      workshop_id: Number(el('selWorkshop').value),
      shift_id: Number(el('selShift').value),
      worker_id: state.modalWorker.id,
      slot_index: sl,
      model_id: mId,
      variant_id: vId,
      plan_qty: 1,
      started_qty: 0,
      done_qty: 0,
      accepted_qty: 0,
      created_at: nowIso,
      created_by: state.user.name
    }));

    tempItems.forEach(item => state.tasks.push(item));
    closeModal();
    renderWorkersGrid();

    try {
      const rowsToInsert = tempItems.map(item => ({
        work_date: item.work_date,
        workshop_id: item.workshop_id,
        shift_id: item.shift_id,
        worker_id: item.worker_id,
        slot_index: item.slot_index,
        model_id: item.model_id,
        variant_id: item.variant_id,
        plan_qty: 1,
        created_by: state.user.name
      }));
      const inserted = await sbFetch('tasks', {
        method: 'POST',
        body: JSON.stringify(rowsToInsert)
      });
      if (inserted && inserted.length) {
        inserted.forEach((realRow, idx) => {
          if (tempItems.at(idx)) Object.assign(tempItems.at(idx), realRow);
        });
      }
    } catch (err) {
      const tempIds = new Set(tempItems.map(x => x.id));
      state.tasks = state.tasks.filter(t => !tempIds.has(t.id));
      renderWorkersGrid();
      alert('Ошибка сохранения: ' + err.message);
    }
  }
}

async function deleteTask() {
  if (!state.editingTask) return;
  const deletedTask = state.editingTask;
  state.tasks = state.tasks.filter(t => String(t.id) !== String(deletedTask.id));
  closeModal();
  renderWorkersGrid();

  try {
    await sbFetch('rpc/delete_task_with_reason', {
      method: 'POST',
      body: JSON.stringify({ p_task_id: deletedTask.id, p_reason: 'Снятие задания', p_actor: state.user.name })
    });
  } catch (err) {
    state.tasks.push(deletedTask);
    renderWorkersGrid();
    alert('Ошибка удаления: ' + err.message);
  }
}

async function copyYesterday() {
  const cur = new Date(el('selDate').value);
  cur.setDate(cur.getDate() - 1);
  const yStr = cur.toISOString().slice(0, 10);
  const prev = await sbFetch('tasks?work_date=eq.' + yStr + '&workshop_id=eq.' + el('selWorkshop').value + '&shift_id=eq.' + el('selShift').value + '&status=eq.active');
  if (!prev || !prev.length) { alert('За вчера заданий не найдено'); return; }
  const existingKeys = new Set(state.tasks.map(t => t.worker_id + '_' + t.slot_index));
  const toInsert = prev.filter(p => !existingKeys.has(p.worker_id + '_' + p.slot_index)).map(p => ({
    work_date: el('selDate').value, workshop_id: p.workshop_id, shift_id: p.shift_id, worker_id: p.worker_id,
    slot_index: p.slot_index, model_id: p.model_id, variant_id: p.variant_id, plan_qty: p.plan_qty, created_by: state.user.name
  }));
  if (!toInsert.length) { alert('Все слоты уже заполнены'); return; }
  await sbFetch('tasks', { method: 'POST', body: JSON.stringify(toInsert) });
  loadTasks();
}

async function rolloverTasks() {
  const res = await sbFetch('rpc/rollover_unaccepted_tasks', { method: 'POST', body: JSON.stringify({ p_src_date: el('selDate').value }) });
  alert('Перенесено невыполненных кресел на завтра: ' + (res || 0) + ' шт.');
  loadTasks();
}

async function autoPlanFromOrders() {
  const wId = Number(el('selWorkshop').value);
  const shId = Number(el('selShift').value);
  const dStr = el('selDate').value;
  const wsWorkers = state.workers.filter(w => w.role === 'worker' && w.workshop_id === wId);
  if (!wsWorkers.length) { alert('В этом цеху нет активных мастеров'); return; }

  const [orders, stock] = await Promise.all([
    sbFetch('sales_orders?status=eq.new&order=delivery_date,id'),
    sbFetch('finished_goods_stock')
  ]);
  const stockMap = {};
  (stock || []).forEach(s => { stockMap[s.model_id + '_' + s.variant_id] = Math.max(0, s.physical_qty - s.reserved_qty); });

  const deficit = {};
  (orders || []).forEach(o => {
    const k = o.model_id + '_' + o.variant_id;
    const avail = stockMap[k] || 0;
    if (avail >= o.qty) { stockMap[k] = avail - o.qty; }
    else {
      const need = o.qty - avail;
      stockMap[k] = 0;
      deficit[k] = (deficit[k] || 0) + need;
    }
  });

  const existingPlanned = {};
  state.tasks.forEach(t => {
    const k = t.model_id + '_' + t.variant_id;
    existingPlanned[k] = (existingPlanned[k] || 0) + Number(t.plan_qty || 1);
  });

  const toCreate = [];
  const workerLoad = {};
  const workerOccupied = {};
  wsWorkers.forEach(w => {
    const wt = state.tasks.filter(t => t.worker_id === w.id);
    workerLoad[w.id] = wt.reduce((s, t) => s + Number(t.plan_qty || 1), 0);
    workerOccupied[w.id] = new Set(wt.map(t => Number(t.slot_index)));
  });

  for (const [k, needTotal] of Object.entries(deficit)) {
    let rem = needTotal - (existingPlanned[k] || 0);
    if (rem <= 0) continue;
    const parts = k.split('_');
    const mId = Number(parts.at(0));
    const vId = Number(parts.at(1));

    const eligible = wsWorkers.filter(w => {
      const al = state.allowances.filter(a => a.worker_id === w.id).map(a => a.model_id);
      return al.length === 0 || al.includes(mId);
    });

    while (rem > 0) {
      let bestW = null; let minLoad = 999999;
      for (const w of eligible) {
        const cap = w.max_per_day || 20;
        if (workerLoad[w.id] < cap && workerLoad[w.id] < minLoad) {
          minLoad = workerLoad[w.id]; bestW = w;
        }
      }
      if (!bestW) break;
      let nextSlot = 1;
      while (workerOccupied[bestW.id].has(nextSlot)) nextSlot++;
      workerOccupied[bestW.id].add(nextSlot);
      toCreate.push({
        work_date: dStr, workshop_id: wId, shift_id: shId, worker_id: bestW.id,
        slot_index: nextSlot, model_id: mId, variant_id: vId, plan_qty: 1, created_by: state.user.name
      });
      workerLoad[bestW.id] += 1;
      rem -= 1;
    }
  }

  if (!toCreate.length) { alert('Все активные заказы уже обеспечены складом или текущим планом смены.'); return; }
  await sbFetch('tasks', { method: 'POST', body: JSON.stringify(toCreate) });
  alert('Автоплан распределён по слотам (1 слот = 1 кресло): ' + toCreate.length + ' шт.');
  loadTasks();
}
async function loadFgAndOrders() {
  try {
    const res = await Promise.all([
      sbFetch('finished_goods_stock?order=model_id,variant_id'),
      sbFetch('sales_orders?status=neq.cancelled&order=delivery_date,id')
    ]);
    state.fgStock = res.at(0) || [];
    state.salesOrders = res.at(1) || [];
    renderFgAndOrders();
  } catch (err) { console.error(err); }
}

function renderFgAndOrders() {
  const deficitMap = {};
  state.salesOrders.filter(o => o.status === 'new').forEach(o => {
    const k = o.model_id + '_' + o.variant_id;
    deficitMap[k] = (deficitMap[k] || 0) + Number(o.qty || 1);
  });

  const stockRows = state.fgStock.map(s => {
    const mName = (state.models.find(m => m.id === s.model_id) || {}).name || '—';
    const vName = (state.variants.find(v => v.id === s.variant_id) || {}).variant_name || '—';
    const free = Math.max(0, s.physical_qty - s.reserved_qty);
    const needNew = deficitMap[s.model_id + '_' + s.variant_id] || 0;
    const isShort = needNew > free;
    return '<tr style="' + (isShort ? 'background:#fef2f2;' : '') + '">' +
      '<td><b>' + mName + '</b></td><td>' + vName + '</td>' +
      '<td class="tc"><b>' + s.physical_qty + '</b></td>' +
      '<td class="tc" style="color:#b45309;">' + s.reserved_qty + '</td>' +
      '<td class="tc" style="color:' + (isShort ? '#dc2626' : '#15803d') + ';font-weight:700;">' + free + (isShort ? ' (не хватает ' + (needNew - free) + ')' : '') + '</td>' +
    '</tr>';
  }).join('');

  el('fgStockBody').innerHTML = stockRows || '<tr><td colspan="5" class="tc" style="color:#64748b;">Склад готовой продукции пока пуст (пополняется при приёмке ОТК)</td></tr>';

  el('ordersBody').innerHTML = state.salesOrders.map(o => {
    const mName = (state.models.find(m => m.id === o.model_id) || {}).name || '—';
    const vName = (state.variants.find(v => v.id === o.variant_id) || {}).variant_name || '—';
    const st = state.fgStock.find(x => x.model_id === o.model_id && x.variant_id === o.variant_id);
    const freeQty = st ? Math.max(0, st.physical_qty - st.reserved_qty) : 0;
    const isShort = o.status === 'new' && freeQty < o.qty;

    const total = (Number(o.unit_price || 0) * Number(o.qty || 1)) + Number(o.delivery_cost || 0);
    const paid = Number(o.pay_cash || 0) + Number(o.pay_card || 0) + Number(o.pay_bank || 0);
    const debt = Math.max(0, total - paid);

    const addr = [o.city, o.street, o.house ? 'д.' + o.house : '', o.apartment ? 'кв.' + o.apartment : ''].filter(Boolean).join(', ');
    const stBadge = o.status === 'shipped'
      ? '<span style="background:#dcfce7;color:#15803d;padding:2px 7px;border-radius:5px;font-weight:700;">Отгружен</span>'
      : (o.status === 'reserved'
        ? '<span style="background:#dbeafe;color:#1d4ed8;padding:2px 7px;border-radius:5px;font-weight:700;">В резерве</span>'
        : '<span style="background:' + (isShort ? '#fee2e2;color:#b91c1c' : '#fef3c7;color:#b45309') + ';padding:2px 7px;border-radius:5px;font-weight:700;">' + (isShort ? 'Дефицит (' + freeQty + '/' + o.qty + ')' : 'Новый') + '</span>');

    let acts = '<button class="btn btn-light" style="padding:3px 7px;font-size:11px;" onclick="openOrderModal(' + o.id + ')">Открыть</button> ';
    if (o.status === 'new') {
      acts += '<button class="btn btn-amber" style="padding:3px 7px;font-size:11px;" onclick="reserveOrder(' + o.id + ')">В резерв</button>';
    } else if (o.status === 'reserved') {
      acts += '<button class="btn btn-green" style="padding:3px 7px;font-size:11px;" onclick="shipOrder(' + o.id + ')">Отгрузить ✓</button>';
    }

    return '<tr style="' + (isShort ? 'background:#fef2f2;' : '') + '">' +
      '<td><b>' + o.order_number + '</b><div style="font-size:11px;color:#64748b;">от ' + (o.order_date || '—') + '</div></td>' +
      '<td><b>' + (o.delivery_date || '—') + '</b><div style="font-size:11px;color:#64748b;">' + (o.delivery_time || '') + ' • ' + (o.driver_name || 'без водителя') + '</div></td>' +
      '<td><b>' + o.customer_name + '</b><div style="font-size:11px;color:#475569;">' + (o.customer_phone || '') + (addr ? ' • ' + addr : '') + '</div></td>' +
      '<td><b>' + mName + '</b> (' + vName + ') — <b>' + o.qty + ' шт.</b><div style="font-size:11px;color:#64748b;">' + (o.configuration || 'Стандарт') + '</div></td>' +
      '<td class="tr"><b>' + total + ' ₽</b><div style="font-size:11px;color:' + (debt > 0 ? '#dc2626' : '#15803d') + ';">' + (debt > 0 ? 'Долг: ' + debt + ' ₽' : 'Оплачено') + '</div></td>' +
      '<td class="tc">' + stBadge + '</td>' +
      '<td class="tr" style="white-space:nowrap;">' + acts + '</td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="7" class="tc" style="color:#64748b;">Заказов пока нет</td></tr>';
}

function onOrderModelChange() {
  const mId = Number(el('oModel').value);
  const vs = state.variants.filter(v => v.model_id === mId);
  el('oVariant').innerHTML = vs.map(v => '<option value="' + v.id + '">' + v.variant_name + '</option>').join('');
}

function recalcOrderFinance() {
  const qty = Number(el('oQty').value) || 0;
  const price = Number(el('oUnitPrice').value) || 0;
  const deliv = Number(el('oDelivCost').value) || 0;
  const total = qty * price + deliv;
  const paid = (Number(el('oPayCash').value) || 0) + (Number(el('oPayCard').value) || 0) + (Number(el('oPayBank').value) || 0);
  const debt = Math.max(0, total - paid);
  el('oTotalSum').innerText = total;
  el('oTotalPaid').innerText = paid;
  el('oDebtSum').innerText = debt;
}

function openOrderModal(orderId) {
  state.editingOrderId = orderId || null;
  el('orderModalErr').innerText = '';
  el('oModel').innerHTML = state.models.map(m => '<option value="' + m.id + '">' + m.name + '</option>').join('');

  const drivers = state.workers.filter(w => w.role === 'driver');
  el('oDriverSel').innerHTML = '<option value="">— Свободен (выберет водитель) —</option>' +
    drivers.map(d => '<option value="' + d.id + '">' + d.name + '</option>').join('');

  if (orderId) {
    const o = state.salesOrders.find(x => x.id === orderId);
    el('orderModalTitle').innerText = 'Карточка заказа № ' + o.order_number;
    el('oNum').value = o.order_number || '';
    el('oOrderDate').value = o.order_date || '';
    el('oManager').value = o.manager_name || '';
    el('oLeadSource').value = o.lead_source || 'Сайт';
    el('oCustName').value = o.customer_name || '';
    el('oCustPhone').value = o.customer_phone || '';
    el('oModel').value = o.model_id;
    onOrderModelChange();
    el('oVariant').value = o.variant_id;
    el('oConfig').value = o.configuration || 'Стандарт';
    el('oQty').value = o.qty || 1;
    el('oUnitPrice').value = o.unit_price || 0;
    el('oDelivCost').value = o.delivery_cost || 0;
    el('oDelivDate').value = o.delivery_date || '';
    el('oDelivTime').value = o.delivery_time || '';
    el('oDriverSel').value = o.driver_id || '';
    el('oDriver').value = o.driver_name || '';
    if (el('oAddrSuggest')) el('oAddrSuggest').value = '';
    el('oCity').value = o.city || 'Москва';
    el('oStreet').value = o.street || '';
    el('oHouse').value = o.house || '';
    el('oBldg').value = o.building || '';
    el('oEntr').value = o.entrance || '';
    el('oFloor').value = o.floor || '';
    el('oApt').value = o.apartment || '';
    el('oPayCash').value = o.pay_cash || 0;
    el('oPayCard').value = o.pay_card || 0;
    el('oPayBank').value = o.pay_bank || 0;
    el('oCashHanded').value = o.cash_handed || 0;
    el('oCashExp').value = o.cash_expenses || 0;
    el('oComment').value = o.comment || '';
  } else {
    el('orderModalTitle').innerText = 'Новый заказ клиента';
    const todayIso = new Date().toISOString().slice(0, 10);
    el('oNum').value = 'ЗК-' + Math.floor(1000 + Math.random() * 9000);
    el('oOrderDate').value = todayIso;
    el('oManager').value = state.user ? state.user.name : '';
    el('oLeadSource').value = 'Сайт';
    el('oCustName').value = '';
    el('oCustPhone').value = '';
    onOrderModelChange();
    el('oConfig').value = 'Стандарт';
    el('oQty').value = 1;
    el('oUnitPrice').value = 0;
    el('oDelivCost').value = 0;
    el('oDelivDate').value = todayIso;
    el('oDelivTime').value = '10:00-18:00';
    el('oDriverSel').value = '';
    el('oDriver').value = '';
    if (el('oAddrSuggest')) el('oAddrSuggest').value = '';
    el('oCity').value = 'Москва';
    el('oStreet').value = '';
    el('oHouse').value = '';
    el('oBldg').value = '';
    el('oEntr').value = '';
    el('oFloor').value = '';
    el('oApt').value = '';
    el('oPayCash').value = 0;
    el('oPayCard').value = 0;
    el('oPayBank').value = 0;
    el('oCashHanded').value = 0;
    el('oCashExp').value = 0;
    el('oComment').value = '';
  }
  recalcOrderFinance();
  if (el('oAddrDrop')) {
    el('oAddrDrop').innerHTML = '';
    el('oAddrDrop').classList.add('hidden');
  }
  el('orderModal').classList.remove('hidden');
}

function closeOrderModal() {
  if (el('oAddrDrop')) {
    el('oAddrDrop').innerHTML = '';
    el('oAddrDrop').classList.add('hidden');
  }
  el('orderModal').classList.add('hidden');
}

async function saveOrderModal() {
  const num = el('oNum').value.trim();
  const cust = el('oCustName').value.trim();
  const mId = Number(el('oModel').value);
  const vId = Number(el('oVariant').value);
  const qty = Number(el('oQty').value);
  if (!num || !cust || !mId || !vId || qty < 1) {
    el('orderModalErr').innerText = 'Заполните обязательные поля: № заказа, Клиент, Модель, Вариант и Количество.';
    return;
  }

  const selDrvId = el('oDriverSel') && el('oDriverSel').value ? Number(el('oDriverSel').value) : null;
  const selDrvObj = selDrvId ? state.workers.find(w => w.id === selDrvId) : null;
  const finalDrvName = selDrvObj ? selDrvObj.name : el('oDriver').value.trim();

  const payload = {
    order_number: num,
    order_date: el('oOrderDate').value || null,
    manager_name: el('oManager').value.trim(),
    delivery_date: el('oDelivDate').value || null,
    driver_id: selDrvId,
    driver_name: finalDrvName,
    lead_source: el('oLeadSource').value.trim(),
    customer_name: cust,
    customer_phone: el('oCustPhone').value.trim(),
    model_id: mId,
    variant_id: vId,
    configuration: el('oConfig').value.trim() || 'Стандарт',
    qty: qty,
    unit_price: Number(el('oUnitPrice').value) || 0,
    delivery_cost: Number(el('oDelivCost').value) || 0,
    city: el('oCity').value.trim() || 'Москва',
    street: el('oStreet').value.trim(),
    house: el('oHouse').value.trim(),
    building: el('oBldg').value.trim(),
    entrance: el('oEntr').value.trim(),
    floor: el('oFloor').value.trim(),
    apartment: el('oApt').value.trim(),
    delivery_time: el('oDelivTime').value.trim(),
    comment: el('oComment').value.trim(),
    pay_cash: Number(el('oPayCash').value) || 0,
    pay_card: Number(el('oPayCard').value) || 0,
    pay_bank: Number(el('oPayBank').value) || 0,
    cash_handed: Number(el('oCashHanded').value) || 0,
    cash_expenses: Number(el('oCashExp').value) || 0
  };

  try {
    if (state.editingOrderId) {
      await sbFetch('sales_orders?id=eq.' + state.editingOrderId, { method: 'PATCH', body: JSON.stringify(payload) });
    } else {
      payload.created_by = state.user.name;
      await sbFetch('sales_orders', { method: 'POST', body: JSON.stringify(payload) });
    }
    closeOrderModal();
    loadFgAndOrders();
  } catch (err) {
    el('orderModalErr').innerText = 'Ошибка сохранения: ' + err.message;
  }
}

async function reserveOrder(orderId) {
  const o = state.salesOrders.find(x => x.id === orderId);
  const st = state.fgStock.find(x => x.model_id === o.model_id && x.variant_id === o.variant_id);
  const free = st ? (st.physical_qty - st.reserved_qty) : 0;
  if (!st || free < o.qty) { alert('Недостаточно готовых кресел на складе! Доступно: ' + free + ' шт., нужно: ' + o.qty + ' шт.'); return; }
  await sbFetch('finished_goods_stock?id=eq.' + st.id, { method: 'PATCH', body: JSON.stringify({ reserved_qty: st.reserved_qty + o.qty }) });
  await sbFetch('sales_orders?id=eq.' + o.id, { method: 'PATCH', body: JSON.stringify({ status: 'reserved' }) });
  loadFgAndOrders();
}

async function shipOrder(orderId) {
  const o = state.salesOrders.find(x => x.id === orderId);
  const st = state.fgStock.find(x => x.model_id === o.model_id && x.variant_id === o.variant_id);
  if (!st || st.physical_qty < o.qty) { alert('Ошибка остатка на складе'); return; }
  await sbFetch('finished_goods_stock?id=eq.' + st.id, {
    method: 'PATCH', body: JSON.stringify({ physical_qty: st.physical_qty - o.qty, reserved_qty: Math.max(0, st.reserved_qty - o.qty) })
  });
  await sbFetch('sales_orders?id=eq.' + o.id, { method: 'PATCH', body: JSON.stringify({ status: 'shipped' }) });
  loadFgAndOrders();
}

function exportOrdersCsv() {
  if (!state.salesOrders.length) { alert('Нет заказов для выгрузки'); return; }
  const headers = [
    '№ заказа', 'Дата заказа', 'Менеджер', 'Дата доставки', 'Водитель', 'Источник', 'Клиент', 'Телефон',
    'Модель кресла', 'Обивка и цвет', 'Комплектация', 'Кол-во', 'Цена за шт', 'Доставка', 'Итого сумма',
    'Город', 'Улица', 'Дом', 'Корпус', 'Подъезд', 'Этаж', 'Кв', 'Время доставки', 'Комментарий',
    'Наличные', 'Картой', 'Б/н', 'Сдано в кассу', 'Расход нал', 'Статус'
  ];
  const esc = v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const rows = state.salesOrders.map(o => {
    const mName = (state.models.find(m => m.id === o.model_id) || {}).name || '';
    const vName = (state.variants.find(v => v.id === o.variant_id) || {}).variant_name || '';
    const tot = (Number(o.unit_price || 0) * Number(o.qty || 1)) + Number(o.delivery_cost || 0);
    return [
      o.order_number, o.order_date, o.manager_name, o.delivery_date, o.driver_name, o.lead_source, o.customer_name, o.customer_phone,
      mName, vName, o.configuration, o.qty, o.unit_price, o.delivery_cost, tot,
      o.city, o.street, o.house, o.building, o.entrance, o.floor, o.apartment, o.delivery_time, o.comment,
      o.pay_cash, o.pay_card, o.pay_bank, o.cash_handed, o.cash_expenses, o.status
    ].map(esc).join(';');
  });
  const csv = '\uFEFF' + headers.map(esc).join(';') + '\n' + rows.join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'orders_roskresla_' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
}
async function loadMaterialsAndBom() {
  try {
    const res = await Promise.all([
      sbFetch('materials?is_active=eq.true&order=category,name'),
      sbFetch('product_bom?order=model_id,variant_id,id')
    ]);
    state.materials = res.at(0) || [];
    state.bom = res.at(1) || [];
    renderMaterialsAndBom();
  } catch (err) { console.error(err); }
}

function renderMaterialsAndBom() {
  el('matBody').innerHTML = state.materials.map(m => {
    const isLow = Number(m.stock_qty) <= Number(m.min_stock);
    return '<tr style="' + (isLow ? 'background:#fef2f2;' : '') + '">' +
      '<td><b>' + m.name + '</b></td><td>' + m.category + '</td>' +
      '<td class="tc" style="color:' + (isLow ? '#dc2626' : '#15803d') + ';font-weight:700;">' + Number(m.stock_qty).toFixed(2) + ' ' + m.unit + '</td>' +
      '<td class="tc">' + Number(m.min_stock).toFixed(2) + ' ' + m.unit + '</td>' +
      '<td class="tr"><button class="btn btn-green" style="padding:3px 7px;font-size:11px;" onclick="adjustMat(' + m.id + ',\'in\')">+ Приход</button> ' +
      '<button class="btn btn-amber" style="padding:3px 7px;font-size:11px;" onclick="adjustMat(' + m.id + ',\'writeoff\')">− Списать</button></td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="5" class="tc" style="color:#64748b;">Материалы не заведены</td></tr>';

  const mOpts = state.materials.map(m => '<option value="' + m.id + '">' + m.name + ' (' + m.unit + ')</option>').join('');
  el('bomMat').innerHTML = mOpts;
  onBomModelChange();

  el('bomBody').innerHTML = state.bom.map(b => {
    const mName = (state.models.find(m => m.id === b.model_id) || {}).name || '—';
    const vName = (state.variants.find(v => v.id === b.variant_id) || {}).variant_name || '—';
    const mat = state.materials.find(x => x.id === b.material_id) || { name: '—', unit: '' };
    return '<tr><td><b>' + mName + '</b></td><td>' + vName + '</td><td>' + mat.name + '</td><td class="tc"><b>' + b.qty_per_unit + ' ' + mat.unit + '</b></td>' +
      '<td class="tc"><button class="btn btn-red" style="padding:2px 6px;font-size:11px;" onclick="delBom(' + b.id + ')">✕</button></td></tr>';
  }).join('') || '<tr><td colspan="5" class="tc" style="color:#64748b;">Техкарты не заполнены</td></tr>';
}

function onBomModelChange() {
  const mId = Number(el('bomModel').value);
  const vs = state.variants.filter(v => v.model_id === mId);
  el('bomVariant').innerHTML = vs.map(v => '<option value="' + v.id + '">' + v.variant_name + '</option>').join('');
}

async function addMaterial() {
  const name = el('matName').value.trim();
  const cat = el('matCat').value;
  const unit = el('matUnit').value;
  const min = Number(el('matMin').value) || 0;
  if (!name) return;
  await sbFetch('materials', { method: 'POST', body: JSON.stringify({ name: name, category: cat, unit: unit, min_stock: min, stock_qty: 0 }) });
  el('matName').value = '';
  loadMaterialsAndBom();
}

async function adjustMat(matId, moveType) {
  const mat = state.materials.find(m => m.id === matId);
  const valStr = prompt((moveType === 'in' ? 'Приход' : 'Списание') + ' для "' + mat.name + '" (' + mat.unit + '):');
  const q = Number(valStr);
  if (!q || q <= 0) return;
  const nextQty = moveType === 'in' ? (Number(mat.stock_qty) + q) : Math.max(0, Number(mat.stock_qty) - q);
  await sbFetch('materials?id=eq.' + matId, { method: 'PATCH', body: JSON.stringify({ stock_qty: nextQty }) });
  await sbFetch('material_movements', {
    method: 'POST', body: JSON.stringify({ material_id: matId, move_type: moveType, qty: q, reference_info: 'Ручная операция', created_by: state.user.name })
  });
  loadMaterialsAndBom();
}

async function addBomLine() {
  const mId = Number(el('bomModel').value);
  const vId = Number(el('bomVariant').value);
  const matId = Number(el('bomMat').value);
  const qty = Number(el('bomQty').value);
  if (!mId || !vId || !matId || qty <= 0) return;
  await sbFetch('product_bom', { method: 'POST', body: JSON.stringify({ model_id: mId, variant_id: vId, material_id: matId, qty_per_unit: qty }) });
  loadMaterialsAndBom();
}

async function delBom(id) {
  await sbFetch('product_bom?id=eq.' + id, { method: 'DELETE' });
  loadMaterialsAndBom();
}

async function addModel() {
  const name = el('catModelName').value.trim();
  if (!name) return;
  await sbFetch('chair_models', { method: 'POST', body: JSON.stringify({ name: name, is_active: true }) });
  el('catModelName').value = '';
  await refreshCatalog(true);
}

async function addVariant() {
  const mId = Number(el('catModel').value);
  const vName = el('catVariantName').value.trim();
  if (!mId || !vName) return;
  await sbFetch('model_variants', { method: 'POST', body: JSON.stringify({ model_id: mId, variant_name: vName }) });
  el('catVariantName').value = '';
  await refreshCatalog(true);
}

async function syncMaxUsers() {
  try {
    const res = await sbFetch('setup_max');
    await refreshCatalog(true);
    renderCatalogWorkers();
    const linked = (res && res.linked_now && res.linked_now.length) ? ('Новые привязки: ' + res.linked_now.join(', ')) : 'Новых сообщений с PIN-кодами пока нет.';
    alert('✅ Проверка MAX завершена!\n' + linked);
  } catch (e) {
    alert('Ошибка проверки MAX: ' + e.message);
  }
}

let editingWorkerId = null;

function isWorkerDayOff(w, dateStr) {
  if (!w || !dateStr) return false;
  const offDays = Array.isArray(w.off_weekdays) ? w.off_weekdays.map(Number) : [];
  if (offDays.length) {
    const dt = new Date(dateStr + 'T12:00:00');
    if (!isNaN(dt.getTime()) && offDays.includes(dt.getDay())) return true;
  }
  const offDates = Array.isArray(w.off_dates) ? w.off_dates : [];
  return offDates.includes(dateStr);
}

function renderCatalogWorkers() {
  if (!el('catWorkersBody')) return;
  const isAdmin = state.user && state.user.role === 'admin';
  const sorted = [...state.workers].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

  const syncRow = isAdmin
    ? '<tr style="background:#f0fdf4;"><td colspan="5" style="padding:8px 10px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><span style="font-size:12px;color:#166534;">Бот MAX: <b>@se15232938_bot</b> (сотрудник пишет боту свой PIN)</span><button class="btn btn-green" style="padding:4px 10px;font-size:12px;" onclick="syncMaxUsers()">🔄 Проверить новые привязки MAX</button></div></td></tr>'
    : '';

  el('catWorkersBody').innerHTML = syncRow + (sorted.map(w => {
    const wsObj = state.workshops.find(x => x.id === w.workshop_id);
    const deptName = wsObj ? wsObj.name : '—';
    const isMe = state.user && w.id === state.user.id;
    const maxBadge = w.max_user_id ? ' <span style="background:#dcfce7;color:#15803d;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;" title="Уведомления MAX подключены">💬 MAX</span>' : '';
    const phoneTxt = w.phone ? ' <span style="color:#475569;font-size:11px;">• 📞 ' + w.phone + '</span>' : '';
    const allowedCnt = state.allowances.filter(a => Number(a.worker_id) === Number(w.id)).length;
    const allowBadge = allowedCnt > 0 ? ' <span style="background:#e0e7ff;color:#3730a3;padding:1px 5px;border-radius:4px;font-size:10px;">Моделей: ' + allowedCnt + '</span>' : '';
    const offList = Array.isArray(w.off_weekdays) && w.off_weekdays.length ? w.off_weekdays.map(d => dayNames[Number(d)]).filter(Boolean).join(',') : '';
    const offBadge = offList ? ' <span style="background:#fef3c7;color:#92400e;padding:1px 5px;border-radius:4px;font-size:10px;">Вых: ' + offList + '</span>' : '';

    const actionsHtml = isAdmin
      ? '<button class="btn btn-primary" style="padding:3px 7px;font-size:11px;" onclick="openWorkerModal(' + w.id + ')">✏️ Карточка</button> ' +
        '<button class="btn btn-light" style="padding:3px 7px;font-size:11px;" onclick="editWorkerPin(' + w.id + ')">PIN</button> ' +
        (isMe ? '' : '<button class="btn btn-red" style="padding:3px 7px;font-size:11px;" onclick="fireWorker(' + w.id + ')">Уволить</button>')
      : '<span style="color:#94a3b8;font-size:11px;">Только просмотр</span>';

    return '<tr>' +
      '<td><b>' + w.name + '</b>' + maxBadge + phoneTxt +
        '<div style="margin-top:2px;">' + (w.max_per_day ? '<span style="color:#64748b;font-size:11px;">Норма: ' + w.max_per_day + '</span> ' : '') + allowBadge + offBadge + '</div>' +
      '</td>' +
      '<td>' + roleLabel(w.role) + (w.hire_date ? '<div style="font-size:11px;color:#64748b;">с ' + w.hire_date + '</div>' : '') + '</td>' +
      '<td>' + deptName + '</td>' +
      '<td class="tc"><code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-weight:700;">' + w.pin_code + '</code></td>' +
      '<td class="tr" style="white-space:nowrap;">' + actionsHtml + '</td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="5" class="tc" style="color:#64748b;">Нет активных сотрудников</td></tr>');
}

async function openWorkerModal(workerId) {
  const w = state.workers.find(x => Number(x.id) === Number(workerId));
  if (!w) return;
  editingWorkerId = w.id;
  el('wmErr').innerText = '';
  el('wmTitle').innerText = '👤 Карточка сотрудника: ' + w.name;
  el('wmName').value = w.name || '';
  el('wmPhone').value = w.phone || '';
  el('wmBirthDate').value = w.birth_date || '';
  el('wmHireDate').value = w.hire_date || '';
  el('wmFireDate').value = w.fire_date || '';
  el('wmRole').value = w.role || 'worker';

  el('wmWorkshop').innerHTML = '<option value="">— Не привязан —</option>' +
    state.workshops.map(ws => '<option value="' + ws.id + '">' + ws.name + '</option>').join('');
  el('wmWorkshop').value = w.workshop_id || '';

  el('wmShift').innerHTML = state.shifts.map(s => '<option value="' + s.id + '">' + s.name + '</option>').join('');
  el('wmShift').value = w.default_shift_id || (state.shifts.at(0) ? state.shifts.at(0).id : 1);
  el('wmNorm').value = w.max_per_day || '';

  const offDays = new Set(Array.isArray(w.off_weekdays) ? w.off_weekdays.map(Number) : []);
  document.querySelectorAll('#wmWeekdaysBox input[type="checkbox"]').forEach(cb => {
    cb.checked = offDays.has(Number(cb.value));
  });
  el('wmOffDates').value = Array.isArray(w.off_dates) ? w.off_dates.join(', ') : '';

  const allowedSet = new Set(state.allowances.filter(a => Number(a.worker_id) === Number(w.id)).map(a => Number(a.model_id)));
  el('wmModelsBox').innerHTML = state.models.map(m =>
    '<label style="font-size:12px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:5px 8px;cursor:pointer;display:flex;align-items:center;gap:6px;">' +
    '<input type="checkbox" value="' + m.id + '" ' + (allowedSet.has(Number(m.id)) ? 'checked' : '') + '> <span>' + m.name + '</span></label>'
  ).join('');

  el('wmRateModel').innerHTML = state.models.map(m => '<option value="' + m.id + '">' + m.name + '</option>').join('');
  onWmRateModelChange();
  el('wmRateVal').value = '';

  if (!state.pieceRates || !state.pieceRates.length) {
    try { state.pieceRates = await sbFetch('piece_rates?order=id') || []; } catch (e) {}
  }
  renderWorkerPersonalRates();
  el('workerModal').classList.remove('hidden');
}

function closeWorkerModal() {
  editingWorkerId = null;
  if (el('workerModal')) el('workerModal').classList.add('hidden');
}

function onWmRateModelChange() {
  const mId = Number(el('wmRateModel').value);
  const vs = state.variants.filter(v => Number(v.model_id) === mId);
  el('wmRateVariant').innerHTML = '<option value="">Все варианты обивки</option>' +
    vs.map(v => '<option value="' + v.id + '">' + v.variant_name + '</option>').join('');
}

function renderWorkerPersonalRates() {
  if (!el('wmPersonalRatesBody') || !editingWorkerId) return;
  const list = (state.pieceRates || []).filter(r => Number(r.worker_id) === Number(editingWorkerId));
  el('wmPersonalRatesBody').innerHTML = list.map(r => {
    const mName = (state.models.find(m => Number(m.id) === Number(r.model_id)) || {}).name || '—';
    const vName = r.variant_id ? ((state.variants.find(v => Number(v.id) === Number(r.variant_id)) || {}).variant_name || '—') : 'Все варианты';
    return '<tr><td><b>' + mName + '</b></td><td>' + vName + '</td><td class="tr"><b>' + Number(r.rate_rub).toLocaleString('ru-RU') + ' ₽</b></td>' +
      '<td class="tc"><button class="btn btn-red" type="button" style="padding:2px 6px;font-size:11px;" onclick="delWorkerPersonalRate(' + r.id + ')">✕</button></td></tr>';
  }).join('') || '<tr><td colspan="4" class="tc" style="color:#64748b;">Индивидуальных ставок нет (действуют общие тарифы цеха)</td></tr>';
}

async function addWorkerPersonalRate() {
  if (!editingWorkerId) return;
  const mId = Number(el('wmRateModel').value);
  const vId = el('wmRateVariant').value ? Number(el('wmRateVariant').value) : null;
  const rate = Number(el('wmRateVal').value);
  if (!mId || rate < 0 || el('wmRateVal').value === '') return;

  const existing = (state.pieceRates || []).find(r =>
    Number(r.worker_id || 0) === Number(editingWorkerId) &&
    Number(r.model_id) === mId &&
    Number(r.variant_id || 0) === Number(vId || 0)
  );
  if (existing) {
    await sbFetch('piece_rates?id=eq.' + existing.id, { method: 'PATCH', body: JSON.stringify({ rate_rub: rate }) });
  } else {
    await sbFetch('piece_rates', {
      method: 'POST',
      body: JSON.stringify({ workshop_id: null, model_id: mId, variant_id: vId, worker_id: editingWorkerId, rate_rub: rate })
    });
  }
  el('wmRateVal').value = '';
  state.pieceRates = await sbFetch('piece_rates?order=id') || [];
  renderWorkerPersonalRates();
  loadPieceRates();
}

async function delWorkerPersonalRate(rateId) {
  await sbFetch('piece_rates?id=eq.' + rateId, { method: 'DELETE' });
  state.pieceRates = await sbFetch('piece_rates?order=id') || [];
  renderWorkerPersonalRates();
  loadPieceRates();
}
async function saveWorkerModal() {
  if (!editingWorkerId) return;
  const name = el('wmName').value.trim();
  if (!name) { el('wmErr').innerText = 'Укажите ФИО сотрудника!'; return; }

  const offWeekdays = [];
  document.querySelectorAll('#wmWeekdaysBox input[type="checkbox"]:checked').forEach(cb => {
    offWeekdays.push(Number(cb.value));
  });
  const offDates = el('wmOffDates').value
    .split(',')
    .map(s => s.trim())
    .filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s));

  const fireDateVal = el('wmFireDate').value || null;
  const roleVal = el('wmRole').value;
  const normVal = Number(el('wmNorm').value);

  const patch = {
    name: name,
    phone: el('wmPhone').value.trim(),
    birth_date: el('wmBirthDate').value || null,
    hire_date: el('wmHireDate').value || null,
    fire_date: fireDateVal,
    role: roleVal,
    workshop_id: el('wmWorkshop').value ? Number(el('wmWorkshop').value) : null,
    default_shift_id: el('wmShift').value ? Number(el('wmShift').value) : 1,
    max_per_day: normVal > 0 ? normVal : null,
    off_weekdays: offWeekdays,
    off_dates: offDates,
    is_active: fireDateVal ? false : true
  };
  if (fireDateVal) patch.pin_code = 'FIRED_' + Date.now();

  try {
    await sbFetch('workers?id=eq.' + editingWorkerId, { method: 'PATCH', body: JSON.stringify(patch) });

    await sbFetch('worker_allowed_models?worker_id=eq.' + editingWorkerId, { method: 'DELETE' });
    const checkedModels = [];
    document.querySelectorAll('#wmModelsBox input[type="checkbox"]:checked').forEach(cb => {
      checkedModels.push({ worker_id: editingWorkerId, model_id: Number(cb.value) });
    });
    if (checkedModels.length) {
      await sbFetch('worker_allowed_models', { method: 'POST', body: JSON.stringify(checkedModels) });
    }

    await refreshCatalog(true);
    closeWorkerModal();
    renderCatalogWorkers();
    renderWorkersGrid();
    alert('✅ Карточка сотрудника сохранена!');
  } catch (err) {
    el('wmErr').innerText = 'Ошибка сохранения: ' + err.message;
  }
}

async function addWorker() {
  if (!state.user || state.user.role !== 'admin') return;
  const name = el('catWName').value.trim();
  const pin = el('catWPin').value.trim();
  const role = el('catWRole').value;
  const wsId = el('catWorkshop').value ? Number(el('catWorkshop').value) : null;
  const normVal = Number(el('catWNorm').value);
  const maxPerDay = normVal > 0 ? normVal : null;

  if (!name || !pin) {
    alert('Укажите ФИО сотрудника и персональный PIN-код!');
    return;
  }
  if (state.workers.some(w => w.pin_code === pin)) {
    alert('Этот PIN-код уже занят другим активным сотрудником! Придумайте другой.');
    return;
  }

  try {
    const defShift = (state.shifts && state.shifts.length) ? state.shifts.at(0).id : 1;
    await sbFetch('workers', {
      method: 'POST',
      body: JSON.stringify({
        name: name,
        pin_code: pin,
        role: role,
        workshop_id: role === 'worker' ? wsId : null,
        default_shift_id: defShift,
        max_per_day: role === 'worker' ? maxPerDay : null,
        hire_date: new Date().toISOString().slice(0, 10),
        color_hex: '#ebf3fa',
        is_active: true
      })
    });
    el('catWName').value = '';
    el('catWPin').value = '';
    el('catWNorm').value = '';
    await refreshCatalog(true);
    renderCatalogWorkers();
    alert('Сотрудник "' + name + '" принят на работу!');
  } catch (err) {
    alert('Ошибка при добавлении сотрудника: ' + err.message);
  }
}

async function editWorkerPin(workerId) {
  if (!state.user || state.user.role !== 'admin') return;
  const w = state.workers.find(x => x.id === workerId);
  if (!w) return;
  const nextPin = prompt('Введите новый PIN-код для сотрудника "' + w.name + '":', w.pin_code);
  if (nextPin === null) return;
  const cleanPin = nextPin.trim();
  if (!cleanPin) return;
  if (state.workers.some(x => x.id !== workerId && x.pin_code === cleanPin)) {
    alert('Этот PIN-код уже используется другим сотрудником!');
    return;
  }
  try {
    await sbFetch('workers?id=eq.' + workerId, { method: 'PATCH', body: JSON.stringify({ pin_code: cleanPin }) });
    await refreshCatalog(true);
    renderCatalogWorkers();
    alert('PIN-код обновлён!');
  } catch (err) {
    alert('Ошибка смены PIN: ' + err.message);
  }
}

async function fireWorker(workerId) {
  if (!state.user || state.user.role !== 'admin') return;
  const w = state.workers.find(x => x.id === workerId);
  if (!w) return;
  if (!confirm('Уволить сотрудника "' + w.name + '" и закрыть ему доступ в систему?\nЕго история выполненных работ в отчетах сохранится.')) return;

  try {
    await sbFetch('workers?id=eq.' + workerId, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: false, fire_date: new Date().toISOString().slice(0, 10), pin_code: 'FIRED_' + Date.now() })
    });
    await refreshCatalog(true);
    renderCatalogWorkers();
    renderWorkersGrid();
    alert('Сотрудник "' + w.name + '" уволен, доступ закрыт.');
  } catch (err) {
    alert('Ошибка при увольнении: ' + err.message);
  }
}

function setReportPeriodPreset(preset, skipLoad) {
  const now = new Date();
  const baseVal = (el('repDateFrom') && el('repDateFrom').value) ? el('repDateFrom').value : now.toISOString().slice(0, 10);
  const parts = baseVal.split('-');
  const yr = Number(parts.at(0));
  const mo = Number(parts.at(1));
  const ym = String(yr) + '-' + String(mo).padStart(2, '0');
  const lastDay = new Date(yr, mo, 0).getDate();

  let dFrom = ym + '-01';
  let dTo = ym + '-' + String(lastDay).padStart(2, '0');

  if (preset === 'today') {
    const todayIso = now.toISOString().slice(0, 10);
    dFrom = todayIso;
    dTo = todayIso;
  } else if (preset === 'p1') {
    dFrom = ym + '-01';
    dTo = ym + '-15';
  } else if (preset === 'p2') {
    dFrom = ym + '-16';
    dTo = ym + '-' + String(lastDay).padStart(2, '0');
  }

  if (el('repDateFrom')) el('repDateFrom').value = dFrom;
  if (el('repDateTo')) el('repDateTo').value = dTo;
  if (!skipLoad) loadAnalytics();
}

function getTaskPieceRate(t, workerObj) {
  const wId = Number(t.worker_id);
  const wsId = Number(t.workshop_id || (workerObj ? workerObj.workshop_id : 0));
  const mId = Number(t.model_id);
  const vId = Number(t.variant_id);

  const candidates = (state.pieceRates || []).filter(r =>
    Number(r.model_id) === mId &&
    (!r.workshop_id || Number(r.workshop_id) === wsId) &&
    (!r.variant_id || Number(r.variant_id) === vId) &&
    (!r.worker_id || Number(r.worker_id) === wId)
  );
  if (!candidates.length) return 0;

  candidates.sort((a, b) => {
    const scoreA = (a.worker_id ? 4 : 0) + (a.variant_id ? 2 : 0) + (a.workshop_id ? 1 : 0);
    const scoreB = (b.worker_id ? 4 : 0) + (b.variant_id ? 2 : 0) + (b.workshop_id ? 1 : 0);
    return scoreB - scoreA;
  });
  return Number(candidates.at(0).rate_rub || 0);
}

async function loadAnalytics() {
  const dateFrom = el('repDateFrom').value || new Date().toISOString().slice(0, 10);
  const dateTo = el('repDateTo').value || dateFrom;

  const isWorker = !isStaffManager(state.user);
  let url = 'tasks?work_date=gte.' + dateFrom + '&work_date=lte.' + dateTo + '&status=eq.active';
  if (isWorker) url += '&worker_id=eq.' + state.user.id;

  const [mTasks, rates] = await Promise.all([
    sbFetch(url),
    sbFetch('piece_rates?order=id')
  ]);
  const tasksList = mTasks || [];
  state.pieceRates = rates || [];

  const visibleWorkers = isWorker
    ? state.workers.filter(w => w.id === state.user.id)
    : state.workers.filter(w => w.role === 'worker');

  let grandAccRub = 0;
  let grandPendingRub = 0;

  el('repWorkersBody').innerHTML = visibleWorkers.map(w => {
    const wt = tasksList.filter(t => Number(t.worker_id) === Number(w.id));
    let p = 0, d = 0, a = 0, accRub = 0, pendingRub = 0;

    wt.forEach(t => {
      const rate = getTaskPieceRate(t, w);
      const planQ = Number(t.plan_qty || 0);
      const doneQ = Number(t.done_qty || 0);
      const accQ = Number(t.accepted_qty || 0);
      const unacceptedDone = Math.max(0, doneQ - accQ);

      p += planQ;
      d += doneQ;
      a += accQ;
      accRub += accQ * rate;
      pendingRub += unacceptedDone * rate;
    });

    grandAccRub += accRub;
    grandPendingRub += pendingRub;

    const pendingTxt = pendingRub > 0
      ? '<div style="font-size:11px;color:#0369a1;">(+' + pendingRub.toLocaleString('ru-RU') + ' ₽ ждёт ОТК)</div>'
      : '';

    return '<tr>' +
      '<td><b>' + w.name + '</b></td>' +
      '<td class="tc">' + p + '</td>' +
      '<td class="tc" style="color:#0369a1;"><b>' + d + '</b></td>' +
      '<td class="tc" style="color:#15803d;"><b>' + a + '</b></td>' +
      '<td class="tr"><b style="color:#15803d;font-size:14px;">' + accRub.toLocaleString('ru-RU') + ' ₽</b>' + pendingTxt + '</td>' +
    '</tr>';
  }).join('') + (visibleWorkers.length > 1
    ? '<tr style="background:#f8fafc;border-top:2px solid #cbd5e1;">' +
        '<td colspan="4"><b>ИТОГО ПО ЦЕХУ ЗА ПЕРИОД:</b></td>' +
        '<td class="tr"><b style="color:#15803d;font-size:15px;">' + grandAccRub.toLocaleString('ru-RU') + ' ₽</b>' +
        (grandPendingRub > 0 ? '<div style="font-size:11px;color:#0369a1;">(+' + grandPendingRub.toLocaleString('ru-RU') + ' ₽ ждёт ОТК)</div>' : '') +
        '</td>' +
      '</tr>'
    : '');

  const detailBox = el('repWorkerDetailBox');
  if (detailBox) {
    if (isWorker && visibleWorkers.length === 1) {
      const me = visibleWorkers.at(0);
      const byModel = {};
      tasksList.forEach(t => {
        const rate = getTaskPieceRate(t, me);
        const mName = (state.models.find(m => m.id === t.model_id) || {}).name || '—';
        const key = mName + '_' + rate;
        if (!byModel[key]) byModel[key] = { name: mName, rate: rate, done: 0, acc: 0 };
        byModel[key].done += Number(t.done_qty || 0);
        byModel[key].acc += Number(t.accepted_qty || 0);
      });
      const rows = Object.values(byModel);
      detailBox.innerHTML = rows.length
        ? '<h4 style="margin:10px 0 6px;font-size:13px;color:#334155;">Детализация моего заработка по моделям:</h4>' +
          '<table><thead><tr><th>Модель кресла</th><th class="tc">Тариф</th><th class="tc">Выполн.</th><th class="tc">Принято ОТК</th><th class="tr">Сумма (₽)</th></tr></thead><tbody>' +
          rows.map(r => '<tr><td><b>' + r.name + '</b></td><td class="tc">' + r.rate + ' ₽</td><td class="tc">' + r.done + '</td><td class="tc" style="color:#15803d;"><b>' + r.acc + '</b></td><td class="tr"><b>' + (r.acc * r.rate).toLocaleString('ru-RU') + ' ₽</b></td></tr>').join('') +
          '</tbody></table>'
        : '<div style="font-size:12px;color:#64748b;">За выбранный период выполненных заданий нет.</div>';
    } else {
      detailBox.innerHTML = '';
    }
  }

  const abcCard = el('repAbcBody') ? el('repAbcBody').closest('.card') : null;
  if (abcCard) abcCard.classList.toggle('hidden', isWorker);
  if (isWorker) return;

  const abcMap = {}; let totAcc = 0;
  tasksList.forEach(t => {
    const k = t.model_id + '_' + t.variant_id;
    if (!abcMap[k]) abcMap[k] = {
      model: (state.models.find(m => m.id === t.model_id) || {}).name || '—',
      mat: (state.variants.find(v => v.id === t.variant_id) || {}).variant_name || '—',
      plan: 0, acc: 0
    };
    abcMap[k].plan += t.plan_qty; abcMap[k].acc += t.accepted_qty; totAcc += t.accepted_qty;
  });
  const sortedAbc = Object.values(abcMap).sort((a, b) => (b.acc - a.acc) || (b.plan - a.plan));
  const basis = totAcc > 0 ? totAcc : sortedAbc.reduce((s, x) => s + x.plan, 0);
  let cum = 0;
  el('repAbcBody').innerHTML = sortedAbc.map(it => {
    const v = totAcc > 0 ? it.acc : it.plan;
    const share = basis > 0 ? v / basis : 0;
    const prev = cum; cum += share;
    const grp = v === 0 ? 'C' : (prev < 0.80 ? 'A' : (prev < 0.95 ? 'B' : 'C'));
    const rowBg = grp === 'A' ? '#dcfce7' : (grp === 'B' ? '#fef9c3' : '#fff');
    return '<tr style="background:' + rowBg + ';"><td><b>' + it.model + '</b></td><td>' + it.mat + '</td><td class="tc">' + it.plan + '</td><td class="tc" style="color:#15803d;"><b>' + it.acc + '</b></td><td class="tc">' + (share * 100).toFixed(1) + '%</td><td class="tc" style="color:#64748b;">' + (cum * 100).toFixed(1) + '%</td><td class="tc"><b>' + grp + '</b></td></tr>';
  }).join('');

  const today = new Date();
  const d28 = new Date(today); d28.setDate(today.getDate() - 28);
  const d6 = new Date(today); d6.setDate(today.getDate() + 6);
  const fTasks = await sbFetch('tasks?work_date=gte.' + d28.toISOString().slice(0, 10) + '&work_date=lte.' + d6.toISOString().slice(0, 10) + '&status=eq.active') || [];
  const fMap = {};
  const todayIso = today.toISOString().slice(0, 10);
  const d7Iso = new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10);

  fTasks.forEach(t => {
    const k = t.model_id + '_' + t.variant_id;
    if (!fMap[k]) fMap[k] = {
      model: (state.models.find(m => m.id === t.model_id) || {}).name || '—',
      mat: (state.variants.find(v => v.id === t.variant_id) || {}).variant_name || '—',
      w1: 0, w24: 0, nextPlan: 0
    };
    if (t.work_date >= todayIso) fMap[k].nextPlan += t.plan_qty;
    else if (t.work_date >= d7Iso) fMap[k].w1 += (t.accepted_qty || t.plan_qty);
    else fMap[k].w24 += (t.accepted_qty || t.plan_qty);
  });

  el('fcBody').innerHTML = Object.values(fMap).map(it => {
    const avg3 = it.w24 / 3;
    const fc = Math.ceil(avg3 > 0 ? (0.5 * it.w1 + 0.5 * avg3) : it.w1);
    const trend = avg3 === 0 && it.w1 > 0 ? '🆕 Новый' : (it.w1 > avg3 * 1.15 ? '↗ Рост' : (it.w1 < avg3 * 0.85 ? '↘ Спад' : '→ Стаб.'));
    return { model: it.model, mat: it.mat, w1: it.w1, avg3: avg3.toFixed(1), trend: trend, fc: fc, next: it.nextPlan, toPlan: Math.max(0, fc - it.nextPlan) };
  }).sort((a, b) => b.fc - a.fc).map(r =>
    '<tr><td><b>' + r.model + '</b></td><td>' + r.mat + '</td><td class="tc">' + r.w1 + '</td><td class="tc">' + r.avg3 + '</td><td class="tc">' + r.trend + '</td><td class="tc" style="background:#dbeafe;font-weight:700;">' + r.fc + '</td><td class="tc">' + r.next + '</td><td class="tc" style="color:#b91c1c;font-weight:700;">' + r.toPlan + '</td></tr>'
  ).join('');
}

function onPrModelChange() {
  if (!el('prModel') || !el('prVariant')) return;
  const mId = Number(el('prModel').value);
  const vs = state.variants.filter(v => v.model_id === mId);
  el('prVariant').innerHTML = '<option value="">Все варианты обивки/спинки</option>' +
    vs.map(v => '<option value="' + v.id + '">' + v.variant_name + '</option>').join('');
}

async function loadPieceRates() {
  if (!el('prRatesBody')) return;
  try {
    state.pieceRates = await sbFetch('piece_rates?order=workshop_id,model_id,id') || [];
    el('prRatesBody').innerHTML = state.pieceRates.map(r => {
      const wsName = r.workshop_id ? ((state.workshops.find(w => w.id === r.workshop_id) || {}).name || '—') : 'Все цеха';
      const mName = (state.models.find(m => m.id === r.model_id) || {}).name || '—';
      const vName = r.variant_id ? ((state.variants.find(v => v.id === r.variant_id) || {}).variant_name || '') : '';
      const wName = r.worker_id ? ((state.workers.find(w => w.id === r.worker_id) || {}).name || '') : '';
      const extra = [vName, wName].filter(Boolean).join(' • ') || 'Базовый тариф';
      return '<tr><td>' + wsName + '</td><td><b>' + mName + '</b></td><td style="font-size:12px;color:#475569;">' + extra + '</td><td class="tr"><b>' + Number(r.rate_rub).toLocaleString('ru-RU') + ' ₽</b></td><td class="tc"><button class="btn btn-red" style="padding:2px 6px;font-size:11px;" onclick="delPieceRate(' + r.id + ')">✕</button></td></tr>';
    }).join('') || '<tr><td colspan="5" class="tc" style="color:#64748b;">Тарифы не заданы</td></tr>';
  } catch (e) { console.error(e); }
}

async function savePieceRate() {
  const wsId = el('prWorkshop').value ? Number(el('prWorkshop').value) : null;
  const mId = Number(el('prModel').value);
  const vId = el('prVariant').value ? Number(el('prVariant').value) : null;
  const wId = el('prWorker').value ? Number(el('prWorker').value) : null;
  const rate = Number(el('prRateInp').value);
  if (!mId || rate < 0) return;

  try {
    const existing = state.pieceRates.find(r =>
      Number(r.workshop_id || 0) === Number(wsId || 0) &&
      Number(r.model_id) === mId &&
      Number(r.variant_id || 0) === Number(vId || 0) &&
      Number(r.worker_id || 0) === Number(wId || 0)
    );
    if (existing) {
      await sbFetch('piece_rates?id=eq.' + existing.id, { method: 'PATCH', body: JSON.stringify({ rate_rub: rate }) });
    } else {
      await sbFetch('piece_rates', {
        method: 'POST',
        body: JSON.stringify({ workshop_id: wsId, model_id: mId, variant_id: vId, worker_id: wId, rate_rub: rate })
      });
    }
    el('prRateInp').value = '';
    loadPieceRates();
  } catch (err) { alert('Ошибка сохранения тарифа: ' + err.message); }
}

async function delPieceRate(id) {
  await sbFetch('piece_rates?id=eq.' + id, { method: 'DELETE' });
  loadPieceRates();
}
const DEFAULT_WAREHOUSE_ADDR = 'Москва, Колодезный пер., 2А, стр. 1, 107076';
let routeStartMode = 'warehouse';
let selectedRouteOrderIds = new Set();
let lastLogisticsOrders = [];
let lastRouteWaypoints = [];
let geoWatchTimer = null;

function getWarehouseAddr() {
  try {
    return localStorage.getItem('mes_warehouse_addr') || DEFAULT_WAREHOUSE_ADDR;
  } catch (e) { return DEFAULT_WAREHOUSE_ADDR; }
}

function editWarehouseAddress() {
  const cur = getWarehouseAddr();
  const next = prompt('Укажите адрес склада для старта маршрутов:', cur);
  if (next && next.trim()) {
    try { localStorage.setItem('mes_warehouse_addr', next.trim()); } catch (e) {}
    alert('✅ Новый адрес склада сохранён: ' + next.trim());
    loadLogistics();
  }
}

function setRouteStartMode(mode) {
  routeStartMode = mode;
  if (el('btnStartWarehouse')) el('btnStartWarehouse').className = (mode === 'warehouse') ? 'btn btn-primary' : 'btn btn-light';
  if (el('btnStartMe')) el('btnStartMe').className = (mode === 'me') ? 'btn btn-primary' : 'btn btn-light';
  if (mode === 'me') requestAndSaveCurrentGeo(true);
}

function requestAndSaveCurrentGeo(showAlertOnFail) {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      if (showAlertOnFail) alert('Ваш браузер не поддерживает геолокацию.');
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(async pos => {
      const coords = [pos.coords.latitude, pos.coords.longitude];
      if (state.user) {
        state.user.last_lat = coords.at(0);
        state.user.last_lng = coords.at(1);
        state.user.last_geo_at = new Date().toISOString();
        try {
          await sbFetch('workers?id=eq.' + state.user.id, {
            method: 'PATCH',
            body: JSON.stringify({ last_lat: coords.at(0), last_lng: coords.at(1), last_geo_at: state.user.last_geo_at })
          });
        } catch (e) {}
      }
      resolve(coords);
    }, err => {
      if (showAlertOnFail) alert('⚠️ Не удалось получить ваше местоположение! Разрешите доступ к геолокации.');
      resolve(null);
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 });
  });
}

function startDriverGeoTracking() {
  if (!state.user) return;
  if (state.user.role === 'driver') {
    requestAndSaveCurrentGeo(false);
    if (geoWatchTimer) clearInterval(geoWatchTimer);
    geoWatchTimer = setInterval(() => {
      if (state.user && state.user.role === 'driver') requestAndSaveCurrentGeo(false);
    }, 30000);
  }
}

function toggleOrderRouteCheck(orderId, checked) {
  if (checked) selectedRouteOrderIds.add(Number(orderId));
  else selectedRouteOrderIds.delete(Number(orderId));
}

function selectOrdersForRoute(mode) {
  selectedRouteOrderIds.clear();
  const isDriver = state.user && state.user.role === 'driver';
  lastLogisticsOrders.forEach(o => {
    if (o.status === 'shipped' || o.status === 'cancelled') return;
    const isMine = isDriver ? Number(o.driver_id) === Number(state.user.id) : Boolean(o.driver_id || (o.driver_name && o.driver_name.trim() !== ''));
    if (mode === 'my' && isMine) selectedRouteOrderIds.add(Number(o.id));
    if (mode === 'all') selectedRouteOrderIds.add(Number(o.id));
  });
  renderLogisticsGrids(lastLogisticsOrders);
}

function shiftLogDate(days) {
  const d = new Date(el('logDate').value || new Date().toISOString().slice(0, 10));
  d.setDate(d.getDate() + days);
  el('logDate').value = d.toISOString().slice(0, 10);
  selectedRouteOrderIds.clear();
  loadLogistics();
}

async function loadLogistics() {
  const d = el('logDate').value || new Date().toISOString().slice(0, 10);
  el('logDate').value = d;
  try {
    const reqs = [
      sbFetch('sales_orders?delivery_date=eq.' + d + '&status=neq.cancelled&order=delivery_time,id'),
      sbFetch('finished_goods_stock')
    ];
    if (isStaffManager(state.user)) reqs.push(sbFetch('workers?is_active=eq.true&role=eq.driver&order=name'));
    const res = await Promise.all(reqs);
    const orders = res.at(0) || [];
    state.fgStock = res.at(1) || [];
    const freshDrivers = res.at(2) || [];

    if (selectedRouteOrderIds.size === 0) {
      const isDriver = state.user && state.user.role === 'driver';
      orders.forEach(o => {
        if (o.status === 'shipped') return;
        const isMine = isDriver ? Number(o.driver_id) === Number(state.user.id) : Boolean(o.driver_id || (o.driver_name && o.driver_name.trim() !== ''));
        if (isMine) selectedRouteOrderIds.add(Number(o.id));
      });
    }
    lastLogisticsOrders = orders;
    renderLogisticsGrids(orders);
    updateLogisticsMap(orders, freshDrivers);
  } catch (err) { console.error(err); }
}
function renderLogisticsGrids(orders) {
  const isDriver = state.user && state.user.role === 'driver';
  const myOrders = isDriver
    ? orders.filter(o => Number(o.driver_id) === Number(state.user.id))
    : orders.filter(o => o.driver_id || (o.driver_name && o.driver_name.trim() !== ''));
  const freeOrders = orders.filter(o => !o.driver_id && (!o.driver_name || o.driver_name.trim() === '') && o.status !== 'shipped');

  const renderCard = (o, mode) => {
    const mName = (state.models.find(m => m.id === o.model_id) || {}).name || '—';
    const vName = (state.variants.find(v => v.id === o.variant_id) || {}).variant_name || '—';
    const fullAddr = [
      o.city, o.street,
      o.house ? 'д. ' + o.house : '',
      o.building ? 'корп. ' + o.building : '',
      o.entrance ? 'подъезд ' + o.entrance : '',
      o.floor ? 'этаж ' + o.floor : '',
      o.apartment ? 'кв. ' + o.apartment : ''
    ].filter(Boolean).join(', ') || 'Адрес не указан';

    const total = (Number(o.unit_price || 0) * Number(o.qty || 1)) + Number(o.delivery_cost || 0);
    const paid = Number(o.pay_cash || 0) + Number(o.pay_card || 0) + Number(o.pay_bank || 0);
    const toCollect = Math.max(0, total - paid);

    const stockBadge = o.status === 'shipped'
      ? '<span style="background:#dcfce7;color:#15803d;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;">✅ Доставлен</span>'
      : (o.status === 'reserved'
        ? '<span style="background:#dbeafe;color:#1d4ed8;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;">📦 Готово на складе</span>'
        : '<span style="background:#fee2e2;color:#b91c1c;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;">⏳ Ещё в цеху</span>');

    const isChecked = selectedRouteOrderIds.has(Number(o.id)) ? 'checked' : '';
    const routeCheckHtml = o.status !== 'shipped'
      ? '<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:#1e40af;cursor:pointer;background:#eff6ff;padding:3px 8px;border-radius:6px;border:1px solid #bfdbfe;">' +
        '<input type="checkbox" ' + isChecked + ' onchange="toggleOrderRouteCheck(' + o.id + ',this.checked)"> В маршрут</label>'
      : '';

    const navBase = 'https://' + 'yandex.ru/' + 'maps/?text=';
    const navQuery = encodeURIComponent([o.city || 'Москва', o.street, o.house].filter(Boolean).join(', '));
    let actionHtml = '<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap;">' +
      '<button class="btn btn-light" style="padding:6px 10px;font-size:12px;" onclick="focusOrderOnMap(' + o.id + ')">📍 На карте</button>' +
      '<a href="' + navBase + navQuery + '" target="_blank" class="btn btn-light" style="padding:6px 10px;font-size:12px;text-decoration:none;">🧭 Навигатор</a>';

    if (mode === 'free') actionHtml += '<button class="btn btn-primary" style="flex:1;" onclick="claimDelivery(' + o.id + ')">🙋 Забронировать за собой</button>';
    else if (o.status !== 'shipped') actionHtml += '<button class="btn btn-green" style="flex:1;padding:7px;" onclick="completeDelivery(' + o.id + ',' + toCollect + ')">✅ Доставлено</button>';
    actionHtml += '</div>';

    const drvLine = !isDriver && o.driver_name ? '<div style="font-size:12px;color:#1e40af;margin-bottom:6px;">🚚 Водитель: <b>' + o.driver_name + '</b></div>' : '';

    return '<div class="card" style="padding:14px;border-left:4px solid ' + (mode === 'free' ? '#f59e0b' : (o.status === 'shipped' ? '#16a34a' : '#2563eb')) + ';">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;">' +
        '<b>Заказ № ' + o.order_number + (o.delivery_time ? ' • 🕒 ' + o.delivery_time : '') + '</b>' +
        '<div style="display:flex;gap:6px;align-items:center;">' + routeCheckHtml + stockBadge + '</div>' +
      '</div>' + drvLine +
      '<div style="font-size:14px;font-weight:700;margin-bottom:4px;">📍 ' + fullAddr + '</div>' +
      '<div style="font-size:13px;margin-bottom:4px;">👤 ' + o.customer_name + (o.customer_phone ? ' • <a href="tel:' + o.customer_phone + '" style="color:#2563eb;font-weight:700;">📞 ' + o.customer_phone + '</a>' : '') + '</div>' +
      '<div style="font-size:12px;color:#334155;background:#f8fafc;padding:6px 8px;border-radius:6px;margin-bottom:6px;">🪑 <b>' + mName + '</b> (' + vName + ') • ' + (o.configuration || 'Стандарт') + ' — <b>' + o.qty + ' шт.</b></div>' +
      (o.comment ? '<div style="font-size:12px;color:#b45309;margin-bottom:6px;">💬 ' + o.comment + '</div>' : '') +
      '<div style="font-size:13px;border-top:1px solid #e2e8f0;padding-top:6px;display:flex;justify-content:space-between;">' +
        '<span>Сумма: <b>' + total + ' ₽</b></span><span>К получению: <b style="color:' + (toCollect > 0 ? '#dc2626' : '#15803d') + ';">' + toCollect + ' ₽</b></span>' +
      '</div>' + actionHtml + '</div>';
  };

  el('myDeliveriesGrid').innerHTML = myOrders.map(o => renderCard(o, 'my')).join('') || '<div class="card" style="padding:16px;color:#64748b;">На выбранную дату забронированных заказов нет.</div>';
  el('freeDeliveriesGrid').innerHTML = freeOrders.map(o => renderCard(o, 'free')).join('') || '<div class="card" style="padding:16px;color:#64748b;">Свободных заказов на эту дату нет.</div>';
}

async function claimDelivery(orderId) {
  if (!confirm('⚠️ ВНИМАНИЕ!\n\nПосле нажатия «ОК» этот адрес доставки будет жёстко закреплён за вами.\nСамостоятельно отказаться от доставки данного заказа вы уже не сможете (снять бронь может только руководитель).\n\nЗабронировать этот адрес за собой?')) return;
  try {
    await sbFetch('rpc/claim_delivery_order', { method: 'POST', body: JSON.stringify({ p_order_id: orderId, p_driver_id: state.user.id, p_driver_name: state.user.name }) });
    selectedRouteOrderIds.add(Number(orderId));
    alert('✅ Адрес успешно закреплён за вами!');
    loadLogistics();
  } catch (err) { alert('⚠️ ' + err.message); loadLogistics(); }
}

async function completeDelivery(orderId, defaultCash) {
  const cashStr = prompt('Подтверждение доставки.\nСколько получено НАЛИЧНЫМИ от клиента (₽)?', String(defaultCash));
  if (cashStr === null) return;
  const cardStr = prompt('Сколько получено КАРТОЙ / переводом от клиента (₽)?', '0');
  if (cardStr === null) return;
  const expStr = prompt('Расходы водителя наличными по этому рейсу (бензин, парковка, ₽):', '0');
  if (expStr === null) return;
  try {
    await sbFetch('sales_orders?id=eq.' + orderId, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'shipped', pay_cash: Number(cashStr) || 0, pay_card: Number(cardStr) || 0, cash_expenses: Number(expStr) || 0 })
    });
    selectedRouteOrderIds.delete(Number(orderId));
    alert('✅ Доставка закрыта, оплата сохранена!');
    loadLogistics();
  } catch (err) { alert('⚠️ Ошибка при закрытии доставки: ' + err.message); }
}
let logMap = null;
let logPlacemarks = {};
let activeMultiRoute = null;
let geoCache = {};
let yandexSuggestInited = false;
try { geoCache = JSON.parse(localStorage.getItem('mes_ymaps_cache_v1') || '{}'); } catch (e) {}

function ensureLogisticsMap() {
  return new Promise(resolve => {
    if (logMap) { logMap.container.fitToViewport(); resolve(logMap); return; }
    if (typeof ymaps === 'undefined') { el('logisticsMap').innerHTML = '<div style="padding:20px;color:#b91c1c;font-weight:700;">Яндекс.Карты не загрузились.</div>'; resolve(null); return; }
    ymaps.ready(() => {
      logMap = new ymaps.Map('logisticsMap', { center: [55.7558, 37.6173], zoom: 10, controls: ['zoomControl', 'fullscreenControl', 'geolocationControl'] });
      resolve(logMap);
    });
  });
}

async function geocodeAddressStr(rawAddr) {
  if (!rawAddr) return null;
  if (geoCache[rawAddr]) return geoCache[rawAddr];
  try {
    if (typeof ymaps !== 'undefined') {
      const res = await ymaps.geocode(rawAddr, { results: 1, boundedBy: [[55.1, 36.8], [56.2, 38.5]] });
      const first = res.geoObjects.get(0);
      if (first) {
        const coords = first.geometry.getCoordinates();
        geoCache[rawAddr] = coords;
        try { localStorage.setItem('mes_ymaps_cache_v1', JSON.stringify(geoCache)); } catch (e) {}
        return coords;
      }
    }
  } catch (e) {}
  return null;
}

async function geocodeMoscowOrder(o) {
  const city = (o.city && o.city.trim()) ? o.city.trim() : 'Москва';
  const rawAddr = [city, o.street, o.house ? 'д. ' + o.house : ''].filter(Boolean).join(', ');
  if (!o.street && !o.house) return null;
  return geocodeAddressStr(rawAddr);
}

async function updateLogisticsMap(orders, freshDrivers) {
  const map = await ensureLogisticsMap();
  if (!map) return;
  map.geoObjects.removeAll();
  if (activeMultiRoute) map.geoObjects.add(activeMultiRoute);
  logPlacemarks = {};
  const bounds = [];

  const whAddr = getWarehouseAddr();
  const whCoords = await geocodeAddressStr(whAddr);
  if (whCoords) {
    bounds.push(whCoords);
    map.geoObjects.add(new ymaps.Placemark(whCoords, { iconContent: '🏭 Склад', balloonContentHeader: 'Склад ROSKRESLA', balloonContentBody: '<b>' + whAddr + '</b>' }, { preset: 'islands#blackStretchyIcon' }));
  }

  if (isStaffManager(state.user) && freshDrivers && freshDrivers.length) {
    freshDrivers.forEach(drv => {
      if (drv.last_lat && drv.last_lng) {
        const dCoords = [Number(drv.last_lat), Number(drv.last_lng)];
        bounds.push(dCoords);
        const minsAgo = drv.last_geo_at ? Math.max(0, Math.round((Date.now() - new Date(drv.last_geo_at).getTime()) / 60000)) : null;
        const timeTxt = minsAgo !== null ? (minsAgo === 0 ? 'только что' : (minsAgo + ' мин. назад')) : '—';
        map.geoObjects.add(new ymaps.Placemark(dCoords, { iconContent: '🚚 ' + drv.name, balloonContentHeader: 'Водитель: ' + drv.name, balloonContentBody: '📡 GPS сигнал: <b>' + timeTxt + '</b>' }, { preset: 'islands#violetStretchyIcon' }));
      }
    });
  }

  const isDriver = state.user && state.user.role === 'driver';
  const visibleOrders = orders.filter(o => {
    if (o.status === 'cancelled') return false;
    if (!isDriver) return true;
    return Number(o.driver_id) === Number(state.user.id) || (!o.driver_id && (!o.driver_name || o.driver_name.trim() === '') && o.status !== 'shipped');
  });

  for (const o of visibleOrders) {
    const coords = await geocodeMoscowOrder(o);
    if (!coords) continue;
    bounds.push(coords);
    const isFree = !o.driver_id && (!o.driver_name || o.driver_name.trim() === '') && o.status !== 'shipped';
    const preset = o.status === 'shipped' ? 'islands#darkGreenIcon' : (isFree ? 'islands#orangeIcon' : 'islands#blueIcon');
    const mName = (state.models.find(m => m.id === o.model_id) || {}).name || '—';
    const vName = (state.variants.find(v => v.id === o.variant_id) || {}).variant_name || '—';
    const addrTxt = [o.city || 'Москва', o.street, o.house ? 'д.' + o.house : '', o.apartment ? 'кв.' + o.apartment : ''].filter(Boolean).join(', ');
    const toCollect = Math.max(0, ((Number(o.unit_price || 0) * Number(o.qty || 1)) + Number(o.delivery_cost || 0)) - (Number(o.pay_cash || 0) + Number(o.pay_card || 0) + Number(o.pay_bank || 0)));
    const balloonBtn = isFree
      ? '<br><button onclick="claimDelivery(' + o.id + ')" style="margin-top:6px;background:#2563eb;color:#fff;border:none;border-radius:6px;padding:6px 10px;cursor:pointer;font-weight:bold;">🙋 Забронировать за собой</button>'
      : '<div style="margin-top:4px;color:#1e40af;font-weight:bold;">🚚 Водитель: ' + (o.driver_name || 'Назначен') + '</div>';
    const pm = new ymaps.Placemark(coords, {
      iconContent: o.order_number,
      balloonContentHeader: 'Заказ № ' + o.order_number + (o.delivery_time ? ' (' + o.delivery_time + ')' : ''),
      balloonContentBody: '<div style="font-size:13px;line-height:1.4;"><b>📍 ' + addrTxt + '</b><br>👤 ' + o.customer_name + '<br>🪑 ' + mName + ' (' + vName + ') — ' + o.qty + ' шт.<br>💰 К получению: <b>' + toCollect + ' ₽</b>' + balloonBtn + '</div>'
    }, { preset: preset });
    map.geoObjects.add(pm);
    logPlacemarks[o.id] = pm;
  }

  if (!activeMultiRoute) {
    if (bounds.length === 1) map.setCenter(bounds.at(0), 14);
    else if (bounds.length > 1) map.setBounds(ymaps.util.bounds.fromPoints(bounds), { checkZoomRange: true, zoomMargin: 45 });
    else map.setCenter([55.7558, 37.6173], 10);
  }
}

async function buildLogisticsRoute() {
  const map = await ensureLogisticsMap();
  if (!map) return;
  const myGps = await requestAndSaveCurrentGeo(routeStartMode === 'me');
  let startPoint = routeStartMode === 'me' ? myGps : await geocodeAddressStr(getWarehouseAddr());
  if (!startPoint) { if (routeStartMode !== 'me') alert('Не удалось определить координаты склада'); return; }

  const chosenOrders = lastLogisticsOrders.filter(o => selectedRouteOrderIds.has(Number(o.id)) && o.status !== 'shipped');
  if (!chosenOrders.length) { alert('Отметьте галочкой «☑️ В маршрут» хотя бы один заказ.'); return; }
  const waypoints = [startPoint];
  for (const o of chosenOrders) { const c = await geocodeMoscowOrder(o); if (c) waypoints.push(c); }
  if (waypoints.length < 2) { alert('Не удалось определить координаты адресов доставки.'); return; }

  lastRouteWaypoints = waypoints;
  if (activeMultiRoute) { map.geoObjects.remove(activeMultiRoute); activeMultiRoute = null; }
  activeMultiRoute = new ymaps.multiRouter.MultiRoute({ referencePoints: waypoints, params: { routingMode: 'auto', avoidTrafficJams: true } }, { boundsAutoApply: true, routeActiveStrokeWidth: 5, routeActiveStrokeColor: '#2563eb' });
  activeMultiRoute.model.events.add('requestsuccess', () => {
    const ar = activeMultiRoute.getActiveRoute();
    if (ar && el('routeStatsBadge')) el('routeStatsBadge').innerText = '🛣️ ' + ar.properties.get('distance').text + ' • ⏱️ ' + ar.properties.get('durationInTraffic').text + ' (с пробками)';
  });
  map.geoObjects.add(activeMultiRoute);
  if (el('btnOpenFullNav')) el('btnOpenFullNav').classList.remove('hidden');
  el('logisticsMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function openFullYandexNavigator() {
  if (!lastRouteWaypoints || lastRouteWaypoints.length < 2) return;
  const rtext = lastRouteWaypoints.map(pt => pt.at(0) + ',' + pt.at(1)).join('~');
  window.open('https://' + 'yandex.ru/' + 'maps/?rtext=' + encodeURIComponent(rtext) + '&rtt=auto', '_blank');
}

function focusOrderOnMap(orderId) {
  const pm = logPlacemarks[orderId];
  if (!pm || !logMap) { alert('Адрес не найден на карте.'); return; }
  el('logisticsMap').scrollIntoView({ behavior: 'smooth', block: 'center' });
  logMap.setCenter(pm.geometry.getCoordinates(), 15, { duration: 300 }).then(() => { pm.balloon.open(); });
}

async function fillDeliveryFieldsFromAddress(fullStr) {
  const cleanStr = String(fullStr || '').trim();
  if (!cleanStr || typeof ymaps === 'undefined') return;
  try {
    const res = await ymaps.geocode(cleanStr, { results: 1, boundedBy: [[55.1, 36.8], [56.2, 38.5]] });
    const obj = res.geoObjects.get(0);
    if (!obj) return;
    const coords = obj.geometry.getCoordinates();
    const meta = obj.properties.get('metaDataProperty.GeocoderMetaData.Address');
    const comps = (meta && Array.isArray(meta.Components)) ? meta.Components : [];
    let city = '', street = '', houseFull = '';
    comps.forEach(c => {
      if (c.kind === 'locality') city = c.name;
      if (!city && c.kind === 'province' && /москва|санкт-петербург/i.test(c.name)) city = c.name;
      if (c.kind === 'street' || c.kind === 'district') { if (!street || c.kind === 'street') street = c.name; }
      if (c.kind === 'house') houseFull = c.name;
    });
    if (!city) { const loc = obj.getLocalities(); city = (loc && loc.length) ? loc.at(0) : 'Москва'; }
    if (!street) { const str = obj.getThoroughfares(); street = (str && str.length) ? str.at(0) : ''; }
    if (!houseFull) houseFull = obj.getPremiseNumber() || '';
    let houseNum = houseFull, bldgNum = '';
    const bldgMatch = houseFull.match(/^([^,кКсС]+?)(?:[\s,]*(?:корп\.?|к\.?|стр\.?|с\.?)\s*(.+))$/i);
    if (bldgMatch) { houseNum = bldgMatch.at(1).trim(); bldgNum = bldgMatch.at(2).trim(); }
    el('oCity').value = city || 'Москва';
    el('oStreet').value = street;
    el('oHouse').value = houseNum;
    if (bldgNum && !el('oBldg').value) el('oBldg').value = bldgNum;
    const cacheKey = [el('oCity').value, el('oStreet').value, el('oHouse').value ? 'д. ' + el('oHouse').value : ''].filter(Boolean).join(', ');
    geoCache[cacheKey] = coords;
    try { localStorage.setItem('mes_ymaps_cache_v1', JSON.stringify(geoCache)); } catch (err) {}
  } catch (err) {}
}

function onAddrSuggestCommit() {
  const val = el('oAddrSuggest') ? el('oAddrSuggest').value.trim() : '';
  if (val.length >= 4) ymaps.ready(() => fillDeliveryFieldsFromAddress(val));
}

let addrSuggestTimer = null;
let lastSuggestQuery = '';

function selectSuggestedAddr(fullStr) {
  lastSuggestQuery = fullStr;
  if (el('oAddrSuggest')) el('oAddrSuggest').value = fullStr;
  if (el('oAddrDrop')) {
    el('oAddrDrop').innerHTML = '';
    el('oAddrDrop').classList.add('hidden');
  }
  fillDeliveryFieldsFromAddress(fullStr);
}

function onAddrSuggestInput() {
  const drop = el('oAddrDrop');
  const inp = el('oAddrSuggest');
  if (!inp || !drop || typeof ymaps === 'undefined') return;
  const val = inp.value.trim();
  if (val.length < 3) {
    lastSuggestQuery = '';
    drop.classList.add('hidden');
    drop.innerHTML = '';
    return;
  }
  if (val === lastSuggestQuery) return;

  clearTimeout(addrSuggestTimer);
  addrSuggestTimer = setTimeout(() => {
    const qNow = inp.value.trim();
    if (qNow.length < 3) return;
    ymaps.ready(() => {
      ymaps.suggest(qNow, { boundedBy: [[55.1, 36.8], [56.2, 38.5]], results: 7 }).then(items => {
        if (!items || !items.length) {
          drop.classList.add('hidden');
          return;
        }
        drop.innerHTML = items.map(it => {
          const safeVal = String(it.value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
          return '<div onmousedown="selectSuggestedAddr(\'' + safeVal + '\')" style="padding:9px 12px;border-bottom:1px solid #f1f5f9;cursor:pointer;font-size:13px;line-height:1.35;background:#fff;" onmouseover="this.style.background=\'#eff6ff\'" onmouseout="this.style.background=\'#fff\'">📍 ' + it.displayName + '</div>';
        }).join('');
        drop.classList.remove('hidden');
      }).catch(() => {
        drop.classList.add('hidden');
      });
    });
  }, 180);
}

document.addEventListener('click', e => {
  const wrap = el('oAddrSuggestWrap');
  const drop = el('oAddrDrop');
  if (wrap && drop && !wrap.contains(e.target)) {
    drop.classList.add('hidden');
  }
});
 function printOrderReceipt() {
  const mName = (state.models.find(m => m.id === Number(el('oModel').value)) || {}).name || '—';
  const vName = (state.variants.find(v => v.id === Number(el('oVariant').value)) || {}).variant_name || '—';
  const addr = [el('oCity').value, el('oStreet').value, el('oHouse').value ? 'д.' + el('oHouse').value : '', el('oBldg').value ? 'корп.' + el('oBldg').value : '', el('oApt').value ? 'кв.' + el('oApt').value : ''].filter(Boolean).join(', ');
  const w = window.open('', '_blank', 'width=720,height=600');
  w.document.write(
    '<html><head><title>Квитанция ' + el('oNum').value + '</title><style>body{font-family:sans-serif;padding:24px;}table{width:100%;border-collapse:collapse;margin:14px 0;}th,td{border:1px solid #333;padding:8px;text-align:left;}</style></head><body>' +
    '<h2>ROSKRESLA — Товарный чек / Квитанция к заказу № ' + el('oNum').value + '</h2>' +
    '<p><b>Дата заказа:</b> ' + el('oOrderDate').value + ' | <b>Дата доставки:</b> ' + el('oDelivDate').value + ' (' + el('oDelivTime').value + ')</p>' +
    '<p><b>Покупатель:</b> ' + el('oCustName').value + ' • Тел.: ' + el('oCustPhone').value + '</p>' +
    '<p><b>Адрес доставки:</b> ' + addr + '</p>' +
    '<table><tr><th>Наименование</th><th>Обивка / цвет</th><th>Комплектация</th><th>Кол-во</th><th>Цена</th><th>Доставка</th><th>Итого</th></tr>' +
    '<tr><td>' + mName + '</td><td>' + vName + '</td><td>' + el('oConfig').value + '</td><td>' + el('oQty').value + '</td><td>' + el('oUnitPrice').value + ' ₽</td><td>' + el('oDelivCost').value + ' ₽</td><td><b>' + el('oTotalSum').innerText + ' ₽</b></td></tr></table>' +
    '<p><b>Оплачено:</b> ' + el('oTotalPaid').innerText + ' ₽ | <b>К оплате при получении:</b> ' + el('oDebtSum').innerText + ' ₽</p>' +
    '<p><b>Комментарий:</b> ' + (el('oComment').value || '—') + '</p><br><p>Подпись покупателя: ___________________ &nbsp;&nbsp;&nbsp; Подпись курьера: ___________________</p>' +
    '<script>window.print();<\/script></body></html>'
  );
  w.document.close();
}
 
window.addEventListener('DOMContentLoaded', bootstrap);
