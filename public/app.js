// Estado global del frontend (soporte simultáneo para Ciclo Banesco y Ciclo Banco de Venezuela)
const state = {
  authToken: null,
  userRole: null,
  userName: '',
  clientId: null,
  merchantId: null,
  hasCredentials: false,
  pingMs: 0,
  fundingBalance: null,
  defaultServiceFeePercent: 0.425,
  selectedBank: 'Banesco', // 'Banesco' | 'Banco de Venezuela'
  merchants: [],
  merchantsSpreadSummary: null,
  viewingMerchantSpreadId: null,
  shareableOperators: [],
  sharingClientId: null,
  clients: [],
  activeCycles: {
    'Banesco': null,
    'Banco de Venezuela': null
  },
  cyclesData: {
    'Banesco': null,
    'Banco de Venezuela': null
  },
  clientActiveCyclesList: [], // Para rol CLIENT: lista de ciclos activos independientes en todos los comerciantes
  selectedClientCycleKey: null, // Clave `${operatorId}::${bank}` seleccionada por el cliente
  cycleHistory: [],
  viewingHistoryCycle: null, // Si no hay ciclo activo en la pestaña actual y el usuario inspecciona uno del historial
  isSyncing: false,
  timerInterval: null,
  autoRefreshInterval: null
};

const ALLOWED_FEE_PERCENTS = [0.425, 0.325, 0.2];

function normalizeFeePercent(val, fallback = 0.425) {
  const num = Number(val);
  if (Number.isFinite(num)) {
    const found = ALLOWED_FEE_PERCENTS.find((f) => Math.abs(f - num) < 1e-6);
    if (found !== undefined) return found;
  }
  const fb = Number(fallback);
  const foundFb = ALLOWED_FEE_PERCENTS.find((f) => Math.abs(f - fb) < 1e-6);
  return foundFb !== undefined ? foundFb : 0.425;
}

function getActiveClientEntry() {
  if (state.userRole !== 'CLIENT') return null;
  const list = state.clientActiveCyclesList || [];
  if (list.length === 0) return null;
  if (state.selectedClientCycleKey) {
    const exact = list.find((e) => e.key === state.selectedClientCycleKey);
    if (exact) return exact;
  }
  return list[0];
}

function getCurrentActiveCycle() {
  if (state.userRole === 'CLIENT') {
    const entry = getActiveClientEntry();
    return entry ? entry.cycle : null;
  }
  return state.activeCycles[state.selectedBank] || null;
}

function getCurrentActiveData() {
  if (state.userRole === 'CLIENT') {
    const entry = getActiveClientEntry();
    return (entry && entry.data) ? entry.data : {};
  }
  return state.cyclesData[state.selectedBank] || {};
}

function hasAnyActiveCycle() {
  if (state.userRole === 'CLIENT') {
    return (state.clientActiveCyclesList || []).length > 0;
  }
  return Boolean(state.activeCycles['Banesco'] || state.activeCycles['Banco de Venezuela']);
}

// Formateadores numéricos (2 decimales para VES, USDT y Comisiones)
const fmtVes = new Intl.NumberFormat('es-VE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const fmtUsdt = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const fmtCommUsdt = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function formatVes(val) {
  return `Bs. ${fmtVes.format(Number(val || 0))}`;
}

function formatUsdt(val) {
  return `${fmtUsdt.format(Number(val || 0))} USDT`;
}

function formatDateTime(ms) {
  if (!ms) return '--';
  const d = new Date(Number(ms));
  return d.toLocaleString('es-VE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function formatElapsed(startMs) {
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(startMs)) / 1000));
  const hrs = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

function parseFlexibleVesAmount(rawStr) {
  if (!rawStr) return 0;
  let cleaned = String(rawStr).replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');

  if (hasDot && hasComma) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, '');
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function parseSpreadVesInput(rawStr) {
  const trimmed = String(rawStr === undefined || rawStr === null ? '' : rawStr).trim();
  if (trimmed === '') return 0;
  const cleaned = trimmed.replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned.includes('-')) return null;
  let normalized = cleaned;
  if (cleaned.includes('.') && cleaned.includes(',')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 10000) / 10000;
}

function initTimeSelectPickers() {
  const hourOpts = Array.from({ length: 12 }, (_, i) => {
    const val = String(i + 1).padStart(2, '0');
    return `<option value="${val}">${val} h</option>`;
  }).join('');

  const minOpts = Array.from({ length: 60 }, (_, i) => {
    const val = String(i).padStart(2, '0');
    return `<option value="${val}">${val} m</option>`;
  }).join('');

  const secOpts = Array.from({ length: 60 }, (_, i) => {
    const val = String(i).padStart(2, '0');
    return `<option value="${val}">${val} s</option>`;
  }).join('');

  const startHourEl = document.getElementById('cycleStartHourSelect');
  const startMinEl = document.getElementById('cycleStartMinSelect');
  const startSecEl = document.getElementById('cycleStartSecSelect');
  const startAmPmEl = document.getElementById('cycleStartAmPmSelect');

  if (startHourEl) {
    startHourEl.innerHTML = `<option value="">⚡ Ahora</option>${hourOpts}`;
  }
  if (startMinEl) startMinEl.innerHTML = minOpts;
  if (startSecEl) startSecEl.innerHTML = secOpts;

  if (startHourEl) {
    startHourEl.addEventListener('change', () => {
      const hasHour = Boolean(startHourEl.value);
      if (startMinEl) startMinEl.disabled = !hasHour;
      if (startSecEl) startSecEl.disabled = !hasHour;
      if (startAmPmEl) startAmPmEl.disabled = !hasHour;
      if (hasHour && startAmPmEl) {
        const now = new Date();
        startAmPmEl.value = now.getHours() >= 12 ? 'PM' : 'AM';
      }
    });
  }

  const editHourEl = document.getElementById('editCycleHourSelect');
  const editMinEl = document.getElementById('editCycleMinSelect');
  const editSecEl = document.getElementById('editCycleSecSelect');

  if (editHourEl) editHourEl.innerHTML = hourOpts;
  if (editMinEl) editMinEl.innerHTML = minOpts;
  if (editSecEl) editSecEl.innerHTML = secOpts;
}

function setTimeSelectValuesFromMs(prefix, ms, allowEmpty = false) {
  const hourEl = document.getElementById(`${prefix}HourSelect`);
  const minEl = document.getElementById(`${prefix}MinSelect`);
  const secEl = document.getElementById(`${prefix}SecSelect`);
  const ampmEl = document.getElementById(`${prefix}AmPmSelect`);
  if (!hourEl || !minEl || !secEl || !ampmEl) return;

  if (!ms && allowEmpty) {
    hourEl.value = '';
    minEl.value = '00';
    secEl.value = '00';
    minEl.disabled = true;
    secEl.disabled = true;
    ampmEl.disabled = true;
    return;
  }

  const d = new Date(Number(ms || Date.now()));
  const h24 = d.getHours();
  const h12 = h24 % 12 || 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');

  minEl.disabled = false;
  secEl.disabled = false;
  ampmEl.disabled = false;

  hourEl.value = String(h12).padStart(2, '0');
  minEl.value = mm;
  secEl.value = ss;
  ampmEl.value = ampm;
}

function getTimeSelectMs(prefix, baseDateMs = null) {
  const hourEl = document.getElementById(`${prefix}HourSelect`);
  const minEl = document.getElementById(`${prefix}MinSelect`);
  const secEl = document.getElementById(`${prefix}SecSelect`);
  const ampmEl = document.getElementById(`${prefix}AmPmSelect`);
  if (!hourEl || !hourEl.value) return 0;

  let h12 = Number(hourEl.value);
  const mm = Number(minEl ? minEl.value : 0);
  const ss = Number(secEl ? secEl.value : 0);
  const ampm = String(ampmEl ? ampmEl.value : 'AM').toUpperCase();

  if (!Number.isFinite(h12)) return 0;
  let h24 = h12 % 12;
  if (ampm === 'PM') h24 += 12;

  const ref = baseDateMs ? new Date(Number(baseDateMs)) : new Date();
  const target = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), h24, mm, ss, 0);
  return target.getTime();
}

function showAlert(message, type = 'info', autoHideMs = 6000) {
  const box = document.getElementById('alertBox');
  box.className = `alert alert-${type}`;
  box.innerHTML = `
    <span>${message}</span>
    <button class="btn-icon" onclick="document.getElementById('alertBox').classList.add('hidden')">✕</button>
  `;
  box.classList.remove('hidden');

  if (autoHideMs > 0) {
    setTimeout(() => {
      box.classList.add('hidden');
    }, autoHideMs);
  }
}

async function apiFetch(url, options = {}) {
  const token = state.authToken || '';
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'x-auth-token': token } : {}),
    ...(options.headers || {})
  };

  const res = await fetch(url, {
    ...options,
    headers
  });
  const data = await res.json();

  if (res.status === 401 && data.unauthorized) {
    state.authToken = null;
    state.userRole = null;
    showLoginScreen();
    throw new Error('Sesión no iniciada');
  }

  if (!res.ok || data.ok === false) {
    throw new Error(data.error || data.message || `Error HTTP ${res.status}`);
  }
  return data;
}

// Bloquear zoom con los dedos (pinch-to-zoom) y doble toque en teléfonos (iOS Safari y Android)
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gestureend', (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => {
  if (e.touches && e.touches.length > 1) {
    e.preventDefault();
  }
}, { passive: false });

function showLoginScreen() {
  document.getElementById('loginOverlay').classList.remove('hidden');
  document.getElementById('appWrapper').classList.add('hidden');
  if (state.timerInterval) clearInterval(state.timerInterval);
  if (state.autoRefreshInterval) clearInterval(state.autoRefreshInterval);
  setTimeout(() => {
    const inp = document.getElementById('loginPasswordInput');
    if (inp) inp.focus();
  }, 50);
}

function isOperatorRole() {
  return state.userRole === 'ADMIN' || state.userRole === 'MERCHANT';
}

function unlockAppScreen() {
  document.getElementById('loginOverlay').classList.add('hidden');
  document.getElementById('appWrapper').classList.remove('hidden');

  const isSuperAdmin = state.userRole === 'ADMIN';
  const isOperator = isOperatorRole();
  const roleEl = document.getElementById('roleBadgeText');
  if (roleEl) {
    if (isSuperAdmin) {
      roleEl.textContent = '👑 ROL: ADMIN SUPREMO';
    } else if (state.userRole === 'MERCHANT') {
      roleEl.textContent = `🛡️ COMERCIANTE: ${state.userName || 'Comerciante'}`;
    } else {
      roleEl.textContent = `👤 CLIENTE: ${state.userName || 'Cliente'}`;
    }
  }

  document.querySelectorAll('.super-admin-only').forEach((el) => {
    el.classList.toggle('hidden', !isSuperAdmin);
  });

  document.querySelectorAll('.admin-only').forEach((el) => {
    el.classList.toggle('hidden', !isOperator);
  });

  if (!isSuperAdmin) {
    const mSec = document.getElementById('merchantsSection');
    if (mSec) mSec.classList.add('hidden');
    const mSpBadge = document.getElementById('merchantsSpreadBadge');
    if (mSpBadge) mSpBadge.classList.add('hidden');
    const mSpDetail = document.getElementById('merchantSpreadDetailBox');
    if (mSpDetail) mSpDetail.classList.add('hidden');
  }
  if (!isOperator) {
    document.getElementById('clientsSection').classList.add('hidden');
    document.getElementById('apiConfigSection').classList.add('hidden');
    const kpiSpDiv = document.getElementById('kpiSpreadDivider');
    const kpiSpRow = document.getElementById('kpiSpreadRow');
    const acSpWrap = document.getElementById('activeCycleSpreadWrap');
    if (kpiSpDiv) kpiSpDiv.classList.add('hidden');
    if (kpiSpRow) kpiSpRow.classList.add('hidden');
    if (acSpWrap) acSpWrap.classList.add('hidden');
  }
}

// Inicialización: pedir clave obligatoriamente siempre al abrir la página
document.addEventListener('DOMContentLoaded', () => {
  localStorage.removeItem('p2p_auth_token');
  sessionStorage.removeItem('p2p_auth_token');
  initTimeSelectPickers();
  setupEventListeners();
  showLoginScreen();
});

function setupEventListeners() {
  // Login Form (Obligatorio - Rol ADMIN con clave 09009001009 o Clave de Cliente)
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const passInput = document.getElementById('loginPasswordInput');
    const errBox = document.getElementById('loginErrorMsg');
    const btn = document.getElementById('btnLoginSubmit');
    const password = passInput.value.trim();

    errBox.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = '⏳ Verificando clave...';

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        errBox.textContent = data.error || 'Clave de acceso incorrecta.';
        errBox.classList.remove('hidden');
        passInput.select();
        return;
      }

      state.authToken = data.token;
      state.userRole = data.role || 'ADMIN';
      state.userName = data.userName || 'ADMIN';
      state.clientId = data.clientId || null;
      state.merchantId = data.merchantId || null;
      passInput.value = '';
      unlockAppScreen();
      await loadInitialState();
    } catch (err) {
      errBox.textContent = 'Error de conexión con el servidor.';
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔓 Acceder a Monitor USDT';
    }
  });

  // Alternar entre Iniciar Sesión y Registro Autónomo de Comerciante
  const btnShowRegister = document.getElementById('btnShowMerchantRegister');
  const btnBackLogin = document.getElementById('btnBackToLogin');
  const loginViewBox = document.getElementById('loginViewBox');
  const registerMerchantBox = document.getElementById('registerMerchantBox');

  if (btnShowRegister && loginViewBox && registerMerchantBox) {
    btnShowRegister.addEventListener('click', () => {
      loginViewBox.classList.add('hidden');
      registerMerchantBox.classList.remove('hidden');
      const errBox = document.getElementById('registerErrorMsg');
      if (errBox) errBox.classList.add('hidden');
      const firstInput = document.getElementById('regFullNameInput');
      if (firstInput) firstInput.focus();
    });
  }

  if (btnBackLogin && loginViewBox && registerMerchantBox) {
    btnBackLogin.addEventListener('click', () => {
      registerMerchantBox.classList.add('hidden');
      loginViewBox.classList.remove('hidden');
      const errBox = document.getElementById('loginErrorMsg');
      if (errBox) errBox.classList.add('hidden');
      const passInput = document.getElementById('loginPasswordInput');
      if (passInput) passInput.focus();
    });
  }

  // Formulario de Registro Autónomo Exclusivo para Comerciantes
  const registerMerchantForm = document.getElementById('registerMerchantForm');
  if (registerMerchantForm) {
    registerMerchantForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fullName = document.getElementById('regFullNameInput').value.trim();
      const name = document.getElementById('regMerchantNameInput').value.trim();
      const email = document.getElementById('regEmailInput').value.trim();
      const password = document.getElementById('regPasswordInput').value.trim();
      const errBox = document.getElementById('registerErrorMsg');
      const btn = document.getElementById('btnRegisterMerchantSubmit');

      errBox.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = '⏳ Creando cuenta de Comerciante...';

      try {
        const res = await fetch('/api/auth/register-merchant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName, name, email, password })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          errBox.textContent = data.error || 'No se pudo completar el registro.';
          errBox.classList.remove('hidden');
          return;
        }

        // Limpiar formulario y volver a dejar vista de login lista para la próxima vez
        registerMerchantForm.reset();
        registerMerchantBox.classList.add('hidden');
        loginViewBox.classList.remove('hidden');

        // Iniciar sesión automáticamente en su nuevo panel de Comerciante
        state.authToken = data.token;
        state.userRole = data.role || 'MERCHANT';
        state.userName = data.userName || name;
        state.clientId = null;
        state.merchantId = data.merchantId || null;
        unlockAppScreen();
        await loadInitialState();
        showAlert(`🎉 ${data.message || 'Cuenta de Comerciante creada con éxito.'}`, 'success', 9000);
      } catch (err) {
        errBox.textContent = 'Error de conexión con el servidor.';
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '🛡️ Crear Cuenta de Comerciante';
      }
    });
  }

  // Botón Bloquear / Cerrar Sesión
  document.getElementById('btnLogout').addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } catch (e) {}
    state.authToken = null;
    state.userRole = null;
    state.userName = '';
    state.clientId = null;
    state.merchantId = null;
    state.clients = [];
    state.shareableOperators = [];
    state.sharingClientId = null;
    state.activeCycles = { 'Banesco': null, 'Banco de Venezuela': null };
    state.cyclesData = { 'Banesco': null, 'Banco de Venezuela': null };
    state.clientActiveCyclesList = [];
    state.selectedClientCycleKey = null;
    state.cycleHistory = [];
    state.viewingHistoryCycle = null;
    state.merchants = [];
    state.merchantsSpreadSummary = null;
    state.viewingMerchantSpreadId = null;
    const msdb = document.getElementById('merchantSpreadDetailBox');
    if (msdb) msdb.classList.add('hidden');
    const cmw = document.getElementById('clientMultiCyclesWrap');
    if (cmw) cmw.classList.add('hidden');
    const scb = document.getElementById('shareClientBox');
    if (scb) scb.classList.add('hidden');
    const mcp = document.getElementById('mergeCyclesPanel');
    if (mcp) mcp.classList.add('hidden');
    showLoginScreen();
  });

  // Mostrar/ocultar panel de Gestión de Comerciantes (Exclusivo ADMIN SUPREMO)
  const merchantsSection = document.getElementById('merchantsSection');
  const btnToggleMerchants = document.getElementById('btnToggleMerchantsPanel');
  const merchantsSpreadBadge = document.getElementById('merchantsSpreadBadge');
  const btnCloseMerchantSpreadDetail = document.getElementById('btnCloseMerchantSpreadDetail');
  if (btnToggleMerchants && merchantsSection) {
    btnToggleMerchants.addEventListener('click', () => {
      merchantsSection.classList.toggle('hidden');
      if (!merchantsSection.classList.contains('hidden')) {
        renderMerchantsSection();
        document.getElementById('inputMerchantName').focus();
      }
    });
    document.getElementById('btnCloseMerchantsPanel').addEventListener('click', () => {
      merchantsSection.classList.add('hidden');
    });
  }
  if (merchantsSpreadBadge && merchantsSection) {
    merchantsSpreadBadge.addEventListener('click', () => {
      merchantsSection.classList.remove('hidden');
      renderMerchantsSection();
      merchantsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  if (btnCloseMerchantSpreadDetail) {
    btnCloseMerchantSpreadDetail.addEventListener('click', () => {
      state.viewingMerchantSpreadId = null;
      const box = document.getElementById('merchantSpreadDetailBox');
      if (box) box.classList.add('hidden');
    });
  }

  // Crear nuevo usuario Comerciante (Exclusivo ADMIN SUPREMO)
  const createMerchantForm = document.getElementById('createMerchantForm');
  if (createMerchantForm) {
    createMerchantForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('inputMerchantName');
      const passInput = document.getElementById('inputMerchantPassword');
      const name = nameInput.value.trim();
      const password = passInput.value.trim();

      if (!name || !password) return;

      try {
        const res = await apiFetch('/api/merchants', {
          method: 'POST',
          body: JSON.stringify({ name, password })
        });
        state.merchants = res.merchants || [];
        if (res.merchantsSpreadSummary !== undefined) state.merchantsSpreadSummary = res.merchantsSpreadSummary;
        nameInput.value = '';
        passInput.value = '';
        renderMerchantsSection();
        updateApiBadge();
        showAlert(`✅ ${res.message}`, 'success');
      } catch (err) {
        showAlert(`❌ ${err.message}`, 'error');
      }
    });
  }

  // Mostrar/ocultar panel de Gestión de Clientes (ADMIN y COMERCIANTES)
  const clientsSection = document.getElementById('clientsSection');
  document.getElementById('btnToggleClientsPanel').addEventListener('click', () => {
    clientsSection.classList.toggle('hidden');
    if (!clientsSection.classList.contains('hidden')) {
      document.getElementById('inputClientName').focus();
    }
  });
  document.getElementById('btnCloseClientsPanel').addEventListener('click', () => {
    clientsSection.classList.add('hidden');
  });
  document.getElementById('btnQuickOpenClients').addEventListener('click', () => {
    clientsSection.classList.remove('hidden');
    document.getElementById('inputClientName').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Crear nuevo usuario Cliente (ADMIN y COMERCIANTES)
  document.getElementById('createClientForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('inputClientName');
    const passInput = document.getElementById('inputClientPassword');
    const name = nameInput.value.trim();
    const password = passInput.value.trim();

    if (!name || !password) return;

    try {
      const res = await apiFetch('/api/clients', {
        method: 'POST',
        body: JSON.stringify({ name, password })
      });
      state.clients = res.clients || [];
      if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
      nameInput.value = '';
      passInput.value = '';
      const newestOwn = state.clients.filter((c) => !c.isShared).slice(-1)[0];
      renderClientsSection(newestOwn ? newestOwn.id : null);
      showAlert(`✅ ${res.message}`, 'success');
    } catch (err) {
      showAlert(`❌ ${err.message}`, 'error', 9000);
    }
  });

  // Vincular cliente ya existente de otro comerciante mediante su clave de acceso
  const linkSharedClientForm = document.getElementById('linkSharedClientForm');
  if (linkSharedClientForm) {
    linkSharedClientForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const passInput = document.getElementById('inputLinkClientPassword');
      const password = passInput ? passInput.value.trim() : '';
      if (!password) return;

      try {
        const res = await apiFetch('/api/clients/link', {
          method: 'POST',
          body: JSON.stringify({ password })
        });
        state.clients = res.clients || [];
        if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
        passInput.value = '';
        renderClientsSection();
        showAlert(`🤝 ${res.message}`, 'success', 8000);
      } catch (err) {
        showAlert(`❌ ${err.message}`, 'error', 8000);
      }
    });
  }

  const btnCloseShareClientBox = document.getElementById('btnCloseShareClientBox');
  if (btnCloseShareClientBox) {
    btnCloseShareClientBox.addEventListener('click', () => {
      state.sharingClientId = null;
      const box = document.getElementById('shareClientBox');
      if (box) box.classList.add('hidden');
    });
  }

  // Mostrar/ocultar panel de configuración de API
  const apiSection = document.getElementById('apiConfigSection');
  document.getElementById('btnToggleApiPanel').addEventListener('click', () => {
    apiSection.classList.toggle('hidden');
  });
  document.getElementById('btnCloseApiPanel').addEventListener('click', () => {
    apiSection.classList.add('hidden');
  });

  // Botones de mostrar/ocultar contraseña
  document.querySelectorAll('.btn-eye').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
      }
    });
  });

  // Guardar API Config
  document.getElementById('apiConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const apiKey = document.getElementById('inputApiKey').value.trim();
    const secretKey = document.getElementById('inputSecretKey').value.trim();

    try {
      const res = await apiFetch('/api/config', {
        method: 'POST',
        body: JSON.stringify({ apiKey, secretKey })
      });
      state.hasCredentials = res.config.hasCredentials;
      if (res.fundingBalance !== undefined) {
        state.fundingBalance = res.fundingBalance;
      }
      document.getElementById('inputApiKey').value = res.config.apiKey || '';
      document.getElementById('inputSecretKey').value = res.config.secretKey || '';
      updateApiBadge();
      showAlert('✅ Credenciales de API de Binance guardadas correctamente.', 'success');
      document.getElementById('apiConfigSection').classList.add('hidden');
      await syncActiveCycles();
    } catch (err) {
      showAlert(`❌ Error guardando API: ${err.message}`, 'error');
    }
  });

  // Probar conexión con Binance
  document.getElementById('btnTestConnection').addEventListener('click', async () => {
    const btn = document.getElementById('btnTestConnection');
    const apiKey = document.getElementById('inputApiKey').value.trim();
    const secretKey = document.getElementById('inputSecretKey').value.trim();

    btn.disabled = true;
    btn.textContent = '⏳ Probando conexión...';
    try {
      const res = await apiFetch('/api/test-connection', {
        method: 'POST',
        body: JSON.stringify({ apiKey, secretKey })
      });
      showAlert(`✅ ${res.message}`, 'success');
    } catch (err) {
      showAlert(`❌ Falló la prueba de conexión: ${err.message}`, 'error', 10000);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔌 Probar Conexión con Binance';
    }
  });

  // Pestañas de Bancos (Banesco / Banco de Venezuela)
  document.getElementById('tabBtnBanesco').addEventListener('click', () => {
    switchBankTab('Banesco');
  });
  document.getElementById('tabBtnBDV').addEventListener('click', () => {
    switchBankTab('Banco de Venezuela');
  });

  const cycleFeeSelectEl = document.getElementById('cycleFeePercentSelect');
  if (cycleFeeSelectEl) {
    cycleFeeSelectEl.addEventListener('change', () => {
      state.defaultServiceFeePercent = normalizeFeePercent(cycleFeeSelectEl.value, 0.425);
      renderKpis();
    });
  }

  // Iniciar Ciclo en la pestaña actual (Solo ADMIN)
  document.getElementById('btnStartCycle').addEventListener('click', async () => {
    if (!state.hasCredentials) {
      document.getElementById('apiConfigSection').classList.remove('hidden');
      showAlert('⚠️ Primero configura tu API Key y Secret Key de Binance para iniciar un ciclo.', 'info');
      return;
    }

    const selectEl = document.getElementById('cycleClientSelect');
    const clientId = selectEl ? selectEl.value.trim() : '';

    if (!clientId) {
      if ((state.clients || []).length === 0) {
        document.getElementById('clientsSection').classList.remove('hidden');
        document.getElementById('inputClientName').focus();
        showAlert('⚠️ Primero registra al menos un cliente (ej: Charles y su clave) para asignarle el ciclo.', 'info');
      } else {
        selectEl.focus();
        showAlert('⚠️ Selecciona el cliente al que corresponde este ciclo antes de iniciarlo.', 'info');
      }
      return;
    }

    const payMethod = state.selectedBank;
    const targetVesInput = document.getElementById('cycleTargetVesInput');
    const targetVes = targetVesInput ? parseFlexibleVesAmount(targetVesInput.value) : 0;
    const feeSelectEl = document.getElementById('cycleFeePercentSelect');
    const serviceFeePercent = normalizeFeePercent(
      feeSelectEl ? feeSelectEl.value : state.defaultServiceFeePercent,
      state.defaultServiceFeePercent
    );
    const customStartMs = getTimeSelectMs('cycleStart');
    const spreadInput = document.getElementById('cycleSpreadVesInput');
    let priceSpreadVes = 0;
    if (isOperatorRole() && spreadInput && spreadInput.value.trim() !== '') {
      const parsedSp = parseSpreadVesInput(spreadInput.value);
      if (parsedSp === null) {
        showAlert('⚠️ Ingresa un monto válido en +Bs/USDT (ej: 0,50, 1, 2, 3 o déjalo vacío).', 'info');
        spreadInput.focus();
        return;
      }
      priceSpreadVes = parsedSp;
    }
    const payload = {
      clientId,
      payMethod,
      offsetMinutes: 0,
      serviceFeePercent,
      targetVes: targetVes > 0 ? targetVes : null,
      ...(isOperatorRole() ? { priceSpreadVes } : {}),
      ...(customStartMs > 0 ? { startTime: customStartMs } : {})
    };

    const btn = document.getElementById('btnStartCycle');
    btn.disabled = true;

    try {
      const res = await apiFetch('/api/cycle/start', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (targetVesInput) targetVesInput.value = '';
      if (spreadInput) spreadInput.value = '';
      setTimeSelectValuesFromMs('cycleStart', 0, true);
      if (res.serviceFeePercent !== undefined) {
        state.defaultServiceFeePercent = normalizeFeePercent(res.serviceFeePercent, state.defaultServiceFeePercent);
      }
      state.activeCycles = res.activeCycles || state.activeCycles;
      state.viewingHistoryCycle = null;
      renderAll();
      showAlert(`▶️ ${res.message || `Ciclo de ${payMethod} iniciado correctamente.`}`, 'success');
      await syncActiveCycles();
    } catch (err) {
      showAlert(`❌ No se pudo iniciar el ciclo: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Mostrar/ocultar panel de edición rápida del ciclo activo (Monto Bs. / % Comisión / Hora de Inicio)
  const btnToggleEditCycle = document.getElementById('btnToggleEditCycle');
  const activeCycleEditBox = document.getElementById('activeCycleEditBox');
  const btnCancelCycleEdits = document.getElementById('btnCancelCycleEdits');
  const btnSaveCycleEdits = document.getElementById('btnSaveCycleEdits');

  if (btnToggleEditCycle && activeCycleEditBox) {
    btnToggleEditCycle.addEventListener('click', () => {
      const bank = state.selectedBank;
      const activeCycle = state.activeCycles[bank];
      if (!activeCycle) return;

      const isHidden = activeCycleEditBox.classList.contains('hidden');
      if (isHidden) {
        const targetInp = document.getElementById('editCycleTargetVesInput');
        const addInp = document.getElementById('addCycleExtraVesInput');
        const editFeeSel = document.getElementById('editCycleFeePercentSelect');
        const editSpreadInp = document.getElementById('editCycleSpreadVesInput');
        if (targetInp) {
          targetInp.value = activeCycle.targetVes ? fmtVes.format(Number(activeCycle.targetVes)) : '';
        }
        if (addInp) {
          addInp.value = '';
        }
        if (editFeeSel) {
          editFeeSel.value = String(normalizeFeePercent(activeCycle.serviceFeePercent, state.defaultServiceFeePercent));
        }
        if (editSpreadInp) {
          const curSp = Number(activeCycle.priceSpreadVes || 0);
          editSpreadInp.value = curSp > 0 ? fmtVes.format(curSp) : '';
        }
        setTimeSelectValuesFromMs('editCycle', activeCycle.startTime, false);
        activeCycleEditBox.classList.remove('hidden');
        if (targetInp) targetInp.focus();
      } else {
        activeCycleEditBox.classList.add('hidden');
      }
    });
  }

  if (btnCancelCycleEdits && activeCycleEditBox) {
    btnCancelCycleEdits.addEventListener('click', () => {
      activeCycleEditBox.classList.add('hidden');
    });
  }

  if (btnSaveCycleEdits && activeCycleEditBox) {
    btnSaveCycleEdits.addEventListener('click', async () => {
      const bank = state.selectedBank;
      const activeCycle = state.activeCycles[bank];
      if (!activeCycle) return;

      const targetInp = document.getElementById('editCycleTargetVesInput');
      const addInp = document.getElementById('addCycleExtraVesInput');
      const editFeeSel = document.getElementById('editCycleFeePercentSelect');

      const rawTargetStr = targetInp ? targetInp.value.trim() : '';
      const rawAddStr = addInp ? addInp.value.trim() : '';

      const baseTarget = rawTargetStr !== ''
        ? parseFlexibleVesAmount(rawTargetStr)
        : (rawAddStr !== '' ? Number(activeCycle.targetVes || 0) : 0);
      const extraVes = rawAddStr !== '' ? parseFlexibleVesAmount(rawAddStr) : 0;
      const finalTargetVes = baseTarget + extraVes;

      const selectedFee = editFeeSel
        ? normalizeFeePercent(editFeeSel.value, activeCycle.serviceFeePercent || state.defaultServiceFeePercent)
        : normalizeFeePercent(activeCycle.serviceFeePercent, state.defaultServiceFeePercent);

      const editSpreadInp = document.getElementById('editCycleSpreadVesInput');
      let editedSpreadVes;
      if (isOperatorRole() && editSpreadInp) {
        const parsedSp = parseSpreadVesInput(editSpreadInp.value);
        if (parsedSp === null) {
          showAlert('⚠️ Ingresa un valor válido en +Bs/USDT (ej: 0,50, 1, 2, 3 o 0 para quitarlo).', 'info');
          editSpreadInp.focus();
          return;
        }
        editedSpreadVes = parsedSp;
      }

      const selectedStartMs = getTimeSelectMs('editCycle', activeCycle.startTime);
      let newStartMs = null;
      if (selectedStartMs > 0 && Math.abs(selectedStartMs - Number(activeCycle.startTime || 0)) >= 1000) {
        newStartMs = selectedStartMs;
      }

      btnSaveCycleEdits.disabled = true;
      btnSaveCycleEdits.textContent = '⏳ Guardando...';

      try {
        const res = await apiFetch('/api/cycle/update', {
          method: 'POST',
          body: JSON.stringify({
            payMethod: bank,
            targetVes: finalTargetVes > 0 ? finalTargetVes : null,
            serviceFeePercent: selectedFee,
            ...(editedSpreadVes !== undefined ? { priceSpreadVes: editedSpreadVes } : {}),
            ...(newStartMs ? { startTime: newStartMs } : {})
          })
        });
        state.defaultServiceFeePercent = selectedFee;
        const startFeeSel = document.getElementById('cycleFeePercentSelect');
        if (startFeeSel) startFeeSel.value = String(selectedFee);
        state.activeCycles = res.activeCycles || state.activeCycles;
        activeCycleEditBox.classList.add('hidden');
        renderAll();
        await syncActiveCycles(true);
        showAlert(`✅ ${res.message || 'Datos del ciclo actualizados correctamente.'}`, 'success');
      } catch (err) {
        showAlert(`❌ Error actualizando el ciclo: ${err.message}`, 'error');
      } finally {
        btnSaveCycleEdits.disabled = false;
        btnSaveCycleEdits.textContent = '💾 Guardar Cambios';
      }
    });
  }

  // Reabrir ciclo finalizado para agregar más Bs. si el cliente envió más
  const btnReopenCompletedCycle = document.getElementById('btnReopenCompletedCycle');
  if (btnReopenCompletedCycle) {
    btnReopenCompletedCycle.addEventListener('click', async () => {
      const histCycle = state.viewingHistoryCycle;
      if (!histCycle) return;

      const currentVes = Number((histCycle.summary && histCycle.summary.totalVes) || histCycle.targetVes || 0);
      const extraRaw = prompt(
        `El ciclo de "${histCycle.clientName || 'Cliente'}" cerró con ${formatVes(currentVes)}.\n\nIngresa cuántos Bs. ADICIONALES envió el cliente para sumarlos al ciclo (o deja en 0 para indicar el nuevo monto total en el siguiente paso):`,
        ''
      );
      if (extraRaw === null) return;

      let newTargetVes = currentVes;
      const extraAmount = parseFlexibleVesAmount(extraRaw);
      if (extraAmount > 0) {
        newTargetVes = currentVes + extraAmount;
      } else {
        const totalRaw = prompt(
          `Ingresa la nueva Cantidad Total en Bs. para este ciclo (actual: ${formatVes(currentVes)}):`,
          fmtVes.format(currentVes)
        );
        if (totalRaw === null) return;
        const parsedTotal = parseFlexibleVesAmount(totalRaw);
        newTargetVes = parsedTotal > 0 ? parsedTotal : 0;
      }

      try {
        const res = await apiFetch('/api/cycle/reopen', {
          method: 'POST',
          body: JSON.stringify({
            cycleId: histCycle.id,
            targetVes: newTargetVes > 0 ? newTargetVes : null
          })
        });
        state.activeCycles = res.activeCycles || state.activeCycles;
        state.cycleHistory = res.cycleHistory || state.cycleHistory;
        state.viewingHistoryCycle = null;
        renderAll();
        await syncActiveCycles(true);
        showAlert(`▶️ Ciclo reabierto con nueva meta de ${newTargetVes > 0 ? formatVes(newTargetVes) : 'Sin límite'}.`, 'success');
      } catch (err) {
        showAlert(`❌ No se pudo reabrir el ciclo: ${err.message}`, 'error');
      }
    });
  }

  // Finalizar y Guardar Ciclo de la pestaña actual (y descargar la factura fiscal automáticamente)
  document.getElementById('btnStopCycle').addEventListener('click', async () => {
    const bank = state.selectedBank;
    const activeCycle = state.activeCycles[bank];
    if (!activeCycle) return;

    const btn = document.getElementById('btnStopCycle');
    btn.disabled = true;
    btn.textContent = '⏳ Cerrando ciclo...';

    try {
      await syncActiveCycles(true);

      // Si el ciclo se autocompletó justo durante la sincronización previa, descargar su factura directamente
      if (!state.activeCycles[bank]) {
        const autoDone = (state.cycleHistory || []).find((c) => c.id === activeCycle.id);
        renderAll();
        if (autoDone && autoDone.id) {
          exportSavedCycleInvoice(autoDone.id);
        }
        return;
      }

      const bankData = state.cyclesData[bank] || { summary: {}, orders: [] };

      const res = await apiFetch('/api/cycle/stop', {
        method: 'POST',
        body: JSON.stringify({
          payMethod: bank,
          summary: bankData.summary,
          orders: bankData.orders
        })
      });

      state.activeCycles = res.activeCycles || { ...state.activeCycles, [bank]: null };
      state.cyclesData[bank] = null;
      state.cycleHistory = res.cycleHistory || [];
      renderAll();
      showAlert(`✅ Ciclo de ${bank} finalizado y guardado en el historial. Descargando factura automáticamente...`, 'success');

      const finished = res.finishedCycle || (state.cycleHistory || []).find((c) => c.id === activeCycle.id);
      if (finished && finished.id) {
        exportSavedCycleInvoice(finished.id);
      }
    } catch (err) {
      showAlert(`❌ Error al finalizar el ciclo: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '⏹ Finalizar y Guardar Ciclo';
    }
  });

  // Descartar ciclo activo de la pestaña actual (con doble confirmación de seguridad)
  document.getElementById('btnCancelCycle').addEventListener('click', async () => {
    const bank = state.selectedBank;
    const currentCycle = state.activeCycles[bank];
    if (!currentCycle) return;
    const clientLabel = currentCycle.clientName || 'General';

    if (!confirm(`⚠️ ¿Estás seguro de descartar el ciclo activo de ${bank} (${clientLabel}) sin guardarlo en el historial?`)) return;
    if (!confirm(`🚨 SEGUNDA CONFIRMACIÓN: Se descartará definitivamente el ciclo en curso de ${bank} para "${clientLabel}" y NO quedará guardado. ¿Confirmas descartarlo?`)) return;

    try {
      const res = await apiFetch('/api/cycle/cancel', {
        method: 'POST',
        body: JSON.stringify({ payMethod: bank })
      });
      state.activeCycles = res.activeCycles || { ...state.activeCycles, [bank]: null };
      state.cyclesData[bank] = null;
      renderAll();
      showAlert(`🗑️ Ciclo activo de ${bank} descartado.`, 'info');
    } catch (err) {
      showAlert(`❌ Error: ${err.message}`, 'error');
    }
  });

  // Buscador en tabla de órdenes
  document.getElementById('searchOrderInput').addEventListener('input', () => {
    renderOrdersTable();
  });

  // Exportar CSV
  document.getElementById('btnExportCsv').addEventListener('click', () => {
    exportCurrentOrdersToCsv();
  });

  // Panel de Fusión de 2 Facturas (ADMIN y COMERCIANTES)
  const mergePanel = document.getElementById('mergeCyclesPanel');
  const btnToggleMerge = document.getElementById('btnToggleMergePanel');
  const btnCloseMerge = document.getElementById('btnCloseMergePanel');
  const btnCancelMerge = document.getElementById('btnCancelMergeCycles');
  const mergeSel1 = document.getElementById('mergeCycleSelect1');
  const mergeSel2 = document.getElementById('mergeCycleSelect2');
  const mergeFeeSel = document.getElementById('mergeFeePercentSelect');
  const btnConfirmMerge = document.getElementById('btnConfirmMergeCycles');

  if (btnToggleMerge && mergePanel) {
    btnToggleMerge.addEventListener('click', () => {
      if ((state.cycleHistory || []).length < 2) {
        showAlert('⚠️ Necesitas al menos 2 facturas finalizadas en el historial para poder fusionarlas.', 'info');
        return;
      }
      const willOpen = mergePanel.classList.contains('hidden');
      mergePanel.classList.toggle('hidden');
      if (willOpen) {
        populateMergeSelectors();
        updateMergePreview();
      }
    });
  }

  const closeMerge = () => {
    if (mergePanel) mergePanel.classList.add('hidden');
  };
  if (btnCloseMerge) btnCloseMerge.addEventListener('click', closeMerge);
  if (btnCancelMerge) btnCancelMerge.addEventListener('click', closeMerge);

  if (mergeSel1) {
    mergeSel1.addEventListener('change', () => {
      const c1 = (state.cycleHistory || []).find((c) => c.id === mergeSel1.value);
      if (c1 && mergeFeeSel) {
        const fee1 = normalizeFeePercent(
          c1.serviceFeePercent !== undefined ? c1.serviceFeePercent : (c1.summary && c1.summary.serviceFeePercent),
          state.defaultServiceFeePercent
        );
        mergeFeeSel.value = String(fee1);
      }
      updateMergePreview();
    });
  }
  if (mergeSel2) mergeSel2.addEventListener('change', updateMergePreview);
  if (mergeFeeSel) mergeFeeSel.addEventListener('change', updateMergePreview);

  if (btnConfirmMerge) {
    btnConfirmMerge.addEventListener('click', async () => {
      const cycleId1 = mergeSel1 ? mergeSel1.value : '';
      const cycleId2 = mergeSel2 ? mergeSel2.value : '';
      const serviceFeePercent = mergeFeeSel ? normalizeFeePercent(mergeFeeSel.value, 0.425) : 0.425;
      const keepOriginals = Boolean(document.getElementById('mergeKeepOriginalsCheck')?.checked);

      if (!cycleId1 || !cycleId2) {
        showAlert('⚠️ Selecciona ambas facturas antes de fusionar.', 'info');
        return;
      }
      if (cycleId1 === cycleId2) {
        showAlert('⚠️ Debes elegir dos facturas distintas para fusionar.', 'info');
        return;
      }

      const c1 = (state.cycleHistory || []).find((c) => c.id === cycleId1);
      const c2 = (state.cycleHistory || []).find((c) => c.id === cycleId2);
      const actionDesc = keepOriginals
        ? 'Se creará una nueva factura fusionada y las 2 originales se conservarán.'
        : 'Las 2 facturas seleccionadas se unirán en una sola factura fusionada.';

      if (!confirm(`¿Confirmas fusionar:\n• ${c1?.name || cycleId1}\n• ${c2?.name || cycleId2}\n\nComisión aplicada: ${serviceFeePercent}%\n${actionDesc}`)) {
        return;
      }

      btnConfirmMerge.disabled = true;
      btnConfirmMerge.textContent = '⏳ Fusionando...';
      try {
        const res = await apiFetch('/api/cycle/merge', {
          method: 'POST',
          body: JSON.stringify({
            cycleId1,
            cycleId2,
            serviceFeePercent,
            keepOriginals
          })
        });
        state.cycleHistory = res.cycleHistory || state.cycleHistory;
        if (!hasAnyActiveCycle() && res.mergedCycle) {
          state.viewingHistoryCycle = res.mergedCycle;
        }
        closeMerge();
        renderAll();
        showAlert(`🔀 ${res.message || 'Facturas fusionadas correctamente.'}`, 'success', 9000);
      } catch (err) {
        showAlert(`❌ Error fusionando facturas: ${err.message}`, 'error');
      } finally {
        btnConfirmMerge.disabled = false;
        btnConfirmMerge.textContent = '🔀 Fusionar Facturas';
      }
    });
  }
}

// Cambiar entre pestaña Banesco y pestaña Banco de Venezuela
function switchBankTab(bankName) {
  state.selectedBank = bankName;
  state.viewingHistoryCycle = null;
  const editBox = document.getElementById('activeCycleEditBox');
  if (editBox) editBox.classList.add('hidden');
  renderAll();
}

// Cargar estado inicial desde el servidor
async function loadInitialState() {
  try {
    const res = await apiFetch('/api/state');
    if (res.role) state.userRole = res.role;
    if (res.userName) state.userName = res.userName;
    state.clientId = res.clientId || null;
    state.merchantId = res.merchantId || null;
    unlockAppScreen();

    state.hasCredentials = res.config.hasCredentials;
    state.defaultServiceFeePercent = normalizeFeePercent(res.config && res.config.serviceFeePercent, 0.425);
    if (res.pingMs) state.pingMs = res.pingMs;
    if (res.fundingBalance !== undefined) state.fundingBalance = res.fundingBalance;
    state.merchants = res.merchants || [];
    state.merchantsSpreadSummary = res.merchantsSpreadSummary || null;
    state.shareableOperators = res.shareableOperators || [];
    state.clients = res.clients || [];
    state.activeCycles = res.activeCycles || { 'Banesco': null, 'Banco de Venezuela': null };
    state.clientActiveCyclesList = Array.isArray(res.clientActiveCyclesList) ? res.clientActiveCyclesList : [];
    state.selectedClientCycleKey = state.clientActiveCyclesList.length > 0 ? state.clientActiveCyclesList[0].key : null;
    state.cycleHistory = res.cycleHistory || [];

    const startFeeSel = document.getElementById('cycleFeePercentSelect');
    if (startFeeSel) startFeeSel.value = String(state.defaultServiceFeePercent);

    if (state.userRole === 'ADMIN') {
      renderMerchantsSection();
    }

    if (isOperatorRole()) {
      document.getElementById('inputApiKey').value = res.config.apiKey || '';
      document.getElementById('inputSecretKey').value = res.config.secretKey || '';
      renderClientsSection();
    }

    // Seleccionar pestaña inicial
    if (state.userRole === 'CLIENT') {
      if (state.clientActiveCyclesList.length > 0) {
        state.selectedBank = state.clientActiveCyclesList[0].bank || 'Banesco';
        state.viewingHistoryCycle = null;
      } else if (state.cycleHistory.length > 0) {
        state.viewingHistoryCycle = state.cycleHistory[0];
        state.selectedBank = state.cycleHistory[0].payMethod === 'Banco de Venezuela' ? 'Banco de Venezuela' : 'Banesco';
      }
    } else if (!state.activeCycles['Banesco'] && state.activeCycles['Banco de Venezuela']) {
      state.selectedBank = 'Banco de Venezuela';
    }

    updateApiBadge();
    startGlobalTimers();
    renderAll();

    if (isOperatorRole() && !state.hasCredentials) {
      document.getElementById('apiConfigSection').classList.remove('hidden');
    } else {
      await syncActiveCycles(true);
    }
  } catch (err) {
    if (err.message !== 'Sesión no iniciada') {
      showAlert(`Error cargando el estado del sistema: ${err.message}`, 'error');
    }
  }
}

// Renderizar tabla de Comerciantes y resumen de ganancias extra 🔒 +Bs/USDT (Exclusivo ADMIN SUPREMO)
function renderMerchantsSection() {
  if (state.userRole !== 'ADMIN') return;
  const tbody = document.getElementById('merchantsTableBody');
  if (!tbody) return;

  const list = state.merchants || [];
  const summary = state.merchantsSpreadSummary || {
    savedSpreadProfitUsdt: list.reduce((a, m) => a + Number(m.spreadProfitUsdt || 0), 0),
    savedSpreadProfitVes: list.reduce((a, m) => a + Number(m.spreadProfitVes || 0), 0),
    liveSpreadProfitUsdt: list.reduce((a, m) => a + Number(m.liveSpreadProfitUsdt || 0), 0),
    liveSpreadProfitVes: list.reduce((a, m) => a + Number(m.liveSpreadProfitVes || 0), 0),
    totalSpreadProfitUsdt: list.reduce((a, m) => a + Number(m.totalSpreadProfitUsdt || m.spreadProfitUsdt || 0), 0),
    totalSpreadProfitVes: list.reduce((a, m) => a + Number(m.totalSpreadProfitVes || m.spreadProfitVes || 0), 0),
    totalSpreadCycles: list.reduce((a, m) => a + Number(m.spreadCycleCount || 0), 0)
  };

  const sumUsdtEl = document.getElementById('merchantsSpreadSummaryUsdt');
  const sumVesEl = document.getElementById('merchantsSpreadSummaryVes');
  const sumMetaEl = document.getElementById('merchantsSpreadSummaryMeta');
  if (sumUsdtEl) sumUsdtEl.textContent = `+${fmtCommUsdt.format(summary.totalSpreadProfitUsdt || 0)} USDT`;
  if (sumVesEl) sumVesEl.textContent = formatVes(summary.totalSpreadProfitVes || 0);
  if (sumMetaEl) {
    const liveNote = Number(summary.liveSpreadProfitUsdt || 0) > 0
      ? ` • +${fmtCommUsdt.format(summary.liveSpreadProfitUsdt)} USDT en ciclos en curso`
      : '';
    sumMetaEl.textContent = `Acumulado en ${summary.totalSpreadCycles || 0} facturas con +Bs/USDT entre ${list.length} comerciante(s)${liveNote}`;
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" class="empty-row">No hay comerciantes registrados todavía. Crea uno arriba o permite que se registren desde el inicio.</td>
      </tr>
    `;
    const detailBox = document.getElementById('merchantSpreadDetailBox');
    if (detailBox) detailBox.classList.add('hidden');
    return;
  }

  tbody.innerHTML = list
    .map((m) => {
      const apiBadge = m.hasApi
        ? `<span class="badge badge-active">✅ Configurada</span>`
        : `<span class="badge badge-pending">⚠️ Sin API</span>`;

      const totalSpUsdt = Number(m.totalSpreadProfitUsdt !== undefined ? m.totalSpreadProfitUsdt : (m.spreadProfitUsdt || 0));
      const totalSpVes = Number(m.totalSpreadProfitVes !== undefined ? m.totalSpreadProfitVes : (m.spreadProfitVes || 0));
      const spCount = Number(m.spreadCycleCount || 0);
      const activeList = Array.isArray(m.activeSpreadCycles) ? m.activeSpreadCycles : [];
      const livePill = activeList.length > 0
        ? `<br/><span class="merchant-live-spread-pill" title="Ciclo en curso con +Bs/USDT">● En curso: ${activeList.map((a) => `+${fmtVes.format(a.priceSpreadVes)} Bs`).join(', ')}</span>`
        : '';

      const detailBtn = (spCount > 0 || activeList.length > 0)
        ? `<button type="button" class="btn-chip" onclick="viewMerchantSpreadDetail('${escapeHtml(m.id)}')" title="Ver facturas con +Bs/USDT de este comerciante">📊 +Bs</button>`
        : '';

      return `
        <tr>
          <td><strong>🛡️ ${escapeHtml(m.name)}</strong></td>
          <td>${escapeHtml(m.fullName || '—')}</td>
          <td>${escapeHtml(m.email || '—')}</td>
          <td><code>${escapeHtml(m.password)}</code></td>
          <td>${apiBadge}</td>
          <td class="text-center"><strong>${m.clientCount || 0}</strong> clientes</td>
          <td class="text-center"><strong>${m.cycleCount || 0}</strong> ciclos</td>
          <td class="text-right">
            <strong class="${totalSpUsdt > 0 ? 'text-success' : 'text-muted'}">+${fmtCommUsdt.format(totalSpUsdt)} USDT</strong>
            <br/><small class="text-muted">(${formatVes(totalSpVes)}) • ${spCount} fact.</small>
            ${livePill}
          </td>
          <td>${formatDateTime(m.createdAt)}</td>
          <td class="text-center">
            <div class="actions-cell">
              ${detailBtn}
              <button type="button" class="btn-chip" onclick="changeMerchantPassword('${escapeHtml(m.id)}')" title="Cambiar clave del comerciante">🔑 Clave</button>
              <button type="button" class="btn-chip" onclick="deleteMerchantUser('${escapeHtml(m.id)}')" title="Eliminar comerciante">🗑️ Eliminar</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  if (state.viewingMerchantSpreadId) {
    renderMerchantSpreadDetail(state.viewingMerchantSpreadId);
  }
}

window.viewMerchantSpreadDetail = function (merchantId) {
  state.viewingMerchantSpreadId = merchantId;
  renderMerchantSpreadDetail(merchantId);
};

function renderMerchantSpreadDetail(merchantId) {
  const box = document.getElementById('merchantSpreadDetailBox');
  const titleEl = document.getElementById('merchantSpreadDetailTitle');
  const subEl = document.getElementById('merchantSpreadDetailSub');
  const tbody = document.getElementById('merchantSpreadDetailBody');
  if (!box || !tbody) return;

  const merchant = (state.merchants || []).find((m) => m.id === merchantId);
  if (!merchant) {
    box.classList.add('hidden');
    state.viewingMerchantSpreadId = null;
    return;
  }

  const cycles = Array.isArray(merchant.spreadCycles) ? merchant.spreadCycles : [];
  const actives = Array.isArray(merchant.activeSpreadCycles) ? merchant.activeSpreadCycles : [];
  const totalUsdt = Number(merchant.totalSpreadProfitUsdt || merchant.spreadProfitUsdt || 0);
  const totalVes = Number(merchant.totalSpreadProfitVes || merchant.spreadProfitVes || 0);

  if (titleEl) titleEl.textContent = `🔒 Detalle de Ganancias +Bs/USDT — ${merchant.name}`;
  if (subEl) {
    subEl.textContent = `Total acumulado: +${fmtCommUsdt.format(totalUsdt)} USDT (${formatVes(totalVes)}) en ${cycles.length} factura(s) finalizada(s)${actives.length > 0 ? ` + ${actives.length} en curso` : ''}.`;
  }

  const rows = [];
  for (const ac of actives) {
    rows.push(`
      <tr style="background:#fffbeb;">
        <td><strong>● En Curso (${escapeHtml(ac.bank)})</strong></td>
        <td><span class="badge badge-neutral">👤 ${escapeHtml(ac.clientName || 'General')}</span></td>
        <td><span class="badge badge-banesco">${escapeHtml(ac.bank || 'Banesco')}</span></td>
        <td><span class="badge badge-pending">En vivo</span></td>
        <td class="text-right text-muted">--</td>
        <td class="text-center"><strong>+Bs. ${fmtVes.format(ac.priceSpreadVes || 0)}</strong></td>
        <td class="text-right text-success"><strong>+${fmtCommUsdt.format(ac.spreadProfitUsdt || 0)} USDT</strong></td>
        <td class="text-right text-gold"><strong>${formatVes(ac.spreadProfitVes || 0)}</strong></td>
      </tr>
    `);
  }
  for (const c of cycles) {
    rows.push(`
      <tr>
        <td><strong>${escapeHtml(c.name)}</strong>${c.isMerged ? ' <span class="badge badge-merged">🔀 Fusión</span>' : ''}</td>
        <td><span class="badge badge-neutral">👤 ${escapeHtml(c.clientName || 'General')}</span></td>
        <td><span class="badge badge-banesco">${escapeHtml(c.payMethod || 'Banesco')}</span></td>
        <td>${formatDateTime(c.endTime)}</td>
        <td class="text-right text-gold"><strong>${formatVes(c.totalVes || 0)}</strong></td>
        <td class="text-center"><strong class="text-success">+Bs. ${fmtVes.format(c.priceSpreadVes || 0)}</strong></td>
        <td class="text-right text-success"><strong>+${fmtCommUsdt.format(c.spreadProfitUsdt || 0)} USDT</strong></td>
        <td class="text-right text-gold"><strong>${formatVes(c.spreadProfitVes || 0)}</strong></td>
      </tr>
    `);
  }

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-row">Este comerciante todavía no tiene facturas con +Bs/USDT.</td></tr>`;
  } else {
    tbody.innerHTML = rows.join('');
  }
  box.classList.remove('hidden');
}

window.changeMerchantPassword = async function (merchantId) {
  const merchant = (state.merchants || []).find((m) => m.id === merchantId);
  if (!merchant) return;

  const newPass = prompt(`Ingresa la nueva clave de acceso para el comerciante "${merchant.name}":`, merchant.password);
  if (newPass === null) return;

  const trimmed = newPass.trim();
  if (!trimmed) {
    showAlert('⚠️ La clave no puede estar vacía.', 'info');
    return;
  }

  try {
    const res = await apiFetch(`/api/merchants/${encodeURIComponent(merchantId)}`, {
      method: 'PUT',
      body: JSON.stringify({ password: trimmed })
    });
    state.merchants = res.merchants || [];
    if (res.merchantsSpreadSummary !== undefined) state.merchantsSpreadSummary = res.merchantsSpreadSummary;
    renderMerchantsSection();
    updateApiBadge();
    showAlert(`✅ ${res.message || 'Clave del comerciante actualizada correctamente.'}`, 'success');
  } catch (err) {
    showAlert(`❌ Error actualizando clave: ${err.message}`, 'error');
  }
};

window.deleteMerchantUser = async function (merchantId) {
  const merchant = (state.merchants || []).find((m) => m.id === merchantId);
  const name = merchant ? merchant.name : 'este comerciante';
  if (!confirm(`¿Estás seguro de eliminar al comerciante "${name}" y todo su espacio de trabajo?`)) return;
  try {
    const res = await apiFetch(`/api/merchants/${encodeURIComponent(merchantId)}`, {
      method: 'DELETE'
    });
    state.merchants = res.merchants || [];
    if (res.merchantsSpreadSummary !== undefined) state.merchantsSpreadSummary = res.merchantsSpreadSummary;
    if (state.viewingMerchantSpreadId === merchantId) state.viewingMerchantSpreadId = null;
    renderMerchantsSection();
    updateApiBadge();
    showAlert('🗑️ Comerciante eliminado correctamente.', 'info');
  } catch (err) {
    showAlert(`❌ Error eliminando comerciante: ${err.message}`, 'error');
  }
};

// Renderizar tabla de Clientes y selector al iniciar ciclo (ADMIN y COMERCIANTES, propios + compartidos)
function renderClientsSection(selectedClientId = null) {
  if (!isOperatorRole()) return;

  const list = state.clients || [];
  const tbody = document.getElementById('clientsTableBody');
  const selectEl = document.getElementById('cycleClientSelect');
  const currentSelected = selectedClientId || (selectEl ? selectEl.value : '');

  if (selectEl) {
    if (list.length === 0) {
      selectEl.innerHTML = `<option value="">-- Primero crea o vincula un cliente con el botón "➕ Nuevo Cliente" --</option>`;
    } else {
      selectEl.innerHTML = [
        `<option value="">-- Selecciona un cliente registrado --</option>`,
        ...list.map((c) => {
          const label = c.isShared
            ? `🤝 ${escapeHtml(c.name)} (Compartido por ${escapeHtml(c.ownerName || 'Comerciante')})`
            : `👤 ${escapeHtml(c.name)}`;
          return `<option value="${escapeHtml(c.id)}" ${c.id === currentSelected ? 'selected' : ''}>${label}</option>`;
        })
      ].join('');
    }
  }

  if (state.sharingClientId) {
    renderShareClientBox(state.sharingClientId);
  }

  if (!tbody) return;
  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="empty-row">No hay clientes registrados todavía. Crea uno arriba (Ej: Charles y su clave) o vincula uno compartido.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list
    .map((c) => {
      const isShared = Boolean(c.isShared);
      const sharedWith = Array.isArray(c.sharedWith) ? c.sharedWith : [];

      const passCell = !isShared
        ? `<code>${escapeHtml(c.password)}</code>`
        : (state.userRole === 'ADMIN' && c.password
          ? `<code>${escapeHtml(c.password)}</code>`
          : `<span class="badge badge-shared">🔑 Gestionada por dueño</span>`);

      let statusCell = `<span class="badge badge-neutral">Propio</span>`;
      if (isShared) {
        statusCell = `<span class="badge badge-shared">🤝 Compartido por ${escapeHtml(c.ownerName || 'Comerciante')}</span>`;
      } else if (sharedWith.length > 0) {
        const names = sharedWith.map((s) => escapeHtml(s.operatorName)).join(', ');
        statusCell = `<span class="badge badge-active">🔗 Compartido con: ${names}</span>`;
      }

      const actionsCell = isShared
        ? `<button type="button" class="btn-chip" onclick="unlinkSharedClient('${escapeHtml(c.id)}')" title="Quitar de tu lista sin eliminar al cliente original">🔌 Desvincular</button>`
        : `
          <button type="button" class="btn-chip" onclick="openShareClientPanel('${escapeHtml(c.id)}')" title="Compartir este cliente con otros comerciantes">🔗 Compartir</button>
          <button type="button" class="btn-chip" onclick="changeClientPassword('${escapeHtml(c.id)}')" title="Cambiar clave de acceso">🔑 Cambiar Clave</button>
          <button type="button" class="btn-chip" onclick="deleteClientUser('${escapeHtml(c.id)}')" title="Eliminar cliente">🗑️ Eliminar</button>
        `;

      return `
        <tr>
          <td><strong>${isShared ? '🤝' : '👤'} ${escapeHtml(c.name)}</strong></td>
          <td>${passCell}</td>
          <td>${statusCell}</td>
          <td>${formatDateTime(c.createdAt)}</td>
          <td class="text-center"><div class="actions-cell">${actionsCell}</div></td>
        </tr>
      `;
    })
    .join('');
}

function renderShareClientBox(clientId) {
  const box = document.getElementById('shareClientBox');
  const titleEl = document.getElementById('shareClientTitle');
  const listEl = document.getElementById('shareOperatorsList');
  if (!box || !titleEl || !listEl) return;

  const client = (state.clients || []).find((c) => c.id === clientId && !c.isShared);
  if (!client) {
    state.sharingClientId = null;
    box.classList.add('hidden');
    return;
  }

  titleEl.textContent = `🔗 Compartir Cliente: ${client.name}`;
  const operators = state.shareableOperators || [];
  const sharedIds = new Set((client.sharedWith || []).map((s) => s.operatorId));

  if (operators.length === 0) {
    listEl.innerHTML = `<span class="text-muted">Aún no hay otros comerciantes registrados en el sistema para compartir este cliente. También puedes compartirle la clave del cliente a otro comerciante para que lo vincule.</span>`;
  } else {
    listEl.innerHTML = operators
      .map((op) => {
        const isShared = sharedIds.has(op.id);
        return `
          <button type="button"
            class="share-operator-chip ${isShared ? 'is-shared' : ''}"
            onclick="toggleShareClientWithOperator('${escapeHtml(client.id)}', '${escapeHtml(op.id)}', ${!isShared})"
            title="${isShared ? 'Clic para dejar de compartir con este comerciante' : 'Clic para compartir cliente con este comerciante'}">
            <span>${isShared ? '✅' : '➕'}</span>
            <span>🛡️ ${escapeHtml(op.name)}</span>
            <small>${isShared ? '(Compartido)' : '(Compartir)'}</small>
          </button>
        `;
      })
      .join('');
  }

  box.classList.remove('hidden');
}

window.openShareClientPanel = function (clientId) {
  state.sharingClientId = clientId;
  renderShareClientBox(clientId);
};

window.toggleShareClientWithOperator = async function (clientId, targetOperatorId, shouldShare) {
  try {
    const res = await apiFetch('/api/clients/share', {
      method: 'POST',
      body: JSON.stringify({ clientId, targetOperatorId, shared: shouldShare })
    });
    state.clients = res.clients || [];
    if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
    renderClientsSection();
    showAlert(`${shouldShare ? '🤝' : 'ℹ️'} ${res.message}`, 'success');
  } catch (err) {
    showAlert(`❌ Error actualizando compartición: ${err.message}`, 'error');
  }
};

window.unlinkSharedClient = async function (clientId) {
  const client = (state.clients || []).find((c) => c.id === clientId);
  const name = client ? client.name : 'este cliente compartido';
  if (!confirm(`¿Deseas desvincular a "${name}" de tu lista de clientes? (El cliente y todas las facturas emitidas permanecerán intactos).`)) return;
  try {
    const res = await apiFetch(`/api/clients/${encodeURIComponent(clientId)}`, {
      method: 'DELETE'
    });
    state.clients = res.clients || [];
    if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
    renderClientsSection();
    showAlert(`🔌 ${res.message || 'Cliente desvinculado correctamente.'}`, 'info');
  } catch (err) {
    showAlert(`❌ Error desvinculando cliente: ${err.message}`, 'error');
  }
};

window.changeClientPassword = async function (clientId) {
  const client = (state.clients || []).find((c) => c.id === clientId);
  if (!client || client.isShared) return;

  const newPass = prompt(`Ingresa la nueva clave de acceso para "${client.name}":`, client.password);
  if (newPass === null) return;

  const trimmed = newPass.trim();
  if (!trimmed) {
    showAlert('⚠️ La clave no puede estar vacía.', 'info');
    return;
  }

  try {
    const res = await apiFetch(`/api/clients/${encodeURIComponent(clientId)}`, {
      method: 'PUT',
      body: JSON.stringify({ password: trimmed })
    });
    state.clients = res.clients || [];
    if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
    renderClientsSection();
    showAlert(`✅ ${res.message || 'Clave actualizada correctamente.'}`, 'success');
  } catch (err) {
    showAlert(`❌ Error actualizando clave: ${err.message}`, 'error');
  }
};

window.deleteClientUser = async function (clientId) {
  if (!confirm('¿Estás seguro de eliminar a este cliente?')) return;
  try {
    const res = await apiFetch(`/api/clients/${encodeURIComponent(clientId)}`, {
      method: 'DELETE'
    });
    state.clients = res.clients || [];
    if (res.shareableOperators) state.shareableOperators = res.shareableOperators;
    if (state.sharingClientId === clientId) state.sharingClientId = null;
    renderClientsSection();
    showAlert('🗑️ Cliente eliminado correctamente.', 'info');
  } catch (err) {
    showAlert(`❌ Error eliminando cliente: ${err.message}`, 'error');
  }
};

function updateApiBadge() {
  const badge = document.getElementById('apiStatusBadge');
  const text = document.getElementById('apiStatusText');
  if (state.hasCredentials) {
    badge.className = 'status-badge status-ok';
    text.textContent = `Binance Ping: ${state.pingMs || '--'} ms`;
  } else {
    badge.className = 'status-badge status-warn';
    text.textContent = state.pingMs ? `Binance Ping: ${state.pingMs} ms (Sin API)` : 'API No Configurada';
  }

  const fundingBadge = document.getElementById('fundingBalanceBadge');
  const fundingText = document.getElementById('fundingBalanceText');
  if (fundingBadge && fundingText) {
    if (!isOperatorRole()) {
      fundingBadge.classList.add('hidden');
    } else {
      fundingBadge.classList.remove('hidden');
      if (state.hasCredentials && state.fundingBalance && state.fundingBalance.availableUsdt !== undefined) {
        fundingText.textContent = formatUsdt(state.fundingBalance.availableUsdt);
      } else {
        fundingText.textContent = '-- USDT';
      }
    }
  }

  const mSpreadBadge = document.getElementById('merchantsSpreadBadge');
  const mSpreadText = document.getElementById('merchantsSpreadBadgeText');
  if (mSpreadBadge && mSpreadText) {
    if (state.userRole !== 'ADMIN') {
      mSpreadBadge.classList.add('hidden');
    } else {
      mSpreadBadge.classList.remove('hidden');
      const s = state.merchantsSpreadSummary || {};
      const totalUsdt = Number(s.totalSpreadProfitUsdt || 0);
      const totalVes = Number(s.totalSpreadProfitVes || 0);
      const totalCycles = Number(s.totalSpreadCycles || 0);
      mSpreadText.textContent = `+${fmtCommUsdt.format(totalUsdt)} USDT`;
      mSpreadBadge.title = `Ganancia extra 🔒 +Bs/USDT de todos los Comerciantes: +${fmtCommUsdt.format(totalUsdt)} USDT (${formatVes(totalVes)}) en ${totalCycles} factura(s). Clic para ver detalle.`;
    }
  }
}

// Temporizador de 1s (cronómetros) y 4s (actualización continua en vivo de ciclos activos y Ping)
function startGlobalTimers() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  if (state.autoRefreshInterval) clearInterval(state.autoRefreshInterval);

  state.timerInterval = setInterval(() => {
    const currentCycle = getCurrentActiveCycle();
    if (currentCycle) {
      const elapsedEl = document.getElementById('activeCycleElapsed');
      if (elapsedEl) {
        elapsedEl.textContent = formatElapsed(currentCycle.startTime);
      }
    }
    renderBankTabsBar();
  }, 1000);

  state.autoRefreshInterval = setInterval(async () => {
    const anyActive = hasAnyActiveCycle();
    const isClient = state.userRole === 'CLIENT';
    if ((anyActive || isClient) && !state.isSyncing) {
      await syncActiveCycles(true);
    } else if (!state.isSyncing) {
      try {
        const pRes = await apiFetch('/api/ping');
        if (pRes.pingMs) {
          state.pingMs = pRes.pingMs;
        }
        if (pRes.fundingBalance !== undefined) {
          state.fundingBalance = pRes.fundingBalance;
        }
        if (state.userRole === 'ADMIN' && Array.isArray(pRes.merchants)) {
          state.merchants = pRes.merchants;
          if (pRes.merchantsSpreadSummary !== undefined) {
            state.merchantsSpreadSummary = pRes.merchantsSpreadSummary;
          }
          renderMerchantsSection();
        }
        updateApiBadge();
      } catch (e) {}
    }
  }, 4000);
}

// Sincronizar datos de todos los ciclos activos simultáneamente desde Binance
async function syncActiveCycles(silent = false) {
  const anyActive = hasAnyActiveCycle();
  const isClient = state.userRole === 'CLIENT';
  if (!anyActive && !isClient) {
    renderAll();
    return;
  }
  if (state.isSyncing && silent) return;
  state.isSyncing = true;

  try {
    const prevActive = { ...state.activeCycles };
    const prevClientList = [...(state.clientActiveCyclesList || [])];
    const res = await apiFetch('/api/cycles/sync?includePaidPending=true');
    if (res.pingMs) {
      state.pingMs = res.pingMs;
    }
    if (res.fundingBalance !== undefined) {
      state.fundingBalance = res.fundingBalance;
    }
    if (state.userRole === 'ADMIN' && Array.isArray(res.merchants)) {
      state.merchants = res.merchants;
      if (res.merchantsSpreadSummary !== undefined) {
        state.merchantsSpreadSummary = res.merchantsSpreadSummary;
      }
      renderMerchantsSection();
    }
    updateApiBadge();
    if (res.activeCycles) {
      state.activeCycles = res.activeCycles;
    }
    if (Array.isArray(res.clientActiveCyclesList)) {
      state.clientActiveCyclesList = res.clientActiveCyclesList;
      if (state.userRole === 'CLIENT') {
        const stillExists = state.clientActiveCyclesList.some((e) => e.key === state.selectedClientCycleKey);
        if (!stillExists) {
          state.selectedClientCycleKey = state.clientActiveCyclesList.length > 0 ? state.clientActiveCyclesList[0].key : null;
        }
        const activeEntry = getActiveClientEntry();
        if (activeEntry) {
          state.selectedBank = activeEntry.bank || state.selectedBank;
          state.viewingHistoryCycle = null;
        }
      }
    }
    if (res.cycleHistory) {
      state.cycleHistory = res.cycleHistory;
    }
    const cyclesData = res.cyclesData || {};

    state.cyclesData['Banesco'] = cyclesData['Banesco'] || null;
    state.cyclesData['Banco de Venezuela'] = cyclesData['Banco de Venezuela'] || null;

    // Detectar si un ciclo acaba de completarse automáticamente al llegar al 100% de los Bs. del cliente
    const autoList = Array.isArray(res.autoCompletedCycles) ? res.autoCompletedCycles : [];
    let newlyCompleted = autoList[0] || null;

    if (!newlyCompleted) {
      if (isClient) {
        const currentIds = new Set((state.clientActiveCyclesList || []).map((e) => e.cycle && e.cycle.id));
        for (const prevEntry of prevClientList) {
          const prevId = prevEntry.cycle && prevEntry.cycle.id;
          if (prevId && !currentIds.has(prevId)) {
            const foundInHist = (state.cycleHistory || []).find((h) => h.id === prevId);
            if (foundInHist) {
              newlyCompleted = foundInHist;
              break;
            }
          }
        }
      } else {
        for (const bKey of ['Banesco', 'Banco de Venezuela']) {
          if (prevActive[bKey] && !state.activeCycles[bKey]) {
            const foundInHist = (state.cycleHistory || []).find((h) => h.id === prevActive[bKey].id);
            if (foundInHist) {
              newlyCompleted = foundInHist;
              break;
            }
          }
        }
      }
    }

    if (newlyCompleted) {
      const totalVesDone = newlyCompleted.summary ? newlyCompleted.summary.totalVes : newlyCompleted.targetVes;
      const opTag = isClient && newlyCompleted.operatorName ? ` (${newlyCompleted.operatorName} - ${newlyCompleted.payMethod || ''})` : '';
      // Si el cliente aún tiene otro ciclo activo con otro comerciante, mantener ese ciclo activo visible y solo notificar
      if (!(isClient && (state.clientActiveCyclesList || []).length > 0)) {
        state.selectedBank = newlyCompleted.payMethod === 'Banco de Venezuela' ? 'Banco de Venezuela' : 'Banesco';
        state.viewingHistoryCycle = newlyCompleted;
      }
      showAlert(
        `✅ CICLO DE COMPRA COMPLETADO${opTag} — Se compraron los ${formatVes(totalVesDone)} de ${newlyCompleted.clientName || 'Cliente'}. El ciclo se finalizó y guardó automáticamente.`,
        'success',
        12000
      );
    } else if (
      isClient &&
      (state.clientActiveCyclesList || []).length === 0 &&
      !state.viewingHistoryCycle &&
      (state.cycleHistory || []).length > 0
    ) {
      state.viewingHistoryCycle = state.cycleHistory[0];
    }

    renderAll();
  } catch (err) {
    if (!silent) {
      showAlert(`❌ Error consultando órdenes de Binance: ${err.message}`, 'error');
    }
  } finally {
    state.isSyncing = false;
  }
}

// Renderizar todas las secciones según la pestaña seleccionada
function renderAll() {
  renderBankTabsBar();
  renderCycleControlCard();
  renderKpis();
  renderOrdersTable();
  renderHistoryTable();
}

// Seleccionar una tarjeta de ciclo independiente (para Clientes con 1 o más ciclos simultáneos de distintos comerciantes)
window.selectClientCycleTab = function (cycleKey) {
  const entry = (state.clientActiveCyclesList || []).find((e) => e.key === cycleKey);
  if (!entry) return;
  state.selectedClientCycleKey = entry.key;
  state.selectedBank = entry.bank || 'Banesco';
  state.viewingHistoryCycle = null;
  renderAll();
};

// Renderizar las pestañas superiores (2 bancos para Operadores; tarjetas independientes por Comerciante/Banco para Clientes)
function renderBankTabsBar() {
  const clientMultiWrap = document.getElementById('clientMultiCyclesWrap');
  const clientMultiNotice = document.getElementById('clientMultiCyclesNotice');
  const clientBar = document.getElementById('clientActiveCyclesBar');
  const operatorBar = document.getElementById('operatorBankTabsBar');

  if (state.userRole === 'CLIENT' && (state.clientActiveCyclesList || []).length > 0 && clientMultiWrap && clientBar) {
    const list = state.clientActiveCyclesList;
    const activeEntry = getActiveClientEntry();
    const activeKey = activeEntry ? activeEntry.key : list[0].key;

    clientMultiWrap.classList.remove('hidden');
    if (operatorBar) operatorBar.classList.add('hidden');

    if (clientMultiNotice) {
      if (list.length >= 2) {
        let totalVesAll = 0;
        let totalClientUsdtAll = 0;
        for (const item of list) {
          const s = item.data && item.data.summary ? item.data.summary : {};
          totalVesAll += Number(s.totalVes || 0);
          totalClientUsdtAll += Number(s.totalClientUsdt || 0);
        }
        clientMultiNotice.classList.remove('hidden');
        clientMultiNotice.innerHTML = `
          <span>⚡ Tienes <strong>${list.length} ciclos activos en simultáneo</strong> — Cada comerciante y banco lleva su control independiente. Haz clic en cada tarjeta para auditarlo.</span>
          <span>Acumulado conjunto: <strong>${formatVes(totalVesAll)}</strong> • <strong>${formatUsdt(totalClientUsdtAll)}</strong></span>
        `;
      } else {
        clientMultiNotice.classList.add('hidden');
      }
    }

    clientBar.innerHTML = list
      .map((item) => {
        const isSelected = item.key === activeKey;
        const s = item.data && item.data.summary ? item.data.summary : {};
        const count = Number(s.orderCount || 0);
        const curVes = Number(s.totalVes || 0);
        const targetVes = Number((item.cycle && item.cycle.targetVes) || 0);
        const feePct = normalizeFeePercent(
          (item.cycle && item.cycle.serviceFeePercent) !== undefined ? item.cycle.serviceFeePercent : s.serviceFeePercent,
          0.425
        );
        const pctTxt = targetVes > 0 ? ` • ${Math.min(100, (curVes / targetVes) * 100).toFixed(1)}%` : '';
        const bankIcon = item.bank === 'Banco de Venezuela' ? '🏛️' : '🏦';
        const bankTitle = item.bank === 'Banco de Venezuela' ? 'Compra BDV' : 'Compra Banesco';
        const rightText = item.syncError
          ? '⚠️ Reconectando'
          : formatUsdt(s.totalUsdtNet || 0);

        return `
          <button type="button" class="client-cycle-tab ${isSelected ? 'active' : ''}" onclick="selectClientCycleTab('${escapeHtml(item.key)}')">
            <div class="bank-tab-left">
              <span class="bank-tab-dot running"></span>
              <div>
                <div class="client-cycle-tab-operator">🛡️ ${escapeHtml(item.operatorName || 'Comerciante')} • ${feePct}%</div>
                <div class="bank-tab-title">${bankIcon} ${bankTitle}</div>
                <div class="client-cycle-tab-meta">
                  ● En Curso (${formatElapsed(item.cycle.startTime)}) • ${count} órd.${pctTxt}
                  ${targetVes > 0 ? `<br/>Meta: <strong>${formatVes(targetVes)}</strong>` : ''}
                </div>
              </div>
            </div>
            <div class="bank-tab-right">${rightText}</div>
          </button>
        `;
      })
      .join('');
    return;
  }

  if (clientMultiWrap) clientMultiWrap.classList.add('hidden');
  if (operatorBar) operatorBar.classList.remove('hidden');

  const tabBanesco = document.getElementById('tabBtnBanesco');
  const tabBDV = document.getElementById('tabBtnBDV');

  tabBanesco.classList.toggle('active', state.selectedBank === 'Banesco');
  tabBDV.classList.toggle('active', state.selectedBank === 'Banco de Venezuela');

  // Estado Banesco
  const cBan = state.activeCycles['Banesco'];
  const dBan = state.cyclesData['Banesco'];
  const dotBan = document.getElementById('tabDotBanesco');
  const subBan = document.getElementById('tabSubBanesco');
  const statsBan = document.getElementById('tabStatsBanesco');

  if (cBan) {
    dotBan.className = 'bank-tab-dot running';
    const count = dBan && dBan.summary ? dBan.summary.orderCount : 0;
    subBan.textContent = `● En Curso (${formatElapsed(cBan.startTime)}) • ${count} órdenes`;
    statsBan.textContent = formatUsdt(dBan && dBan.summary ? dBan.summary.totalUsdtNet : 0);
  } else {
    dotBan.className = 'bank-tab-dot';
    subBan.textContent = 'Ciclo Inactivo';
    statsBan.textContent = '0.00 USDT';
  }

  // Estado Banco de Venezuela
  const cBdv = state.activeCycles['Banco de Venezuela'];
  const dBdv = state.cyclesData['Banco de Venezuela'];
  const dotBdv = document.getElementById('tabDotBDV');
  const subBdv = document.getElementById('tabSubBDV');
  const statsBdv = document.getElementById('tabStatsBDV');

  if (cBdv) {
    dotBdv.className = 'bank-tab-dot running';
    const count = dBdv && dBdv.summary ? dBdv.summary.orderCount : 0;
    subBdv.textContent = `● En Curso (${formatElapsed(cBdv.startTime)}) • ${count} órdenes`;
    statsBdv.textContent = formatUsdt(dBdv && dBdv.summary ? dBdv.summary.totalUsdtNet : 0);
  } else {
    dotBdv.className = 'bank-tab-dot';
    subBdv.textContent = 'Ciclo Inactivo';
    statsBdv.textContent = '0.00 USDT';
  }
}

// Renderizar tarjeta de control del ciclo de la pestaña activa
function renderCycleControlCard() {
  const activeEntry = getActiveClientEntry();
  const bank = (state.userRole === 'CLIENT' && activeEntry) ? activeEntry.bank : state.selectedBank;
  const activeCycle = getCurrentActiveCycle();
  const isAdmin = isOperatorRole();

  const clientOpSuffix = (!isAdmin && activeCycle && activeCycle.operatorName)
    ? ` (${activeCycle.operatorName})`
    : '';

  document.getElementById('cycleCardTitle').textContent = isAdmin
    ? `⏱️ Control de Ciclo — ${bank}`
    : `⏱️ MIS COMPRAS EN CURSO — ${bank}${clientOpSuffix}`;
  document.getElementById('cycleCardDesc').innerHTML = isAdmin
    ? `Contabiliza todas tus compras de USDT pagadas por <strong>${bank}</strong> de forma independiente. Puedes tener Banesco y Banco de Venezuela activos al mismo tiempo.`
    : `Aquí puedes ver en tiempo real las compras de USDT procesadas a tu nombre por <strong>${bank}</strong>${activeCycle && activeCycle.operatorName ? ` con <strong>${escapeHtml(activeCycle.operatorName)}</strong>` : ''}.`;
  document.getElementById('btnStartCycle').textContent = `▶ INICIAR CICLO (${bank.toUpperCase()})`;

  const inactiveView = document.getElementById('cycleInactiveView');
  const clientNoCycleView = document.getElementById('clientNoCycleView');
  const activeView = document.getElementById('cycleActiveView');
  const completedBanner = document.getElementById('cycleCompletedBanner');
  const adminActions = document.getElementById('adminCycleActions');
  const stateBadge = document.getElementById('cycleStateBadge');

  if (activeCycle) {
    inactiveView.classList.add('hidden');
    if (clientNoCycleView) clientNoCycleView.classList.add('hidden');
    if (completedBanner) completedBanner.classList.add('hidden');
    activeView.classList.remove('hidden');
    if (adminActions) adminActions.classList.toggle('hidden', !isAdmin);

    stateBadge.className = 'badge badge-active badge-live-blink';
    stateBadge.textContent = '● En Curso';

    document.getElementById('activeCycleName').textContent = isAdmin
      ? activeCycle.name
      : `Compra en Curso — ${activeCycle.operatorName || 'Comerciante'} (${formatDateTime(activeCycle.startTime)})`;

    const opWrapEl = document.getElementById('activeCycleOperatorWrap');
    const opNameEl = document.getElementById('activeCycleOperatorName');
    if (opWrapEl && opNameEl) {
      const showOp = !isAdmin && Boolean(activeCycle.operatorName);
      opWrapEl.classList.toggle('hidden', !showOp);
      if (showOp) opNameEl.textContent = activeCycle.operatorName;
    }

    const clientWrapEl = document.getElementById('activeCycleClientWrap');
    if (clientWrapEl) {
      clientWrapEl.classList.toggle('hidden', !isAdmin);
    }
    const clientNameEl = document.getElementById('activeCycleClientName');
    if (clientNameEl) {
      clientNameEl.textContent = activeCycle.clientName || 'General';
    }

    const feeTextEl = document.getElementById('activeCycleFeeText');
    const bankData = getCurrentActiveData();
    const activeFee = normalizeFeePercent(
      activeCycle.serviceFeePercent !== undefined
        ? activeCycle.serviceFeePercent
        : (bankData.summary && bankData.summary.serviceFeePercent),
      state.defaultServiceFeePercent
    );
    if (feeTextEl) {
      feeTextEl.textContent = `${activeFee}%`;
    }

    const spreadWrapEl = document.getElementById('activeCycleSpreadWrap');
    const spreadTextEl = document.getElementById('activeCycleSpreadText');
    if (spreadWrapEl && spreadTextEl) {
      const activeSpread = isAdmin
        ? Number(activeCycle.priceSpreadVes !== undefined ? activeCycle.priceSpreadVes : ((bankData.summary && bankData.summary.priceSpreadVes) || 0))
        : 0;
      const showSp = isAdmin && activeSpread > 0;
      spreadWrapEl.classList.toggle('hidden', !showSp);
      if (showSp) {
        spreadTextEl.textContent = `🔒 +Bs. ${fmtVes.format(activeSpread)}/USDT`;
      }
    }

    const targetWrapEl = document.getElementById('activeCycleTargetWrap');
    const targetTextEl = document.getElementById('activeCycleTargetText');
    const targetProgEl = document.getElementById('activeCycleTargetProgress');
    if (targetWrapEl && targetTextEl && targetProgEl) {
      const targetVes = Number(activeCycle.targetVes || 0);
      if (targetVes > 0) {
        const currentVes = Number((bankData.summary && bankData.summary.totalVes) || 0);
        const pct = Math.min(100, (currentVes / targetVes) * 100);
        const remVes = Math.max(0, targetVes - currentVes);
        targetWrapEl.classList.remove('hidden');
        targetTextEl.textContent = formatVes(targetVes);
        targetProgEl.textContent = remVes <= 0.01
          ? `✅ 100% Completado`
          : `${pct.toFixed(1)}% • Faltan ${formatVes(remVes)}`;
      } else {
        targetWrapEl.classList.add('hidden');
      }
    }

    document.getElementById('activeCycleStartText').textContent = formatDateTime(activeCycle.startTime);
    document.getElementById('activeCycleElapsed').textContent = formatElapsed(activeCycle.startTime);
  } else {
    activeView.classList.add('hidden');
    const editBox = document.getElementById('activeCycleEditBox');
    if (editBox) editBox.classList.add('hidden');
    const histCycle = state.viewingHistoryCycle;

    if (histCycle && completedBanner) {
      completedBanner.classList.remove('hidden');
      const completedAdminActs = document.getElementById('completedCycleAdminActions');
      if (completedAdminActs) {
        completedAdminActs.classList.toggle('hidden', !isAdmin || Boolean(histCycle.isMerged));
      }
      const hs = histCycle.summary || {};
      const histFee = normalizeFeePercent(
        histCycle.serviceFeePercent !== undefined ? histCycle.serviceFeePercent : hs.serviceFeePercent,
        0.425
      );
      const totalNet = Number(hs.totalUsdtNet || 0);
      const myComm = hs.totalMyCommissionUsdt !== undefined ? Number(hs.totalMyCommissionUsdt) : totalNet * (histFee / 100);
      const clientUsdt = hs.totalClientUsdt !== undefined ? Number(hs.totalClientUsdt) : Math.max(0, totalNet - myComm);

      const completedOpWrap = document.getElementById('completedCycleOperatorWrap');
      const completedOpName = document.getElementById('completedCycleOperatorName');
      if (completedOpWrap && completedOpName) {
        const showCompOp = !isAdmin && Boolean(histCycle.operatorName);
        completedOpWrap.classList.toggle('hidden', !showCompOp);
        if (showCompOp) completedOpName.textContent = histCycle.operatorName;
      }

      const completedClientWrap = document.getElementById('completedCycleClientWrap');
      if (completedClientWrap) {
        completedClientWrap.classList.toggle('hidden', !isAdmin);
      }
      const completedFeeEl = document.getElementById('completedCycleFeeText');
      if (completedFeeEl) completedFeeEl.textContent = `${histFee}%`;

      document.getElementById('completedCycleClientName').textContent = histCycle.clientName || 'General';
      document.getElementById('completedCycleVes').textContent = formatVes(hs.totalVes || 0);
      document.getElementById('completedCycleClientUsdt').textContent = formatUsdt(clientUsdt);
      document.getElementById('completedCycleEndText').textContent = formatDateTime(histCycle.endTime);

      stateBadge.className = 'badge badge-active';
      stateBadge.textContent = histCycle.isMerged ? '🔀 FACTURA FUSIONADA' : '✅ CICLO DE COMPRA COMPLETADO';
    } else {
      if (completedBanner) completedBanner.classList.add('hidden');
      stateBadge.className = 'badge badge-neutral';
      stateBadge.textContent = 'Inactivo';
    }

    if (isAdmin) {
      inactiveView.classList.remove('hidden');
      if (clientNoCycleView) clientNoCycleView.classList.add('hidden');
    } else {
      inactiveView.classList.add('hidden');
      if (clientNoCycleView) {
        clientNoCycleView.classList.toggle('hidden', Boolean(histCycle));
      }
    }
  }
}

// Obtener datos que deben mostrarse actualmente en los KPIs y Tabla
function getDisplayedData() {
  const activeEntry = getActiveClientEntry();
  const bank = (state.userRole === 'CLIENT' && activeEntry) ? activeEntry.bank : state.selectedBank;
  const activeCycle = getCurrentActiveCycle();

  if (activeCycle) {
    const bankData = getCurrentActiveData();
    const labelOp = (state.userRole === 'CLIENT' && activeCycle.operatorName)
      ? `${bank} • ${activeCycle.operatorName}`
      : bank;
    const feePercent = normalizeFeePercent(
      activeCycle.serviceFeePercent !== undefined
        ? activeCycle.serviceFeePercent
        : (bankData.summary && bankData.summary.serviceFeePercent),
      state.defaultServiceFeePercent
    );
    return {
      bankName: bank,
      bankLabel: labelOp,
      isHistory: false,
      serviceFeePercent: feePercent,
      summary: bankData.summary || {},
      orders: bankData.orders || [],
      detectedMethods: bankData.detectedMethods || {}
    };
  }

  if (state.viewingHistoryCycle) {
    const h = state.viewingHistoryCycle;
    const feePercent = normalizeFeePercent(
      h.serviceFeePercent !== undefined ? h.serviceFeePercent : (h.summary && h.summary.serviceFeePercent),
      0.425
    );
    return {
      bankName: h.payMethod || bank,
      bankLabel: `${h.payMethod || bank} — Historial: ${h.name}`,
      isHistory: true,
      serviceFeePercent: feePercent,
      summary: h.summary || {},
      orders: h.orders || [],
      detectedMethods: {}
    };
  }

  const startFeeSel = document.getElementById('cycleFeePercentSelect');
  const selectedIdleFee = normalizeFeePercent(
    startFeeSel ? startFeeSel.value : state.defaultServiceFeePercent,
    state.defaultServiceFeePercent
  );

  return {
    bankName: bank,
    bankLabel: bank,
    isHistory: false,
    serviceFeePercent: selectedIdleFee,
    summary: {},
    orders: [],
    detectedMethods: {}
  };
}

// Renderizar las 5 tarjetas de KPIs
function renderKpis() {
  const { bankName, bankLabel, isHistory, serviceFeePercent, summary } = getDisplayedData();
  const s = summary || {};
  const upperBank = String(bankName || state.selectedBank).toUpperCase();
  const isOperator = isOperatorRole();
  const feePercent = normalizeFeePercent(
    s.serviceFeePercent !== undefined ? s.serviceFeePercent : serviceFeePercent,
    0.425
  );
  const feeRate = feePercent / 100;

  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));

  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * feeRate;
  const totalMyCommissionVes = s.totalMyCommissionVes !== undefined
    ? Number(s.totalMyCommissionVes)
    : totalMyCommissionUsdt * avgRateGross;

  const totalClientUsdt = s.totalClientUsdt !== undefined
    ? Number(s.totalClientUsdt)
    : Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
  const avgRateClient = s.avgRateClient !== undefined
    ? Number(s.avgRateClient)
    : (totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0);

  document.getElementById('kpiVesTitle').textContent = `TOTAL VES PAGADOS (${upperBank})`;
  document.getElementById('kpiUsdtTitle').textContent = `NETO COMPRADO (${upperBank})`;

  const clientFeeLabelEl = document.getElementById('kpiClientFeeLabel');
  if (clientFeeLabelEl) clientFeeLabelEl.textContent = `${feePercent}%`;

  const myCommLabelEl = document.getElementById('kpiMyCommLabel');
  if (myCommLabelEl) myCommLabelEl.textContent = `COMISIÓN X SERVICIO (${feePercent}%)`;

  document.getElementById('kpiTotalVes').textContent = formatVes(totalVes);

  const breakdownEl = document.getElementById('kpiOrdersBreakdown');
  const activeCycle = getCurrentActiveCycle();
  const cycleTargetVes = Number(s.targetVes || (activeCycle && activeCycle.targetVes) || 0);
  const targetSuffix = cycleTargetVes > 0
    ? ` • Cantidad total: <strong>${formatVes(cycleTargetVes)}</strong>`
    : '';

  if (s.paidPendingCount > 0) {
    breakdownEl.innerHTML = `En <strong>${s.orderCount || 0}</strong> órdenes (<strong>${s.completedCount || 0}</strong> completadas, <strong class="text-gold">${s.paidPendingCount} en liberación</strong>)${targetSuffix}`;
  } else {
    breakdownEl.innerHTML = `En <strong>${s.orderCount || 0}</strong> órdenes completadas (${escapeHtml(bankLabel)})${targetSuffix}`;
  }

  document.getElementById('kpiTotalUsdtNet').textContent = formatUsdt(totalUsdtNet);
  document.getElementById('kpiTotalUsdtGross').textContent = formatUsdt(totalUsdtGross);
  document.getElementById('kpiTotalClientUsdt').textContent = formatUsdt(totalClientUsdt);

  document.getElementById('kpiTotalCommissionUsdt').textContent = `${fmtCommUsdt.format(totalCommissionUsdt)} USDT`;
  document.getElementById('kpiTotalCommissionVes').textContent = formatVes(totalCommissionVes);
  document.getElementById('kpiTotalMyCommissionUsdt').textContent = `${fmtCommUsdt.format(totalMyCommissionUsdt)} USDT`;
  document.getElementById('kpiTotalMyCommissionVes').textContent = formatVes(totalMyCommissionVes);

  // Ganancia extra oculta (+Bs/USDT manual) — visible para Operadores (ADMIN y COMERCIANTES), oculta al Cliente
  const spreadDiv = document.getElementById('kpiSpreadDivider');
  const spreadRow = document.getElementById('kpiSpreadRow');
  if (spreadDiv && spreadRow) {
    const spreadVesUnit = Number(s.priceSpreadVes || (activeCycle && activeCycle.priceSpreadVes) || 0);
    const spreadProfitUsdt = Number(s.totalSpreadProfitUsdt || 0);
    const spreadProfitVes = Number(s.totalSpreadProfitVes || 0);
    const hasSpread = spreadVesUnit > 0 || spreadProfitUsdt > 0;
    const showSpread = isOperator && hasSpread;

    spreadDiv.classList.toggle('hidden', !showSpread);
    spreadRow.classList.toggle('hidden', !showSpread);

    if (showSpread) {
      const realProfitUsdt = s.totalRealProfitUsdt !== undefined
        ? Number(s.totalRealProfitUsdt)
        : (totalMyCommissionUsdt + spreadProfitUsdt);
      const realProfitVes = s.totalRealProfitVes !== undefined
        ? Number(s.totalRealProfitVes)
        : (totalMyCommissionVes + spreadProfitVes);

      const spLabelEl = document.getElementById('kpiSpreadLabel');
      const spUsdtEl = document.getElementById('kpiSpreadProfitUsdt');
      const spVesEl = document.getElementById('kpiSpreadProfitVes');
      const realUsdtEl = document.getElementById('kpiTotalRealProfitUsdt');
      const realVesEl = document.getElementById('kpiTotalRealProfitVes');
      if (spLabelEl) {
        spLabelEl.textContent = spreadVesUnit > 0
          ? `🔒 EXTRA (+${fmtVes.format(spreadVesUnit)} Bs/USDT)`
          : `🔒 EXTRA (+Bs/USDT)`;
      }
      if (spUsdtEl) spUsdtEl.textContent = `+${fmtCommUsdt.format(spreadProfitUsdt)} USDT`;
      if (spVesEl) spVesEl.textContent = formatVes(spreadProfitVes);
      if (realUsdtEl) realUsdtEl.textContent = `${fmtCommUsdt.format(realProfitUsdt)} USDT`;
      if (realVesEl) realVesEl.textContent = formatVes(realProfitVes);
    }
  }

  document.getElementById('kpiAvgRateGross').textContent = `${formatVes(avgRateGross)} / USDT`;
  document.getElementById('kpiAvgRateNet').textContent = formatVes(avgRateNet);
  document.getElementById('kpiAvgRateClient').textContent = formatVes(avgRateClient);
}

// Renderizar tabla de órdenes de la pestaña actual
function renderOrdersTable() {
  const { bankName, bankLabel, orders: rawOrders } = getDisplayedData();
  const bank = bankName || state.selectedBank;
  const activeCycle = getCurrentActiveCycle();

  document.getElementById('ordersTableTitle').textContent = `📋 Detalle de Compras USDT — ${bankLabel}`;
  const infoEl = document.getElementById('detectedMethodsInfo');

  if (activeCycle) {
    const opInfo = (state.userRole === 'CLIENT' && activeCycle.operatorName)
      ? ` (${activeCycle.operatorName})`
      : '';
    infoEl.textContent = `Contabilizando compras de ${bank}${opInfo} desde ${formatDateTime(activeCycle.startTime)}.`;
  } else if (state.viewingHistoryCycle) {
    const h = state.viewingHistoryCycle;
    infoEl.textContent = `Viendo ciclo guardado "${h.name}" (${formatDateTime(h.startTime)} — ${formatDateTime(h.endTime)}).`;
  } else {
    infoEl.textContent = `El ciclo de ${bank} está inactivo. Pulsa "Iniciar Ciclo" arriba para comenzar a contar.`;
  }

  const tbody = document.getElementById('ordersTableBody');
  const query = (document.getElementById('searchOrderInput').value || '').trim().toLowerCase();

  const orders = (rawOrders || []).filter((o) => {
    if (!query) return true;
    return (
      String(o.orderNumber).toLowerCase().includes(query) ||
      String(o.counterPartNickName).toLowerCase().includes(query) ||
      String(o.payMethodName).toLowerCase().includes(query)
    );
  });

  if (orders.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" class="empty-row">
          ${activeCycle ? `Aún no hay compras de USDT por ${bank} en este ciclo.` : `Inicia el ciclo de ${bank} para contabilizar tus compras de Binance P2P.`}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = orders
    .map((o) => {
      const statusBadge = o.isCompleted
        ? `<span class="badge badge-active">✅ COMPLETADA</span>`
        : `<span class="badge badge-pending">⏳ PAGADA (Liberando)</span>`;

      return `
        <tr>
          <td>${formatDateTime(o.createTime)}</td>
          <td><code>${o.orderNumber}</code></td>
          <td><strong>${escapeHtml(o.counterPartNickName)}</strong></td>
          <td><span class="badge badge-banesco">${escapeHtml(o.payMethodName)}</span></td>
          <td>${statusBadge}</td>
          <td class="text-right">${fmtVes.format(o.unitPrice)}</td>
          <td class="text-right text-gold">
            <strong>${formatVes(o.totalVes)}</strong>
            ${o.isCappedToTarget ? `<br/><small class="text-muted" title="Ajustado al monto exacto del cliente">(De ${formatVes(o.originalTotalVes)})</small>` : ''}
          </td>
          <td class="text-right">${fmtUsdt.format(o.amountUsdt)} USDT</td>
          <td class="text-right text-danger">
            ${fmtCommUsdt.format(o.commissionUsdt)} USDT
            <br/><small class="text-muted">(${formatVes(o.commissionVes)})</small>
          </td>
          <td class="text-right text-success"><strong>${fmtUsdt.format(o.netUsdt)} USDT</strong></td>
        </tr>
      `;
    })
    .join('');
}

// Renderizar tabla de historial de ciclos cerrados
function renderHistoryTable() {
  const tbody = document.getElementById('historyTableBody');
  const list = state.cycleHistory || [];
  const isAdmin = isOperatorRole();

  const mergePanel = document.getElementById('mergeCyclesPanel');
  if (isAdmin && mergePanel && !mergePanel.classList.contains('hidden')) {
    populateMergeSelectors();
    updateMergePreview();
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="13" class="empty-row">${isAdmin ? 'No hay ciclos guardados todavía.' : 'Aún no tienes ciclos finalizados registrados a tu nombre.'}</td>
      </tr>
    `;
    return;
  }

  const anyActiveCycle = hasAnyActiveCycle();

  tbody.innerHTML = list
    .map((c) => {
      const s = c.summary || {};
      const feePercent = normalizeFeePercent(
        c.serviceFeePercent !== undefined ? c.serviceFeePercent : s.serviceFeePercent,
        0.425
      );
      const feeRate = feePercent / 100;
      const netUsdt = Number(s.totalUsdtNet || 0);
      const avgRate = Number(s.avgRateGross || 0);
      const myCommUsdt = s.totalMyCommissionUsdt !== undefined
        ? Number(s.totalMyCommissionUsdt)
        : netUsdt * feeRate;
      const myCommVes = s.totalMyCommissionVes !== undefined
        ? Number(s.totalMyCommissionVes)
        : myCommUsdt * avgRate;

      const spreadUnitVes = isAdmin ? Number(c.priceSpreadVes !== undefined ? c.priceSpreadVes : (s.priceSpreadVes || 0)) : 0;
      const spreadUsdt = isAdmin ? Number(s.totalSpreadProfitUsdt || 0) : 0;
      const spreadVes = isAdmin ? Number(s.totalSpreadProfitVes || 0) : 0;
      const realProfitUsdt = myCommUsdt + spreadUsdt;
      const realProfitVes = myCommVes + spreadVes;
      const spreadBtnHtml = isAdmin
        ? `<br/><button type="button" class="btn-spread-inline ${spreadUnitVes > 0 ? 'has-spread' : ''}" onclick="editSavedCycleSpread('${escapeHtml(c.id)}')" title="Agregar o editar Bs. extra por USDT en cada compra de esta factura (Ej: 0,50, 1, 2, 3 o 0 para quitar)">🔒 ${spreadUnitVes > 0 ? `+${fmtVes.format(spreadUnitVes)} Bs ✏️` : '+Bs/USDT'}</button>`
        : '';
      const spreadHistoryHtml = (isAdmin && spreadUsdt > 0)
        ? `<br/><div class="spread-history-tag" title="Ganancia extra (+${fmtVes.format(spreadUnitVes)} Bs/USDT): +${fmtCommUsdt.format(spreadUsdt)} USDT (${formatVes(spreadVes)}) • Total real combinado: +${fmtCommUsdt.format(realProfitUsdt)} USDT (${formatVes(realProfitVes)})">+${fmtCommUsdt.format(spreadUsdt)} extra • Real: +${fmtCommUsdt.format(realProfitUsdt)} USDT</div>`
        : '';

      const verBtn = anyActiveCycle
        ? `<button class="btn-chip btn-chip-disabled" disabled title="Hay un ciclo en curso. Finalízalo antes de ver ciclos anteriores en pantalla">🔒 En ciclo</button>`
        : `<button class="btn-chip" onclick="viewSavedCycle('${escapeHtml(c.id)}')">👁️ Ver</button>`;

      const editVesBtn = isAdmin
        ? `<button type="button" class="btn-edit-ves-inline" onclick="editSavedCycleVes('${escapeHtml(c.id)}')" title="Editar VES Pagados si lo escribiste mal y recalcular todo el ciclo">✏️</button>`
        : '';

      const feeControlHtml = isAdmin
        ? `<br/><select class="fee-select-inline" onchange="changeSavedCycleFee('${escapeHtml(c.id)}', this.value)" title="Modificar % de comisión de servicio de esta factura finalizada">
            <option value="0.425" ${Math.abs(feePercent - 0.425) < 1e-6 ? 'selected' : ''}>0.425%</option>
            <option value="0.325" ${Math.abs(feePercent - 0.325) < 1e-6 ? 'selected' : ''}>0.325%</option>
            <option value="0.2" ${Math.abs(feePercent - 0.2) < 1e-6 ? 'selected' : ''}>0.2%</option>
          </select>`
        : `<br/><span class="fee-pill-readonly">${feePercent}%</span>`;

      const delBtn = isAdmin
        ? `<button class="btn-chip" onclick="deleteSavedCycle('${escapeHtml(c.id)}')" title="Eliminar ciclo">🗑️</button>`
        : '';

      const mergedTag = c.isMerged ? `<span class="badge badge-merged">🔀 Fusión</span>` : '';
      const operatorSubTag = (!isAdmin && c.operatorName)
        ? `<br/><span class="badge-operator-mini">🛡️ ${escapeHtml(c.operatorName)}</span>`
        : '';

      return `
        <tr>
          <td><strong>${escapeHtml(c.name)}</strong>${mergedTag}</td>
          <td><span class="badge badge-neutral">👤 ${escapeHtml(c.clientName || 'General')}</span>${operatorSubTag}</td>
          <td>${formatDateTime(c.startTime)}</td>
          <td>${formatDateTime(c.endTime)}</td>
          <td><span class="badge badge-banesco">${escapeHtml(c.payMethod || 'Banesco')}</span></td>
          <td class="text-center">${s.orderCount || 0}</td>
          <td class="text-right text-gold" style="white-space: nowrap;">
            <strong>${formatVes(s.totalVes)}</strong>${editVesBtn}
          </td>
          <td class="text-right">${formatUsdt(s.totalUsdtGross)}</td>
          <td class="text-right text-danger">${fmtCommUsdt.format(s.totalCommissionUsdt || 0)} USDT</td>
          <td class="text-right text-success"><strong>${formatUsdt(s.totalUsdtNet)}</strong></td>
          <td class="text-right text-profit">
            <strong>+${fmtCommUsdt.format(myCommUsdt)} USDT</strong>
            <br/><small class="text-muted">(${formatVes(myCommVes)})</small>
            ${feeControlHtml}
            ${spreadBtnHtml}
            ${spreadHistoryHtml}
          </td>
          <td class="text-right">${formatVes(s.avgRateGross)}</td>
          <td class="text-center">
            <div class="actions-cell">
              ${verBtn}
              <button class="btn-chip" onclick="exportSavedCycleInvoice('${escapeHtml(c.id)}')" title="Descargar Factura Estilo Fiscal de este ciclo">🧾 Factura</button>
              <button class="btn-chip" onclick="exportSavedCycleExcel('${escapeHtml(c.id)}')" title="Descargar Excel de este ciclo">📊 Excel</button>
              ${delBtn}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// Rellenar selectores del panel de fusión de 2 facturas
function populateMergeSelectors() {
  const sel1 = document.getElementById('mergeCycleSelect1');
  const sel2 = document.getElementById('mergeCycleSelect2');
  const feeSel = document.getElementById('mergeFeePercentSelect');
  if (!sel1 || !sel2) return;

  const list = state.cycleHistory || [];
  const prev1 = sel1.value;
  const prev2 = sel2.value;

  const buildOption = (c) => {
    const s = c.summary || {};
    const feePct = normalizeFeePercent(
      c.serviceFeePercent !== undefined ? c.serviceFeePercent : s.serviceFeePercent,
      0.425
    );
    return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} • ${escapeHtml(c.payMethod || 'Banesco')} • ${formatVes(s.totalVes || 0)} • ${fmtUsdt.format(s.totalUsdtNet || 0)} USDT (${feePct}%)</option>`;
  };

  const optionsHtml = list.map(buildOption).join('');
  sel1.innerHTML = `<option value="">-- Selecciona la primera factura --</option>${optionsHtml}`;
  sel2.innerHTML = `<option value="">-- Selecciona la segunda factura --</option>${optionsHtml}`;

  if (prev1 && list.some((c) => c.id === prev1)) {
    sel1.value = prev1;
  } else if (list.length >= 1) {
    sel1.value = list[0].id;
  }

  if (prev2 && list.some((c) => c.id === prev2) && prev2 !== sel1.value) {
    sel2.value = prev2;
  } else if (list.length >= 2) {
    sel2.value = list[1].id;
  }

  const c1 = list.find((c) => c.id === sel1.value);
  if (c1 && feeSel) {
    const fee1 = normalizeFeePercent(
      c1.serviceFeePercent !== undefined ? c1.serviceFeePercent : (c1.summary && c1.summary.serviceFeePercent),
      state.defaultServiceFeePercent
    );
    feeSel.value = String(fee1);
  }
}

// Actualizar vista previa en vivo al fusionar 2 facturas
function updateMergePreview() {
  const sel1 = document.getElementById('mergeCycleSelect1');
  const sel2 = document.getElementById('mergeCycleSelect2');
  const feeSel = document.getElementById('mergeFeePercentSelect');
  const previewBox = document.getElementById('mergePreviewBox');
  if (!sel1 || !sel2 || !previewBox) return;

  const id1 = sel1.value;
  const id2 = sel2.value;
  if (!id1 || !id2 || id1 === id2) {
    previewBox.classList.add('hidden');
    return;
  }

  const c1 = (state.cycleHistory || []).find((c) => c.id === id1);
  const c2 = (state.cycleHistory || []).find((c) => c.id === id2);
  if (!c1 || !c2) {
    previewBox.classList.add('hidden');
    return;
  }

  const s1 = c1.summary || {};
  const s2 = c2.summary || {};
  const feePct = normalizeFeePercent(feeSel ? feeSel.value : 0.425, 0.425);
  const feeRate = feePct / 100;

  const totalVes = Number(s1.totalVes || 0) + Number(s2.totalVes || 0);
  const totalGross = Number(s1.totalUsdtGross || 0) + Number(s2.totalUsdtGross || 0);
  const totalComm = Number(s1.totalCommissionUsdt || 0) + Number(s2.totalCommissionUsdt || 0);
  const totalNet = totalGross > 0 ? Math.max(0, totalGross - totalComm) : (Number(s1.totalUsdtNet || 0) + Number(s2.totalUsdtNet || 0));
  const avgRate = totalGross > 0 ? totalVes / totalGross : 0;
  const serviceComm = totalNet * feeRate;
  const clientUsdt = Math.max(0, totalNet - serviceComm);
  const totalOrders = Number(s1.orderCount || (c1.orders && c1.orders.length) || 0) + Number(s2.orderCount || (c2.orders && c2.orders.length) || 0);
  const isOp = isOperatorRole();
  const totalSpreadUsdt = isOp ? (Number(s1.totalSpreadProfitUsdt || 0) + Number(s2.totalSpreadProfitUsdt || 0)) : 0;
  const spreadPreviewHtml = (isOp && totalSpreadUsdt > 0)
    ? `<div class="merge-preview-item" style="background:#ecfdf5; border-color:#6ee7b7;"><span style="color:#065f46;">🔒 Extra (+Bs) / Real</span><strong style="color:#047857;">+${fmtCommUsdt.format(totalSpreadUsdt)} / +${fmtCommUsdt.format(serviceComm + totalSpreadUsdt)} USDT</strong></div>`
    : '';

  const differentClient = (c1.clientName || 'General').toLowerCase() !== (c2.clientName || 'General').toLowerCase();
  const warnHtml = differentClient
    ? `<div style="margin-bottom:8px; color:#b45309; font-weight:700;">⚠️ Aviso: Estas dos facturas pertenecen a clientes distintos (${escapeHtml(c1.clientName || 'General')} y ${escapeHtml(c2.clientName || 'General')}). Aun así puedes fusionarlas si lo deseas.</div>`
    : '';

  previewBox.innerHTML = `
    ${warnHtml}
    <strong>Vista Previa de la Factura Fusionada (Comisión ${feePct}%):</strong>
    <div class="merge-preview-grid">
      <div class="merge-preview-item"><span>Total VES Pagados</span><strong class="text-gold">${formatVes(totalVes)}</strong></div>
      <div class="merge-preview-item"><span>USDT Netos</span><strong class="text-success">${formatUsdt(totalNet)}</strong></div>
      <div class="merge-preview-item"><span>Comisión (${feePct}%)</span><strong class="text-profit">${fmtCommUsdt.format(serviceComm)} USDT</strong></div>
      <div class="merge-preview-item"><span>Enviar al Cliente</span><strong style="color:#0369a1;">${formatUsdt(clientUsdt)}</strong></div>
      <div class="merge-preview-item"><span>Tasa Promedio</span><strong>${formatVes(avgRate)}</strong></div>
      <div class="merge-preview-item"><span>Órdenes Estimadas</span><strong>${totalOrders} órd.</strong></div>
      ${spreadPreviewHtml}
    </div>
  `;
  previewBox.classList.remove('hidden');
}

// Modificar % de comisión de servicio (0.425%, 0.325% o 0.2%) de una factura ya finalizada
window.changeSavedCycleFee = async function (cycleId, newFeeStr) {
  const feePercent = normalizeFeePercent(newFeeStr, 0.425);
  try {
    const res = await apiFetch('/api/cycle/history-update', {
      method: 'POST',
      body: JSON.stringify({ cycleId, serviceFeePercent: feePercent })
    });
    state.cycleHistory = res.cycleHistory || state.cycleHistory;
    if (state.viewingHistoryCycle && state.viewingHistoryCycle.id === cycleId && res.updatedCycle) {
      state.viewingHistoryCycle = res.updatedCycle;
    }
    renderAll();
    showAlert(`✅ ${res.message || `Comisión actualizada a ${feePercent}%.`}`, 'success');
  } catch (err) {
    renderHistoryTable();
    showAlert(`❌ Error actualizando % de comisión: ${err.message}`, 'error');
  }
};

// Agregar o editar recargo manual en Bs./USDT a cada compra de una factura guardada (ADMIN y COMERCIANTES)
window.editSavedCycleSpread = async function (cycleId) {
  if (!isOperatorRole()) return;
  const found = (state.cycleHistory || []).find((c) => c.id === cycleId);
  if (!found) return;

  const s = found.summary || {};
  const curSpread = Number(found.priceSpreadVes !== undefined ? found.priceSpreadVes : (s.priceSpreadVes || 0));
  const rawInput = prompt(
    `🔒 Recargo extra en Bs. por USDT para la factura "${found.name}":\n\nEscribe cuántos Bs. sumar a la tasa de CADA compra (ej: 0,50, 1, 2, 3) o escribe 0 para volver a las tasas reales de Binance.\nSe recalcularán automáticamente todas las compras, USDT Comprados, Tasa Promedio, Comisión %, Factura y Excel:`,
    curSpread > 0 ? fmtVes.format(curSpread) : '0,50'
  );
  if (rawInput === null) return;

  const parsedSpread = parseSpreadVesInput(rawInput);
  if (parsedSpread === null) {
    showAlert('⚠️ Ingresa un monto válido en Bs. mayor o igual a 0 (ej: 0,50, 1, 2, 3 o 0).', 'info');
    return;
  }

  try {
    const res = await apiFetch('/api/cycle/history-update', {
      method: 'POST',
      body: JSON.stringify({ cycleId, priceSpreadVes: parsedSpread })
    });
    state.cycleHistory = res.cycleHistory || state.cycleHistory;
    if (state.viewingHistoryCycle && state.viewingHistoryCycle.id === cycleId && res.updatedCycle) {
      state.viewingHistoryCycle = res.updatedCycle;
    }
    renderAll();
    showAlert(`✅ ${res.message || 'Factura recalculada correctamente.'}`, 'success');
  } catch (err) {
    showAlert(`❌ Error aplicando +Bs/USDT: ${err.message}`, 'error');
  }
};

// Editar VES Pagados de un ciclo guardado en el historial y recalcular todo el ciclo
window.editSavedCycleVes = async function (cycleId) {
  const found = (state.cycleHistory || []).find((c) => c.id === cycleId);
  if (!found) return;

  const currentVes = Number((found.summary && found.summary.totalVes) || found.targetVes || 0);
  const rawInput = prompt(
    `Editar VES Pagados del ciclo "${found.name}":\n\nIngresa el monto correcto en Bs. para recalcular automáticamente USDT Bruto, Comisión Binance, USDT Netos, Comisión de Servicio y Tasa:`,
    fmtVes.format(currentVes)
  );
  if (rawInput === null) return;

  const newTotalVes = parseFlexibleVesAmount(rawInput);
  if (!newTotalVes || newTotalVes <= 0) {
    showAlert('⚠️ Ingresa un monto en Bs. válido mayor a 0.', 'info');
    return;
  }

  try {
    const res = await apiFetch('/api/cycle/history-update', {
      method: 'POST',
      body: JSON.stringify({ cycleId, totalVes: newTotalVes })
    });
    state.cycleHistory = res.cycleHistory || state.cycleHistory;
    if (state.viewingHistoryCycle && state.viewingHistoryCycle.id === cycleId && res.updatedCycle) {
      state.viewingHistoryCycle = res.updatedCycle;
    }
    renderAll();
    showAlert(`✅ ${res.message || 'VES Pagados actualizado y ciclo recalculado.'}`, 'success');
  } catch (err) {
    showAlert(`❌ Error actualizando VES Pagados: ${err.message}`, 'error');
  }
};

// Ver el detalle de un ciclo guardado en el historial (solo permitido cuando no hay ciclos corriendo)
window.viewSavedCycle = function (cycleId) {
  if (hasAnyActiveCycle()) {
    showAlert('⚠️ No puedes abrir un ciclo antiguo mientras hay un ciclo en curso para no borrar de pantalla los datos actuales.', 'info');
    return;
  }

  const found = (state.cycleHistory || []).find((c) => c.id === cycleId);
  if (!found) return;

  if (found.payMethod === 'Banco de Venezuela') {
    state.selectedBank = 'Banco de Venezuela';
  } else {
    state.selectedBank = 'Banesco';
  }

  state.viewingHistoryCycle = found;
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

// Eliminar un ciclo del historial
window.deleteSavedCycle = async function (cycleId) {
  if (!confirm('¿Deseas eliminar este ciclo del historial?')) return;
  try {
    const res = await apiFetch(`/api/cycle/${encodeURIComponent(cycleId)}`, {
      method: 'DELETE'
    });
    state.cycleHistory = res.cycleHistory || [];
    if (state.viewingHistoryCycle && state.viewingHistoryCycle.id === cycleId) {
      state.viewingHistoryCycle = null;
    }
    renderAll();
    showAlert('🗑️ Ciclo eliminado del historial.', 'info');
  } catch (err) {
    showAlert(`❌ Error eliminando ciclo: ${err.message}`, 'error');
  }
};

// Descargar Factura Estilo Fiscal (PNG de alta resolución con el logo y todos los KPIs del ciclo)
window.exportSavedCycleInvoice = function (cycleId) {
  const found = (state.cycleHistory || []).find((c) => c.id === cycleId);
  if (!found) return;
  const feePct = normalizeFeePercent(
    found.serviceFeePercent !== undefined ? found.serviceFeePercent : (found.summary && found.summary.serviceFeePercent),
    0.425
  );
  generateFiscalInvoice({
    cycleId: found.id,
    cycleName: found.name,
    clientName: found.clientName || 'General',
    bankLabel: found.payMethod || 'Banesco',
    startTime: found.startTime,
    endTime: found.endTime,
    serviceFeePercent: feePct,
    summary: found.summary || {},
    ordersCount: (found.orders && found.orders.length) || (found.summary && found.summary.orderCount) || 0
  });
};

function generateFiscalInvoice({ cycleId, cycleName, clientName, bankLabel, startTime, endTime, serviceFeePercent, summary: s, ordersCount }) {
  const isOperator = isOperatorRole();
  const upperBank = String(bankLabel || 'BANESCO').toUpperCase();
  const feePercent = normalizeFeePercent(
    serviceFeePercent !== undefined ? serviceFeePercent : s.serviceFeePercent,
    0.425
  );
  const feeRate = feePercent / 100;

  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));

  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * feeRate;
  const totalMyCommissionVes = s.totalMyCommissionVes !== undefined
    ? Number(s.totalMyCommissionVes)
    : totalMyCommissionUsdt * avgRateGross;

  const totalClientUsdt = s.totalClientUsdt !== undefined
    ? Number(s.totalClientUsdt)
    : Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
  const avgRateClient = s.avgRateClient !== undefined
    ? Number(s.avgRateClient)
    : (totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0);

  const dispCommBinUsdt = totalCommissionUsdt;
  const dispCommBinVes = formatVes(totalCommissionVes);
  const dispNetPurchased = totalUsdtNet;
  const dispAvgRateNet = avgRateNet;

  const controlNum = String(cycleId || Date.now()).replace(/\D/g, '').slice(-8).padStart(8, '0');
  const orderTotalCount = Number(s.orderCount || ordersCount || 0);

  // Crear lienzo de alta resolución (estilo factura fiscal moderna con tarjetas KPI)
  const canvas = document.createElement('canvas');
  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Helper para rectángulos redondeados
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawDashedLine(x1, y, x2) {
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.restore();
  }

  // Fondo exterior gris claro
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, W, H);

  // Papel principal de la factura fiscal
  const padX = 44;
  const padY = 36;
  const cardW = W - padX * 2;
  const cardH = H - padY * 2;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundRect(padX, padY, cardW, cardH, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  roundRect(padX, padY, cardW, cardH, 22);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Banda superior azul corporativo
  ctx.save();
  roundRect(padX, padY, cardW, 152, 22);
  ctx.clip();
  const headerGrad = ctx.createLinearGradient(padX, padY, padX + cardW, padY + 152);
  headerGrad.addColorStop(0, '#0F172A');
  headerGrad.addColorStop(0.55, '#1E3A8A');
  headerGrad.addColorStop(1, '#1D4ED8');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(padX, padY, cardW, 152);
  ctx.restore();

  // Logo Oficial MONITOR USDT (Escudo + M + Triángulo Cyan)
  const logoX = padX + 38;
  const logoY = padY + 34;
  const logoSize = 84;
  ctx.save();
  roundRect(logoX, logoY, logoSize, logoSize, 20);
  const logoGrad = ctx.createLinearGradient(logoX, logoY, logoX + logoSize, logoY + logoSize);
  logoGrad.addColorStop(0, '#1E293B');
  logoGrad.addColorStop(1, '#2563EB');
  ctx.fillStyle = logoGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Letra M geométrica blanca dentro del logo
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 8.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(logoX + 20, logoY + 62);
  ctx.lineTo(logoX + 20, logoY + 24);
  ctx.lineTo(logoX + 42, logoY + 46);
  ctx.lineTo(logoX + 64, logoY + 24);
  ctx.lineTo(logoX + 64, logoY + 62);
  ctx.stroke();

  // Triángulo cyan inferior del logo
  ctx.fillStyle = '#38BDF8';
  ctx.beginPath();
  ctx.moveTo(logoX + 42, logoY + 52);
  ctx.lineTo(logoX + 51, logoY + 65);
  ctx.lineTo(logoX + 33, logoY + 65);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Títulos del encabezado
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText('MONITOR', logoX + 104, logoY + 40);
  const monWidth = ctx.measureText('MONITOR ').width;
  ctx.fillStyle = '#38BDF8';
  ctx.fillText('USDT', logoX + 104 + monWidth, logoY + 40);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText('COMPROBANTE / FACTURA FISCAL DE LIQUIDACIÓN P2P', logoX + 104, logoY + 68);

  // Recuadro derecho: N° Factura Fiscal
  const badgeW = 250;
  const badgeH = 84;
  const badgeX = padX + cardW - badgeW - 36;
  const badgeY = logoY;
  roundRect(badgeX, badgeY, badgeW, badgeH, 14);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = 'bold 13px "Consolas", monospace';
  ctx.fillText('FACTURA / CONTROL N°', badgeX + badgeW / 2, badgeY + 28);
  ctx.fillStyle = '#38BDF8';
  ctx.font = 'bold 24px "Consolas", monospace';
  ctx.fillText(`#00-${controlNum}`, badgeX + badgeW / 2, badgeY + 62);
  ctx.textAlign = 'left';

  // SECCIÓN DATOS DEL CICLO Y BANCO (Estilo Fiscal)
  let curY = padY + 184;
  const innerX = padX + 36;
  const innerW = cardW - 72;

  roundRect(innerX, curY, innerW, 170, 16);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Columna Izquierda y Derecha de metadatos del ciclo
  const col1X = innerX + 26;
  const col2X = innerX + innerW / 2 + 16;

  // Fila 1: Cliente y Banco
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('CLIENTE / TITULAR:', col1X, curY + 36);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText(String(clientName || 'General'), col1X + 165, curY + 36);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('BANCO / MÉTODO:', col2X, curY + 36);
  ctx.fillStyle = '#1D4ED8';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText(upperBank, col2X + 155, curY + 36);

  drawDashedLine(innerX + 20, curY + 56, innerX + innerW - 20);

  // Fila 2: Fecha y Hora de Inicio / Fecha y Hora de Fin
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('FECHA/HORA INICIO:', col1X, curY + 92);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 17px "Consolas", monospace';
  ctx.fillText(formatDateTime(startTime), col1X + 165, curY + 92);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('FECHA/HORA CIERRE:', col2X, curY + 92);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 17px "Consolas", monospace';
  ctx.fillText(formatDateTime(endTime), col2X + 165, curY + 92);

  drawDashedLine(innerX + 20, curY + 114, innerX + innerW - 20);

  // Fila 3: Ciclo y Total Órdenes Completadas
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('CICLO REGISTRADO:', col1X, curY + 148);
  ctx.fillStyle = '#334155';
  ctx.font = '600 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText(String(cycleName || `Ciclo ${bankLabel}`).slice(0, 34), col1X + 165, curY + 148);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('ÓRDENES P2P:', col2X, curY + 148);
  ctx.fillStyle = '#059669';
  ctx.font = 'bold 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${orderTotalCount} órdenes completadas (${bankLabel})`, col2X + 130, curY + 148);

  // TÍTULO DE SECCIÓN CONTABLE
  curY += 204;
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('DESGLOSE FISCAL DE LIQUIDACIÓN CONTABLE', innerX, curY);
  curY += 18;

  // FILA DE TARJETAS KPI 1 y 2 (Total VES Pagados + Tasa Promedio de Compra)
  const halfW = (innerW - 24) / 2;
  const boxH = 175;

  // Tarjeta 1: TOTAL VES PAGADOS
  roundRect(innerX, curY, halfW, boxH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Borde superior naranja
  ctx.fillStyle = '#D97706';
  ctx.fillRect(innerX + 16, curY, halfW - 32, 5);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`TOTAL VES PAGADOS (${upperBank})`, innerX + 24, curY + 40);

  ctx.fillStyle = '#B45309';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText(formatVes(totalVes), innerX + 24, curY + 96);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`En ${orderTotalCount} órdenes completadas (${bankLabel})`, innerX + 24, curY + 142);

  // Tarjeta 2: TASA PROMEDIO DE COMPRA
  const card2X = innerX + halfW + 24;
  roundRect(card2X, curY, halfW, boxH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#2563EB';
  ctx.fillRect(card2X + 16, curY, halfW - 32, 5);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('TASA PROMEDIO DE COMPRA', card2X + 24, curY + 40);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${formatVes(avgRateGross)} / USDT`, card2X + 24, curY + 96);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 14.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Efectiva neta: ${formatVes(dispAvgRateNet)} • Con servicio: ${formatVes(avgRateClient)}`, card2X + 24, curY + 142);

  // FILA DE TARJETAS KPI 3 y 4 (Neto Comprado + Comisiones Binance y Servicio)
  curY += boxH + 22;

  // Tarjeta 3: NETO COMPRADO
  roundRect(innerX, curY, halfW, boxH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#059669';
  ctx.fillRect(innerX + 16, curY, halfW - 32, 5);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`NETO COMPRADO (${upperBank})`, innerX + 24, curY + 40);

  ctx.fillStyle = '#059669';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText(formatUsdt(dispNetPurchased), innerX + 24, curY + 96);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Brutos en órdenes: ${formatUsdt(totalUsdtGross)}`, innerX + 24, curY + 142);

  // Tarjeta 4: COMISIÓN BINANCE + COMISIÓN X SERVICIO (0.425%)
  roundRect(card2X, curY, halfW, boxH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#7C3AED';
  ctx.fillRect(card2X + 16, curY, halfW - 32, 5);

  // Sub-fila superior: Comisión Binance
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText('COMISIÓN BINANCE', card2X + 24, curY + 38);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#DC2626';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${fmtCommUsdt.format(dispCommBinUsdt)} USDT`, card2X + halfW - 24, curY + 38);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Equivalente: ${dispCommBinVes}`, card2X + 24, curY + 64);

  drawDashedLine(card2X + 20, curY + 84, card2X + halfW - 20);

  // Sub-fila inferior: Comisión x Servicio (porcentaje dinámico)
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`COMISIÓN X SERVICIO (${feePercent}%)`, card2X + 24, curY + 116);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#6D28D9';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${fmtCommUsdt.format(totalMyCommissionUsdt)} USDT`, card2X + halfW - 24, curY + 116);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#B45309';
  ctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Equivalente: ${formatVes(totalMyCommissionVes)}`, card2X + 24, curY + 144);

  // RECUADRO PRINCIPAL DESTACADO: ENVIAR AL CLIENTE (Liquidación Final)
  curY += boxH + 26;
  const totalBoxH = 160;
  roundRect(innerX, curY, innerW, totalBoxH, 18);
  const sendGrad = ctx.createLinearGradient(innerX, curY, innerX + innerW, curY + totalBoxH);
  sendGrad.addColorStop(0, '#F0F9FF');
  sendGrad.addColorStop(1, '#E0F2FE');
  ctx.fillStyle = sendGrad;
  ctx.fill();
  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#0369A1';
  ctx.font = 'bold 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText('📤 TOTAL LÍQUIDO — ENVIAR AL CLIENTE', innerX + 32, curY + 44);

  ctx.fillStyle = '#0284C7';
  ctx.font = 'bold 46px "Segoe UI", Arial, sans-serif';
  ctx.fillText(formatUsdt(totalClientUsdt), innerX + 32, curY + 104);

  ctx.fillStyle = '#334155';
  ctx.font = '600 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`USDT Netos (descontada Comisión Binance) menos ${feePercent}% de comisión de servicio`, innerX + 32, curY + 138);

  // Sello de Estado Fiscal a la derecha dentro del recuadro
  const stampW = 220;
  const stampH = 66;
  const stampX = innerX + innerW - stampW - 32;
  const stampY = curY + 47;
  roundRect(stampX, stampY, stampW, stampH, 12);
  ctx.fillStyle = '#DCFCE7';
  ctx.fill();
  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#047857';
  ctx.font = 'bold 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('✅ CICLO COMPLETADO', stampX + stampW / 2, stampY + 29);
  ctx.font = 'bold 13px "Consolas", monospace';
  ctx.fillText('100% VERIFICADO', stampX + stampW / 2, stampY + 50);
  ctx.textAlign = 'left';

  // PIE DE FACTURA ESTILO FISCAL
  curY += totalBoxH + 34;
  drawDashedLine(innerX, curY, innerX + innerW);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 14px "Consolas", monospace';
  ctx.fillText(
    `DOCUMENTO EMITIDO POR MONITOR USDT (MONITORUSDT.COM) • CONTROL FISCAL #00-${controlNum}`,
    W / 2,
    curY + 34
  );
  ctx.fillStyle = '#94A3B8';
  ctx.font = '13px "Consolas", monospace';
  ctx.fillText(
    `Emitido el ${formatDateTime(Date.now())} • Liquidación verificada vía API Oficial Binance P2P`,
    W / 2,
    curY + 58
  );
  ctx.textAlign = 'left';

  // Descargar automáticamente como imagen PNG nítida
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cleanName = String(clientName || cycleName || bankLabel).replace(/[^a-zA-Z0-9_-]/g, '_');
    link.download = `Factura_Fiscal_${cleanName}_${controlNum}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showAlert(`🧾 Factura Fiscal #00-${controlNum} descargada correctamente.`, 'success');
  }, 'image/png');
}

// Exportar un ciclo específico del historial a Excel organizado
window.exportSavedCycleExcel = function (cycleId) {
  const found = (state.cycleHistory || []).find((c) => c.id === cycleId);
  if (!found) return;
  const feePct = normalizeFeePercent(
    found.serviceFeePercent !== undefined ? found.serviceFeePercent : (found.summary && found.summary.serviceFeePercent),
    0.425
  );
  generateDetailedExcelReport({
    cycleName: found.name,
    bankLabel: found.payMethod || 'Banesco',
    startTime: found.startTime,
    endTime: found.endTime,
    serviceFeePercent: feePct,
    summary: found.summary || {},
    orders: found.orders || []
  });
};

// Exportar órdenes de la pestaña actual a un libro de Excel (.xls) súper organizado y detallado
function exportCurrentOrdersToCsv() {
  const { bankName, bankLabel, serviceFeePercent, summary: s, orders } = getDisplayedData();
  if (!orders || orders.length === 0) {
    showAlert('⚠️ No hay órdenes en la pestaña actual para exportar.', 'info');
    return;
  }

  const activeCycle = getCurrentActiveCycle();
  const histCycle = state.viewingHistoryCycle;
  const cycleName = activeCycle
    ? activeCycle.name
    : (histCycle ? histCycle.name : `Ciclo ${bankName || state.selectedBank}`);
  const startTime = activeCycle
    ? activeCycle.startTime
    : (histCycle ? histCycle.startTime : s.startTime);
  const endTime = activeCycle
    ? Date.now()
    : (histCycle ? histCycle.endTime : s.endTime);

  generateDetailedExcelReport({
    cycleName,
    bankLabel: bankName || state.selectedBank,
    startTime,
    endTime,
    serviceFeePercent,
    summary: s,
    orders
  });
}

function generateDetailedExcelReport({ cycleName, bankLabel, startTime, endTime, serviceFeePercent, summary: s, orders }) {
  const isOperator = isOperatorRole();
  const feePercent = normalizeFeePercent(
    serviceFeePercent !== undefined ? serviceFeePercent : s.serviceFeePercent,
    0.425
  );
  const feeRate = feePercent / 100;

  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));
  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * feeRate;
  const totalMyCommissionVes = s.totalMyCommissionVes !== undefined
    ? Number(s.totalMyCommissionVes)
    : totalMyCommissionUsdt * avgRateGross;
  const totalClientUsdt = s.totalClientUsdt !== undefined
    ? Number(s.totalClientUsdt)
    : Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
  const avgRateClient = s.avgRateClient !== undefined
    ? Number(s.avgRateClient)
    : (totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0);

  const ordersRowsHtml = orders
    .map((o, idx) => {
      const bgRow = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      const statusColor = o.isCompleted ? '#065f46' : '#92400e';
      return `
        <tr style="background-color:${bgRow}; font-size:8.5pt;">
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:center;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:center;">${escapeHtml(formatDateTime(o.createTime))}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:center; mso-number-format:'\\@'; font-family:Consolas,monospace;">${escapeHtml(o.orderNumber)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; font-weight:bold;">${escapeHtml(o.counterPartNickName)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:center; color:#0f766e; font-weight:bold;">${escapeHtml(o.payMethodName)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:center; color:${statusColor}; font-weight:bold;">${escapeHtml(o.statusLabel || o.orderStatus)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; mso-number-format:'#,##0.00';">${Number(o.unitPrice || 0).toFixed(2)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; font-weight:bold; color:#b45309; mso-number-format:'#,##0.00';">${Number(o.totalVes || 0).toFixed(2)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; mso-number-format:'#,##0.00';">${Number(o.amountUsdt || 0).toFixed(2)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; color:#dc2626; mso-number-format:'#,##0.00';">${Number(o.commissionUsdt || 0).toFixed(2)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; color:#dc2626; mso-number-format:'#,##0.00';">${Number(o.commissionVes || 0).toFixed(2)}</td>
          <td style="border:1px solid #cbd5e1; padding:4px 5px; text-align:right; font-weight:bold; color:#047857; mso-number-format:'#,##0.00';">${Number(o.netUsdt || 0).toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  const excelHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="UTF-8" />
      <!--[if gte mso 9]>
      <xml>
        <x:ExcelWorkbook>
          <x:ExcelWorksheets>
            <x:ExcelWorksheet>
              <x:Name>Reporte Contable P2P</x:Name>
              <x:WorksheetOptions>
                <x:DisplayGridlines/>
                <x:Zoom>85</x:Zoom>
              </x:WorksheetOptions>
            </x:ExcelWorksheet>
          </x:ExcelWorksheets>
        </x:ExcelWorkbook>
      </xml>
      <![endif]-->
    </head>
    <body style="font-family:Segoe UI, Arial, sans-serif; font-size:9pt; color:#0f172a;">
      <table border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse; width:980px; max-width:980px;">
        <colgroup>
          <col width="28" />
          <col width="115" />
          <col width="128" />
          <col width="80" />
          <col width="75" />
          <col width="85" />
          <col width="72" />
          <col width="88" />
          <col width="78" />
          <col width="78" />
          <col width="78" />
          <col width="75" />
        </colgroup>
        <!-- ENCABEZADO PRINCIPAL -->
        <tr>
          <td colspan="12" style="background-color:#0f172a; color:#38bdf8; font-size:12pt; font-weight:bold; padding:8px 12px; text-align:left; border:1px solid #0f172a;">
            MONITOR USDT — REPORTE DETALLADO DE COMPRAS USDT
          </td>
        </tr>
        <tr>
          <td colspan="12" style="background-color:#1e293b; color:#e2e8f0; font-size:8.5pt; padding:5px 12px; border:1px solid #1e293b;">
            <strong>Ciclo:</strong> ${escapeHtml(cycleName)} &nbsp;|&nbsp;
            <strong>Banco:</strong> ${escapeHtml(bankLabel)} &nbsp;|&nbsp;
            <strong>Inicio:</strong> ${escapeHtml(formatDateTime(startTime))} &nbsp;|&nbsp;
            <strong>Cierre:</strong> ${escapeHtml(formatDateTime(endTime))} &nbsp;|&nbsp;
            <strong>Rol:</strong> ${escapeHtml(state.userRole || 'ADMIN')}
          </td>
        </tr>
        <tr><td colspan="12" style="height:8px;"></td></tr>

        <!-- SECCIÓN 1: RESUMEN EJECUTIVO DEL CICLO (COMPACTO PARA LAPTOP) -->
        <tr>
          <td colspan="12" style="background-color:#0f172a; color:#ffffff; font-size:9.5pt; font-weight:bold; padding:5px 10px; border:1px solid #0f172a;">
            1. RESUMEN GENERAL Y LIQUIDACIÓN DEL CICLO (${escapeHtml(bankLabel.toUpperCase())})
          </td>
        </tr>
        <tr style="background-color:#f1f5f9; font-weight:bold; text-align:center; font-size:8pt;">
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#334155;">TOTAL VES PAGADOS</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#334155;">TASA PROMEDIO</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#334155;">NETO COMPRADO</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#0e7490;">ENVIAR AL CLIENTE (-${feePercent}%)</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#b91c1c;">COMISIÓN BINANCE</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#7e22ce;">COMISIÓN X SERVICIO (${feePercent}%)</td>
        </tr>
        <tr style="background-color:#ffffff; text-align:center; font-size:10.5pt; font-weight:bold;">
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; color:#b45309;">${formatVes(totalVes)}</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; color:#0f172a;">${formatVes(avgRateGross)} / USDT</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; color:#047857;">${fmtUsdt.format(totalUsdtNet)} USDT</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; background-color:#ecfeff; color:#0369a1;">${fmtUsdt.format(totalClientUsdt)} USDT</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; color:#dc2626;">${fmtCommUsdt.format(totalCommissionUsdt)} USDT</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:7px; background-color:#faf5ff; color:#7e22ce;">${fmtCommUsdt.format(totalMyCommissionUsdt)} USDT</td>
        </tr>
        <tr style="background-color:#f8fafc; text-align:center; font-size:8pt; color:#475569;">
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">En <strong>${orders.length}</strong> órdenes</td>
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">Neta: ${formatVes(avgRateNet)} | Serv: ${formatVes(avgRateClient)}</td>
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">Brutos: ${fmtUsdt.format(totalUsdtGross)} USDT</td>
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">Monto líquido al cliente</td>
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">Eq: <strong>${formatVes(totalCommissionVes)}</strong></td>
          <td colspan="2" style="border:1px solid #cbd5e1; padding:4px;">Eq: <strong>${formatVes(totalMyCommissionVes)}</strong></td>
        </tr>

        <tr><td colspan="12" style="height:10px;"></td></tr>

        <!-- SECCIÓN 2: DETALLE DE ÓRDENES COMPRADAS -->
        <tr>
          <td colspan="12" style="background-color:#0f172a; color:#ffffff; font-size:9.5pt; font-weight:bold; padding:5px 10px; border:1px solid #0f172a;">
            2. DETALLE DE ÓRDENES CONTABILIZADAS (${orders.length} ÓRDENES)
          </td>
        </tr>
        <tr style="background-color:#1e293b; color:#fcd535; font-weight:bold; text-align:center; font-size:8pt;">
          <td style="border:1px solid #334155; padding:5px;">#</td>
          <td style="border:1px solid #334155; padding:5px;">FECHA / HORA</td>
          <td style="border:1px solid #334155; padding:5px;">N° ORDEN</td>
          <td style="border:1px solid #334155; padding:5px;">USUARIO</td>
          <td style="border:1px solid #334155; padding:5px;">BANCO</td>
          <td style="border:1px solid #334155; padding:5px;">ESTADO</td>
          <td style="border:1px solid #334155; padding:5px;">TASA</td>
          <td style="border:1px solid #334155; padding:5px;">VES PAGADOS</td>
          <td style="border:1px solid #334155; padding:5px;">USDT BRUTO</td>
          <td style="border:1px solid #334155; padding:5px;">COM. USDT</td>
          <td style="border:1px solid #334155; padding:5px;">COM. Bs.</td>
          <td style="border:1px solid #334155; padding:5px;">USDT NETO</td>
        </tr>
        ${ordersRowsHtml}
        <!-- FILA DE TOTALES DE LA TABLA -->
        <tr style="background-color:#fef9c3; font-weight:bold; font-size:9pt;">
          <td colspan="6" style="border:2px solid #94a3b8; padding:6px; text-align:right;">TOTALES DEL CICLO (${orders.length} ÓRDENES):</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; mso-number-format:'#,##0.00';">${avgRateGross.toFixed(2)}</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; color:#b45309; mso-number-format:'#,##0.00';">${totalVes.toFixed(2)}</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; mso-number-format:'#,##0.00';">${totalUsdtGross.toFixed(2)}</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; color:#dc2626; mso-number-format:'#,##0.00';">${totalCommissionUsdt.toFixed(2)}</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; color:#dc2626; mso-number-format:'#,##0.00';">${totalCommissionVes.toFixed(2)}</td>
          <td style="border:2px solid #94a3b8; padding:6px; text-align:right; color:#047857; mso-number-format:'#,##0.00';">${totalUsdtNet.toFixed(2)}</td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + excelHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  const cleanName = String(cycleName || bankLabel).replace(/[^a-zA-Z0-9_-]/g, '_');
  link.download = `Reporte_P2P_${cleanName}_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
