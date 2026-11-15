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
  selectedBank: 'Banesco', // 'Banesco' | 'Banco de Venezuela'
  merchants: [],
  clients: [],
  activeCycles: {
    'Banesco': null,
    'Banco de Venezuela': null
  },
  cyclesData: {
    'Banesco': null,
    'Banco de Venezuela': null
  },
  cycleHistory: [],
  viewingHistoryCycle: null, // Si no hay ciclo activo en la pestaña actual y el usuario inspecciona uno del historial
  isSyncing: false,
  timerInterval: null,
  autoRefreshInterval: null
};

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
  }
  if (!isOperator) {
    document.getElementById('clientsSection').classList.add('hidden');
    document.getElementById('apiConfigSection').classList.add('hidden');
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
    showLoginScreen();
  });

  // Mostrar/ocultar panel de Gestión de Comerciantes (Exclusivo ADMIN SUPREMO)
  const merchantsSection = document.getElementById('merchantsSection');
  const btnToggleMerchants = document.getElementById('btnToggleMerchantsPanel');
  if (btnToggleMerchants && merchantsSection) {
    btnToggleMerchants.addEventListener('click', () => {
      merchantsSection.classList.toggle('hidden');
      if (!merchantsSection.classList.contains('hidden')) {
        document.getElementById('inputMerchantName').focus();
      }
    });
    document.getElementById('btnCloseMerchantsPanel').addEventListener('click', () => {
      merchantsSection.classList.add('hidden');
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
        nameInput.value = '';
        passInput.value = '';
        renderMerchantsSection();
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

  // Crear nuevo usuario Cliente (Solo ADMIN)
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
      nameInput.value = '';
      passInput.value = '';
      renderClientsSection(state.clients[state.clients.length - 1]?.id);
      showAlert(`✅ ${res.message}`, 'success');
    } catch (err) {
      showAlert(`❌ ${err.message}`, 'error');
    }
  });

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
    const customStartMs = getTimeSelectMs('cycleStart');
    const payload = {
      clientId,
      payMethod,
      offsetMinutes: 0,
      targetVes: targetVes > 0 ? targetVes : null,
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
      setTimeSelectValuesFromMs('cycleStart', 0, true);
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

  // Mostrar/ocultar panel de edición rápida del ciclo activo (Monto Bs. / Hora de Inicio)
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
        if (targetInp) {
          targetInp.value = activeCycle.targetVes ? fmtVes.format(Number(activeCycle.targetVes)) : '';
        }
        if (addInp) {
          addInp.value = '';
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

      const rawTargetStr = targetInp ? targetInp.value.trim() : '';
      const rawAddStr = addInp ? addInp.value.trim() : '';

      const baseTarget = rawTargetStr !== ''
        ? parseFlexibleVesAmount(rawTargetStr)
        : (rawAddStr !== '' ? Number(activeCycle.targetVes || 0) : 0);
      const extraVes = rawAddStr !== '' ? parseFlexibleVesAmount(rawAddStr) : 0;
      const finalTargetVes = baseTarget + extraVes;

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
            ...(newStartMs ? { startTime: newStartMs } : {})
          })
        });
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

  // Finalizar y Guardar Ciclo de la pestaña actual
  document.getElementById('btnStopCycle').addEventListener('click', async () => {
    const bank = state.selectedBank;
    const activeCycle = state.activeCycles[bank];
    if (!activeCycle) return;

    const btn = document.getElementById('btnStopCycle');
    btn.disabled = true;
    btn.textContent = '⏳ Cerrando ciclo...';

    try {
      await syncActiveCycles(true);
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
      showAlert(`✅ Ciclo de ${bank} finalizado y guardado en el historial correctamente.`, 'success');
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
    if (res.pingMs) state.pingMs = res.pingMs;
    if (res.fundingBalance !== undefined) state.fundingBalance = res.fundingBalance;
    state.merchants = res.merchants || [];
    state.clients = res.clients || [];
    state.activeCycles = res.activeCycles || { 'Banesco': null, 'Banco de Venezuela': null };
    state.cycleHistory = res.cycleHistory || [];

    if (state.userRole === 'ADMIN') {
      renderMerchantsSection();
    }

    if (isOperatorRole()) {
      document.getElementById('inputApiKey').value = res.config.apiKey || '';
      document.getElementById('inputSecretKey').value = res.config.secretKey || '';
      renderClientsSection();
    }

    // Si Banesco no está activo pero Banco de Venezuela sí, abrir la pestaña activa
    if (!state.activeCycles['Banesco'] && state.activeCycles['Banco de Venezuela']) {
      state.selectedBank = 'Banco de Venezuela';
    } else if (
      state.userRole === 'CLIENT' &&
      !state.activeCycles['Banesco'] &&
      !state.activeCycles['Banco de Venezuela'] &&
      state.cycleHistory.length > 0
    ) {
      state.viewingHistoryCycle = state.cycleHistory[0];
      state.selectedBank = state.cycleHistory[0].payMethod || 'Banesco';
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

// Renderizar tabla de Comerciantes (Exclusivo ADMIN SUPREMO)
function renderMerchantsSection() {
  if (state.userRole !== 'ADMIN') return;
  const tbody = document.getElementById('merchantsTableBody');
  if (!tbody) return;

  const list = state.merchants || [];
  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="empty-row">No hay comerciantes registrados todavía. Crea uno arriba o permite que se registren desde el inicio.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list
    .map((m) => {
      const apiBadge = m.hasApi
        ? `<span class="badge badge-active">✅ Configurada</span>`
        : `<span class="badge badge-pending">⚠️ Sin API</span>`;

      return `
        <tr>
          <td><strong>🛡️ ${escapeHtml(m.name)}</strong></td>
          <td>${escapeHtml(m.fullName || '—')}</td>
          <td>${escapeHtml(m.email || '—')}</td>
          <td><code>${escapeHtml(m.password)}</code></td>
          <td>${apiBadge}</td>
          <td class="text-center"><strong>${m.clientCount || 0}</strong> clientes</td>
          <td class="text-center"><strong>${m.cycleCount || 0}</strong> ciclos</td>
          <td>${formatDateTime(m.createdAt)}</td>
          <td class="text-center" style="white-space: nowrap;">
            <button type="button" class="btn-chip" onclick="changeMerchantPassword('${escapeHtml(m.id)}')" title="Cambiar clave del comerciante">🔑 Cambiar Clave</button>
            <button type="button" class="btn-chip" onclick="deleteMerchantUser('${escapeHtml(m.id)}')" title="Eliminar comerciante">🗑️ Eliminar</button>
          </td>
        </tr>
      `;
    })
    .join('');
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
    renderMerchantsSection();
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
    renderMerchantsSection();
    showAlert('🗑️ Comerciante eliminado correctamente.', 'info');
  } catch (err) {
    showAlert(`❌ Error eliminando comerciante: ${err.message}`, 'error');
  }
};

// Renderizar tabla de Clientes y selector al iniciar ciclo (ADMIN y COMERCIANTES)
function renderClientsSection(selectedClientId = null) {
  if (!isOperatorRole()) return;

  const list = state.clients || [];
  const tbody = document.getElementById('clientsTableBody');
  const selectEl = document.getElementById('cycleClientSelect');
  const currentSelected = selectedClientId || (selectEl ? selectEl.value : '');

  if (selectEl) {
    if (list.length === 0) {
      selectEl.innerHTML = `<option value="">-- Primero crea un cliente con el botón "➕ Nuevo Cliente" --</option>`;
    } else {
      selectEl.innerHTML = [
        `<option value="">-- Selecciona un cliente registrado --</option>`,
        ...list.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === currentSelected ? 'selected' : ''}>👤 ${escapeHtml(c.name)}</option>`)
      ].join('');
    }
  }

  if (!tbody) return;
  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="empty-row">No hay clientes registrados todavía. Crea uno arriba (Ej: Charles y su clave).</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list
    .map((c) => `
      <tr>
        <td><strong>👤 ${escapeHtml(c.name)}</strong></td>
        <td><code>${escapeHtml(c.password)}</code></td>
        <td>${formatDateTime(c.createdAt)}</td>
        <td class="text-center">
          <button type="button" class="btn-chip" onclick="changeClientPassword('${escapeHtml(c.id)}')" title="Cambiar clave de acceso">🔑 Cambiar Clave</button>
          <button type="button" class="btn-chip" onclick="deleteClientUser('${escapeHtml(c.id)}')" title="Eliminar cliente">🗑️ Eliminar</button>
        </td>
      </tr>
    `)
    .join('');
}

window.changeClientPassword = async function (clientId) {
  const client = (state.clients || []).find((c) => c.id === clientId);
  if (!client) return;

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
}

// Temporizador de 1s (cronómetros) y 4s (actualización continua en vivo de ciclos activos y Ping)
function startGlobalTimers() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  if (state.autoRefreshInterval) clearInterval(state.autoRefreshInterval);

  state.timerInterval = setInterval(() => {
    const currentCycle = state.activeCycles[state.selectedBank];
    if (currentCycle) {
      const elapsedEl = document.getElementById('activeCycleElapsed');
      if (elapsedEl) {
        elapsedEl.textContent = formatElapsed(currentCycle.startTime);
      }
    }
    renderBankTabsBar();
  }, 1000);

  state.autoRefreshInterval = setInterval(async () => {
    const anyActive = Boolean(state.activeCycles['Banesco'] || state.activeCycles['Banco de Venezuela']);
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
        updateApiBadge();
      } catch (e) {}
    }
  }, 4000);
}

// Sincronizar datos de todos los ciclos activos simultáneamente desde Binance
async function syncActiveCycles(silent = false) {
  const anyActive = Boolean(state.activeCycles['Banesco'] || state.activeCycles['Banco de Venezuela']);
  const isClient = state.userRole === 'CLIENT';
  if (!anyActive && !isClient) {
    renderAll();
    return;
  }
  if (state.isSyncing && silent) return;
  state.isSyncing = true;

  try {
    const prevActive = { ...state.activeCycles };
    const res = await apiFetch('/api/cycles/sync?includePaidPending=true');
    if (res.pingMs) {
      state.pingMs = res.pingMs;
    }
    if (res.fundingBalance !== undefined) {
      state.fundingBalance = res.fundingBalance;
    }
    updateApiBadge();
    if (res.activeCycles) {
      state.activeCycles = res.activeCycles;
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

    if (newlyCompleted) {
      state.selectedBank = newlyCompleted.payMethod || state.selectedBank;
      state.viewingHistoryCycle = newlyCompleted;
      const totalVesDone = newlyCompleted.summary ? newlyCompleted.summary.totalVes : newlyCompleted.targetVes;
      showAlert(
        `✅ CICLO DE COMPRA COMPLETADO — Se compraron los ${formatVes(totalVesDone)} de ${newlyCompleted.clientName || 'Cliente'}. El ciclo se finalizó y guardó automáticamente.`,
        'success',
        12000
      );
    } else if (
      state.userRole === 'CLIENT' &&
      !state.activeCycles['Banesco'] &&
      !state.activeCycles['Banco de Venezuela'] &&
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

// Renderizar las 2 pestañas superiores (Banesco y Banco de Venezuela)
function renderBankTabsBar() {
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
  const bank = state.selectedBank;
  const activeCycle = state.activeCycles[bank];
  const isAdmin = isOperatorRole();

  document.getElementById('cycleCardTitle').textContent = isAdmin
    ? `⏱️ Control de Ciclo — ${bank}`
    : `⏱️ MIS COMPRAS EN CURSO — ${bank}`;
  document.getElementById('cycleCardDesc').innerHTML = isAdmin
    ? `Contabiliza todas tus compras de USDT pagadas por <strong>${bank}</strong> de forma independiente. Puedes tener Banesco y Banco de Venezuela activos al mismo tiempo.`
    : `Aquí puedes ver en tiempo real las compras de USDT procesadas a tu nombre por <strong>${bank}</strong>.`;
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
      : `Compra en Curso (${formatDateTime(activeCycle.startTime)})`;
    const clientWrapEl = document.getElementById('activeCycleClientWrap');
    if (clientWrapEl) {
      clientWrapEl.classList.toggle('hidden', !isAdmin);
    }
    const clientNameEl = document.getElementById('activeCycleClientName');
    if (clientNameEl) {
      clientNameEl.textContent = activeCycle.clientName || 'General';
    }

    const targetWrapEl = document.getElementById('activeCycleTargetWrap');
    const targetTextEl = document.getElementById('activeCycleTargetText');
    const targetProgEl = document.getElementById('activeCycleTargetProgress');
    if (targetWrapEl && targetTextEl && targetProgEl) {
      const targetVes = Number(activeCycle.targetVes || 0);
      if (targetVes > 0) {
        const bankData = state.cyclesData[bank] || {};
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
        completedAdminActs.classList.toggle('hidden', !isAdmin);
      }
      const hs = histCycle.summary || {};
      const totalNet = Number(hs.totalUsdtNet || 0);
      const myComm = hs.totalMyCommissionUsdt !== undefined ? Number(hs.totalMyCommissionUsdt) : totalNet * 0.00425;
      const clientUsdt = hs.totalClientUsdt !== undefined ? Number(hs.totalClientUsdt) : Math.max(0, totalNet - myComm);

      const completedClientWrap = document.getElementById('completedCycleClientWrap');
      if (completedClientWrap) {
        completedClientWrap.classList.toggle('hidden', !isAdmin);
      }
      document.getElementById('completedCycleClientName').textContent = histCycle.clientName || 'General';
      document.getElementById('completedCycleVes').textContent = formatVes(hs.totalVes || 0);
      document.getElementById('completedCycleClientUsdt').textContent = formatUsdt(clientUsdt);
      document.getElementById('completedCycleEndText').textContent = formatDateTime(histCycle.endTime);

      stateBadge.className = 'badge badge-active';
      stateBadge.textContent = '✅ CICLO DE COMPRA COMPLETADO';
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
  const bank = state.selectedBank;
  const activeCycle = state.activeCycles[bank];

  if (activeCycle) {
    const bankData = state.cyclesData[bank] || {};
    return {
      bankLabel: bank,
      isHistory: false,
      summary: bankData.summary || {},
      orders: bankData.orders || [],
      detectedMethods: bankData.detectedMethods || {}
    };
  }

  if (state.viewingHistoryCycle) {
    const h = state.viewingHistoryCycle;
    return {
      bankLabel: `${h.payMethod || bank} — Historial: ${h.name}`,
      isHistory: true,
      summary: h.summary || {},
      orders: h.orders || [],
      detectedMethods: {}
    };
  }

  return {
    bankLabel: bank,
    isHistory: false,
    summary: {},
    orders: [],
    detectedMethods: {}
  };
}

// Renderizar las 5 tarjetas de KPIs
function renderKpis() {
  const { bankLabel, summary } = getDisplayedData();
  const s = summary || {};
  const upperBank = state.selectedBank.toUpperCase();
  const isOperator = isOperatorRole();

  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  // El cliente cubre la comisión de Binance y el 0.425% de comisión de servicio:
  // - Los USDT Netos comprados (totalUsdtNet) ya tienen descontada la comisión de Binance.
  // - La comisión del servicio (totalMyCommissionUsdt) es el 0.425% íntegro sobre totalUsdtNet.
  // - Lo que se envía al cliente (totalClientUsdt) es totalUsdtNet menos ese 0.425% de comisión de servicio.
  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));

  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * 0.00425;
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

  document.getElementById('kpiTotalVes').textContent = formatVes(totalVes);

  const breakdownEl = document.getElementById('kpiOrdersBreakdown');
  const activeCycle = state.activeCycles[state.selectedBank];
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

  document.getElementById('kpiAvgRateGross').textContent = `${formatVes(avgRateGross)} / USDT`;
  document.getElementById('kpiAvgRateNet').textContent = formatVes(avgRateNet);
  document.getElementById('kpiAvgRateClient').textContent = formatVes(avgRateClient);
}

// Renderizar tabla de órdenes de la pestaña actual
function renderOrdersTable() {
  const { bankLabel, orders: rawOrders } = getDisplayedData();
  const bank = state.selectedBank;
  const activeCycle = state.activeCycles[bank];

  document.getElementById('ordersTableTitle').textContent = `📋 Detalle de Compras USDT — ${bankLabel}`;
  const infoEl = document.getElementById('detectedMethodsInfo');

  if (activeCycle) {
    infoEl.textContent = `Contabilizando compras de ${bank} desde ${formatDateTime(activeCycle.startTime)}.`;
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

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="13" class="empty-row">${isAdmin ? 'No hay ciclos guardados todavía.' : 'Aún no tienes ciclos finalizados registrados a tu nombre.'}</td>
      </tr>
    `;
    return;
  }

  const anyActiveCycle = Boolean(state.activeCycles['Banesco'] || state.activeCycles['Banco de Venezuela']);

  tbody.innerHTML = list
    .map((c) => {
      const s = c.summary || {};
      const netUsdt = Number(s.totalUsdtNet || 0);
      const avgRate = Number(s.avgRateGross || 0);
      const myCommUsdt = s.totalMyCommissionUsdt !== undefined
        ? Number(s.totalMyCommissionUsdt)
        : netUsdt * 0.00425;
      const myCommVes = s.totalMyCommissionVes !== undefined
        ? Number(s.totalMyCommissionVes)
        : myCommUsdt * avgRate;

      const verBtn = anyActiveCycle
        ? `<button class="btn-chip btn-chip-disabled" disabled title="Hay un ciclo en curso. Finalízalo antes de ver ciclos anteriores en pantalla">🔒 En ciclo</button>`
        : `<button class="btn-chip" onclick="viewSavedCycle('${c.id}')">👁️ Ver</button>`;

      const editVesBtn = isAdmin
        ? `<button type="button" class="btn-edit-ves-inline" onclick="editSavedCycleVes('${c.id}')" title="Editar VES Pagados si lo escribiste mal y recalcular todo el ciclo">✏️</button>`
        : '';

      const delBtn = isAdmin
        ? `<button class="btn-chip" onclick="deleteSavedCycle('${c.id}')" title="Eliminar ciclo">🗑️</button>`
        : '';

      return `
        <tr>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td><span class="badge badge-neutral">👤 ${escapeHtml(c.clientName || 'General')}</span></td>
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
          </td>
          <td class="text-right">${formatVes(s.avgRateGross)}</td>
          <td class="text-center" style="white-space: nowrap;">
            ${verBtn}
            <button class="btn-chip" onclick="exportSavedCycleInvoice('${c.id}')" title="Descargar Factura Estilo Fiscal de este ciclo">🧾 Factura</button>
            <button class="btn-chip" onclick="exportSavedCycleExcel('${c.id}')" title="Descargar Excel de este ciclo">📊 Excel</button>
            ${delBtn}
          </td>
        </tr>
      `;
    })
    .join('');
}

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
  if (state.activeCycles['Banesco'] || state.activeCycles['Banco de Venezuela']) {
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
  generateFiscalInvoice({
    cycleId: found.id,
    cycleName: found.name,
    clientName: found.clientName || 'General',
    bankLabel: found.payMethod || 'Banesco',
    startTime: found.startTime,
    endTime: found.endTime,
    summary: found.summary || {},
    ordersCount: (found.orders && found.orders.length) || (found.summary && found.summary.orderCount) || 0
  });
};

function generateFiscalInvoice({ cycleId, cycleName, clientName, bankLabel, startTime, endTime, summary: s, ordersCount }) {
  const isOperator = isOperatorRole();
  const upperBank = String(bankLabel || 'BANESCO').toUpperCase();

  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));

  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * 0.00425;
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

  // Sub-fila inferior: Comisión x Servicio (0.425%)
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText('COMISIÓN X SERVICIO (0.425%)', card2X + 24, curY + 116);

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
  ctx.fillText('USDT Netos (descontada Comisión Binance) menos 0.425% de comisión de servicio', innerX + 32, curY + 138);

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
  generateDetailedExcelReport({
    cycleName: found.name,
    bankLabel: found.payMethod || 'Banesco',
    startTime: found.startTime,
    endTime: found.endTime,
    summary: found.summary || {},
    orders: found.orders || []
  });
};

// Exportar órdenes de la pestaña actual a un libro de Excel (.xls) súper organizado y detallado
function exportCurrentOrdersToCsv() {
  const { bankLabel, summary: s, orders } = getDisplayedData();
  if (!orders || orders.length === 0) {
    showAlert('⚠️ No hay órdenes en la pestaña actual para exportar.', 'info');
    return;
  }

  const activeCycle = state.activeCycles[state.selectedBank];
  const histCycle = state.viewingHistoryCycle;
  const cycleName = activeCycle
    ? activeCycle.name
    : (histCycle ? histCycle.name : `Ciclo ${state.selectedBank}`);
  const startTime = activeCycle
    ? activeCycle.startTime
    : (histCycle ? histCycle.startTime : s.startTime);
  const endTime = activeCycle
    ? Date.now()
    : (histCycle ? histCycle.endTime : s.endTime);

  generateDetailedExcelReport({
    cycleName,
    bankLabel: state.selectedBank,
    startTime,
    endTime,
    summary: s,
    orders
  });
}

function generateDetailedExcelReport({ cycleName, bankLabel, startTime, endTime, summary: s, orders }) {
  const isOperator = isOperatorRole();
  const totalVes = Number(s.totalVes || 0);
  const totalUsdtGross = Number(s.totalUsdtGross || 0);
  const totalUsdtNet = Number(s.totalUsdtNet || 0);
  const totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
  const totalCommissionVes = Number(s.totalCommissionVes || 0);

  const avgRateGross = Number(s.avgRateGross || (totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0));
  const avgRateNet = Number(s.avgRateNet || (totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0));
  const totalMyCommissionUsdt = s.totalMyCommissionUsdt !== undefined
    ? Number(s.totalMyCommissionUsdt)
    : totalUsdtNet * 0.00425;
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
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#0e7490;">ENVIAR AL CLIENTE (-0.425%)</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#b91c1c;">COMISIÓN BINANCE</td>
          <td colspan="2" style="border:1px solid #94a3b8; padding:5px; color:#7e22ce;">COMISIÓN X SERVICIO (0.425%)</td>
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
