const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '09009001009';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(`p2p_secret_${ADMIN_PASSWORD}_monitor_usdt_v1`).digest('hex');
const DATA_FILE = process.env.DATA_FILE ? path.resolve(process.env.DATA_FILE) : path.join(__dirname, 'data.json');
const SEED_ENC_FILE = process.env.SEED_ENC_FILE ? path.resolve(process.env.SEED_ENC_FILE) : path.join(__dirname, 'seed.enc');
const PUBLIC_DIR = path.join(__dirname, 'public');
const BINANCE_BASE_URL = process.env.BINANCE_BASE_URL || 'https://api.binance.com';

const ALLOWED_SERVICE_FEES = [0.425, 0.325, 0.2];
const liveMerchantSpreadCache = new Map();

function buildMerchantsSummary(data) {
  let grandSavedUsdt = 0;
  let grandSavedVes = 0;
  let grandLiveUsdt = 0;
  let grandLiveVes = 0;
  let grandSpreadCycles = 0;

  const merchants = (data.merchants || []).map((m) => {
    const history = Array.isArray(m.cycleHistory) ? m.cycleHistory : [];
    // Evitar doble conteo si un comerciante fusionó 2 facturas conservando las originales
    const mergedSourceIds = new Set();
    for (const c of history) {
      if (c && c.isMerged && Array.isArray(c.mergedFrom)) {
        for (const srcId of c.mergedFrom) {
          if (srcId) mergedSourceIds.add(srcId);
        }
      }
    }

    let spreadProfitUsdt = 0;
    let spreadProfitVes = 0;
    let spreadCycleCount = 0;
    const spreadCycles = [];

    for (const c of history) {
      if (!c || mergedSourceIds.has(c.id)) continue;
      const s = c.summary || {};
      const spUsdt = Number(s.totalSpreadProfitUsdt || 0);
      const spVes = Number(s.totalSpreadProfitVes || 0);
      const spUnit = Number(c.priceSpreadVes !== undefined ? c.priceSpreadVes : (s.priceSpreadVes || 0));
      if (spUsdt > 0 || spUnit > 0) {
        spreadProfitUsdt += spUsdt;
        spreadProfitVes += spVes;
        spreadCycleCount += 1;
        spreadCycles.push({
          id: c.id,
          name: c.name,
          clientName: c.clientName || 'General',
          payMethod: c.payMethod || 'Banesco',
          endTime: c.endTime || c.startTime || 0,
          totalVes: Number(s.totalVes || 0),
          priceSpreadVes: spUnit,
          spreadProfitUsdt: spUsdt,
          spreadProfitVes: spVes,
          isMerged: Boolean(c.isMerged)
        });
      }
    }

    let liveSpreadProfitUsdt = 0;
    let liveSpreadProfitVes = 0;
    const activeSpreadCycles = [];
    for (const bankKey of ['Banesco', 'Banco de Venezuela']) {
      const ac = m.activeCycles && m.activeCycles[bankKey];
      const cacheKey = `${m.id}::${bankKey}`;
      if (ac && Number(ac.priceSpreadVes || 0) > 0) {
        const cached = liveMerchantSpreadCache.get(cacheKey);
        const validCache = cached && cached.cycleId === ac.id;
        const lUsdt = validCache ? Number(cached.spreadProfitUsdt || 0) : 0;
        const lVes = validCache ? Number(cached.spreadProfitVes || 0) : 0;
        liveSpreadProfitUsdt += lUsdt;
        liveSpreadProfitVes += lVes;
        activeSpreadCycles.push({
          id: ac.id,
          bank: bankKey,
          clientName: ac.clientName || 'General',
          priceSpreadVes: Number(ac.priceSpreadVes || 0),
          spreadProfitUsdt: lUsdt,
          spreadProfitVes: lVes
        });
      } else if (!ac) {
        liveMerchantSpreadCache.delete(cacheKey);
      }
    }

    grandSavedUsdt += spreadProfitUsdt;
    grandSavedVes += spreadProfitVes;
    grandLiveUsdt += liveSpreadProfitUsdt;
    grandLiveVes += liveSpreadProfitVes;
    grandSpreadCycles += spreadCycleCount;

    return {
      id: m.id,
      name: m.name,
      fullName: m.fullName || '',
      email: m.email || '',
      password: m.password,
      createdAt: m.createdAt,
      clientCount: (m.clients || []).length,
      cycleCount: history.length,
      hasApi: Boolean(m.config && m.config.apiKey && m.config.secretKey),
      spreadProfitUsdt,
      spreadProfitVes,
      liveSpreadProfitUsdt,
      liveSpreadProfitVes,
      totalSpreadProfitUsdt: spreadProfitUsdt + liveSpreadProfitUsdt,
      totalSpreadProfitVes: spreadProfitVes + liveSpreadProfitVes,
      spreadCycleCount,
      spreadCycles,
      activeSpreadCycles
    };
  });

  return {
    merchants,
    merchantsSpreadSummary: {
      savedSpreadProfitUsdt: grandSavedUsdt,
      savedSpreadProfitVes: grandSavedVes,
      liveSpreadProfitUsdt: grandLiveUsdt,
      liveSpreadProfitVes: grandLiveVes,
      totalSpreadProfitUsdt: grandSavedUsdt + grandLiveUsdt,
      totalSpreadProfitVes: grandSavedVes + grandLiveVes,
      totalSpreadCycles: grandSpreadCycles
    }
  };
}

function parseSpreadVesInput(rawVal) {
  if (rawVal === undefined || rawVal === null) return 0;
  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal) || rawVal < 0) return null;
    return Math.round(rawVal * 10000) / 10000;
  }
  const rawStr = String(rawVal).trim();
  if (rawStr === '') return 0;
  const cleaned = rawStr.replace(/[^\d.,-]/g, '');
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

function sanitizeOrderForExternal(order) {
  if (!order || typeof order !== 'object') return order;
  const {
    priceSpreadVes,
    realUnitPrice,
    realAmountUsdt,
    realNetUsdt,
    spreadProfitUsdt,
    spreadProfitVes,
    ...clean
  } = order;
  return clean;
}

function sanitizeSummaryForExternal(summary) {
  if (!summary || typeof summary !== 'object') return summary;
  const {
    priceSpreadVes,
    realAvgRateGross,
    totalRealUsdtGross,
    totalRealUsdtNet,
    totalSpreadProfitUsdt,
    totalSpreadProfitVes,
    totalRealProfitUsdt,
    totalRealProfitVes,
    ...clean
  } = summary;
  return clean;
}

function sanitizeOrderSummaryForExternal(built) {
  if (!built || typeof built !== 'object') return built;
  return {
    ...built,
    summary: sanitizeSummaryForExternal(built.summary),
    orders: Array.isArray(built.orders) ? built.orders.map(sanitizeOrderForExternal) : []
  };
}

function sanitizeCycleForExternal(cycle) {
  if (!cycle || typeof cycle !== 'object') return cycle;
  const { priceSpreadVes, ...rest } = cycle;
  const clean = { ...rest };
  if (clean.summary) {
    clean.summary = sanitizeSummaryForExternal(clean.summary);
  }
  if (Array.isArray(clean.orders)) {
    clean.orders = clean.orders.map(sanitizeOrderForExternal);
  }
  return clean;
}

function normalizeServiceFeePercent(val, fallback = 0.425) {
  const num = Number(val);
  if (Number.isFinite(num)) {
    const matched = ALLOWED_SERVICE_FEES.find((f) => Math.abs(f - num) < 1e-6);
    if (matched !== undefined) return matched;
  }
  const fb = Number(fallback);
  const matchedFb = ALLOWED_SERVICE_FEES.find((f) => Math.abs(f - fb) < 1e-6);
  return matchedFb !== undefined ? matchedFb : 0.425;
}

function formatServiceFeeLabel(val) {
  const pct = normalizeServiceFeePercent(val, 0.425);
  return `${pct}%`;
}

// Recalcular un ciclo completo aplicando % de servicio y/o spread manual en Bs./USDT (partiendo siempre de la tasa real original)
function recalculateCycleWithFee(cycle, targetFeePercent, targetSpreadVes = undefined) {
  if (!cycle) return cycle;
  const s = cycle.summary || {};
  const feePercent = normalizeServiceFeePercent(
    targetFeePercent !== undefined
      ? targetFeePercent
      : (cycle.serviceFeePercent !== undefined ? cycle.serviceFeePercent : s.serviceFeePercent),
    0.425
  );
  const feeRate = feePercent / 100;

  const prevCycleSpread = Number(
    cycle.priceSpreadVes !== undefined
      ? cycle.priceSpreadVes
      : (s.priceSpreadVes !== undefined ? s.priceSpreadVes : 0)
  ) || 0;
  const explicitSpreadChange = targetSpreadVes !== undefined;
  const effectiveCycleSpread = explicitSpreadChange
    ? Math.max(0, Number(targetSpreadVes) || 0)
    : prevCycleSpread;

  const rawOrders = Array.isArray(cycle.orders) ? cycle.orders : [];
  const updatedOrders = rawOrders.map((o) => {
    const oTotalVes = Number(o.totalVes || 0);
    const comm = Number(o.commissionUsdt || 0);
    const orderPrevSpread = Number(
      o.priceSpreadVes !== undefined ? o.priceSpreadVes : prevCycleSpread
    ) || 0;

    let realUnitPrice = Number(o.realUnitPrice || 0);
    if (!(realUnitPrice > 0)) {
      const curPrice = Number(o.unitPrice || 0);
      if (orderPrevSpread > 0 && curPrice > orderPrevSpread) {
        realUnitPrice = curPrice - orderPrevSpread;
      } else if (curPrice > 0) {
        realUnitPrice = curPrice;
      } else if (Number(o.amountUsdt || 0) > 0 && oTotalVes > 0) {
        realUnitPrice = oTotalVes / Number(o.amountUsdt);
      }
    }

    let realAmountUsdt = Number(o.realAmountUsdt || 0);
    if (!(realAmountUsdt > 0)) {
      if (orderPrevSpread > 0 && realUnitPrice > 0 && oTotalVes > 0) {
        realAmountUsdt = oTotalVes / realUnitPrice;
      } else {
        realAmountUsdt = Number(o.amountUsdt || 0);
      }
    }
    const realNetUsdt = Math.max(0, realAmountUsdt - comm);

    const orderSpread = explicitSpreadChange ? effectiveCycleSpread : orderPrevSpread;
    const unitPrice = (orderSpread > 0 && realUnitPrice > 0)
      ? (realUnitPrice + orderSpread)
      : realUnitPrice;
    const amountUsdt = (orderSpread > 0 && unitPrice > 0 && oTotalVes > 0)
      ? (oTotalVes / unitPrice)
      : realAmountUsdt;
    const netUsdt = Math.max(0, amountUsdt - comm);
    const commissionVes = comm * unitPrice;

    const effectiveRealRate = (realAmountUsdt > 0 && oTotalVes > 0)
      ? (oTotalVes / realAmountUsdt)
      : realUnitPrice;
    const spreadProfitUsdt = orderSpread > 0 ? Math.max(0, realNetUsdt - netUsdt) : 0;
    const spreadProfitVes = orderSpread > 0 ? (spreadProfitUsdt * effectiveRealRate) : 0;

    const myCommUsdt = netUsdt * feeRate;
    const myCommVes = myCommUsdt * unitPrice;

    return {
      ...o,
      unitPrice,
      amountUsdt,
      netUsdt,
      commissionVes,
      priceSpreadVes: orderSpread,
      realUnitPrice,
      realAmountUsdt,
      realNetUsdt,
      spreadProfitUsdt,
      spreadProfitVes,
      clientFeeUsdt: myCommUsdt,
      clientFeeVes: myCommVes,
      myCommissionUsdt: myCommUsdt,
      myCommissionVes: myCommVes,
      clientUsdt: Math.max(0, netUsdt - myCommUsdt)
    };
  });

  let totalVes = 0;
  let totalUsdtGross = 0;
  let totalCommissionUsdt = 0;
  let totalCommissionVes = 0;
  let totalUsdtNet = 0;
  let totalRealUsdtGross = 0;
  let totalRealUsdtNet = 0;
  let totalSpreadProfitUsdt = 0;
  let totalSpreadProfitVes = 0;
  let realAvgRateGross = Number(s.realAvgRateGross || 0);

  if (updatedOrders.length > 0) {
    for (const o of updatedOrders) {
      totalVes += Number(o.totalVes || 0);
      totalUsdtGross += Number(o.amountUsdt || 0);
      totalCommissionUsdt += Number(o.commissionUsdt || 0);
      totalCommissionVes += Number(o.commissionVes || 0);
      totalUsdtNet += Number(o.netUsdt || 0);
      totalRealUsdtGross += Number(o.realAmountUsdt || 0);
      totalRealUsdtNet += Number(o.realNetUsdt || 0);
      totalSpreadProfitUsdt += Number(o.spreadProfitUsdt || 0);
      totalSpreadProfitVes += Number(o.spreadProfitVes || 0);
    }
    realAvgRateGross = totalRealUsdtGross > 0 ? (totalVes / totalRealUsdtGross) : realAvgRateGross;
  } else {
    totalVes = Number(s.totalVes || 0);
    totalCommissionUsdt = Number(s.totalCommissionUsdt || 0);
    if (!(realAvgRateGross > 0)) {
      const curAvg = Number(s.avgRateGross || (Number(s.totalUsdtGross || 0) > 0 ? totalVes / Number(s.totalUsdtGross) : 0));
      realAvgRateGross = (prevCycleSpread > 0 && curAvg > prevCycleSpread) ? (curAvg - prevCycleSpread) : curAvg;
    }
    totalRealUsdtGross = Number(s.totalRealUsdtGross || 0) ||
      (realAvgRateGross > 0 ? (totalVes / realAvgRateGross) : Number(s.totalUsdtGross || 0));
    totalRealUsdtNet = Math.max(0, totalRealUsdtGross - totalCommissionUsdt);

    const calcRate = (effectiveCycleSpread > 0 && realAvgRateGross > 0)
      ? (realAvgRateGross + effectiveCycleSpread)
      : realAvgRateGross;
    totalUsdtGross = (effectiveCycleSpread > 0 && calcRate > 0 && totalVes > 0)
      ? (totalVes / calcRate)
      : totalRealUsdtGross;
    totalUsdtNet = Math.max(0, totalUsdtGross - totalCommissionUsdt);
    totalCommissionVes = totalCommissionUsdt * calcRate;
    totalSpreadProfitUsdt = effectiveCycleSpread > 0 ? Math.max(0, totalRealUsdtNet - totalUsdtNet) : 0;
    totalSpreadProfitVes = effectiveCycleSpread > 0 ? (totalSpreadProfitUsdt * realAvgRateGross) : 0;
  }

  const avgRateGross = totalUsdtGross > 0 ? totalVes / totalUsdtGross : Number(s.avgRateGross || 0);
  const avgRateNet = totalUsdtNet > 0 ? totalVes / totalUsdtNet : Number(s.avgRateNet || 0);
  const totalMyCommissionUsdt = totalUsdtNet * feeRate;
  const totalMyCommissionVes = totalMyCommissionUsdt * avgRateGross;
  const totalClientFeeUsdt = totalMyCommissionUsdt;
  const totalClientFeeVes = totalMyCommissionVes;
  const totalClientUsdt = Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
  const avgRateClient = totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0;
  const totalRealProfitUsdt = totalMyCommissionUsdt + totalSpreadProfitUsdt;
  const totalRealProfitVes = totalMyCommissionVes + totalSpreadProfitVes;

  const cleanedCycle = { ...cycle };
  if (effectiveCycleSpread > 0) {
    cleanedCycle.priceSpreadVes = effectiveCycleSpread;
  } else {
    cleanedCycle.priceSpreadVes = 0;
  }

  return {
    ...cleanedCycle,
    serviceFeePercent: feePercent,
    summary: {
      ...s,
      serviceFeePercent: feePercent,
      priceSpreadVes: effectiveCycleSpread,
      realAvgRateGross,
      orderCount: updatedOrders.length > 0 ? updatedOrders.length : Number(s.orderCount || 0),
      completedCount: updatedOrders.length > 0 ? updatedOrders.filter((o) => o.isCompleted).length : Number(s.completedCount || 0),
      paidPendingCount: updatedOrders.length > 0 ? updatedOrders.filter((o) => !o.isCompleted).length : Number(s.paidPendingCount || 0),
      totalVes,
      totalUsdtGross,
      totalUsdtNet,
      totalCommissionUsdt,
      totalCommissionVes,
      totalClientFeeUsdt,
      totalClientFeeVes,
      totalMyCommissionUsdt,
      totalMyCommissionVes,
      totalClientUsdt,
      totalRealUsdtGross,
      totalRealUsdtNet,
      totalSpreadProfitUsdt,
      totalSpreadProfitVes,
      totalRealProfitUsdt,
      totalRealProfitVes,
      avgRateGross,
      avgRateNet,
      avgRateClient
    },
    orders: updatedOrders
  };
}

// Cifrado AES-256-GCM para respaldar configuración/clientes en seed.enc sin exponer texto plano en GitHub
function getEncryptionKey() {
  return crypto.scryptSync(ADMIN_PASSWORD, 'monitor_usdt_salt_v1', 32);
}

function encryptSeedData(dataObj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const jsonStr = JSON.stringify(dataObj);
  const encrypted = Buffer.concat([cipher.update(jsonStr, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptSeedData(payloadStr) {
  const parts = String(payloadStr || '').trim().split('.');
  if (parts.length !== 3) return null;
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const encrypted = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted);
}

// Crear token firmado con rol (ADMIN o CLIENT)
function createAuthToken(sessionPayload) {
  const payload = Buffer.from(JSON.stringify({ ...sessionPayload, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

// Verificar token y devolver datos de sesión ({ role: 'ADMIN' }) o null
function getAuthSession(req) {
  const token = req.headers['x-auth-token'];
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  try {
    const valid = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    if (!valid) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return decoded && decoded.role ? decoded : null;
  } catch (e) {
    return null;
  }
}

// Offset entre reloj de Binance y reloj local de Windows + latencia Ping en ms
let binanceTimeOffsetMs = 0;
let lastTimeSync = 0;
let lastBinancePingMs = 0;

async function measureBinancePing() {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BINANCE_BASE_URL}/api/v3/time`);
    lastBinancePingMs = Math.max(1, Date.now() - t0);
    if (res.ok) {
      const json = await res.json();
      if (json && json.serverTime) {
        binanceTimeOffsetMs = Number(json.serverTime) - Date.now();
        lastTimeSync = Date.now();
      }
    }
  } catch (err) {
    // Mantener último ping conocido si hay error puntual
  }
  return lastBinancePingMs;
}

async function getSyncedTimestamp() {
  const now = Date.now();
  if (now - lastTimeSync > 60000 || lastBinancePingMs === 0) {
    await measureBinancePing();
  }
  return Date.now() + binanceTimeOffsetMs;
}

// Inicializar o cargar base de datos local JSON (con soporte multi-ciclo por banco, clientes y comerciantes)
function loadData() {
  const defaultData = {
    config: {
      apiKey: process.env.BINANCE_API_KEY || '',
      secretKey: process.env.BINANCE_SECRET_KEY || '',
      defaultPayMethod: 'Banesco',
      serviceFeePercent: 0.425
    },
    merchants: [],
    clients: [],
    sharedClientIds: [],
    activeCycles: {
      'Banesco': null,
      'Banco de Venezuela': null
    },
    cycleHistory: [],
    orderPayMethodCache: {}
  };

  const dataDir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    if (fs.existsSync(SEED_ENC_FILE)) {
      try {
        const encRaw = fs.readFileSync(SEED_ENC_FILE, 'utf8');
        const restored = decryptSeedData(encRaw);
        if (restored && typeof restored === 'object') {
          fs.writeFileSync(DATA_FILE, JSON.stringify(restored, null, 2), 'utf8');
        }
      } catch (e) {
        console.warn('No se pudo restaurar seed.enc:', e.message);
      }
    }
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(defaultData, null, 2), 'utf8');
      return defaultData;
    }
  }

  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    const activeCycles = {
      'Banesco': null,
      'Banco de Venezuela': null,
      ...(parsed.activeCycles || {})
    };

    // Migrar ciclo único anterior si existía
    if (parsed.activeCycle && !parsed.activeCycles) {
      const methodKey = parsed.activeCycle.payMethod === 'Banco de Venezuela' ? 'Banco de Venezuela' : 'Banesco';
      activeCycles[methodKey] = parsed.activeCycle;
    }

    // Normalizar ciclos guardados respetando el porcentaje de servicio de cada ciclo (0.425%, 0.325% o 0.2%)
    // y preservando nombres personalizados/fusionados sin borrar facturas ni datos previos.
    const upgradeSavedCycles = (historyList) => {
      if (!Array.isArray(historyList)) return [];
      return historyList.map((cycle) => {
        if (!cycle || !cycle.summary) return cycle;
        const recalculated = recalculateCycleWithFee(cycle, cycle.serviceFeePercent !== undefined ? cycle.serviceFeePercent : cycle.summary.serviceFeePercent);

        let fixedName = recalculated.name;
        if (!recalculated.isMerged && !recalculated.customName) {
          const fixedStart = Number(recalculated.startTime || recalculated.createdAt || 0);
          if (fixedStart > 0) {
            const datePart = `${new Date(fixedStart).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' })} ${new Date(fixedStart).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' })}`;
            const cName = recalculated.clientName && recalculated.clientName !== 'General' ? recalculated.clientName : '';
            fixedName = cName ? `${cName} (${datePart})` : `Ciclo ${datePart}`;
          }
        }

        return {
          ...recalculated,
          name: fixedName
        };
      });
    };

    const merchants = Array.isArray(parsed.merchants)
      ? parsed.merchants.map((m) => ({
          id: m.id,
          name: m.name,
          fullName: m.fullName || '',
          email: m.email || '',
          password: m.password,
          createdAt: m.createdAt || Date.now(),
          updatedAt: m.updatedAt || m.createdAt || Date.now(),
          config: {
            ...defaultData.config,
            ...(m.config || {}),
            serviceFeePercent: normalizeServiceFeePercent(m.config && m.config.serviceFeePercent, 0.425)
          },
          clients: Array.isArray(m.clients) ? m.clients : [],
          sharedClientIds: Array.isArray(m.sharedClientIds) ? Array.from(new Set(m.sharedClientIds.filter(Boolean))) : [],
          activeCycles: {
            'Banesco': null,
            'Banco de Venezuela': null,
            ...(m.activeCycles || {})
          },
          cycleHistory: upgradeSavedCycles(m.cycleHistory)
        }))
      : [];

    return {
      config: {
        ...defaultData.config,
        ...(parsed.config || {}),
        serviceFeePercent: normalizeServiceFeePercent(parsed.config && parsed.config.serviceFeePercent, 0.425),
        apiKey: (parsed.config && parsed.config.apiKey) || defaultData.config.apiKey,
        secretKey: (parsed.config && parsed.config.secretKey) || defaultData.config.secretKey
      },
      merchants,
      clients: Array.isArray(parsed.clients) ? parsed.clients : [],
      sharedClientIds: Array.isArray(parsed.sharedClientIds) ? Array.from(new Set(parsed.sharedClientIds.filter(Boolean))) : [],
      activeCycles,
      cycleHistory: upgradeSavedCycles(parsed.cycleHistory),
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
      orderPayMethodCache: parsed.orderPayMethodCache || {}
    };
  } catch (err) {
    console.error('Error leyendo data.json, usando valores por defecto:', err.message);
    return defaultData;
  }
}

// Obtener el espacio de trabajo (workspace) correspondiente al Admin Supremo o a un Comerciante específico
function getWorkspace(data, authSession) {
  if (authSession && authSession.merchantId) {
    const found = (data.merchants || []).find((m) => m.id === authSession.merchantId);
    if (found) return found;
  }
  return data; // Workspace principal del ADMIN Supremo
}

function getOperatorId(authSession) {
  return authSession && authSession.merchantId ? authSession.merchantId : 'ADMIN';
}

function getAllOperators(data) {
  const list = [
    {
      id: 'ADMIN',
      merchantId: null,
      name: 'Admin Supremo',
      ws: data
    }
  ];
  for (const m of data.merchants || []) {
    list.push({
      id: m.id,
      merchantId: m.id,
      name: m.name || 'Comerciante',
      ws: m
    });
  }
  return list;
}

function getOperatorById(data, operatorId) {
  return getAllOperators(data).find((op) => op.id === operatorId) || null;
}

function findClientGlobally(data, clientId) {
  if (!clientId) return null;
  for (const op of getAllOperators(data)) {
    const found = (op.ws.clients || []).find((c) => c.id === clientId);
    if (found) {
      return {
        client: found,
        ownerOperatorId: op.id,
        ownerMerchantId: op.merchantId,
        ownerName: op.name,
        ownerWs: op.ws
      };
    }
  }
  return null;
}

function findClientByPasswordGlobally(data, candidatePassword) {
  const pass = String(candidatePassword || '').trim();
  if (!pass) return null;
  for (const op of getAllOperators(data)) {
    const found = (op.ws.clients || []).find((c) => String(c.password) === pass);
    if (found) {
      return {
        client: found,
        ownerOperatorId: op.id,
        ownerMerchantId: op.merchantId,
        ownerName: op.name,
        ownerWs: op.ws
      };
    }
  }
  return null;
}

// Listar clientes disponibles en el workspace de un operador (propios + compartidos por otros comerciantes)
function getWorkspaceClients(data, authSession) {
  const myOpId = getOperatorId(authSession);
  const ws = getWorkspace(data, authSession);
  const allOps = getAllOperators(data);
  const result = [];
  const seenIds = new Set();

  // 1) Clientes propios
  for (const c of ws.clients || []) {
    if (!c || !c.id || seenIds.has(c.id)) continue;
    seenIds.add(c.id);
    const sharedWith = allOps
      .filter((op) => op.id !== myOpId && Array.isArray(op.ws.sharedClientIds) && op.ws.sharedClientIds.includes(c.id))
      .map((op) => ({ operatorId: op.id, operatorName: op.name }));

    result.push({
      ...c,
      isShared: false,
      ownerOperatorId: myOpId,
      ownerName: getOperatorById(data, myOpId)?.name || 'Admin Supremo',
      sharedWith
    });
  }

  // 2) Clientes compartidos vinculados a este workspace
  for (const sharedId of ws.sharedClientIds || []) {
    if (!sharedId || seenIds.has(sharedId)) continue;
    const found = findClientGlobally(data, sharedId);
    if (!found) continue;
    seenIds.add(sharedId);
    result.push({
      id: found.client.id,
      name: found.client.name,
      password: authSession.role === 'ADMIN' ? found.client.password : '',
      createdAt: found.client.createdAt,
      isShared: true,
      ownerOperatorId: found.ownerOperatorId,
      ownerName: found.ownerName,
      sharedWith: []
    });
  }

  return result;
}

function getShareableOperatorsList(data, authSession) {
  const myOpId = getOperatorId(authSession);
  return getAllOperators(data)
    .filter((op) => op.id !== myOpId)
    .map((op) => ({
      id: op.id,
      name: op.name
    }));
}

// Verificar que una clave no esté repetida en ningún rol (Admin, Comerciantes ni Clientes)
function findPasswordConflict(data, candidatePassword, excludeId = null) {
  const pass = String(candidatePassword || '').trim();
  if (pass === ADMIN_PASSWORD) {
    return 'el Administrador Supremo';
  }
  for (const m of data.merchants || []) {
    if (m.id !== excludeId && String(m.password) === pass) {
      return `el comerciante "${m.name}"`;
    }
    for (const c of m.clients || []) {
      if (c.id !== excludeId && String(c.password) === pass) {
        return `el cliente "${c.name}" (de ${m.name})`;
      }
    }
  }
  for (const c of data.clients || []) {
    if (c.id !== excludeId && String(c.password) === pass) {
      return `el cliente "${c.name}"`;
    }
  }
  return null;
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.writeFileSync(SEED_ENC_FILE, encryptSeedData(data), 'utf8');
  } catch (e) {
    console.warn('No se pudo actualizar seed.enc:', e.message);
  }
}

// Firma HMAC-SHA256 según documentación oficial Binance C2C SAPI
function createSignature(queryString, secretKey) {
  return crypto
    .createHmac('sha256', secretKey)
    .update(queryString)
    .digest('hex');
}

// Petición firmada a Binance SAPI
async function binanceSignedRequest({ method = 'GET', endpoint, queryParams = {}, body = null, apiKey, secretKey }) {
  if (!apiKey || !secretKey) {
    throw new Error('Faltan las credenciales de API de Binance. Configúralas en el apartado de Configuración API.');
  }

  const timestamp = await getSyncedTimestamp();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && v !== '') {
      params.append(k, String(v));
    }
  }
  params.append('recvWindow', '60000');
  params.append('timestamp', String(timestamp));

  const queryString = params.toString();
  const signature = createSignature(queryString, secretKey);
  const fullUrl = `${BINANCE_BASE_URL}${endpoint}?${queryString}&signature=${signature}`;

  const headers = {
    'X-MBX-APIKEY': apiKey.trim(),
    'clientType': 'WEB',
    'Content-Type': 'application/json;charset=utf-8'
  };

  const fetchOptions = {
    method,
    headers
  };

  if (body && (method === 'POST' || method === 'PUT')) {
    fetchOptions.body = JSON.stringify(body);
  }

  const reqStart = Date.now();
  const response = await fetch(fullUrl, fetchOptions);
  lastBinancePingMs = Math.max(1, Date.now() - reqStart);
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`Respuesta inválida de Binance (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }

  if (!response.ok || (json.code && json.code !== '000000' && Number(json.code) < 0)) {
    const errMsg = json.msg || json.message || `Error HTTP ${response.status}`;
    const errCode = json.code || response.status;
    throw new Error(`Error de Binance (${errCode}): ${errMsg}`);
  }

  return json;
}

// Consultar saldo disponible de USDT en la Billetera de Fondos (Funding Wallet) de Binance
async function fetchFundingUsdtBalance(apiKey, secretKey) {
  if (!apiKey || !secretKey) return null;
  try {
    const res = await binanceSignedRequest({
      method: 'POST',
      endpoint: '/sapi/v1/asset/get-funding-asset',
      queryParams: { asset: 'USDT' },
      apiKey,
      secretKey
    });
    if (Array.isArray(res)) {
      const usdtItem = res.find((item) => String(item.asset || '').toUpperCase() === 'USDT');
      if (usdtItem) {
        return {
          availableUsdt: Number(usdtItem.free || 0),
          frozenUsdt: Number(usdtItem.freeze || 0) + Number(usdtItem.locked || 0)
        };
      }
      return { availableUsdt: 0, frozenUsdt: 0 };
    }
    return null;
  } catch (err) {
    return null;
  }
}

// Obtener detalle de una orden en caso de que payMethodName no venga en el listado
async function fetchOrderPayMethodDetail(orderNumber, apiKey, secretKey, cache) {
  if (cache[orderNumber]) {
    return cache[orderNumber];
  }
  try {
    const detailRes = await binanceSignedRequest({
      method: 'POST',
      endpoint: '/sapi/v1/c2c/orderMatch/getUserOrderDetail',
      body: { adOrderNo: orderNumber },
      apiKey,
      secretKey
    });

    const data = detailRes.data || {};
    const methods = [];

    if (data.payMethodName) methods.push(data.payMethodName);
    if (data.payType) methods.push(data.payType);
    if (data.payBank) methods.push(data.payBank);
    if (Array.isArray(data.payMethods)) {
      for (const pm of data.payMethods) {
        if (pm.tradeMethodName) methods.push(pm.tradeMethodName);
        if (pm.identifier) methods.push(pm.identifier);
        if (pm.bankName) methods.push(pm.bankName);
      }
    }

    const resolved = methods.filter(Boolean).join(' / ') || 'Desconocido';
    cache[orderNumber] = resolved;
    return resolved;
  } catch (err) {
    console.warn(`No se pudo obtener detalle de pago para orden ${orderNumber}:`, err.message);
    return '';
  }
}

// Obtener historial de órdenes C2C en un rango de tiempo (maneja ventanas de 30 días y paginación)
async function fetchC2CBuyOrders({ startTime, endTime, apiKey, secretKey }) {
  const MAX_WINDOW_MS = 29 * 24 * 60 * 60 * 1000;
  const allRawOrders = new Map();

  const syncedNow = await getSyncedTimestamp();
  let currentStart = Number(startTime);
  const finalEnd = Math.max(Number(endTime || syncedNow), syncedNow + 60000);

  if (isNaN(currentStart) || currentStart <= 0) {
    currentStart = syncedNow - 24 * 60 * 60 * 1000;
  }

  while (currentStart < finalEnd) {
    const currentEnd = Math.min(currentStart + MAX_WINDOW_MS, finalEnd);
    let page = 1;
    // IMPORTANTE: La API C2C de Binance devuelve máximo 50 órdenes por página aunque se pida rows=100.
    // Si rows=100, list.length (50) < rows (100) detenía la paginación en la página 1 (solo las últimas 50 órdenes).
    const rows = 50;
    const MAX_PAGES = 50; // Hasta 2.500 órdenes por ventana
    let keepPaging = true;

    while (keepPaging) {
      const response = await binanceSignedRequest({
        method: 'GET',
        endpoint: '/sapi/v1/c2c/orderMatch/listUserOrderHistory',
        queryParams: {
          tradeType: 'BUY',
          startTimestamp: currentStart,
          endTimestamp: currentEnd,
          page,
          rows
        },
        apiKey,
        secretKey
      });

      const list = Array.isArray(response.data) ? response.data : [];
      let oldestCreateTimeOnPage = Infinity;
      for (const item of list) {
        if (item && item.orderNumber) {
          allRawOrders.set(String(item.orderNumber), item);
        }
        const ct = Number(item && item.createTime ? item.createTime : 0);
        if (ct > 0 && ct < oldestCreateTimeOnPage) {
          oldestCreateTimeOnPage = ct;
        }
      }

      const totalReported = Number(response && response.total ? response.total : 0);
      const reachedTotal = totalReported > 0 && (page * rows) >= totalReported;
      const reachedBeforeStart = oldestCreateTimeOnPage < currentStart;

      if (list.length < rows || reachedTotal || reachedBeforeStart || page >= MAX_PAGES) {
        keepPaging = false;
      } else {
        page++;
      }
    }

    currentStart = currentEnd + 1;
  }

  return Array.from(allRawOrders.values());
}

// Normalizar orden y calcular métricas exactas de VES, USDT, Comisión Binance, Spread oculto (+0.50 Bs solo Admin) y Comisión Propia
function normalizeOrder(rawOrder, serviceFeePercent = 0.425, priceSpreadVes = 0) {
  const createTime = Number(rawOrder.createTime || 0);
  const realAmountUsdt = parseFloat(rawOrder.amount || '0') || 0;
  const totalVes = parseFloat(rawOrder.totalPrice || '0') || 0;
  const realUnitPrice = parseFloat(rawOrder.unitPrice || '0') || (realAmountUsdt > 0 ? totalVes / realAmountUsdt : 0);

  const makerCommission = parseFloat(rawOrder.commission || '0') || 0;
  const takerCommission = parseFloat(rawOrder.takerCommission || '0') || 0;
  const role = String(rawOrder.advertisementRole || '').toUpperCase();

  let commissionUsdt = 0;
  if (role === 'MAKER') {
    commissionUsdt = makerCommission || takerCommission;
  } else if (role === 'TAKER') {
    commissionUsdt = takerCommission || makerCommission;
  } else {
    commissionUsdt = Math.max(makerCommission, takerCommission);
  }

  const realNetUsdt = Math.max(0, realAmountUsdt - commissionUsdt);

  // Spread oculto (+0.50 Bs por USDT, exclusivo del Admin Supremo):
  // Se suma +0.50 Bs a la tasa de compra manteniendo los VES Pagados reales exactos,
  // y se recalculan los USDT Comprados y USDT Netos sobre esa tasa incrementada.
  const spreadVes = Number(priceSpreadVes) > 0 ? Number(priceSpreadVes) : 0;
  const unitPrice = (spreadVes > 0 && realUnitPrice > 0) ? (realUnitPrice + spreadVes) : realUnitPrice;
  const amountUsdt = (spreadVes > 0 && unitPrice > 0 && totalVes > 0) ? (totalVes / unitPrice) : realAmountUsdt;
  const netUsdt = Math.max(0, amountUsdt - commissionUsdt);
  const commissionVes = commissionUsdt * unitPrice;

  const effectiveRealRate = (realAmountUsdt > 0 && totalVes > 0) ? (totalVes / realAmountUsdt) : realUnitPrice;
  const spreadProfitUsdt = spreadVes > 0 ? Math.max(0, realNetUsdt - netUsdt) : 0;
  const spreadProfitVes = spreadVes > 0 ? (spreadProfitUsdt * effectiveRealRate) : 0;

  // El cliente cubre la comisión de Binance y el % de comisión de servicio seleccionado:
  // - Los USDT Netos comprados (netUsdt) ya tienen descontada la comisión de Binance.
  // - La comisión del servicio (myCommissionUsdt) es el % seleccionado sobre netUsdt.
  // - Lo que se envía al cliente (clientUsdt) es netUsdt menos esa comisión de servicio.
  const feeRate = Number(serviceFeePercent) / 100;
  const myCommissionUsdt = netUsdt * feeRate;
  const myCommissionVes = myCommissionUsdt * unitPrice;
  const clientFeeUsdt = myCommissionUsdt;
  const clientFeeVes = myCommissionVes;
  const clientUsdt = Math.max(0, netUsdt - myCommissionUsdt);

  const statusRaw = String(rawOrder.orderStatus || '').toUpperCase();
  const isCompleted = statusRaw === 'COMPLETED' || statusRaw === '4';
  const isBuyerPayed = statusRaw === 'BUYER_PAYED' || statusRaw === '2' || statusRaw === 'TRADING' || statusRaw === '1';

  let statusLabel = statusRaw;
  if (isCompleted) statusLabel = 'COMPLETADA';
  else if (statusRaw === 'BUYER_PAYED' || statusRaw === '2') statusLabel = 'PAGADA (Liberando)';
  else if (statusRaw === 'TRADING' || statusRaw === '1') statusLabel = 'EN CURSO';
  else if (statusRaw.includes('CANCEL')) statusLabel = 'CANCELADA';

  const payMethodName = String(rawOrder.payMethodName || '').trim();

  return {
    orderNumber: String(rawOrder.orderNumber || ''),
    advNo: String(rawOrder.advNo || ''),
    tradeType: String(rawOrder.tradeType || 'BUY').toUpperCase(),
    asset: String(rawOrder.asset || 'USDT').toUpperCase(),
    fiat: String(rawOrder.fiat || 'VES').toUpperCase(),
    fiatSymbol: String(rawOrder.fiatSymbol || 'Bs.'),
    amountUsdt,
    netUsdt,
    clientFeeUsdt,
    clientFeeVes,
    myCommissionUsdt,
    myCommissionVes,
    clientUsdt,
    totalVes,
    unitPrice,
    commissionUsdt,
    commissionVes,
    makerCommission,
    takerCommission,
    priceSpreadVes: spreadVes,
    realUnitPrice,
    realAmountUsdt,
    realNetUsdt,
    spreadProfitUsdt,
    spreadProfitVes,
    advertisementRole: role || 'TAKER',
    orderStatus: statusRaw,
    statusLabel,
    isCompleted,
    isBuyerPayed,
    createTime,
    createTimeIso: createTime ? new Date(createTime).toISOString() : '',
    payMethodName: payMethodName || 'No especificado',
    counterPartNickName: String(rawOrder.counterPartNickName || 'Usuario P2P')
  };
}

// Evaluar si el método de pago de una orden coincide con el filtro seleccionado
function matchesPayMethod(orderPayMethod, filterValue) {
  const rawFilter = String(filterValue || '').trim().toLowerCase();
  if (!rawFilter || rawFilter === 'all' || rawFilter === 'todos') {
    return true;
  }

  const orderMethod = String(orderPayMethod || '').trim().toLowerCase();
  const parts = rawFilter.split(',').map((p) => p.trim()).filter(Boolean);

  return parts.some((part) => {
    if (part === 'banesco') {
      return orderMethod.includes('banesco');
    }
    if (part === 'banco de venezuela' || part === 'venezuela' || part === 'bdv') {
      return (
        orderMethod.includes('venezuela') ||
        orderMethod.includes('bankvenezuela') ||
        orderMethod.includes('bdv')
      );
    }
    return orderMethod.includes(part);
  });
}

// Filtrar y calcular totales del conjunto de órdenes (con soporte de tope exacto en Bs. targetVes por cliente)
function buildOrderSummary(orders, {
  startTime,
  endTime,
  payMethodFilter = 'Banesco',
  assetFilter = 'USDT',
  fiatFilter = 'VES',
  includePaidPending = true,
  preExistingCompletedIds = [],
  targetVes = null,
  serviceFeePercent = 0.425,
  priceSpreadVes = 0
}) {
  const startMs = Number(startTime || 0);
  const endMs = Number(endTime || Date.now()) + 120000;
  const excludedSet = new Set(Array.isArray(preExistingCompletedIds) ? preExistingCompletedIds : []);
  const numericTargetVes = Number(targetVes) > 0 ? Number(targetVes) : 0;
  const feePercent = normalizeServiceFeePercent(serviceFeePercent, 0.425);
  const feeRate = feePercent / 100;

  const validInPeriod = orders.filter((o) => {
    if (o.tradeType !== 'BUY') return false;
    if (assetFilter && o.asset !== assetFilter.toUpperCase()) return false;
    if (fiatFilter && fiatFilter !== 'ALL' && o.fiat !== fiatFilter.toUpperCase()) return false;

    const statusAllowed = o.isCompleted || (includePaidPending && (o.orderStatus === 'BUYER_PAYED' || o.orderStatus === '2'));
    if (!statusAllowed) return false;

    if (excludedSet.size > 0 && excludedSet.has(o.orderNumber)) {
      return false;
    }

    const effectiveStart = excludedSet.size > 0 ? startMs - 45 * 60 * 1000 : startMs;
    if (effectiveStart > 0 && o.createTime < effectiveStart) return false;
    if (endMs > 0 && o.createTime > endMs) return false;
    return true;
  });

  const detectedMethods = {};
  for (const o of validInPeriod) {
    const key = o.payMethodName || 'No especificado';
    detectedMethods[key] = (detectedMethods[key] || 0) + 1;
  }

  let matchedByBank = validInPeriod.filter((o) => matchesPayMethod(o.payMethodName, payMethodFilter));

  // Si el ciclo tiene una meta específica de Bs. (targetVes) enviada por el cliente,
  // contabilizar cronológicamente hasta cubrir exactamente los Bs. del cliente.
  if (numericTargetVes > 0) {
    const chronological = [...matchedByBank].sort((a, b) => a.createTime - b.createTime);
    const cappedList = [];
    let remainingVes = numericTargetVes;

    for (const o of chronological) {
      if (remainingVes <= 0.005) break;

      if (o.totalVes <= remainingVes + 0.005) {
        cappedList.push(o);
        remainingVes = Math.max(0, remainingVes - o.totalVes);
      } else {
        const ratio = remainingVes / o.totalVes;
        const cappedAmountUsdt = o.amountUsdt * ratio;
        const cappedCommissionUsdt = o.commissionUsdt * ratio;
        const cappedCommissionVes = o.commissionVes * ratio;
        const cappedNetUsdt = o.netUsdt * ratio;
        const cappedMyCommUsdt = cappedNetUsdt * feeRate;
        const cappedClientFeeUsdt = cappedMyCommUsdt;
        const cappedRealAmountUsdt = Number(o.realAmountUsdt !== undefined ? o.realAmountUsdt : o.amountUsdt) * ratio;
        const cappedRealNetUsdt = Number(o.realNetUsdt !== undefined ? o.realNetUsdt : o.netUsdt) * ratio;
        const cappedSpreadProfitUsdt = Number(o.spreadProfitUsdt || 0) * ratio;
        const cappedSpreadProfitVes = Number(o.spreadProfitVes || 0) * ratio;
        cappedList.push({
          ...o,
          totalVes: remainingVes,
          amountUsdt: cappedAmountUsdt,
          commissionUsdt: cappedCommissionUsdt,
          commissionVes: cappedCommissionVes,
          netUsdt: cappedNetUsdt,
          realAmountUsdt: cappedRealAmountUsdt,
          realNetUsdt: cappedRealNetUsdt,
          spreadProfitUsdt: cappedSpreadProfitUsdt,
          spreadProfitVes: cappedSpreadProfitVes,
          clientFeeUsdt: cappedClientFeeUsdt,
          clientFeeVes: cappedClientFeeUsdt * o.unitPrice,
          myCommissionUsdt: cappedMyCommUsdt,
          myCommissionVes: cappedMyCommUsdt * o.unitPrice,
          clientUsdt: Math.max(0, cappedNetUsdt - cappedMyCommUsdt),
          originalTotalVes: o.totalVes,
          isCappedToTarget: true
        });
        remainingVes = 0;
      }
    }
    matchedByBank = cappedList;
  }

  const filteredOrders = matchedByBank.sort((a, b) => b.createTime - a.createTime);

  let totalVes = 0;
  let totalUsdtGross = 0;
  let totalUsdtNet = 0;
  let totalCommissionUsdt = 0;
  let totalCommissionVes = 0;
  let totalRealUsdtGross = 0;
  let totalRealUsdtNet = 0;
  let totalSpreadProfitUsdt = 0;
  let totalSpreadProfitVes = 0;
  let completedCount = 0;
  let paidPendingCount = 0;

  for (const o of filteredOrders) {
    totalVes += o.totalVes;
    totalUsdtGross += o.amountUsdt;
    totalUsdtNet += o.netUsdt;
    totalCommissionUsdt += o.commissionUsdt;
    totalCommissionVes += o.commissionVes;
    totalRealUsdtGross += Number(o.realAmountUsdt !== undefined ? o.realAmountUsdt : (o.amountUsdt || 0));
    totalRealUsdtNet += Number(o.realNetUsdt !== undefined ? o.realNetUsdt : (o.netUsdt || 0));
    totalSpreadProfitUsdt += Number(o.spreadProfitUsdt || 0);
    totalSpreadProfitVes += Number(o.spreadProfitVes || 0);
    if (o.isCompleted) completedCount++;
    else paidPendingCount++;
  }

  const avgRateGross = totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0;
  const avgRateNet = totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0;

  // Esquema donde el cliente cubre la comisión de Binance:
  // - Los USDT Netos comprados (totalUsdtNet) ya tienen descontada la comisión de Binance.
  // - La comisión de servicio (totalMyCommissionUsdt) es el porcentaje seleccionado (0.425%, 0.325% o 0.2%) sobre totalUsdtNet.
  // - Al cliente se le envía totalUsdtNet menos esa comisión de servicio.
  const totalMyCommissionUsdt = totalUsdtNet * feeRate;
  const totalMyCommissionVes = totalMyCommissionUsdt * avgRateGross;
  const totalClientFeeUsdt = totalMyCommissionUsdt;
  const totalClientFeeVes = totalMyCommissionVes;
  const totalClientUsdt = Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
  const avgRateClient = totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0;
  const totalRealProfitUsdt = totalMyCommissionUsdt + totalSpreadProfitUsdt;
  const totalRealProfitVes = totalMyCommissionVes + totalSpreadProfitVes;
  const firstOrderSpread = filteredOrders.find((o) => Number(o.priceSpreadVes || 0) > 0);
  const effectiveSpreadVes = Number(priceSpreadVes || 0) ||
    (firstOrderSpread ? Number(firstOrderSpread.priceSpreadVes) : 0);

  return {
    summary: {
      serviceFeePercent: feePercent,
      priceSpreadVes: effectiveSpreadVes,
      orderCount: filteredOrders.length,
      completedCount,
      paidPendingCount,
      totalCompletedAllMethods: validInPeriod.length,
      totalVes,
      totalUsdtGross,
      totalUsdtNet,
      totalCommissionUsdt,
      totalCommissionVes,
      totalClientFeeUsdt,
      totalClientFeeVes,
      totalMyCommissionUsdt,
      totalMyCommissionVes,
      totalClientUsdt,
      totalRealUsdtGross,
      totalRealUsdtNet,
      totalSpreadProfitUsdt,
      totalSpreadProfitVes,
      totalRealProfitUsdt,
      totalRealProfitVes,
      avgRateGross,
      avgRateNet,
      avgRateClient,
      targetVes: numericTargetVes > 0 ? numericTargetVes : null,
      remainingVes: numericTargetVes > 0 ? Math.max(0, numericTargetVes - totalVes) : null,
      payMethodFilter: payMethodFilter || 'Todos',
      startTime: startMs,
      endTime: Number(endTime || Date.now())
    },
    detectedMethods,
    orders: filteredOrders
  };
}

// Utilidad para leer body JSON
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error('Payload demasiado grande'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('JSON inválido en la petición'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function maskKey(key) {
  if (!key || key.length < 10) return key ? '****' : '';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

// Verificar si un ciclo pertenece al operador actual (ADMIN/MERCHANT) o a un cliente específico
function cycleBelongsToClient(cycle, authSession, workspaceMerchantId = null) {
  if (!cycle || !authSession) return false;
  if (authSession.role === 'ADMIN' || authSession.role === 'MERCHANT') return true;
  if (cycle.clientId && authSession.clientId) {
    return cycle.clientId === authSession.clientId;
  }
  // Fallback heredado solo dentro del workspace dueño del cliente si el ciclo antiguo no tenía clientId
  if (
    !cycle.clientId &&
    (workspaceMerchantId || null) === (authSession.merchantId || null) &&
    cycle.clientName &&
    authSession.userName &&
    cycle.clientName.toLowerCase() === authSession.userName.toLowerCase()
  ) {
    return true;
  }
  return false;
}

// Servidor HTTP
const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // Health check para Render y servicios en la nube
    if (req.method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, status: 'healthy', service: 'monitor-usdt' });
    }

    // Exportar estado cifrado actual (protegido por clave maestra) para sincronizar antes de git push
    if (req.method === 'GET' && pathname === '/api/admin/seed') {
      const keyHeader = String(req.headers['x-admin-key'] || '').trim();
      if (keyHeader !== ADMIN_PASSWORD) {
        return sendJson(res, 403, { ok: false, error: 'No autorizado' });
      }
      const data = loadData();
      return sendJson(res, 200, { ok: true, seedEnc: encryptSeedData(data) });
    }

    // Login obligatorio de acceso al panel (Admin Supremo: 09009001009 | Comerciantes | Clientes)
    if (req.method === 'POST' && pathname === '/api/login') {
      const body = await readJsonBody(req);
      const inputPass = String(body.password || '').trim();
      const data = loadData();

      // 1) Admin Supremo
      if (inputPass === ADMIN_PASSWORD) {
        const sessionPayload = { role: 'ADMIN', userName: 'ADMIN', clientId: null, merchantId: null };
        const token = createAuthToken(sessionPayload);
        return sendJson(res, 200, {
          ok: true,
          ...sessionPayload,
          token
        });
      }

      // 2) Comerciante registrado por el Admin Supremo
      const matchedMerchant = (data.merchants || []).find((m) => String(m.password) === inputPass);
      if (matchedMerchant) {
        const sessionPayload = {
          role: 'MERCHANT',
          userName: matchedMerchant.name,
          clientId: null,
          merchantId: matchedMerchant.id
        };
        const token = createAuthToken(sessionPayload);
        return sendJson(res, 200, {
          ok: true,
          ...sessionPayload,
          token
        });
      }

      // 3) Cliente directo del Admin Supremo
      const matchedAdminClient = (data.clients || []).find((c) => String(c.password) === inputPass);
      if (matchedAdminClient) {
        const sessionPayload = {
          role: 'CLIENT',
          userName: matchedAdminClient.name,
          clientId: matchedAdminClient.id,
          merchantId: null
        };
        const token = createAuthToken(sessionPayload);
        return sendJson(res, 200, {
          ok: true,
          ...sessionPayload,
          token
        });
      }

      // 4) Cliente perteneciente a alguno de los Comerciantes
      for (const m of data.merchants || []) {
        const matchedSubClient = (m.clients || []).find((c) => String(c.password) === inputPass);
        if (matchedSubClient) {
          const sessionPayload = {
            role: 'CLIENT',
            userName: matchedSubClient.name,
            clientId: matchedSubClient.id,
            merchantId: m.id
          };
          const token = createAuthToken(sessionPayload);
          return sendJson(res, 200, {
            ok: true,
            ...sessionPayload,
            token
          });
        }
      }

      return sendJson(res, 401, {
        ok: false,
        error: 'Clave de acceso incorrecta.'
      });
    }

    // Registro directo y autónomo exclusivo para COMERCIANTES (sin requerir al Admin Supremo)
    if (req.method === 'POST' && pathname === '/api/auth/register-merchant') {
      const body = await readJsonBody(req);
      const fullName = String(body.fullName || '').trim();
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '').trim();

      if (!fullName || !name || !email || !password) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Debes completar todos los campos: Nombre y Apellido, Nombre de Comerciante, Correo y Contraseña.'
        });
      }

      if (!email.includes('@') || !email.includes('.')) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Ingresa un correo electrónico válido.'
        });
      }

      const data = loadData();
      const conflict = findPasswordConflict(data, password);
      if (conflict) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Esa contraseña ya está en uso. Por favor elige una contraseña diferente.'
        });
      }

      const nameConflict = (data.merchants || []).find(
        (m) => String(m.name || '').trim().toLowerCase() === name.toLowerCase()
      );
      if (nameConflict) {
        return sendJson(res, 400, {
          ok: false,
          error: `El nombre de comerciante "${name}" ya está registrado. Elige otro nombre.`
        });
      }

      const emailConflict = (data.merchants || []).find(
        (m) => String(m.email || '').trim().toLowerCase() === email
      );
      if (emailConflict) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Ese correo electrónico ya tiene una cuenta de comerciante registrada.'
        });
      }

      const newMerchant = {
        id: `mer_${Date.now()}`,
        name,
        fullName,
        email,
        password,
        createdAt: Date.now(),
        config: {
          apiKey: '',
          secretKey: '',
          defaultPayMethod: 'Banesco',
          serviceFeePercent: 0.425
        },
        clients: [],
        sharedClientIds: [],
        activeCycles: {
          'Banesco': null,
          'Banco de Venezuela': null
        },
        cycleHistory: []
      };

      data.merchants.push(newMerchant);
      saveData(data);

      const sessionPayload = {
        role: 'MERCHANT',
        userName: newMerchant.name,
        clientId: null,
        merchantId: newMerchant.id
      };
      const token = createAuthToken(sessionPayload);

      return sendJson(res, 200, {
        ok: true,
        message: `¡Bienvenido, ${newMerchant.name}! Tu cuenta de Comerciante ha sido creada exitosamente.`,
        ...sessionPayload,
        token
      });
    }

    // Cerrar sesión
    if (req.method === 'POST' && pathname === '/api/logout') {
      return sendJson(res, 200, { ok: true });
    }

    // Proteger absolutamente todas las rutas /api/* exigiendo token válido con rol
    let authSession = null;
    if (pathname.startsWith('/api/')) {
      authSession = getAuthSession(req);
      if (!authSession) {
        return sendJson(res, 401, {
          ok: false,
          unauthorized: true,
          error: 'Acceso bloqueado. Ingresa tu clave de acceso.'
        });
      }
    }

    // 0. Endpoint rápido de Ping a Binance + Saldo en Fondos para Operadores (ADMIN / MERCHANT)
    if (req.method === 'GET' && pathname === '/api/ping') {
      const pingMs = await measureBinancePing();
      let fundingBalance = null;
      let merchants = undefined;
      let merchantsSpreadSummary = undefined;
      if (authSession.role === 'ADMIN' || authSession.role === 'MERCHANT') {
        const data = loadData();
        const ws = getWorkspace(data, authSession);
        fundingBalance = await fetchFundingUsdtBalance(ws.config.apiKey, ws.config.secretKey);
        if (authSession.role === 'ADMIN') {
          const mInfo = buildMerchantsSummary(data);
          merchants = mInfo.merchants;
          merchantsSpreadSummary = mInfo.merchantsSpreadSummary;
        }
      }
      return sendJson(res, 200, {
        ok: true,
        pingMs,
        fundingBalance,
        role: authSession.role,
        userName: authSession.userName,
        ...(merchants !== undefined ? { merchants, merchantsSpreadSummary } : {})
      });
    }

    // 1. Obtener estado general (diferenciado entre ADMIN, MERCHANT y CLIENTE)
    if (req.method === 'GET' && pathname === '/api/state') {
      const data = loadData();
      saveData(data);
      const pingMs = await measureBinancePing();
      const ws = getWorkspace(data, authSession);

      if (authSession.role === 'ADMIN' || authSession.role === 'MERCHANT') {
        const fundingBalance = await fetchFundingUsdtBalance(ws.config.apiKey, ws.config.secretKey);
        const isSuperAdmin = authSession.role === 'ADMIN';
        const mInfo = isSuperAdmin
          ? buildMerchantsSummary(data)
          : { merchants: [], merchantsSpreadSummary: null };

        return sendJson(res, 200, {
          ok: true,
          role: authSession.role,
          userName: authSession.userName,
          clientId: null,
          merchantId: authSession.merchantId || null,
          operatorId: getOperatorId(authSession),
          pingMs,
          fundingBalance,
          config: {
            hasCredentials: Boolean(ws.config.apiKey && ws.config.secretKey),
            apiKeyMasked: maskKey(ws.config.apiKey),
            apiKey: ws.config.apiKey || '',
            secretKey: ws.config.secretKey || '',
            defaultPayMethod: ws.config.defaultPayMethod || 'Banesco',
            serviceFeePercent: normalizeServiceFeePercent(ws.config.serviceFeePercent, 0.425),
            manualSpreadEnabled: true
          },
          merchants: mInfo.merchants,
          merchantsSpreadSummary: mInfo.merchantsSpreadSummary,
          shareableOperators: getShareableOperatorsList(data, authSession),
          clients: getWorkspaceClients(data, authSession),
          activeCycles: ws.activeCycles,
          cycleHistory: ws.cycleHistory
        });
      } else {
        // Vista exclusiva del Cliente: busca sus ciclos activos y cerrados a través de TODOS los operadores (Admin y Comerciantes que lo compartan)
        const allOps = getAllOperators(data);
        const clientActiveCyclesList = [];
        const clientActiveCycles = {
          'Banesco': null,
          'Banco de Venezuela': null
        };
        const clientHistory = [];
        let anyHasCredentials = false;

        for (const op of allOps) {
          const opHasCreds = Boolean(op.ws.config && op.ws.config.apiKey && op.ws.config.secretKey);
          if (op.merchantId === (authSession.merchantId || null) && opHasCreds) {
            anyHasCredentials = true;
          }

          for (const bankKey of ['Banesco', 'Banco de Venezuela']) {
            const ac = op.ws.activeCycles && op.ws.activeCycles[bankKey];
            if (ac && cycleBelongsToClient(ac, authSession, op.merchantId)) {
              if (opHasCreds) anyHasCredentials = true;
              const enrichedCycle = sanitizeCycleForExternal({
                ...ac,
                operatorId: op.id,
                operatorName: op.name,
                serviceFeePercent: normalizeServiceFeePercent(ac.serviceFeePercent, op.ws.config && op.ws.config.serviceFeePercent)
              });
              clientActiveCyclesList.push({
                key: `${op.id}::${bankKey}`,
                operatorId: op.id,
                operatorName: op.name,
                bank: bankKey,
                cycle: enrichedCycle
              });
              if (!clientActiveCycles[bankKey]) {
                clientActiveCycles[bankKey] = enrichedCycle;
              }
            }
          }

          for (const hc of op.ws.cycleHistory || []) {
            if (cycleBelongsToClient(hc, authSession, op.merchantId)) {
              clientHistory.push(sanitizeCycleForExternal({
                ...hc,
                operatorId: hc.operatorId || op.id,
                operatorName: hc.operatorName || op.name
              }));
            }
          }
        }

        clientHistory.sort((a, b) => Number(b.endTime || b.startTime || 0) - Number(a.endTime || a.startTime || 0));

        return sendJson(res, 200, {
          ok: true,
          role: 'CLIENT',
          userName: authSession.userName,
          clientId: authSession.clientId,
          merchantId: authSession.merchantId || null,
          pingMs,
          config: {
            hasCredentials: anyHasCredentials,
            defaultPayMethod: 'Banesco',
            serviceFeePercent: 0.425
          },
          merchants: [],
          shareableOperators: [],
          clients: [],
          activeCycles: clientActiveCycles,
          clientActiveCyclesList,
          cycleHistory: clientHistory
        });
      }
    }

    // Rutas exclusivas de ADMIN SUPREMO (/api/merchants)
    if ((pathname === '/api/merchants' || pathname.startsWith('/api/merchants/')) && authSession.role !== 'ADMIN') {
      return sendJson(res, 403, {
        ok: false,
        error: 'Acción exclusiva del Administrador Supremo.'
      });
    }

    // 1a-I. Crear nuevo Comerciante (Solo ADMIN Supremo)
    if (req.method === 'POST' && pathname === '/api/merchants') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const fullName = String(body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '').trim();

      if (!name || !password) {
        return sendJson(res, 400, { ok: false, error: 'Debes ingresar el nombre y la clave del comerciante.' });
      }

      const data = loadData();
      const conflict = findPasswordConflict(data, password);
      if (conflict) {
        return sendJson(res, 400, { ok: false, error: `Esa clave ya está en uso por ${conflict}. Usa una clave única.` });
      }

      const newMerchant = {
        id: `mer_${Date.now()}`,
        name,
        fullName,
        email,
        password,
        createdAt: Date.now(),
        config: {
          apiKey: '',
          secretKey: '',
          defaultPayMethod: 'Banesco',
          serviceFeePercent: 0.425
        },
        clients: [],
        sharedClientIds: [],
        activeCycles: {
          'Banesco': null,
          'Banco de Venezuela': null
        },
        cycleHistory: []
      };

      data.merchants.push(newMerchant);
      saveData(data);

      const mInfo = buildMerchantsSummary(data);
      return sendJson(res, 200, {
        ok: true,
        message: `Comerciante "${name}" registrado correctamente.`,
        merchants: mInfo.merchants,
        merchantsSpreadSummary: mInfo.merchantsSpreadSummary
      });
    }

    // 1a-II. Cambiar clave de un Comerciante (Solo ADMIN Supremo)
    if (req.method === 'PUT' && pathname.startsWith('/api/merchants/')) {
      const merchantId = decodeURIComponent(pathname.replace('/api/merchants/', ''));
      const body = await readJsonBody(req);
      const newPassword = String(body.password || '').trim();

      if (!newPassword) {
        return sendJson(res, 400, { ok: false, error: 'La nueva clave no puede estar vacía.' });
      }

      const data = loadData();
      const targetMerchant = (data.merchants || []).find((m) => m.id === merchantId);
      if (!targetMerchant) {
        return sendJson(res, 404, { ok: false, error: 'Comerciante no encontrado.' });
      }

      const conflict = findPasswordConflict(data, newPassword, merchantId);
      if (conflict) {
        return sendJson(res, 400, { ok: false, error: `Esa clave ya está en uso por ${conflict}. Usa una clave única.` });
      }

      targetMerchant.password = newPassword;
      targetMerchant.updatedAt = Date.now();
      saveData(data);

      const mInfo = buildMerchantsSummary(data);
      return sendJson(res, 200, {
        ok: true,
        message: `Clave del comerciante "${targetMerchant.name}" actualizada correctamente.`,
        merchants: mInfo.merchants,
        merchantsSpreadSummary: mInfo.merchantsSpreadSummary
      });
    }

    // 1a-III. Eliminar un Comerciante (Solo ADMIN Supremo)
    if (req.method === 'DELETE' && pathname.startsWith('/api/merchants/')) {
      const merchantId = decodeURIComponent(pathname.replace('/api/merchants/', ''));
      const data = loadData();
      data.merchants = (data.merchants || []).filter((m) => m.id !== merchantId);
      data.deletedIds = Array.from(new Set([...(data.deletedIds || []), merchantId]));
      liveMerchantSpreadCache.delete(`${merchantId}::Banesco`);
      liveMerchantSpreadCache.delete(`${merchantId}::Banco de Venezuela`);
      saveData(data);

      const mInfo = buildMerchantsSummary(data);
      return sendJson(res, 200, {
        ok: true,
        merchants: mInfo.merchants,
        merchantsSpreadSummary: mInfo.merchantsSpreadSummary
      });
    }

    // Rutas de Operador (permitidas tanto a ADMIN Supremo como a MERCHANT, bloqueadas para CLIENT)
    const operatorPaths = ['/api/config', '/api/test-connection', '/api/clients', '/api/orders', '/api/cycle/start', '/api/cycle/stop', '/api/cycle/cancel'];
    if (
      (operatorPaths.includes(pathname) || pathname.startsWith('/api/cycle/') || pathname.startsWith('/api/clients/')) &&
      authSession.role !== 'ADMIN' &&
      authSession.role !== 'MERCHANT'
    ) {
      return sendJson(res, 403, {
        ok: false,
        error: 'Acción permitida únicamente para Administradores y Comerciantes.'
      });
    }

    // 1b. Crear nuevo Cliente en el workspace actual (ADMIN o MERCHANT)
    if (req.method === 'POST' && pathname === '/api/clients') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const password = String(body.password || '').trim();

      if (!name || !password) {
        return sendJson(res, 400, { ok: false, error: 'Debes ingresar el nombre y la clave del cliente.' });
      }

      const data = loadData();
      const existingClientMatch = findClientByPasswordGlobally(data, password);
      if (existingClientMatch) {
        return sendJson(res, 400, {
          ok: false,
          error: `Esa clave ya pertenece al cliente "${existingClientMatch.client.name}" (${existingClientMatch.ownerName}). Si deseas compartirlo, usa el botón "🤝 Vincular Cliente Existente" con su clave.`
        });
      }

      const conflict = findPasswordConflict(data, password);
      if (conflict) {
        return sendJson(res, 400, { ok: false, error: `Esa clave ya está en uso por ${conflict}. Usa una clave única.` });
      }

      const ws = getWorkspace(data, authSession);
      const newClient = {
        id: `cli_${Date.now()}`,
        name,
        password,
        createdAt: Date.now()
      };

      ws.clients.push(newClient);
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Cliente "${name}" registrado correctamente.`,
        clients: getWorkspaceClients(data, authSession),
        shareableOperators: getShareableOperatorsList(data, authSession)
      });
    }

    // 1b-II. Vincular un cliente ya existente (de otro comerciante o Admin) por su clave de acceso para compartirlo
    if (req.method === 'POST' && pathname === '/api/clients/link') {
      const body = await readJsonBody(req);
      const password = String(body.password || '').trim();

      if (!password) {
        return sendJson(res, 400, { ok: false, error: 'Ingresa la clave de acceso del cliente que deseas vincular.' });
      }

      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const match = findClientByPasswordGlobally(data, password);

      if (!match) {
        return sendJson(res, 404, {
          ok: false,
          error: 'No existe ningún cliente registrado con esa clave de acceso.'
        });
      }

      if (match.ownerOperatorId === myOpId) {
        return sendJson(res, 400, {
          ok: false,
          error: `El cliente "${match.client.name}" ya es tuyo y está en tu lista de clientes.`
        });
      }

      if (!Array.isArray(ws.sharedClientIds)) ws.sharedClientIds = [];
      if (ws.sharedClientIds.includes(match.client.id)) {
        return sendJson(res, 400, {
          ok: false,
          error: `El cliente "${match.client.name}" ya está vinculado a tu cuenta.`
        });
      }

      ws.sharedClientIds.push(match.client.id);
      if (ws !== data) ws.updatedAt = Date.now();
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Cliente "${match.client.name}" (de ${match.ownerName}) vinculado correctamente. Ahora ambos pueden subirle Bs. con ciclos independientes.`,
        clients: getWorkspaceClients(data, authSession),
        shareableOperators: getShareableOperatorsList(data, authSession)
      });
    }

    // 1b-III. Compartir o dejar de compartir un cliente propio con otro Comerciante / Admin
    if (req.method === 'POST' && pathname === '/api/clients/share') {
      const body = await readJsonBody(req);
      const clientId = String(body.clientId || '').trim();
      const targetOperatorId = String(body.targetOperatorId || '').trim();
      const shouldShare = body.shared !== false;

      if (!clientId || !targetOperatorId) {
        return sendJson(res, 400, { ok: false, error: 'Debes indicar el cliente y el comerciante destino.' });
      }

      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);

      // Verificar que el cliente pertenezca al operador actual (o sea ADMIN Supremo)
      let ownerClient = (ws.clients || []).find((c) => c.id === clientId);
      if (!ownerClient && authSession.role === 'ADMIN') {
        const globalMatch = findClientGlobally(data, clientId);
        if (globalMatch) ownerClient = globalMatch.client;
      }
      if (!ownerClient) {
        return sendJson(res, 404, { ok: false, error: 'Solo puedes compartir tus propios clientes registrados.' });
      }

      if (targetOperatorId === myOpId) {
        return sendJson(res, 400, { ok: false, error: 'No puedes compartir un cliente contigo mismo.' });
      }

      const targetOp = getOperatorById(data, targetOperatorId);
      if (!targetOp) {
        return sendJson(res, 404, { ok: false, error: 'Comerciante destino no encontrado.' });
      }

      if (!Array.isArray(targetOp.ws.sharedClientIds)) {
        targetOp.ws.sharedClientIds = [];
      }

      if (shouldShare) {
        if (!targetOp.ws.sharedClientIds.includes(clientId)) {
          targetOp.ws.sharedClientIds.push(clientId);
        }
      } else {
        targetOp.ws.sharedClientIds = targetOp.ws.sharedClientIds.filter((id) => id !== clientId);
      }

      if (targetOp.ws !== data) targetOp.ws.updatedAt = Date.now();
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: shouldShare
          ? `Cliente "${ownerClient.name}" compartido con "${targetOp.name}".`
          : `Se dejó de compartir "${ownerClient.name}" con "${targetOp.name}".`,
        clients: getWorkspaceClients(data, authSession),
        shareableOperators: getShareableOperatorsList(data, authSession)
      });
    }

    // 1c. Actualizar clave (o nombre) de un Cliente registrado (ADMIN o MERCHANT dueño)
    if (req.method === 'PUT' && pathname.startsWith('/api/clients/')) {
      const clientId = decodeURIComponent(pathname.replace('/api/clients/', ''));
      const body = await readJsonBody(req);
      const newPassword = String(body.password || '').trim();
      const newName = body.name !== undefined ? String(body.name || '').trim() : undefined;

      if (!newPassword) {
        return sendJson(res, 400, { ok: false, error: 'La nueva clave no puede estar vacía.' });
      }

      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const targetClient = (ws.clients || []).find((c) => c.id === clientId);
      if (!targetClient) {
        return sendJson(res, 404, { ok: false, error: 'Solo el creador del cliente puede cambiar su clave de acceso.' });
      }

      const conflict = findPasswordConflict(data, newPassword, clientId);
      if (conflict) {
        return sendJson(res, 400, { ok: false, error: `Esa clave ya está en uso por ${conflict}. Usa una clave única.` });
      }

      targetClient.password = newPassword;
      targetClient.updatedAt = Date.now();
      if (newName) {
        targetClient.name = newName;
      }
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Clave de "${targetClient.name}" actualizada correctamente.`,
        clients: getWorkspaceClients(data, authSession),
        shareableOperators: getShareableOperatorsList(data, authSession)
      });
    }

    // 1d. Eliminar un Cliente propio o Desvincular un Cliente compartido (ADMIN o MERCHANT)
    if (req.method === 'DELETE' && pathname.startsWith('/api/clients/')) {
      const clientId = decodeURIComponent(pathname.replace('/api/clients/', ''));
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const isOwn = (ws.clients || []).some((c) => c.id === clientId);

      if (isOwn) {
        ws.clients = (ws.clients || []).filter((c) => c.id !== clientId);
        // Limpiar referencias compartidas en otros workspaces sin borrar sus facturas ya emitidas
        for (const op of getAllOperators(data)) {
          if (Array.isArray(op.ws.sharedClientIds)) {
            op.ws.sharedClientIds = op.ws.sharedClientIds.filter((id) => id !== clientId);
          }
        }
        data.deletedIds = Array.from(new Set([...(data.deletedIds || []), clientId]));
        saveData(data);
        return sendJson(res, 200, {
          ok: true,
          message: 'Cliente eliminado correctamente.',
          clients: getWorkspaceClients(data, authSession),
          shareableOperators: getShareableOperatorsList(data, authSession)
        });
      }

      // Si era un cliente compartido, solo desvincularlo de este workspace sin eliminarlo del dueño
      if (Array.isArray(ws.sharedClientIds) && ws.sharedClientIds.includes(clientId)) {
        ws.sharedClientIds = ws.sharedClientIds.filter((id) => id !== clientId);
        if (ws !== data) ws.updatedAt = Date.now();
        saveData(data);
        return sendJson(res, 200, {
          ok: true,
          message: 'Cliente compartido desvinculado de tu lista (sus datos y facturas originales siguen intactos).',
          clients: getWorkspaceClients(data, authSession),
          shareableOperators: getShareableOperatorsList(data, authSession)
        });
      }

      return sendJson(res, 404, { ok: false, error: 'Cliente no encontrado.' });
    }

    // 2. Guardar configuración de APIs de Binance (y % por defecto opcional) en el workspace actual
    if (req.method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);

      if (typeof body.apiKey === 'string') {
        ws.config.apiKey = body.apiKey.trim();
      }
      if (typeof body.secretKey === 'string' && body.secretKey.trim() !== '') {
        ws.config.secretKey = body.secretKey.trim();
      }
      if (typeof body.defaultPayMethod === 'string' && body.defaultPayMethod.trim() !== '') {
        ws.config.defaultPayMethod = body.defaultPayMethod.trim();
      }
      if (body.serviceFeePercent !== undefined) {
        ws.config.serviceFeePercent = normalizeServiceFeePercent(body.serviceFeePercent, ws.config.serviceFeePercent || 0.425);
      }
      ws.config.updatedAt = Date.now();
      if (ws !== data) {
        ws.updatedAt = Date.now();
      }

      saveData(data);
      const fundingBalance = await fetchFundingUsdtBalance(ws.config.apiKey, ws.config.secretKey);
      return sendJson(res, 200, {
        ok: true,
        message: 'Configuración de API de Binance guardada correctamente.',
        fundingBalance,
        config: {
          hasCredentials: Boolean(ws.config.apiKey && ws.config.secretKey),
          apiKeyMasked: maskKey(ws.config.apiKey),
          apiKey: ws.config.apiKey,
          secretKey: ws.config.secretKey,
          defaultPayMethod: ws.config.defaultPayMethod,
          serviceFeePercent: normalizeServiceFeePercent(ws.config.serviceFeePercent, 0.425)
        }
      });
    }

    // 3. Probar conexión con Binance C2C SAPI
    if (req.method === 'POST' && pathname === '/api/test-connection') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);

      const apiKey = (body.apiKey || ws.config.apiKey || '').trim();
      const secretKey = (body.secretKey || ws.config.secretKey || '').trim();

      const result = await binanceSignedRequest({
        method: 'GET',
        endpoint: '/sapi/v1/c2c/orderMatch/listUserOrderHistory',
        queryParams: {
          tradeType: 'BUY',
          page: 1,
          rows: 5
        },
        apiKey,
        secretKey
      });

      const sampleCount = Array.isArray(result.data) ? result.data.length : 0;
      return sendJson(res, 200, {
        ok: true,
        message: `Conexión exitosa con Binance P2P SAPI. (${sampleCount} órdenes recientes verificadas).`
      });
    }

    // 4. Iniciar un Ciclo para un banco específico y asignarlo al cliente seleccionado (propio o compartido)
    if (req.method === 'POST' && pathname === '/api/cycle/start') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const myOpName = getOperatorById(data, myOpId)?.name || (authSession.role === 'ADMIN' ? 'Admin Supremo' : authSession.userName);

      const syncedNow = await getSyncedTimestamp();
      const offsetMinutes = Number(body.offsetMinutes || 0);
      let startTime = body.startTime ? Number(body.startTime) : (syncedNow - offsetMinutes * 60 * 1000);

      const payMethod = (body.payMethod || 'Banesco').trim();
      const clientId = String(body.clientId || '').trim();
      const targetVes = Math.max(0, Number(body.targetVes) || 0);
      const serviceFeePercent = normalizeServiceFeePercent(
        body.serviceFeePercent !== undefined ? body.serviceFeePercent : ws.config.serviceFeePercent,
        0.425
      );
      const availableClients = getWorkspaceClients(data, authSession);
      const foundClient = availableClients.find((c) => c.id === clientId);
      const clientName = foundClient ? foundClient.name : 'General';

      // Recordar preferencia personal de % de servicio del operador
      ws.config.serviceFeePercent = serviceFeePercent;
      ws.config.updatedAt = Date.now();
      if (ws !== data) ws.updatedAt = Date.now();

      const datePart = `${new Date(startTime).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' })} ${new Date(startTime).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' })}`;
      const name = foundClient ? `${foundClient.name} (${datePart})` : `Ciclo ${datePart}`;

      let preExistingCompletedIds = [];
      if (offsetMinutes === 0 && !body.startTime && ws.config.apiKey && ws.config.secretKey) {
        try {
          const recentRaw = await fetchC2CBuyOrders({
            startTime: syncedNow - 60 * 60 * 1000,
            endTime: syncedNow,
            apiKey: ws.config.apiKey,
            secretKey: ws.config.secretKey
          });
          preExistingCompletedIds = recentRaw
            .filter((r) => {
              const st = String(r.orderStatus || '').toUpperCase();
              return st === 'COMPLETED' || st === '4';
            })
            .map((r) => String(r.orderNumber));
        } catch (e) {
          console.warn('No se pudo tomar snapshot inicial de órdenes:', e.message);
        }
      }

      const parsedSpread = parseSpreadVesInput(body.priceSpreadVes);
      if (parsedSpread === null) {
        return sendJson(res, 400, { ok: false, error: 'El recargo por USDT en Bs. debe ser un número válido mayor o igual a 0 (ej: 0,50, 1, 2, 3).' });
      }

      const newCycle = {
        id: `ciclo_${payMethod.replace(/\s+/g, '_')}_${syncedNow}`,
        name,
        clientId: foundClient ? foundClient.id : null,
        clientName,
        operatorId: myOpId,
        operatorName: myOpName,
        serviceFeePercent,
        priceSpreadVes: parsedSpread,
        targetVes: targetVes > 0 ? targetVes : null,
        startTime,
        payMethod,
        preExistingCompletedIds,
        createdAt: syncedNow
      };

      ws.activeCycles[payMethod] = newCycle;
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Ciclo de ${payMethod} iniciado para ${clientName} (Comisión: ${serviceFeePercent}%).`,
        activeCycle: newCycle,
        activeCycles: ws.activeCycles,
        serviceFeePercent
      });
    }

    // 4b. Editar la cantidad total de Bs. (targetVes), % comisión y/o hora de inicio (startTime) de un ciclo activo
    if (req.method === 'POST' && pathname === '/api/cycle/update') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const payMethod = (body.payMethod || 'Banesco').trim();
      const targetCycle = ws.activeCycles[payMethod];

      if (!targetCycle) {
        return sendJson(res, 400, { ok: false, error: `No hay ningún ciclo activo para ${payMethod}.` });
      }

      // Actualizar cantidad total de Bs. (targetVes) o sumar Bs. adicionales (addVes)
      if (body.targetVes !== undefined) {
        const newTarget = Number(body.targetVes) || 0;
        targetCycle.targetVes = newTarget > 0 ? newTarget : null;
      }
      if (body.addVes !== undefined && Number(body.addVes) > 0) {
        const currentTarget = Number(targetCycle.targetVes || 0);
        targetCycle.targetVes = currentTarget + Number(body.addVes);
      }

      // Actualizar % de comisión de servicio si se indicó
      if (body.serviceFeePercent !== undefined) {
        const newFee = normalizeServiceFeePercent(body.serviceFeePercent, targetCycle.serviceFeePercent || 0.425);
        targetCycle.serviceFeePercent = newFee;
        ws.config.serviceFeePercent = newFee;
        ws.config.updatedAt = Date.now();
      }

      // Actualizar recargo manual en Bs./USDT (ADMIN y COMERCIANTES)
      if (body.priceSpreadVes !== undefined) {
        const parsedSpread = parseSpreadVesInput(body.priceSpreadVes);
        if (parsedSpread === null) {
          return sendJson(res, 400, { ok: false, error: 'Ingresa un monto válido en Bs./USDT mayor o igual a 0 (ej: 0,50, 1, 2, 3).' });
        }
        targetCycle.priceSpreadVes = parsedSpread;
        if (authSession.role === 'MERCHANT' && parsedSpread === 0) {
          liveMerchantSpreadCache.delete(`${getOperatorId(authSession)}::${payMethod}`);
        }
      }

      // Actualizar hora de inicio del ciclo del día de hoy si fue modificada
      if (body.startTime !== undefined && Number(body.startTime) > 0) {
        const newStart = Number(body.startTime);
        if (Math.abs(newStart - Number(targetCycle.startTime || 0)) >= 1000) {
          targetCycle.startTime = newStart;
          // Al cambiar manualmente la hora de inicio, limpiar snapshot previo para incluir las órdenes desde esa hora exacta
          targetCycle.preExistingCompletedIds = [];
          const datePart = `${new Date(newStart).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' })} ${new Date(newStart).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' })}`;
          const cName = targetCycle.clientName && targetCycle.clientName !== 'General' ? targetCycle.clientName : '';
          targetCycle.name = cName ? `${cName} (${datePart})` : `Ciclo ${datePart}`;
        }
      }

      targetCycle.updatedAt = Date.now();
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Ciclo activo de ${payMethod} actualizado correctamente (Comisión: ${normalizeServiceFeePercent(targetCycle.serviceFeePercent, 0.425)}%).`,
        activeCycle: targetCycle,
        activeCycles: ws.activeCycles
      });
    }

    // 4c. Reabrir un ciclo finalizado (ej: si el cliente envió más Bs. después de haberse completado el 100%)
    if (req.method === 'POST' && pathname === '/api/cycle/reopen') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const myOpName = getOperatorById(data, myOpId)?.name || (authSession.role === 'ADMIN' ? 'Admin Supremo' : authSession.userName);
      const cycleId = String(body.cycleId || '').trim();

      const idx = (ws.cycleHistory || []).findIndex((c) => c.id === cycleId);
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Ciclo no encontrado en el historial.' });
      }

      const foundCycle = ws.cycleHistory[idx];
      const payMethod = foundCycle.payMethod === 'Banco de Venezuela' ? 'Banco de Venezuela' : 'Banesco';
      if (ws.activeCycles[payMethod]) {
        return sendJson(res, 400, {
          ok: false,
          error: `Ya hay un ciclo activo en ${payMethod}. Finalízalo o descártalo antes de reabrir este ciclo.`
        });
      }

      let updatedTargetVes = foundCycle.targetVes || (foundCycle.summary && foundCycle.summary.totalVes) || null;
      if (body.targetVes !== undefined) {
        const n = Number(body.targetVes) || 0;
        updatedTargetVes = n > 0 ? n : null;
      }
      if (body.addVes !== undefined && Number(body.addVes) > 0) {
        updatedTargetVes = Number(updatedTargetVes || 0) + Number(body.addVes);
      }

      let updatedStartTime = foundCycle.startTime;
      let updatedPreExisting = foundCycle.preExistingCompletedIds || [];
      let updatedName = foundCycle.name;
      if (body.startTime !== undefined && Number(body.startTime) > 0) {
        const newStart = Number(body.startTime);
        if (Math.abs(newStart - Number(foundCycle.startTime || 0)) >= 30000) {
          updatedStartTime = newStart;
          updatedPreExisting = [];
          const datePart = `${new Date(newStart).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' })} ${new Date(newStart).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' })}`;
          const cName = foundCycle.clientName && foundCycle.clientName !== 'General' ? foundCycle.clientName : '';
          updatedName = cName ? `${cName} (${datePart})` : `Ciclo ${datePart}`;
        }
      }

      const preservedFee = normalizeServiceFeePercent(
        body.serviceFeePercent !== undefined
          ? body.serviceFeePercent
          : (foundCycle.serviceFeePercent !== undefined ? foundCycle.serviceFeePercent : (foundCycle.summary && foundCycle.summary.serviceFeePercent)),
        0.425
      );

      const preservedSpread = foundCycle.priceSpreadVes !== undefined
        ? Number(foundCycle.priceSpreadVes)
        : (foundCycle.summary && foundCycle.summary.priceSpreadVes !== undefined
            ? Number(foundCycle.summary.priceSpreadVes)
            : 0);

      const reopenedCycle = {
        id: foundCycle.id,
        name: updatedName,
        clientId: foundCycle.clientId || null,
        clientName: foundCycle.clientName || 'General',
        operatorId: foundCycle.operatorId || myOpId,
        operatorName: foundCycle.operatorName || myOpName,
        serviceFeePercent: preservedFee,
        priceSpreadVes: preservedSpread,
        targetVes: updatedTargetVes,
        startTime: updatedStartTime,
        payMethod,
        preExistingCompletedIds: updatedPreExisting,
        createdAt: foundCycle.createdAt || foundCycle.startTime,
        updatedAt: Date.now()
      };

      ws.cycleHistory.splice(idx, 1);
      ws.activeCycles[payMethod] = reopenedCycle;
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Ciclo de ${payMethod} reabierto y actualizado correctamente.`,
        activeCycle: reopenedCycle,
        activeCycles: ws.activeCycles,
        cycleHistory: ws.cycleHistory
      });
    }

    // 5. Finalizar y guardar el Ciclo de un banco específico en el historial
    if (req.method === 'POST' && pathname === '/api/cycle/stop') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const myOpName = getOperatorById(data, myOpId)?.name || (authSession.role === 'ADMIN' ? 'Admin Supremo' : authSession.userName);
      const payMethod = (body.payMethod || 'Banesco').trim();
      const targetCycle = ws.activeCycles[payMethod];

      if (!targetCycle) {
        return sendJson(res, 400, { ok: false, error: `No hay ningún ciclo activo para ${payMethod}.` });
      }

      const endTime = await getSyncedTimestamp();
      const feePercent = normalizeServiceFeePercent(
        targetCycle.serviceFeePercent !== undefined ? targetCycle.serviceFeePercent : (body.summary && body.summary.serviceFeePercent),
        ws.config.serviceFeePercent || 0.425
      );
      const priceSpreadVes = targetCycle.priceSpreadVes !== undefined
        ? Number(targetCycle.priceSpreadVes)
        : (body.summary && body.summary.priceSpreadVes !== undefined
            ? Number(body.summary.priceSpreadVes)
            : 0);

      const rawFinishedCycle = {
        ...targetCycle,
        operatorId: targetCycle.operatorId || myOpId,
        operatorName: targetCycle.operatorName || myOpName,
        serviceFeePercent: feePercent,
        priceSpreadVes,
        endTime,
        summary: {
          serviceFeePercent: feePercent,
          priceSpreadVes,
          orderCount: 0,
          totalVes: 0,
          totalUsdtGross: 0,
          totalUsdtNet: 0,
          totalCommissionUsdt: 0,
          totalCommissionVes: 0,
          avgRateGross: 0,
          avgRateNet: 0,
          ...(body.summary || {})
        },
        orders: Array.isArray(body.orders) ? body.orders : []
      };

      const finishedCycle = recalculateCycleWithFee(rawFinishedCycle, feePercent);

      ws.cycleHistory.unshift(finishedCycle);
      ws.activeCycles[payMethod] = null;
      if (authSession.role === 'MERCHANT') {
        liveMerchantSpreadCache.delete(`${myOpId}::${payMethod}`);
      }
      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Ciclo de ${payMethod} finalizado y guardado en el historial (${feePercent}%).`,
        finishedCycle,
        activeCycles: ws.activeCycles,
        cycleHistory: ws.cycleHistory
      });
    }

    // 6. Cancelar el Ciclo activo de un banco específico sin guardar
    if (req.method === 'POST' && pathname === '/api/cycle/cancel') {
      const body = await readJsonBody(req);
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const payMethod = (body.payMethod || 'Banesco').trim();
      ws.activeCycles[payMethod] = null;
      if (authSession.role === 'MERCHANT') {
        liveMerchantSpreadCache.delete(`${getOperatorId(authSession)}::${payMethod}`);
      }
      saveData(data);
      return sendJson(res, 200, {
        ok: true,
        message: `Ciclo activo de ${payMethod} descartado.`,
        activeCycles: ws.activeCycles
      });
    }

    // 7. Eliminar un ciclo del historial
    if (req.method === 'DELETE' && pathname.startsWith('/api/cycle/')) {
      const cycleId = decodeURIComponent(pathname.replace('/api/cycle/', ''));
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      ws.cycleHistory = ws.cycleHistory.filter((c) => c.id !== cycleId);
      data.deletedIds = Array.from(new Set([...(data.deletedIds || []), cycleId]));
      saveData(data);
      return sendJson(res, 200, {
        ok: true,
        cycleHistory: ws.cycleHistory
      });
    }

    // 7b. Editar VES Pagados, % de comisión y/o recargo manual (+Bs/USDT, ADMIN y COMERCIANTES) de un ciclo guardado en el historial
    if (req.method === 'POST' && pathname === '/api/cycle/history-update') {
      const body = await readJsonBody(req);
      const cycleId = String(body.cycleId || '').trim();
      const hasVesUpdate = body.totalVes !== undefined && body.totalVes !== null && body.totalVes !== '';
      const hasFeeUpdate = body.serviceFeePercent !== undefined && body.serviceFeePercent !== null && body.serviceFeePercent !== '';
      const hasSpreadUpdate = body.priceSpreadVes !== undefined && body.priceSpreadVes !== null;
      const newTotalVes = hasVesUpdate ? Number(body.totalVes) : null;

      if (!cycleId) {
        return sendJson(res, 400, { ok: false, error: 'Falta el ID del ciclo a actualizar.' });
      }
      if (!hasVesUpdate && !hasFeeUpdate && !hasSpreadUpdate) {
        return sendJson(res, 400, { ok: false, error: 'Debes indicar un nuevo monto en Bs., porcentaje de comisión o recargo en Bs./USDT.' });
      }
      if (hasVesUpdate && (!Number.isFinite(newTotalVes) || newTotalVes <= 0)) {
        return sendJson(res, 400, { ok: false, error: 'Ingresa un monto válido en Bs. mayor a 0.' });
      }

      const parsedSpreadUpdate = hasSpreadUpdate ? parseSpreadVesInput(body.priceSpreadVes) : null;
      if (hasSpreadUpdate && parsedSpreadUpdate === null) {
        return sendJson(res, 400, { ok: false, error: 'Ingresa un monto válido en Bs./USDT mayor o igual a 0 (ej: 0,50, 1, 2, 3).' });
      }

      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const targetIdx = (ws.cycleHistory || []).findIndex((c) => c.id === cycleId);

      if (targetIdx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Ciclo no encontrado en el historial.' });
      }

      let targetCycle = ws.cycleHistory[targetIdx];
      const currentFeePercent = normalizeServiceFeePercent(
        targetCycle.serviceFeePercent !== undefined
          ? targetCycle.serviceFeePercent
          : (targetCycle.summary && targetCycle.summary.serviceFeePercent),
        0.425
      );
      const targetFeePercent = hasFeeUpdate
        ? normalizeServiceFeePercent(body.serviceFeePercent, currentFeePercent)
        : currentFeePercent;
      const targetFeeRate = targetFeePercent / 100;

      // Caso A: Se cambió el % de comisión y/o el recargo manual (+Bs/USDT) sin cambiar VES Pagados
      if (!hasVesUpdate && (hasFeeUpdate || hasSpreadUpdate)) {
        const recalculated = recalculateCycleWithFee(
          targetCycle,
          targetFeePercent,
          hasSpreadUpdate ? parsedSpreadUpdate : undefined
        );
        recalculated.updatedAt = Date.now();
        ws.cycleHistory[targetIdx] = recalculated;
        saveData(data);

        const msg = hasSpreadUpdate
          ? (parsedSpreadUpdate > 0
              ? `Recargo de +Bs. ${parsedSpreadUpdate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/USDT aplicado a cada compra y factura recalculada correctamente.`
              : `Recargo extra en Bs./USDT eliminado; la factura volvió a las tasas reales de Binance.`)
          : `Comisión de servicio actualizada a ${targetFeePercent}% y factura recalculada correctamente.`;

        return sendJson(res, 200, {
          ok: true,
          message: msg,
          updatedCycle: recalculated,
          cycleHistory: ws.cycleHistory
        });
      }

      if (hasSpreadUpdate) {
        targetCycle = recalculateCycleWithFee(targetCycle, targetFeePercent, parsedSpreadUpdate);
      }

      const prevSummary = targetCycle.summary || {};
      const prevOrders = Array.isArray(targetCycle.orders) ? targetCycle.orders : [];
      const cycleSpread = hasSpreadUpdate
        ? parsedSpreadUpdate
        : (Number(
            targetCycle.priceSpreadVes !== undefined
              ? targetCycle.priceSpreadVes
              : (prevSummary.priceSpreadVes !== undefined ? prevSummary.priceSpreadVes : 0)
          ) || 0);

      // 1) Restaurar órdenes si alguna había sido recortada (isCappedToTarget)
      const uncappedOrders = prevOrders.map((o) => {
        if (o.isCappedToTarget && Number(o.originalTotalVes) > 0 && Number(o.totalVes) > 0) {
          const restoreRatio = Number(o.originalTotalVes) / Number(o.totalVes);
          const amt = Number(o.amountUsdt || 0) * restoreRatio;
          const comm = Number(o.commissionUsdt || 0) * restoreRatio;
          const net = Math.max(0, amt - comm);
          const uPrice = Number(o.unitPrice || prevSummary.avgRateGross || 0);
          const myComm = net * targetFeeRate;
          const restoredRealAmt = Number(o.realAmountUsdt !== undefined ? o.realAmountUsdt : o.amountUsdt || 0) * restoreRatio;
          const restoredRealNet = Number(o.realNetUsdt !== undefined ? o.realNetUsdt : o.netUsdt || 0) * restoreRatio;
          const restoredSpreadUsdt = Number(o.spreadProfitUsdt || 0) * restoreRatio;
          const restoredSpreadVes = Number(o.spreadProfitVes || 0) * restoreRatio;
          return {
            ...o,
            totalVes: Number(o.originalTotalVes),
            amountUsdt: amt,
            commissionUsdt: comm,
            commissionVes: comm * uPrice,
            netUsdt: net,
            realAmountUsdt: restoredRealAmt,
            realNetUsdt: restoredRealNet,
            spreadProfitUsdt: restoredSpreadUsdt,
            spreadProfitVes: restoredSpreadVes,
            clientFeeUsdt: myComm,
            clientFeeVes: myComm * uPrice,
            myCommissionUsdt: myComm,
            myCommissionVes: myComm * uPrice,
            clientUsdt: Math.max(0, net - myComm),
            isCappedToTarget: false
          };
        }
        return o;
      });

      const uncappedSumVes = uncappedOrders.reduce((acc, o) => acc + Number(o.totalVes || 0), 0);
      let candidateOrders = [...uncappedOrders];

      // 2) Si el nuevo monto es mayor que las órdenes guardadas y hay API configurada, consultar Binance en la ventana del ciclo
      if (newTotalVes > uncappedSumVes + 0.01 && ws.config.apiKey && ws.config.secretKey && targetCycle.startTime) {
        try {
          const fetchStart = Number(targetCycle.startTime) - 45 * 60 * 1000;
          const fetchEnd = Math.max(
            Number(targetCycle.endTime || targetCycle.startTime) + 2 * 60 * 60 * 1000,
            Number(targetCycle.startTime) + 4 * 60 * 60 * 1000
          );
          const rawList = await fetchC2CBuyOrders({
            startTime: fetchStart,
            endTime: fetchEnd,
            apiKey: ws.config.apiKey,
            secretKey: ws.config.secretKey
          });
          const byNo = new Map();
          for (const o of uncappedOrders) {
            if (o && o.orderNumber) byNo.set(String(o.orderNumber), o);
          }
          for (const raw of rawList) {
            const norm = normalizeOrder(raw, targetFeePercent, cycleSpread);
            if (!norm.payMethodName || norm.payMethodName === 'No especificado') {
              const cachedMethod = data.orderPayMethodCache && data.orderPayMethodCache[norm.orderNumber];
              if (cachedMethod) norm.payMethodName = cachedMethod;
            }
            if (!byNo.has(norm.orderNumber)) {
              byNo.set(norm.orderNumber, norm);
            }
          }
          candidateOrders = Array.from(byNo.values());
        } catch (err) {
          console.warn('No se pudo ampliar órdenes desde Binance para recalcular historial:', err.message);
        }
      }

      // 3) Construir resumen aplicando el nuevo tope newTotalVes sobre las órdenes del ciclo
      let built = buildOrderSummary(candidateOrders, {
        startTime: targetCycle.startTime,
        endTime: Math.max(Number(targetCycle.endTime || 0), Number(targetCycle.startTime || 0) + 4 * 60 * 60 * 1000),
        payMethodFilter: targetCycle.isMerged ? 'ALL' : (targetCycle.payMethod || 'Banesco'),
        assetFilter: 'USDT',
        fiatFilter: 'VES',
        includePaidPending: true,
        preExistingCompletedIds: targetCycle.preExistingCompletedIds || [],
        targetVes: newTotalVes,
        serviceFeePercent: targetFeePercent,
        priceSpreadVes: cycleSpread
      });

      // Si las órdenes candidato eran las ya guardadas en el ciclo pero tenían marcas de tiempo fuera de ventana,
      // asegurar que al menos se procesen las órdenes propias del ciclo
      if (built.orders.length === 0 && uncappedOrders.length > 0) {
        built = buildOrderSummary(uncappedOrders, {
          startTime: 0,
          endTime: Date.now() + 365 * 24 * 60 * 60 * 1000,
          payMethodFilter: 'ALL',
          assetFilter: 'USDT',
          fiatFilter: 'VES',
          includePaidPending: true,
          preExistingCompletedIds: [],
          targetVes: newTotalVes,
          serviceFeePercent: targetFeePercent,
          priceSpreadVes: cycleSpread
        });
      }

      let finalOrders = built.orders;
      let finalSummary = built.summary;

      // 4) Si aún así la suma de órdenes es menor que el nuevo VES Pagados indicado (o no había órdenes suficientes),
      // recalcular proporcionalmente con la tasa promedio y comisión del ciclo para que VES Pagados sea exactamente newTotalVes
      if (Math.abs(Number(finalSummary.totalVes || 0) - newTotalVes) > 0.01) {
        const baseVes = Number(finalSummary.totalVes || prevSummary.totalVes || 0);
        const avgRateGross = Number(
          finalSummary.avgRateGross ||
          prevSummary.avgRateGross ||
          (uncappedOrders[0] && uncappedOrders[0].unitPrice) ||
          0
        );
        const prevGrossUsdt = Number(finalSummary.totalUsdtGross || prevSummary.totalUsdtGross || 0);
        const prevCommUsdt = Number(finalSummary.totalCommissionUsdt || prevSummary.totalCommissionUsdt || 0);
        const commRate = prevGrossUsdt > 0 ? (prevCommUsdt / prevGrossUsdt) : 0;

        if (baseVes > 0 && finalOrders.length > 0) {
          const scale = newTotalVes / baseVes;
          finalOrders = finalOrders.map((o) => {
            const scaledVes = Number(o.totalVes || 0) * scale;
            const uPrice = Number(o.unitPrice || avgRateGross || 1);
            const scaledAmt = uPrice > 0 ? scaledVes / uPrice : Number(o.amountUsdt || 0) * scale;
            const scaledComm = Number(o.commissionUsdt || 0) * scale;
            const scaledNet = Math.max(0, scaledAmt - scaledComm);
            const scaledMyComm = scaledNet * targetFeeRate;
            const scaledRealAmt = Number(o.realAmountUsdt !== undefined ? o.realAmountUsdt : o.amountUsdt || 0) * scale;
            const scaledRealNet = Number(o.realNetUsdt !== undefined ? o.realNetUsdt : o.netUsdt || 0) * scale;
            const scaledSpreadUsdt = Number(o.spreadProfitUsdt || 0) * scale;
            const scaledSpreadVes = Number(o.spreadProfitVes || 0) * scale;
            return {
              ...o,
              totalVes: scaledVes,
              amountUsdt: scaledAmt,
              commissionUsdt: scaledComm,
              commissionVes: scaledComm * uPrice,
              netUsdt: scaledNet,
              realAmountUsdt: scaledRealAmt,
              realNetUsdt: scaledRealNet,
              spreadProfitUsdt: scaledSpreadUsdt,
              spreadProfitVes: scaledSpreadVes,
              clientFeeUsdt: scaledMyComm,
              clientFeeVes: scaledMyComm * uPrice,
              myCommissionUsdt: scaledMyComm,
              myCommissionVes: scaledMyComm * uPrice,
              clientUsdt: Math.max(0, scaledNet - scaledMyComm)
            };
          });
        }

        const totalUsdtGross = finalOrders.length > 0
          ? finalOrders.reduce((acc, o) => acc + Number(o.amountUsdt || 0), 0)
          : (avgRateGross > 0 ? newTotalVes / avgRateGross : 0);
        const totalCommissionUsdt = finalOrders.length > 0
          ? finalOrders.reduce((acc, o) => acc + Number(o.commissionUsdt || 0), 0)
          : (totalUsdtGross * commRate);
        const totalCommissionVes = finalOrders.length > 0
          ? finalOrders.reduce((acc, o) => acc + Number(o.commissionVes || 0), 0)
          : (totalCommissionUsdt * avgRateGross);
        const totalUsdtNet = finalOrders.length > 0
          ? finalOrders.reduce((acc, o) => acc + Number(o.netUsdt || 0), 0)
          : Math.max(0, totalUsdtGross - totalCommissionUsdt);
        const recalcAvgRateGross = totalUsdtGross > 0 ? newTotalVes / totalUsdtGross : avgRateGross;
        const avgRateNet = totalUsdtNet > 0 ? newTotalVes / totalUsdtNet : 0;
        const totalMyCommissionUsdt = totalUsdtNet * targetFeeRate;
        const totalMyCommissionVes = totalMyCommissionUsdt * recalcAvgRateGross;
        const totalClientFeeUsdt = totalMyCommissionUsdt;
        const totalClientFeeVes = totalMyCommissionVes;
        const totalClientUsdt = Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
        const avgRateClient = totalClientUsdt > 0 ? newTotalVes / totalClientUsdt : 0;

        let totalSpreadProfitUsdt = 0;
        let totalSpreadProfitVes = 0;
        let totalRealUsdtGross = totalUsdtGross;
        let totalRealUsdtNet = totalUsdtNet;
        if (cycleSpread > 0) {
          if (finalOrders.length > 0 && finalOrders.some((o) => o && o.spreadProfitUsdt !== undefined)) {
            totalSpreadProfitUsdt = finalOrders.reduce((acc, o) => acc + Number(o.spreadProfitUsdt || 0), 0);
            totalSpreadProfitVes = finalOrders.reduce((acc, o) => acc + Number(o.spreadProfitVes || 0), 0);
            totalRealUsdtGross = finalOrders.reduce((acc, o) => acc + Number(o.realAmountUsdt !== undefined ? o.realAmountUsdt : (o.amountUsdt || 0)), 0);
            totalRealUsdtNet = finalOrders.reduce((acc, o) => acc + Number(o.realNetUsdt !== undefined ? o.realNetUsdt : (o.netUsdt || 0)), 0);
          } else if (recalcAvgRateGross > cycleSpread) {
            const realRate = recalcAvgRateGross - cycleSpread;
            totalRealUsdtGross = newTotalVes / realRate;
            totalRealUsdtNet = Math.max(0, totalRealUsdtGross - totalCommissionUsdt);
            totalSpreadProfitUsdt = Math.max(0, totalRealUsdtNet - totalUsdtNet);
            totalSpreadProfitVes = totalSpreadProfitUsdt * realRate;
          }
        }
        const totalRealProfitUsdt = totalMyCommissionUsdt + totalSpreadProfitUsdt;
        const totalRealProfitVes = totalMyCommissionVes + totalSpreadProfitVes;

        finalSummary = {
          ...prevSummary,
          ...finalSummary,
          serviceFeePercent: targetFeePercent,
          priceSpreadVes: cycleSpread,
          orderCount: finalOrders.length,
          completedCount: finalOrders.filter((o) => o.isCompleted).length,
          paidPendingCount: finalOrders.filter((o) => !o.isCompleted).length,
          totalVes: newTotalVes,
          totalUsdtGross,
          totalUsdtNet,
          totalCommissionUsdt,
          totalCommissionVes,
          totalClientFeeUsdt,
          totalClientFeeVes,
          totalMyCommissionUsdt,
          totalMyCommissionVes,
          totalClientUsdt,
          totalRealUsdtGross,
          totalRealUsdtNet,
          totalSpreadProfitUsdt,
          totalSpreadProfitVes,
          totalRealProfitUsdt,
          totalRealProfitVes,
          avgRateGross: recalcAvgRateGross,
          avgRateNet,
          avgRateClient,
          targetVes: newTotalVes,
          remainingVes: 0
        };
      }

      targetCycle.serviceFeePercent = targetFeePercent;
      if (cycleSpread > 0) targetCycle.priceSpreadVes = cycleSpread;
      targetCycle.targetVes = newTotalVes;
      targetCycle.summary = { ...finalSummary, serviceFeePercent: targetFeePercent, priceSpreadVes: cycleSpread };
      targetCycle.orders = finalOrders;
      targetCycle.updatedAt = Date.now();
      ws.cycleHistory[targetIdx] = targetCycle;

      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `VES Pagados actualizado a Bs. ${newTotalVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${targetFeePercent}%) y ciclo recalculado correctamente.`,
        updatedCycle: targetCycle,
        cycleHistory: ws.cycleHistory
      });
    }

    // 7c. Fusionar dos facturas / ciclos finalizados en uno solo
    if (req.method === 'POST' && pathname === '/api/cycle/merge') {
      const body = await readJsonBody(req);
      const cycleId1 = String(body.cycleId1 || '').trim();
      const cycleId2 = String(body.cycleId2 || '').trim();
      const keepOriginals = Boolean(body.keepOriginals);

      if (!cycleId1 || !cycleId2) {
        return sendJson(res, 400, { ok: false, error: 'Debes seleccionar dos facturas distintas para fusionar.' });
      }
      if (cycleId1 === cycleId2) {
        return sendJson(res, 400, { ok: false, error: 'No puedes fusionar una factura consigo misma. Elige dos facturas diferentes.' });
      }

      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const myOpName = getOperatorById(data, myOpId)?.name || (authSession.role === 'ADMIN' ? 'Admin Supremo' : authSession.userName);

      const idx1 = (ws.cycleHistory || []).findIndex((c) => c.id === cycleId1);
      const idx2 = (ws.cycleHistory || []).findIndex((c) => c.id === cycleId2);

      if (idx1 === -1 || idx2 === -1) {
        return sendJson(res, 404, { ok: false, error: 'Una o ambas facturas seleccionadas no se encontraron en tu historial.' });
      }

      const c1 = ws.cycleHistory[idx1];
      const c2 = ws.cycleHistory[idx2];
      const s1 = c1.summary || {};
      const s2 = c2.summary || {};

      const defaultFee = normalizeServiceFeePercent(
        c1.serviceFeePercent !== undefined ? c1.serviceFeePercent : s1.serviceFeePercent,
        0.425
      );
      const feePercent = normalizeServiceFeePercent(
        body.serviceFeePercent !== undefined ? body.serviceFeePercent : defaultFee,
        defaultFee
      );
      const feeRate = feePercent / 100;

      // Combinar órdenes (fusionando órdenes prorrateadas si comparten mismo orderNumber por recorte)
      const combinedOrders = [];
      const orderByNo = new Map();
      for (const rawOrder of [...(Array.isArray(c1.orders) ? c1.orders : []), ...(Array.isArray(c2.orders) ? c2.orders : [])]) {
        if (!rawOrder) continue;
        const orderNo = String(rawOrder.orderNumber || '');
        const prev = orderNo ? orderByNo.get(orderNo) : null;
        if (prev && (prev.isCappedToTarget || rawOrder.isCappedToTarget)) {
          const sumVes = Number(prev.totalVes || 0) + Number(rawOrder.totalVes || 0);
          const sumAmt = Number(prev.amountUsdt || 0) + Number(rawOrder.amountUsdt || 0);
          const sumComm = Number(prev.commissionUsdt || 0) + Number(rawOrder.commissionUsdt || 0);
          const sumCommVes = Number(prev.commissionVes || 0) + Number(rawOrder.commissionVes || 0);
          const sumNet = Math.max(0, sumAmt - sumComm);
          const sumRealAmt = Number(prev.realAmountUsdt !== undefined ? prev.realAmountUsdt : (prev.amountUsdt || 0)) + Number(rawOrder.realAmountUsdt !== undefined ? rawOrder.realAmountUsdt : (rawOrder.amountUsdt || 0));
          const sumRealNet = Number(prev.realNetUsdt !== undefined ? prev.realNetUsdt : (prev.netUsdt || 0)) + Number(rawOrder.realNetUsdt !== undefined ? rawOrder.realNetUsdt : (rawOrder.netUsdt || 0));
          const sumSpreadUsdt = Number(prev.spreadProfitUsdt || 0) + Number(rawOrder.spreadProfitUsdt || 0);
          const sumSpreadVes = Number(prev.spreadProfitVes || 0) + Number(rawOrder.spreadProfitVes || 0);
          const origVes = Number(prev.originalTotalVes || rawOrder.originalTotalVes || 0);
          const stillCapped = origVes > 0 && sumVes < origVes - 0.01;
          prev.totalVes = sumVes;
          prev.amountUsdt = sumAmt;
          prev.commissionUsdt = sumComm;
          prev.commissionVes = sumCommVes;
          prev.netUsdt = sumNet;
          prev.realAmountUsdt = sumRealAmt;
          prev.realNetUsdt = sumRealNet;
          prev.spreadProfitUsdt = sumSpreadUsdt;
          prev.spreadProfitVes = sumSpreadVes;
          prev.isCappedToTarget = stillCapped;
          if (!stillCapped) delete prev.originalTotalVes;
        } else {
          const copy = { ...rawOrder };
          combinedOrders.push(copy);
          if (orderNo && !prev) {
            orderByNo.set(orderNo, copy);
          }
        }
      }

      const mergedOrders = combinedOrders
        .map((o) => {
          const amt = Number(o.amountUsdt || 0);
          const comm = Number(o.commissionUsdt || 0);
          const net = Math.max(0, amt - comm);
          const uPrice = Number(o.unitPrice || 0);
          const myComm = net * feeRate;
          return {
            ...o,
            netUsdt: net,
            clientFeeUsdt: myComm,
            clientFeeVes: myComm * uPrice,
            myCommissionUsdt: myComm,
            myCommissionVes: myComm * uPrice,
            clientUsdt: Math.max(0, net - myComm)
          };
        })
        .sort((a, b) => Number(b.createTime || 0) - Number(a.createTime || 0));

      // Sumar totales exactos de ambas facturas
      const totalVes = Number(s1.totalVes || 0) + Number(s2.totalVes || 0);
      const totalUsdtGross = Number(s1.totalUsdtGross || 0) + Number(s2.totalUsdtGross || 0);
      const totalCommissionUsdt = Number(s1.totalCommissionUsdt || 0) + Number(s2.totalCommissionUsdt || 0);
      const totalCommissionVes = Number(s1.totalCommissionVes || 0) + Number(s2.totalCommissionVes || 0);
      const totalUsdtNet = totalUsdtGross > 0
        ? Math.max(0, totalUsdtGross - totalCommissionUsdt)
        : (Number(s1.totalUsdtNet || 0) + Number(s2.totalUsdtNet || 0));

      const totalSpreadProfitUsdt = Number(s1.totalSpreadProfitUsdt || 0) + Number(s2.totalSpreadProfitUsdt || 0);
      const totalSpreadProfitVes = Number(s1.totalSpreadProfitVes || 0) + Number(s2.totalSpreadProfitVes || 0);
      const totalRealUsdtGross = Number(s1.totalRealUsdtGross !== undefined ? s1.totalRealUsdtGross : (s1.totalUsdtGross || 0)) +
        Number(s2.totalRealUsdtGross !== undefined ? s2.totalRealUsdtGross : (s2.totalUsdtGross || 0));
      const totalRealUsdtNet = Number(s1.totalRealUsdtNet !== undefined ? s1.totalRealUsdtNet : (s1.totalUsdtNet || 0)) +
        Number(s2.totalRealUsdtNet !== undefined ? s2.totalRealUsdtNet : (s2.totalUsdtNet || 0));
      const mergedSpreadVes = Math.max(
        Number(c1.priceSpreadVes !== undefined ? c1.priceSpreadVes : (s1.priceSpreadVes || 0)),
        Number(c2.priceSpreadVes !== undefined ? c2.priceSpreadVes : (s2.priceSpreadVes || 0))
      );

      const avgRateGross = totalUsdtGross > 0 ? totalVes / totalUsdtGross : 0;
      const avgRateNet = totalUsdtNet > 0 ? totalVes / totalUsdtNet : 0;
      const totalMyCommissionUsdt = totalUsdtNet * feeRate;
      const totalMyCommissionVes = totalMyCommissionUsdt * avgRateGross;
      const totalClientFeeUsdt = totalMyCommissionUsdt;
      const totalClientFeeVes = totalMyCommissionVes;
      const totalClientUsdt = Math.max(0, totalUsdtNet - totalMyCommissionUsdt);
      const avgRateClient = totalClientUsdt > 0 ? totalVes / totalClientUsdt : 0;
      const totalRealProfitUsdt = totalMyCommissionUsdt + totalSpreadProfitUsdt;
      const totalRealProfitVes = totalMyCommissionVes + totalSpreadProfitVes;

      const orderCount = mergedOrders.length > 0
        ? mergedOrders.length
        : (Number(s1.orderCount || 0) + Number(s2.orderCount || 0));
      const completedCount = mergedOrders.length > 0
        ? mergedOrders.filter((o) => o.isCompleted).length
        : (Number(s1.completedCount || 0) + Number(s2.completedCount || 0));
      const paidPendingCount = mergedOrders.length > 0
        ? mergedOrders.filter((o) => !o.isCompleted).length
        : (Number(s1.paidPendingCount || 0) + Number(s2.paidPendingCount || 0));

      const startTime = Math.min(
        Number(c1.startTime || c1.createdAt || Date.now()),
        Number(c2.startTime || c2.createdAt || Date.now())
      );
      const endTime = Math.max(
        Number(c1.endTime || c1.startTime || Date.now()),
        Number(c2.endTime || c2.startTime || Date.now())
      );

      // Método de pago combinado limpio
      const bank1 = String(c1.payMethod || 'Banesco').trim();
      const bank2 = String(c2.payMethod || 'Banesco').trim();
      let mergedPayMethod = bank1;
      if (bank1.toLowerCase() !== bank2.toLowerCase()) {
        const shortName = (b) => (b === 'Banco de Venezuela' ? 'BDV' : b);
        const parts = Array.from(new Set(
          `${shortName(bank1)} + ${shortName(bank2)}`
            .split('+')
            .map((p) => p.trim())
            .filter(Boolean)
        ));
        mergedPayMethod = parts.join(' + ');
      }

      // Cliente combinado
      const cName1 = String(c1.clientName || 'General').trim();
      const cName2 = String(c2.clientName || 'General').trim();
      const sameClient = (c1.clientId && c2.clientId && c1.clientId === c2.clientId) ||
        cName1.toLowerCase() === cName2.toLowerCase();
      const mergedClientName = sameClient ? cName1 : `${cName1} + ${cName2}`;
      const mergedClientId = sameClient ? (c1.clientId || c2.clientId || null) : (c1.clientId || c2.clientId || null);

      const datePart = `${new Date(startTime).toLocaleDateString('es-VE', { timeZone: 'America/Caracas' })} ${new Date(startTime).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' })}`;
      const mergedName = mergedClientName && mergedClientName !== 'General'
        ? `${mergedClientName} (Fusión ${datePart})`
        : `Fusión ${datePart}`;

      const nowMs = Date.now();
      const mergedCycle = {
        id: `ciclo_fusion_${nowMs}`,
        name: mergedName,
        customName: true,
        isMerged: true,
        mergedFrom: [c1.id, c2.id],
        clientId: mergedClientId,
        clientName: mergedClientName,
        operatorId: c1.operatorId || myOpId,
        operatorName: c1.operatorName || myOpName,
        serviceFeePercent: feePercent,
        ...(mergedSpreadVes > 0 ? { priceSpreadVes: mergedSpreadVes } : {}),
        targetVes: totalVes > 0 ? totalVes : null,
        startTime,
        endTime,
        payMethod: mergedPayMethod,
        preExistingCompletedIds: [],
        createdAt: nowMs,
        updatedAt: nowMs,
        summary: {
          serviceFeePercent: feePercent,
          priceSpreadVes: mergedSpreadVes,
          orderCount,
          completedCount,
          paidPendingCount,
          totalCompletedAllMethods: orderCount,
          totalVes,
          totalUsdtGross,
          totalUsdtNet,
          totalCommissionUsdt,
          totalCommissionVes,
          totalClientFeeUsdt,
          totalClientFeeVes,
          totalMyCommissionUsdt,
          totalMyCommissionVes,
          totalClientUsdt,
          totalRealUsdtGross,
          totalRealUsdtNet,
          totalSpreadProfitUsdt,
          totalSpreadProfitVes,
          totalRealProfitUsdt,
          totalRealProfitVes,
          avgRateGross,
          avgRateNet,
          avgRateClient,
          targetVes: totalVes > 0 ? totalVes : null,
          remainingVes: 0,
          payMethodFilter: mergedPayMethod,
          startTime,
          endTime
        },
        orders: mergedOrders
      };

      if (!keepOriginals) {
        const insertAt = Math.min(idx1, idx2);
        ws.cycleHistory = ws.cycleHistory.filter((c) => c.id !== c1.id && c.id !== c2.id);
        ws.cycleHistory.splice(Math.min(insertAt, ws.cycleHistory.length), 0, mergedCycle);
        data.deletedIds = Array.from(new Set([...(data.deletedIds || []), c1.id, c2.id]));
      } else {
        ws.cycleHistory.unshift(mergedCycle);
      }

      saveData(data);

      return sendJson(res, 200, {
        ok: true,
        message: `Facturas fusionadas correctamente en "${mergedName}" (Bs. ${totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} • Comisión ${feePercent}%).`,
        mergedCycle,
        cycleHistory: ws.cycleHistory
      });
    }

    // 8. Sincronizar todos los ciclos activos al mismo tiempo (Banesco y Banco de Venezuela; y multi-comerciante independiente para CLIENT)
    if (req.method === 'GET' && pathname === '/api/cycles/sync') {
      const data = loadData();
      const includePaidPending = parsedUrl.searchParams.get('includePaidPending') !== 'false';
      const syncedNow = await getSyncedTimestamp();
      const isOperator = authSession.role === 'ADMIN' || authSession.role === 'MERCHANT';

      // MODO CLIENTE: Sincronizar de forma independiente TODOS los ciclos activos de este cliente en TODOS los comerciantes/admin
      if (!isOperator) {
        const allOps = getAllOperators(data);
        let dataChanged = false;
        const autoCompletedCycles = [];
        const syncedDataByKey = {};

        for (const op of allOps) {
          const opEntries = [];
          for (const bankKey of ['Banesco', 'Banco de Venezuela']) {
            const ac = op.ws.activeCycles && op.ws.activeCycles[bankKey];
            if (ac && cycleBelongsToClient(ac, authSession, op.merchantId)) {
              opEntries.push([bankKey, ac]);
            }
          }
          if (opEntries.length === 0) continue;

          const opApiKey = op.ws.config && op.ws.config.apiKey;
          const opSecretKey = op.ws.config && op.ws.config.secretKey;

          let minFetchStart = syncedNow;
          for (const [, cycle] of opEntries) {
            const hasPre = Array.isArray(cycle.preExistingCompletedIds) && cycle.preExistingCompletedIds.length > 0;
            const cStart = hasPre ? cycle.startTime - 45 * 60 * 1000 : cycle.startTime;
            if (cStart < minFetchStart) minFetchStart = cStart;
          }

          let rawOrdersWithMethod = [];
          let opSyncError = null;

          if (opApiKey && opSecretKey) {
            try {
              const rawOrders = await fetchC2CBuyOrders({
                startTime: minFetchStart,
                endTime: syncedNow,
                apiKey: opApiKey,
                secretKey: opSecretKey
              });

              for (const raw of rawOrders) {
                const statusRaw = String(raw.orderStatus || '').toUpperCase();
                const isCompOrPaid = statusRaw === 'COMPLETED' || statusRaw === '4' || statusRaw === 'BUYER_PAYED' || statusRaw === '2' || statusRaw === 'TRADING' || statusRaw === '1';
                const cTime = Number(raw.createTime || 0);
                let patchedRaw = raw;
                if (
                  isCompOrPaid &&
                  cTime >= minFetchStart &&
                  cTime <= syncedNow + 120000 &&
                  (!raw.payMethodName || String(raw.payMethodName).trim() === '')
                ) {
                  const resolvedMethod = await fetchOrderPayMethodDetail(String(raw.orderNumber || ''), opApiKey, opSecretKey, data.orderPayMethodCache);
                  if (resolvedMethod) {
                    patchedRaw = { ...raw, payMethodName: resolvedMethod };
                    dataChanged = true;
                  }
                }
                rawOrdersWithMethod.push(patchedRaw);
              }
            } catch (err) {
              opSyncError = err.message || 'Error consultando Binance del comerciante';
            }
          } else {
            opSyncError = 'API de Binance no configurada por el comerciante';
          }

          for (const [bankKey, cycle] of opEntries) {
            const cycleFee = normalizeServiceFeePercent(
              cycle.serviceFeePercent,
              op.ws.config && op.ws.config.serviceFeePercent
            );
            const cycleSpread = Math.max(0, Number(cycle.priceSpreadVes || 0));
            const normalizedForCycle = rawOrdersWithMethod.map((raw) => normalizeOrder(raw, cycleFee, cycleSpread));
            const built = buildOrderSummary(normalizedForCycle, {
              startTime: cycle.startTime,
              endTime: syncedNow,
              payMethodFilter: cycle.payMethod || bankKey,
              assetFilter: 'USDT',
              fiatFilter: 'VES',
              includePaidPending,
              preExistingCompletedIds: cycle.preExistingCompletedIds || [],
              targetVes: cycle.targetVes || null,
              serviceFeePercent: cycleFee,
              priceSpreadVes: cycleSpread
            });

            if (op.id !== 'ADMIN') {
              const cacheKey = `${op.id}::${bankKey}`;
              if (cycleSpread > 0) {
                liveMerchantSpreadCache.set(cacheKey, {
                  cycleId: cycle.id,
                  spreadProfitUsdt: Number(built.summary.totalSpreadProfitUsdt || 0),
                  spreadProfitVes: Number(built.summary.totalSpreadProfitVes || 0),
                  updatedAt: Date.now()
                });
              } else {
                liveMerchantSpreadCache.delete(cacheKey);
              }
            }

            const entryKey = `${op.id}::${bankKey}`;
            syncedDataByKey[entryKey] = {
              built: sanitizeOrderSummaryForExternal(built),
              syncError: opSyncError
            };

            const targetVesNum = Number(cycle.targetVes || 0);
            if (
              !opSyncError &&
              targetVesNum > 0 &&
              built.summary.totalVes >= targetVesNum - 0.01 &&
              built.summary.paidPendingCount === 0 &&
              built.summary.orderCount > 0
            ) {
              const finishedCycle = {
                ...cycle,
                operatorId: cycle.operatorId || op.id,
                operatorName: cycle.operatorName || op.name,
                serviceFeePercent: cycleFee,
                ...(cycleSpread > 0 ? { priceSpreadVes: cycleSpread } : {}),
                endTime: syncedNow,
                autoCompleted: true,
                summary: built.summary,
                orders: built.orders
              };
              op.ws.cycleHistory.unshift(finishedCycle);
              op.ws.activeCycles[bankKey] = null;
              if (op.id !== 'ADMIN') {
                liveMerchantSpreadCache.delete(`${op.id}::${bankKey}`);
              }
              autoCompletedCycles.push(sanitizeCycleForExternal(finishedCycle));
              dataChanged = true;
            }
          }
        }

        if (dataChanged) {
          saveData(data);
        }

        // Construir respuesta final de cliente con TODOS los ciclos activos independientes y todo su historial (sanitizados sin datos internos)
        const clientActiveCyclesList = [];
        const finalActiveCycles = { 'Banesco': null, 'Banco de Venezuela': null };
        const finalCyclesData = {};
        const finalHistory = [];

        for (const op of allOps) {
          for (const bankKey of ['Banesco', 'Banco de Venezuela']) {
            const ac = op.ws.activeCycles && op.ws.activeCycles[bankKey];
            if (ac && cycleBelongsToClient(ac, authSession, op.merchantId)) {
              const entryKey = `${op.id}::${bankKey}`;
              const cycleFee = normalizeServiceFeePercent(
                ac.serviceFeePercent,
                op.ws.config && op.ws.config.serviceFeePercent
              );
              const enrichedCycle = sanitizeCycleForExternal({
                ...ac,
                operatorId: op.id,
                operatorName: op.name,
                serviceFeePercent: cycleFee
              });
              const entrySync = syncedDataByKey[entryKey] || { built: null, syncError: null };
              clientActiveCyclesList.push({
                key: entryKey,
                operatorId: op.id,
                operatorName: op.name,
                bank: bankKey,
                cycle: enrichedCycle,
                data: entrySync.built,
                syncError: entrySync.syncError || null
              });
              if (!finalActiveCycles[bankKey]) {
                finalActiveCycles[bankKey] = enrichedCycle;
                finalCyclesData[bankKey] = entrySync.built;
              }
            }
          }

          for (const hc of op.ws.cycleHistory || []) {
            if (cycleBelongsToClient(hc, authSession, op.merchantId)) {
              finalHistory.push(sanitizeCycleForExternal({
                ...hc,
                operatorId: hc.operatorId || op.id,
                operatorName: hc.operatorName || op.name
              }));
            }
          }
        }

        finalHistory.sort((a, b) => Number(b.endTime || b.startTime || 0) - Number(a.endTime || a.startTime || 0));

        return sendJson(res, 200, {
          ok: true,
          pingMs: lastBinancePingMs,
          fundingBalance: null,
          activeCycles: finalActiveCycles,
          clientActiveCyclesList,
          cycleHistory: finalHistory,
          autoCompletedCycles,
          cyclesData: finalCyclesData
        });
      }

      // MODO OPERADOR (ADMIN / MERCHANT)
      const ws = getWorkspace(data, authSession);
      const myOpId = getOperatorId(authSession);
      const myOpName = getOperatorById(data, myOpId)?.name || (authSession.role === 'ADMIN' ? 'Admin Supremo' : authSession.userName);
      const { apiKey, secretKey } = ws.config;

      const activeEntries = Object.entries(ws.activeCycles || {}).filter(([, c]) => Boolean(c));
      const fundingBalance = await fetchFundingUsdtBalance(apiKey, secretKey);

      if (activeEntries.length === 0) {
        const mInfo = authSession.role === 'ADMIN' ? buildMerchantsSummary(data) : null;
        return sendJson(res, 200, {
          ok: true,
          pingMs: lastBinancePingMs,
          fundingBalance,
          activeCycles: ws.activeCycles,
          cycleHistory: ws.cycleHistory,
          cyclesData: {},
          ...(mInfo ? { merchants: mInfo.merchants, merchantsSpreadSummary: mInfo.merchantsSpreadSummary } : {})
        });
      }

      // Calcular el inicio más antiguo entre los ciclos activos para hacer una sola consulta a Binance
      let minFetchStart = syncedNow;
      for (const [, cycle] of activeEntries) {
        const hasPre = Array.isArray(cycle.preExistingCompletedIds) && cycle.preExistingCompletedIds.length > 0;
        const cStart = hasPre ? cycle.startTime - 45 * 60 * 1000 : cycle.startTime;
        if (cStart < minFetchStart) {
          minFetchStart = cStart;
        }
      }

      const rawOrders = await fetchC2CBuyOrders({
        startTime: minFetchStart,
        endTime: syncedNow,
        apiKey,
        secretKey
      });

      let cacheUpdated = false;
      const rawOrdersWithMethod = [];

      for (const raw of rawOrders) {
        const statusRaw = String(raw.orderStatus || '').toUpperCase();
        const isCompOrPaid = statusRaw === 'COMPLETED' || statusRaw === '4' || statusRaw === 'BUYER_PAYED' || statusRaw === '2' || statusRaw === 'TRADING' || statusRaw === '1';
        const cTime = Number(raw.createTime || 0);
        let patchedRaw = raw;
        if (
          isCompOrPaid &&
          cTime >= minFetchStart &&
          cTime <= syncedNow + 120000 &&
          (!raw.payMethodName || String(raw.payMethodName).trim() === '')
        ) {
          const resolvedMethod = await fetchOrderPayMethodDetail(String(raw.orderNumber || ''), apiKey, secretKey, data.orderPayMethodCache);
          if (resolvedMethod) {
            patchedRaw = { ...raw, payMethodName: resolvedMethod };
            cacheUpdated = true;
          }
        }
        rawOrdersWithMethod.push(patchedRaw);
      }

      const cyclesData = {};
      const autoCompletedCycles = [];

      for (const [bankKey, cycle] of activeEntries) {
        const cycleFee = normalizeServiceFeePercent(
          cycle.serviceFeePercent,
          ws.config.serviceFeePercent || 0.425
        );
        const cycleSpread = Math.max(0, Number(cycle.priceSpreadVes || 0));
        const normalizedForCycle = rawOrdersWithMethod.map((raw) => normalizeOrder(raw, cycleFee, cycleSpread));
        const built = buildOrderSummary(normalizedForCycle, {
          startTime: cycle.startTime,
          endTime: syncedNow,
          payMethodFilter: cycle.payMethod || bankKey,
          assetFilter: 'USDT',
          fiatFilter: 'VES',
          includePaidPending,
          preExistingCompletedIds: cycle.preExistingCompletedIds || [],
          targetVes: cycle.targetVes || null,
          serviceFeePercent: cycleFee,
          priceSpreadVes: cycleSpread
        });
        cyclesData[bankKey] = built;

        if (authSession.role === 'MERCHANT') {
          const cacheKey = `${myOpId}::${bankKey}`;
          if (cycleSpread > 0) {
            liveMerchantSpreadCache.set(cacheKey, {
              cycleId: cycle.id,
              spreadProfitUsdt: Number(built.summary.totalSpreadProfitUsdt || 0),
              spreadProfitVes: Number(built.summary.totalSpreadProfitVes || 0),
              updatedAt: Date.now()
            });
          } else {
            liveMerchantSpreadCache.delete(cacheKey);
          }
        }

        // Si ya se compró el 100% de los Bs. asignados al cliente con órdenes completadas,
        // finalizar y guardar el ciclo automáticamente tanto para el cliente como para el comerciante.
        const targetVesNum = Number(cycle.targetVes || 0);
        if (
          targetVesNum > 0 &&
          built.summary.totalVes >= targetVesNum - 0.01 &&
          built.summary.paidPendingCount === 0 &&
          built.summary.orderCount > 0
        ) {
          const finishedCycle = {
            ...cycle,
            operatorId: cycle.operatorId || myOpId,
            operatorName: cycle.operatorName || myOpName,
            serviceFeePercent: cycleFee,
            ...(cycleSpread > 0 ? { priceSpreadVes: cycleSpread } : {}),
            endTime: syncedNow,
            autoCompleted: true,
            summary: built.summary,
            orders: built.orders
          };
          ws.cycleHistory.unshift(finishedCycle);
          ws.activeCycles[bankKey] = null;
          if (authSession.role === 'MERCHANT') {
            liveMerchantSpreadCache.delete(`${myOpId}::${bankKey}`);
          }
          autoCompletedCycles.push(finishedCycle);
          cacheUpdated = true;
        }
      }

      if (cacheUpdated) {
        saveData(data);
      }

      const mInfo = authSession.role === 'ADMIN' ? buildMerchantsSummary(data) : null;
      return sendJson(res, 200, {
        ok: true,
        pingMs: lastBinancePingMs,
        fundingBalance,
        activeCycles: ws.activeCycles,
        cycleHistory: ws.cycleHistory,
        autoCompletedCycles,
        cyclesData,
        ...(mInfo ? { merchants: mInfo.merchants, merchantsSpreadSummary: mInfo.merchantsSpreadSummary } : {})
      });
    }

    // 9. Consultar órdenes de Binance P2P para un periodo específico
    if (req.method === 'GET' && pathname === '/api/orders') {
      const data = loadData();
      const ws = getWorkspace(data, authSession);
      const { apiKey, secretKey } = ws.config;
      const defaultFee = normalizeServiceFeePercent(ws.config.serviceFeePercent, 0.425);
      const isOp = authSession.role === 'ADMIN' || authSession.role === 'MERCHANT';
      const opSpreadVes = isOp
        ? (parseSpreadVesInput(parsedUrl.searchParams.get('priceSpreadVes')) || 0)
        : 0;

      const syncedNow = await getSyncedTimestamp();
      const startTime = Number(parsedUrl.searchParams.get('startTime') || (syncedNow - 24 * 60 * 60 * 1000));
      const endTime = Number(parsedUrl.searchParams.get('endTime') || syncedNow);
      const payMethod = parsedUrl.searchParams.get('payMethod') || ws.config.defaultPayMethod || 'Banesco';
      const fiat = parsedUrl.searchParams.get('fiat') || 'VES';
      const includePaidPending = parsedUrl.searchParams.get('includePaidPending') !== 'false';

      const rawOrders = await fetchC2CBuyOrders({
        startTime,
        endTime,
        apiKey,
        secretKey
      });

      let cacheUpdated = false;
      const normalizedOrders = [];

      for (const raw of rawOrders) {
        const norm = normalizeOrder(raw, defaultFee, opSpreadVes);
        if (
          (norm.isCompleted || norm.isBuyerPayed) &&
          norm.createTime >= startTime &&
          norm.createTime <= endTime + 120000 &&
          (!raw.payMethodName || String(raw.payMethodName).trim() === '')
        ) {
          const resolvedMethod = await fetchOrderPayMethodDetail(norm.orderNumber, apiKey, secretKey, data.orderPayMethodCache);
          if (resolvedMethod) {
            norm.payMethodName = resolvedMethod;
            cacheUpdated = true;
          }
        }
        normalizedOrders.push(norm);
      }

      if (cacheUpdated) {
        saveData(data);
      }

      const result = buildOrderSummary(normalizedOrders, {
        startTime,
        endTime,
        payMethodFilter: payMethod,
        assetFilter: 'USDT',
        fiatFilter: fiat,
        includePaidPending,
        preExistingCompletedIds: [],
        serviceFeePercent: defaultFee,
        priceSpreadVes: opSpreadVes
      });

      return sendJson(res, 200, {
        ok: true,
        ...(isOp ? result : sanitizeOrderSummaryForExternal(result))
      });
    }

    // 10. Servir archivos estáticos del frontend
    let filePath = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Acceso denegado');
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.ico': 'image/x-icon'
      };
      res.writeHead(200, {
        'Content-Type': mimeTypes[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      });
      fs.createReadStream(filePath).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Ruta no encontrada');
    }
  } catch (err) {
    console.error('Error en el servidor:', err);
    sendJson(res, 500, {
      ok: false,
      error: err.message || 'Error interno del servidor'
    });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`  MONITOR USDT - BINANCE P2P (BANESCO / BDV)        `);
  console.log(`  Servidor activo en: http://localhost:${PORT}      `);
  console.log(`====================================================`);
});
