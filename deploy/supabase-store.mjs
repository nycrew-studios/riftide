/**
 * Authoritative Supabase PostgREST/RPC persistence store & background sync loop.
 * Zero external dependencies — uses Node 22 built-in fs, path, and fetch.
 */
import fs from 'node:fs';
import path from 'node:path';

const CALLSIGN_RE = /^[a-z0-9_-]{3,16}$/;
const DEFAULT_SYNC_INTERVAL_MS = 3000;

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function normalizeCallsign(raw) {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function makeCodedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * @param {{
 *   supabaseUrl?: string,
 *   serviceRoleKey?: string,
 *   dataDir?: string,
 *   syncIntervalMs?: number,
 * }} [opts]
 */
export function createSupabaseStore(opts = {}) {
  const supabaseUrl = typeof opts.supabaseUrl === 'string' ? opts.supabaseUrl.trim().replace(/\/+$/, '') : '';
  const serviceRoleKey = typeof opts.serviceRoleKey === 'string' ? opts.serviceRoleKey.trim() : '';
  const dataDir = typeof opts.dataDir === 'string' && opts.dataDir.trim() ? path.resolve(opts.dataDir) : '';
  const syncIntervalMs =
    typeof opts.syncIntervalMs === 'number' && opts.syncIntervalMs > 0
      ? opts.syncIntervalMs
      : DEFAULT_SYNC_INTERVAL_MS;

  const remoteEnabled = Boolean(supabaseUrl && serviceRoleKey);
  const bindingsPath = dataDir ? path.join(dataDir, 'state', 'account_bindings.json') : '';

  /** @type {Map<string, string>} callsign -> userId */
  const callsignToUser = new Map();
  /** @type {Map<string, string>} userId -> callsign */
  const userToCallsign = new Map();

  // Sync cursors
  /** @type {Map<string, { mtimeMs: number, rev: number }>} */
  const syncedSaves = new Map();
  /** @type {Map<string, number>} filename -> next line index */
  const syncedJournalLines = new Map();
  /** @type {Map<string, { header: object | null, nextLine: number }>} */
  const syncedRaidLogs = new Map();

  let syncTimer = null;
  let syncInFlight = null;

  function loadBindings() {
    if (!bindingsPath) return;
    try {
      if (!fs.existsSync(bindingsPath)) return;
      const raw = JSON.parse(fs.readFileSync(bindingsPath, 'utf8'));
      const entries = raw && typeof raw === 'object' ? raw.bindings || raw : {};
      for (const [cs, uid] of Object.entries(entries)) {
        const cleanCs = normalizeCallsign(cs);
        if (CALLSIGN_RE.test(cleanCs) && typeof uid === 'string' && uid.trim()) {
          callsignToUser.set(cleanCs, uid);
          userToCallsign.set(uid, cleanCs);
        }
      }
    } catch {
      // Ignore corrupt local cache; authoritative Postgres remains source of truth.
    }
  }

  function persistBindings() {
    if (!bindingsPath) return;
    const obj = {};
    for (const [cs, uid] of callsignToUser.entries()) {
      obj[cs] = uid;
    }
    writeJsonAtomic(bindingsPath, { version: 1, bindings: obj });
  }

  function setBinding(userId, callsign) {
    const prevCallsign = userToCallsign.get(userId);
    if (prevCallsign && prevCallsign !== callsign) {
      callsignToUser.delete(prevCallsign);
    }
    callsignToUser.set(callsign, userId);
    userToCallsign.set(userId, callsign);
    persistBindings();
  }

  loadBindings();

  async function postgrest(pathname, body, extraHeaders = {}) {
    const res = await fetch(`${supabaseUrl}${pathname}`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text };
      }
    }
    return { ok: res.ok, status: res.status, data: parsed, text };
  }

  /**
   * Claim or verify a callsign for an authenticated Supabase user.
   * Hydrates saves/<callsign>.json from Postgres snapshot on fresh containers.
   */
  async function claimCallsign(userId, callsign, isAnonymous = false) {
    if (typeof userId !== 'string' || !userId.trim()) {
      throw makeCodedError('userId is required', 'INVALID_USER');
    }
    const cleanCallsign = normalizeCallsign(callsign);
    if (!CALLSIGN_RE.test(cleanCallsign)) {
      throw makeCodedError('Invalid callsign', 'INVALID_CALLSIGN');
    }

    const existingOwner = callsignToUser.get(cleanCallsign);
    if (existingOwner && existingOwner !== userId) {
      throw makeCodedError(`Callsign "${cleanCallsign}" is already taken`, 'CALLSIGN_TAKEN');
    }

    let resolvedCallsign = cleanCallsign;

    if (remoteEnabled) {
      const resp = await postgrest('/rest/v1/rpc/claim_callsign_for_user', {
        p_user_id: userId,
        p_callsign: cleanCallsign,
        p_is_anonymous: Boolean(isAnonymous),
      });

      if (!resp.ok) {
        const pgCode = resp.data && typeof resp.data === 'object' ? resp.data.code : '';
        const pgMsg = resp.data && typeof resp.data === 'object' ? String(resp.data.message || '') : resp.text;
        if (resp.status === 409 || pgCode === '23505' || pgMsg.includes('callsign_taken')) {
          throw makeCodedError(`Callsign "${cleanCallsign}" is already taken`, 'CALLSIGN_TAKEN');
        }
        throw new Error(`claim_callsign_for_user failed (${resp.status}): ${pgMsg}`);
      }

      if (resp.data && typeof resp.data === 'object') {
        if (typeof resp.data.callsign === 'string' && CALLSIGN_RE.test(normalizeCallsign(resp.data.callsign))) {
          resolvedCallsign = normalizeCallsign(resp.data.callsign);
        }
        const snap = resp.data.save_snapshot;
        if (
          dataDir &&
          snap &&
          typeof snap === 'object' &&
          !Array.isArray(snap) &&
          typeof snap.rev === 'number' &&
          snap.rev > 0
        ) {
          const savePath = path.join(dataDir, 'saves', `${resolvedCallsign}.json`);
          if (!fs.existsSync(savePath)) {
            writeJsonAtomic(savePath, snap);
          }
        }
      }
    }

    setBinding(userId, resolvedCallsign);
    return { userId, callsign: resolvedCallsign };
  }

  /**
   * Push an authoritative save JSON object to Postgres via sync_authoritative_save.
   */
  async function syncSaveFile(callsign, saveObj) {
    if (!remoteEnabled) return { skipped: true };
    const cleanCallsign = normalizeCallsign(callsign);
    if (!CALLSIGN_RE.test(cleanCallsign) || !saveObj || typeof saveObj !== 'object') {
      return { skipped: true };
    }
    const userId = callsignToUser.get(cleanCallsign);
    if (!userId) {
      return { skipped: true };
    }
    const resp = await postgrest('/rest/v1/rpc/sync_authoritative_save', {
      p_user_id: userId,
      p_callsign: cleanCallsign,
      p_save: saveObj,
    });
    if (!resp.ok) {
      throw new Error(`sync_authoritative_save failed (${resp.status}): ${resp.text}`);
    }
    return { skipped: false, rev: resp.data };
  }

  /**
   * Append an authoritative journal row into public.economy_ledger idempotently.
   */
  async function syncJournalRow(rowObj, dedupeKey) {
    if (!remoteEnabled) return { skipped: true };
    if (!rowObj || typeof rowObj !== 'object' || !rowObj.op || !rowObj.name) {
      return { skipped: true };
    }
    const cleanCallsign = normalizeCallsign(rowObj.name);
    if (!cleanCallsign) return { skipped: true };

    const accountId = callsignToUser.get(cleanCallsign) || null;
    const occurredAt =
      typeof rowObj.t === 'number' && Number.isFinite(rowObj.t)
        ? new Date(rowObj.t).toISOString()
        : new Date().toISOString();

    const payload = {
      occurred_at: occurredAt,
      account_id: accountId,
      callsign: cleanCallsign,
      rev: typeof rowObj.rev === 'number' ? rowObj.rev : null,
      op: String(rowObj.op),
      rid: typeof rowObj.rid === 'number' ? rowObj.rid : null,
      raid_id: typeof rowObj.raid === 'number' ? rowObj.raid : null,
      gold_deltas: Array.isArray(rowObj.gold) ? rowObj.gold : [],
      item_deltas: Array.isArray(rowObj.items) ? rowObj.items : [],
      xp_delta: typeof rowObj.xp === 'number' ? rowObj.xp : 0,
      dedupe_key: dedupeKey || null,
    };

    const resp = await postgrest('/rest/v1/economy_ledger?on_conflict=dedupe_key', payload, {
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    });
    if (!resp.ok) {
      throw new Error(`syncJournalRow failed (${resp.status}): ${resp.text}`);
    }
    return { skipped: false };
  }

  /**
   * Ingest a raid run header + result/end line via ingest_raid_result.
   */
  async function syncRaidResult(raidId, headerObj, resultObj) {
    if (!remoteEnabled) return { skipped: true };
    const idNum = Number(raidId);
    if (!Number.isFinite(idNum) || idNum <= 0) return { skipped: true };

    const recordingUrl =
      resultObj && typeof resultObj.recording === 'string' && resultObj.recording
        ? resultObj.recording
        : null;

    const resp = await postgrest('/rest/v1/rpc/ingest_raid_result', {
      p_raid_id: idNum,
      p_header: headerObj && typeof headerObj === 'object' ? headerObj : {},
      p_result: resultObj && typeof resultObj === 'object' ? resultObj : {},
      p_recording_url: recordingUrl,
    });
    if (!resp.ok) {
      throw new Error(`syncRaidResult failed (${resp.status}): ${resp.text}`);
    }
    return { skipped: false };
  }

  async function scanSaves() {
    const savesDir = path.join(dataDir, 'saves');
    if (!fs.existsSync(savesDir)) return;
    const entries = fs.readdirSync(savesDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const callsign = normalizeCallsign(ent.name.slice(0, -5));
      if (!CALLSIGN_RE.test(callsign) || !callsignToUser.has(callsign)) continue;
      const fullPath = path.join(savesDir, ent.name);
      let stat;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      const prev = syncedSaves.get(callsign);
      if (prev && prev.mtimeMs === stat.mtimeMs) continue;

      let saveObj;
      try {
        saveObj = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      } catch {
        continue;
      }
      const rev = typeof saveObj?.rev === 'number' ? saveObj.rev : 0;
      if (prev && prev.rev >= rev && prev.mtimeMs === stat.mtimeMs) continue;

      await syncSaveFile(callsign, saveObj);
      syncedSaves.set(callsign, { mtimeMs: stat.mtimeMs, rev });
    }
  }

  function readCompleteLines(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const endsWithNewline = raw.endsWith('\n');
    const lines = raw.split('\n');
    if (!endsWithNewline) {
      // Ignore trailing partial line if writer is mid-append.
      lines.pop();
    } else if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    return lines;
  }

  async function scanJournals() {
    const journalDir = path.join(dataDir, 'journal');
    if (!fs.existsSync(journalDir)) return;
    const files = fs
      .readdirSync(journalDir)
      .filter((f) => f.endsWith('.jsonl'))
      .sort();

    for (const file of files) {
      const fullPath = path.join(journalDir, file);
      let lines;
      try {
        lines = readCompleteLines(fullPath);
      } catch {
        continue;
      }
      let cursor = syncedJournalLines.get(file) ?? 0;
      for (let i = cursor; i < lines.length; i++) {
        const rawLine = lines[i].trim();
        if (!rawLine) {
          cursor = i + 1;
          continue;
        }
        let parsed;
        try {
          parsed = JSON.parse(rawLine);
        } catch {
          // Skip torn/corrupt lines
          cursor = i + 1;
          continue;
        }
        if (parsed && typeof parsed === 'object' && parsed.op && parsed.name) {
          await syncJournalRow(parsed, `${file}:${i}`);
        }
        cursor = i + 1;
      }
      syncedJournalLines.set(file, cursor);
    }
  }

  async function scanRaids() {
    const raidsDir = path.join(dataDir, 'raids');
    if (!fs.existsSync(raidsDir)) return;
    const files = fs
      .readdirSync(raidsDir)
      .filter((f) => f.endsWith('.jsonl'))
      .sort();

    for (const file of files) {
      const raidId = Number(file.slice(0, -6));
      if (!Number.isInteger(raidId) || raidId <= 0) continue;
      const fullPath = path.join(raidsDir, file);
      let lines;
      try {
        lines = readCompleteLines(fullPath);
      } catch {
        continue;
      }
      const state = syncedRaidLogs.get(file) || { header: null, nextLine: 0 };
      for (let i = state.nextLine; i < lines.length; i++) {
        const rawLine = lines[i].trim();
        if (!rawLine) {
          state.nextLine = i + 1;
          continue;
        }
        let parsed;
        try {
          parsed = JSON.parse(rawLine);
        } catch {
          state.nextLine = i + 1;
          continue;
        }
        if (parsed && typeof parsed === 'object') {
          if (parsed.raid_log !== undefined || (parsed.raid_id !== undefined && !parsed.ev)) {
            state.header = parsed;
            await syncRaidResult(raidId, state.header, {});
          } else if (parsed.ev === 'result' || parsed.ev === 'end') {
            await syncRaidResult(raidId, state.header || { raid_id: raidId }, parsed);
          }
        }
        state.nextLine = i + 1;
      }
      syncedRaidLogs.set(file, state);
    }
  }

  async function syncOnce() {
    if (!remoteEnabled || !dataDir) return;
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      try {
        await scanSaves();
      } catch (err) {
        console.error('[supabase-store] save sync error:', err?.message || err);
      }
      try {
        await scanJournals();
      } catch (err) {
        console.error('[supabase-store] journal sync error:', err?.message || err);
      }
      try {
        await scanRaids();
      } catch (err) {
        console.error('[supabase-store] raid sync error:', err?.message || err);
      }
    })().finally(() => {
      syncInFlight = null;
    });
    return syncInFlight;
  }

  function startSyncLoop() {
    if (syncTimer || !remoteEnabled || !dataDir) return;
    syncTimer = setInterval(() => {
      void syncOnce();
    }, syncIntervalMs);
    if (typeof syncTimer.unref === 'function') {
      syncTimer.unref();
    }
    void syncOnce();
  }

  function stopSyncLoop() {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
  }

  return {
    claimCallsign,
    syncSaveFile,
    syncJournalRow,
    syncRaidResult,
    syncOnce,
    startSyncLoop,
    stopSyncLoop,
    getUserIdForCallsign: (callsign) => callsignToUser.get(normalizeCallsign(callsign)) || null,
    getCallsignForUserId: (userId) => userToCallsign.get(userId) || null,
    isRemoteEnabled: () => remoteEnabled,
  };
}
