/**
 * Riftide Beta Telemetry, Feedback & Health Alerting Store (Epic 10, #24).
 * Zero external dependencies — Node 22 built-ins only.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CANONICAL_CLASS_IDS, CANONICAL_RARITY, MACRO_RAID_LIMITS } from './phase1-contract.mjs';

const CALLSIGN_RE = /^[a-z0-9_-]{3,16}$/;
export const FPS_BUCKET_KEYS = Object.freeze(['lt30', 'f30_45', 'f45_55', 'f55_60', 'gt60']);
export const FEEDBACK_CATEGORIES = Object.freeze(['bug', 'balance', 'performance', 'ux', 'other']);
export const FEEDBACK_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);
export const QUEUE_MODES = Object.freeze(['solos', 'trios', 'custom']);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function toNonNegInt(v, max = 1_000_000) {
  if (v === undefined || v === null) return 0;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || !Number.isInteger(v) || v > max) {
    return null;
  }
  return v;
}

function parseOptionalRaidId(v) {
  if (v === undefined || v === null || v === '') return { ok: true, value: null };
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, error: 'invalid_raid_id' };
  }
  return { ok: true, value: n };
}

function parseOptionalCallsign(v) {
  if (v === undefined || v === null || v === '') return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false, error: 'invalid_callsign' };
  const clean = v.trim().toLowerCase();
  if (!CALLSIGN_RE.test(clean)) return { ok: false, error: 'invalid_callsign' };
  return { ok: true, value: clean };
}

export function validateClientTelemetry(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'invalid_payload' };
  }
  const raidParsed = parseOptionalRaidId(body.raidId ?? body.raid_id);
  if (!raidParsed.ok) return raidParsed;

  const csParsed = parseOptionalCallsign(body.callsign);
  if (!csParsed.ok) return csParsed;

  let classId = null;
  const rawClass = body.classId ?? body.class_id;
  if (rawClass !== undefined && rawClass !== null && rawClass !== '') {
    const cleanClass = String(rawClass).trim();
    if (!CANONICAL_CLASS_IDS.includes(cleanClass)) {
      return { ok: false, error: 'invalid_class_id' };
    }
    classId = cleanClass;
  }

  let queueMode = null;
  const rawQueue = body.queueMode ?? body.queue_mode;
  if (rawQueue !== undefined && rawQueue !== null && rawQueue !== '') {
    const cleanQueue = String(rawQueue).trim().toLowerCase();
    if (!QUEUE_MODES.includes(cleanQueue)) {
      return { ok: false, error: 'invalid_queue_mode' };
    }
    queueMode = cleanQueue;
  }

  const rawBuckets = body.fpsBuckets ?? body.fps_buckets ?? {};
  if (!isPlainObject(rawBuckets)) {
    return { ok: false, error: 'invalid_fps_buckets' };
  }
  const fpsBuckets = {};
  for (const key of FPS_BUCKET_KEYS) {
    const parsed = toNonNegInt(rawBuckets[key], 10_000_000);
    if (parsed === null) {
      return { ok: false, error: 'invalid_fps_buckets' };
    }
    fpsBuckets[key] = parsed;
  }

  const wsDisconnects = toNonNegInt(body.wsDisconnects ?? body.ws_disconnects, 10_000);
  const wsRejoins = toNonNegInt(body.wsRejoins ?? body.ws_rejoins, 10_000);
  if (wsDisconnects === null || wsRejoins === null) {
    return { ok: false, error: 'invalid_ws_counters' };
  }

  let avgFps = null;
  const rawAvgFps = body.avgFps ?? body.avg_fps;
  if (rawAvgFps !== undefined && rawAvgFps !== null) {
    if (typeof rawAvgFps !== 'number' || !Number.isFinite(rawAvgFps) || rawAvgFps < 0 || rawAvgFps > 1000) {
      return { ok: false, error: 'invalid_avg_fps' };
    }
    avgFps = Math.round(rawAvgFps * 100) / 100;
  }

  let rttMs = null;
  const rawRtt = body.rttMs ?? body.rtt_ms;
  if (rawRtt !== undefined && rawRtt !== null) {
    if (typeof rawRtt !== 'number' || !Number.isFinite(rawRtt) || rawRtt < 0 || rawRtt > 60_000) {
      return { ok: false, error: 'invalid_rtt_ms' };
    }
    rttMs = Math.round(rawRtt);
  }

  const mapId = body.mapId ?? body.map_id ? String(body.mapId ?? body.map_id).trim().slice(0, 64) : null;
  const clientVersion =
    body.clientVersion ?? body.client_version
      ? String(body.clientVersion ?? body.client_version).trim().slice(0, 64)
      : null;

  return {
    ok: true,
    record: {
      ts: new Date().toISOString(),
      raidId: raidParsed.value,
      callsign: csParsed.value,
      classId,
      queueMode,
      mapId,
      fpsBuckets,
      avgFps,
      rttMs,
      wsDisconnects,
      wsRejoins,
      clientVersion,
    },
  };
}

export function validateFeedbackPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'invalid_payload' };
  }
  const category = body.category === undefined ? 'bug' : String(body.category).trim().toLowerCase();
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    return { ok: false, error: 'invalid_category' };
  }
  const severity = body.severity === undefined ? 'medium' : String(body.severity).trim().toLowerCase();
  if (!FEEDBACK_SEVERITIES.includes(severity)) {
    return { ok: false, error: 'invalid_severity' };
  }
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  if (summary.length < 3 || summary.length > 160) {
    return { ok: false, error: 'invalid_summary' };
  }
  const details = body.details === undefined || body.details === null ? '' : String(body.details);
  if (details.length > 4000) {
    return { ok: false, error: 'details_too_long' };
  }

  const raidParsed = parseOptionalRaidId(body.raidId ?? body.raid_id);
  if (!raidParsed.ok) return raidParsed;

  const csParsed = parseOptionalCallsign(body.callsign);
  if (!csParsed.ok) return csParsed;

  let queueMode = null;
  const rawQueue = body.queueMode ?? body.queue_mode;
  if (rawQueue !== undefined && rawQueue !== null && rawQueue !== '') {
    const cleanQueue = String(rawQueue).trim().toLowerCase();
    if (!QUEUE_MODES.includes(cleanQueue)) {
      return { ok: false, error: 'invalid_queue_mode' };
    }
    queueMode = cleanQueue;
  }

  let fpsAvg = null;
  const rawFps = body.fpsAvg ?? body.fps_avg;
  if (rawFps !== undefined && rawFps !== null) {
    if (typeof rawFps !== 'number' || !Number.isFinite(rawFps) || rawFps < 0 || rawFps > 1000) {
      return { ok: false, error: 'invalid_fps_avg' };
    }
    fpsAvg = Math.round(rawFps * 100) / 100;
  }

  const metadata = body.metadata === undefined ? {} : body.metadata;
  if (!isPlainObject(metadata) || JSON.stringify(metadata).length > 4096) {
    return { ok: false, error: 'invalid_metadata' };
  }

  return {
    ok: true,
    record: {
      ts: new Date().toISOString(),
      category,
      severity,
      summary,
      details,
      raidId: raidParsed.value,
      callsign: csParsed.value,
      mapId: body.mapId ?? body.map_id ? String(body.mapId ?? body.map_id).trim().slice(0, 64) : null,
      queueMode,
      clientVersion:
        body.clientVersion ?? body.client_version
          ? String(body.clientVersion ?? body.client_version).trim().slice(0, 64)
          : null,
      fpsAvg,
      metadata,
    },
  };
}

export function summarizeRaidMetrics(headerObj = {}, resultLines = []) {
  const players = Array.isArray(headerObj?.players) ? headerObj.players : [];
  let humanCount = 0;
  let botCount = 0;
  const teams = new Map();
  for (const p of players) {
    if (p?.bot) botCount++;
    else humanCount++;
    const team = Number(p?.team ?? 1);
    teams.set(team, (teams.get(team) ?? 0) + 1);
  }
  const maxTeamSize = teams.size > 0 ? Math.max(...teams.values()) : 1;
  const queueMode =
    maxTeamSize >= MACRO_RAID_LIMITS.TRIOS_SQUAD_SIZE
      ? 'trios'
      : players.length <= MACRO_RAID_LIMITS.SOLOS_PLAYERS
        ? 'solos'
        : 'custom';

  let extracted = 0;
  let timedOut = 0;
  let pvpDeaths = 0;
  let pveDeaths = 0;
  let downsCount = 0;
  let revivesCount = 0;
  let durabilityShatters = 0;
  let anomalousDropTradeFlags = 0;

  const raritySurvival = {
    [CANONICAL_RARITY.COMMON]: 0,
    [CANONICAL_RARITY.UNCOMMON]: 0,
    [CANONICAL_RARITY.MAGIC]: 0,
    [CANONICAL_RARITY.RARE]: 0,
    [CANONICAL_RARITY.MYTHIC]: 0,
  };

  for (const r of resultLines) {
    if (!r || typeof r !== 'object') continue;
    const outcome = String(r.outcome || '');
    if (outcome === 'extracted') extracted++;
    else if (outcome === 'timed_out') timedOut++;
    else if (outcome === 'died') {
      const killerPlayers = Number(r.counts?.players ?? 0);
      if (killerPlayers > 0 || r.pvp_death) pvpDeaths++;
      else pveDeaths++;
    }
    downsCount += Math.max(0, Number(r.counts?.downs ?? r.downs_count ?? 0));
    revivesCount += Math.max(0, Number(r.counts?.revives ?? r.revives_count ?? 0));
    durabilityShatters += Math.max(0, Number(r.durability_shatters ?? 0));
    anomalousDropTradeFlags += Math.max(0, Number(r.anomalous_drop_trade_flags ?? 0));
    if (outcome === 'extracted' && Array.isArray(r.home)) {
      for (const item of r.home) {
        const rar = Number(item?.rarity ?? 1);
        if (raritySurvival[rar] !== undefined) raritySurvival[rar]++;
      }
    }
  }

  const totalResults = resultLines.length || players.length || 1;
  return {
    queue_mode: queueMode,
    human_count: humanCount,
    bot_count: botCount,
    extraction_rate: Math.round((extracted / totalResults) * 10000) / 10000,
    timeout_rate: Math.round((timedOut / totalResults) * 10000) / 10000,
    pvp_deaths: pvpDeaths,
    pve_deaths: pveDeaths,
    downs_count: downsCount,
    revives_count: revivesCount,
    durability_shatters: durabilityShatters,
    anomalous_drop_trade_flags: anomalousDropTradeFlags,
    rarity_survival_json: raritySurvival,
  };
}

export function createRateLimiter({ windowMs = 60_000, maxRequests = 60 } = {}) {
  /** @type {Map<string, { resetAt: number, count: number }>} */
  const buckets = new Map();
  return {
    allow(key, nowMs = Date.now()) {
      const k = String(key || 'unknown');
      const cur = buckets.get(k);
      if (!cur || nowMs >= cur.resetAt) {
        if (buckets.size > 4096) {
          for (const [bk, bv] of buckets.entries()) {
            if (nowMs >= bv.resetAt) buckets.delete(bk);
          }
        }
        buckets.set(k, { resetAt: nowMs + windowMs, count: 1 });
        return { allowed: true, remaining: maxRequests - 1 };
      }
      if (cur.count >= maxRequests) {
        return { allowed: false, remaining: 0, retryAfterMs: cur.resetAt - nowMs };
      }
      cur.count += 1;
      return { allowed: true, remaining: maxRequests - cur.count };
    },
  };
}

export function readLobbyStatus(dataDir) {
  if (!dataDir || !String(dataDir).trim()) return null;
  const statusPath = path.join(path.resolve(dataDir), 'state', 'lobby_status.json');
  try {
    if (!fs.existsSync(statusPath)) return null;
    const raw = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    if (!isPlainObject(raw)) return null;
    const pid = Number(raw.pid ?? 0);
    if (Number.isInteger(pid) && pid > 1) {
      try {
        process.kill(pid, 0);
      } catch (err) {
        if (err && err.code === 'ESRCH') return null;
      }
    }
    return {
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
      draining: Boolean(raw.draining),
      activeRaids: Math.max(0, Math.trunc(Number(raw.activeRaids ?? 0))),
      online: Math.max(0, Math.trunc(Number(raw.online ?? 0))),
      losCulling: Boolean(raw.losCulling),
      updatedAt: raw.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export function createHealthMonitor({
  webhookUrl = '',
  cooldownMs = 60_000,
  fetchImpl = globalThis.fetch,
  version = 'dev',
} = {}) {
  const targetUrl = typeof webhookUrl === 'string' ? webhookUrl.trim() : '';
  let lastOk = null;
  let lastAlertAtMs = 0;

  async function notify(eventName, health) {
    if (!targetUrl || typeof fetchImpl !== 'function') return false;
    try {
      const res = await fetchImpl(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: eventName,
          ts: new Date().toISOString(),
          version,
          ...health,
        }),
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  return {
    async observe(health, nowMs = Date.now()) {
      const healthy = Boolean(health?.ok);
      if (!healthy) {
        const shouldSend = lastOk !== false || nowMs - lastAlertAtMs >= cooldownMs;
        lastOk = false;
        if (shouldSend) {
          lastAlertAtMs = nowMs;
          return notify('health_failed', health);
        }
        return false;
      }
      if (lastOk === false) {
        lastOk = true;
        lastAlertAtMs = nowMs;
        return notify('health_recovered', health);
      }
      lastOk = true;
      return false;
    },
    getState: () => ({ lastOk, lastAlertAtMs }),
  };
}

export function createTelemetryStore({
  dataDir = '',
  supabaseUrl = '',
  serviceRoleKey = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const resolvedDir = typeof dataDir === 'string' && dataDir.trim() ? path.resolve(dataDir) : '';
  const cleanSbUrl = typeof supabaseUrl === 'string' ? supabaseUrl.trim().replace(/\/+$/, '') : '';
  const cleanKey = typeof serviceRoleKey === 'string' ? serviceRoleKey.trim() : '';
  const remoteEnabled = Boolean(cleanSbUrl && cleanKey && typeof fetchImpl === 'function');

  const stats = {
    clientEvents: 0,
    feedbackCount: 0,
    wsDisconnectsTotal: 0,
    wsRejoinsTotal: 0,
    remoteSyncSuccess: 0,
    remoteSyncErrors: 0,
  };

  function appendJsonl(prefix, row) {
    if (!resolvedDir) return;
    const day = new Date().toISOString().slice(0, 10);
    const outPath = path.join(resolvedDir, 'telemetry', `${prefix}-${day}.jsonl`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.appendFileSync(outPath, JSON.stringify(row) + '\n', 'utf8');
  }

  async function callRpc(rpcName, payload) {
    if (!remoteEnabled) return { skipped: true, ok: true, data: null };
    try {
      const res = await fetchImpl(`${cleanSbUrl}/rest/v1/rpc/${rpcName}`, {
        method: 'POST',
        headers: {
          apikey: cleanKey,
          Authorization: `Bearer ${cleanKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      if (!res.ok) {
        stats.remoteSyncErrors++;
        return { skipped: false, ok: false, status: res.status, data };
      }
      stats.remoteSyncSuccess++;
      return { skipped: false, ok: true, data };
    } catch (err) {
      stats.remoteSyncErrors++;
      return { skipped: false, ok: false, error: err?.message || 'rpc_error' };
    }
  }

  async function recordClientTelemetry(record) {
    stats.clientEvents++;
    stats.wsDisconnectsTotal += record.wsDisconnects || 0;
    stats.wsRejoinsTotal += record.wsRejoins || 0;
    appendJsonl('client', record);

    if (remoteEnabled && record.raidId) {
      await callRpc('ingest_raid_telemetry', {
        p_raid_id: record.raidId,
        p_callsign: record.callsign,
        p_metrics: {
          queue_mode: record.queueMode,
          class_id: record.classId,
          ws_disconnects: record.wsDisconnects,
          ws_rejoins: record.wsRejoins,
          fps_buckets: record.fpsBuckets,
        },
      });
    }
    return { ok: true };
  }

  async function recordFeedback(record, accountId = null) {
    const localId = crypto.randomUUID();
    const row = { id: localId, accountId, ...record };
    stats.feedbackCount++;
    appendJsonl('feedback', row);

    let persistedId = localId;
    if (remoteEnabled) {
      const rpcRes = await callRpc('submit_player_feedback', {
        p_account_id: accountId,
        p_callsign: record.callsign,
        p_payload: {
          category: record.category,
          severity: record.severity,
          summary: record.summary,
          details: record.details,
          raid_id: record.raidId,
          callsign: record.callsign,
          map_id: record.mapId,
          queue_mode: record.queueMode,
          client_version: record.clientVersion,
          fps_avg: record.fpsAvg,
          metadata: record.metadata,
        },
      });
      if (rpcRes.ok && typeof rpcRes.data === 'string' && rpcRes.data.trim()) {
        persistedId = rpcRes.data.trim();
      }
    }
    return { ok: true, id: persistedId };
  }

  return {
    recordClientTelemetry,
    recordFeedback,
    getStats: () => ({ ...stats }),
    isRemoteEnabled: () => remoteEnabled,
  };
}
