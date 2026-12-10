import type { FrameInput, NetRaidStatus, NetTeamPing, PlayerClassId, SimBridge } from './types';

// Wire framing tags matching netcode/include/net/ws_transport.h
const WS_TAG_RELIABLE = 0x00;
const WS_TAG_UNRELIABLE = 0x01;
const WS_TAG_PING = 0x02;
const WS_TAG_PONG = 0x03;

export interface LobbySquadMember {
  name: string;
  ready: boolean;
  leader: boolean;
  classId?: string;
}

export interface OnlineFriendEntry {
  name: string;
  online: boolean;
  inRaid: boolean;
}

export interface OnlineLobbyState {
  status: 'disconnected' | 'connecting' | 'connected' | 'in_raid' | 'reconnecting_raid';
  serverUrl: string;
  you: string;
  squad: LobbySquadMember[];
  squadPreset?: string;
  fill: boolean;
  invites: string[];
  online: string[];
  friends: OnlineFriendEntry[];
  friendRequestsIn: string[];
  friendRequestsOut: string[];
  queueSquads: number;
  queueSecondsLeft: number;
  lastError: string;
  lastResultSummary: string;
  saveRev: number;
  saveJson: Record<string, unknown> | null;
  skillsJson: Record<string, unknown> | null;
  marketJson: Record<string, unknown> | null;
  raidPort: number;
  raidTicket: string;
  raidFloor: string;
  rejoining: boolean;
}

export interface OnlineClientCallbacks {
  onLobbyChange: (state: OnlineLobbyState) => void;
  onRaidReady: (info: {
    localActor: number;
    floor: string;
    players: NetRaidStatus['players'];
  }) => void | Promise<void>;
  onRaidDropped: (reason: string) => void;
  onRaidResult: (result: Record<string, unknown>) => void;
}

const MAX_QUEUED_RAID_ACTIONS = 32;
const MAX_RTT_SAMPLE_MS = 2000;
const memoryAuthTokens = new Map<string, string>();

export function getOrCreateAuthToken(callsign: string, explicitToken?: string): string {
  if (explicitToken !== undefined) {
    return explicitToken;
  }
  const cleanName = callsign.trim().toLowerCase();
  const storageKey = `riftide_auth_token_${cleanName}`;
  if (typeof localStorage !== 'undefined') {
    try {
      const existing = localStorage.getItem(storageKey);
      if (existing && existing.length > 0) {
        return existing;
      }
    } catch {
      // Ignore storage access restrictions and fall back to in-memory map
    }
  }
  const memExisting = memoryAuthTokens.get(cleanName);
  if (memExisting) {
    return memExisting;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  memoryAuthTokens.set(cleanName, hex);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(storageKey, hex);
    } catch {
      // Ignore quota / private browsing errors
    }
  }
  return hex;
}

export function classIdToServerClass(cid: PlayerClassId): 'sword' | 'archer' | 'wizard' {
  if (cid === 'z_archer') return 'archer';
  if (cid === 'wizard') return 'wizard';
  return 'sword';
}

export function serverClassToClassId(cls: string): PlayerClassId {
  if (cls === 'archer') return 'z_archer';
  if (cls === 'wizard') return 'wizard';
  return 'player';
}

/**
 * Resolves the WebSocket URL for a spawned raid port given the lobby URL:
 *   - Gateway URL `wss://host/ws/lobby` -> `wss://host/ws/raid/<port>`
 *   - Direct URL  `ws://127.0.0.1:27015` -> `ws://127.0.0.1:<port>`
 */
export function resolveRaidWsUrl(lobbyUrl: string, raidPort: number): string {
  const u = new URL(lobbyUrl);
  if (u.pathname.endsWith('/ws/lobby') || u.pathname.endsWith('/ws/lobby/')) {
    u.pathname = u.pathname.replace(/\/ws\/lobby\/?$/, `/ws/raid/${raidPort}`);
    return u.toString();
  }
  u.port = String(raidPort);
  u.pathname = '/';
  return u.toString();
}

function encodeWsFrame(tag: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.byteLength);
  out[0] = tag;
  out.set(payload, 1);
  return out;
}

export function formatRefusalMessage(about: string, reason: string): string {
  if (about === 'hello') {
    if (reason === 'code') {
      return 'Invalid join code. Check the code and try again.';
    }
    if (reason === 'auth') {
      return 'Authentication failed: callsign is claimed by another session. Choose a different callsign.';
    }
    if (reason === 'name') {
      return 'Invalid callsign. Use 3–16 characters (letters, numbers, or underscore).';
    }
    if (reason === 'version') {
      return 'Client version mismatch with server. Refresh the page and try again.';
    }
    if (reason.startsWith('data:')) {
      return `Game data mismatch (${reason.slice(5).trim()}). Refresh the page and try again.`;
    }
  }
  if (about === 'invite') {
    if (reason === 'leader') return 'Only the squad leader can send invites.';
    if (reason === 'offline') return 'That player is no longer online.';
    if (reason === 'in_raid') return 'That player is currently in a raid.';
    if (reason === 'member') return 'That player is already in your squad.';
    if (reason === 'full') return 'Your squad is already full.';
    if (reason === 'self') return 'You cannot invite yourself.';
  }
  if (about === 'accept') {
    if (reason === 'invite') return 'That squad invite is no longer valid.';
    if (reason === 'offline') return 'The squad leader went offline.';
    if (reason === 'in_raid') return 'That squad is already in a raid.';
    if (reason === 'full') return 'That squad is already full.';
  }
  if (reason === 'replaced') {
    return 'Disconnected: another session signed in with this callsign.';
  }
  return `${about ? `${about}: ` : ''}${reason}`;
}

/**
 * Browser & Node WebSocket multiplayer client powered by WASM net::ClientSession,
 * net::EventLedger, and C++20 lobby/account/save codecs (Epic 4C, #10).
 */
export class OnlineClient {
  private readonly sim: SimBridge;
  private readonly callbacks: OnlineClientCallbacks;

  private lobbyWs: WebSocket | null = null;
  private raidWs: WebSocket | null = null;
  private raidPeerId = 0;
  private raidStartTimeMs = 0;
  private raidLoadedSent = false;
  private raidReadyNotified = false;
  private raidSessionSeq = 0;
  private raidRttMs = 20;
  private hasRaidRttSample = false;
  private lastJoinCode = '';
  private lastAuthToken: string | undefined;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lobbyKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private queueTickTimer: ReturnType<typeof setInterval> | null = null;
  private raidReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lobbyReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private raidReconnectAttempts = 0;
  private pendingLobbyRejoin = false;
  private pendingRaidActions: Array<{
    op: number;
    place: number;
    index: number;
    slot: number;
    seam: number;
    count: number;
  }> = [];

  private accountRid = 1;

  private state: OnlineLobbyState = {
    status: 'disconnected',
    serverUrl: '',
    you: '',
    squad: [],
    squadPreset: '',
    fill: true,
    invites: [],
    online: [],
    friends: [],
    friendRequestsIn: [],
    friendRequestsOut: [],
    queueSquads: 0,
    queueSecondsLeft: 0,
    lastError: '',
    lastResultSummary: '',
    saveRev: 0,
    saveJson: null,
    skillsJson: null,
    marketJson: null,
    raidPort: 0,
    raidTicket: '',
    raidFloor: '',
    rejoining: false,
  };

  constructor(sim: SimBridge, callbacks: OnlineClientCallbacks) {
    this.sim = sim;
    this.callbacks = callbacks;
  }

  getState(): OnlineLobbyState {
    return { ...this.state };
  }

  isInRaid(): boolean {
    return this.state.status === 'in_raid' && this.raidPeerId > 0;
  }

  /** Bumped by every joinRaid: work that awaited across a join compares it to tell a stale raid (desync review L3). */
  getRaidSessionSeq(): number {
    return this.raidSessionSeq;
  }

  isReconnectingRaid(): boolean {
    return this.state.status === 'reconnecting_raid';
  }

  private emit(): void {
    this.callbacks.onLobbyChange(this.getState());
  }

  connectLobby(serverUrl: string, callsign: string, joinCode = '', authToken?: string): void {
    this.disconnectAll();
    const cleanUrl = serverUrl.trim();
    const cleanName = callsign.trim().toLowerCase();
    this.lastJoinCode = joinCode;
    this.lastAuthToken = authToken;
    this.state = {
      ...this.state,
      status: 'connecting',
      serverUrl: cleanUrl,
      you: cleanName,
      squadPreset: '',
      lastError: '',
      rejoining: false,
    };
    this.emit();
    this.openLobbySocket(false);
  }

  private openLobbySocket(isSilentReconnect: boolean): void {
    this.clearLobbyTimers();
    if (!this.state.serverUrl || !this.state.you) return;

    let helloBytes: Uint8Array;
    try {
      const token = getOrCreateAuthToken(this.state.you, this.lastAuthToken);
      const wireJoinCode = token ? `${this.lastJoinCode.trim()}:${token}` : this.lastJoinCode.trim();
      helloBytes = this.sim.netEncodeHello!(this.state.you, wireJoinCode);
    } catch (err) {
      if (!isSilentReconnect) {
        this.state.status = 'disconnected';
        this.state.lastError = String(err);
        this.emit();
      }
      return;
    }

    const ws = new WebSocket(this.state.serverUrl);
    ws.binaryType = 'arraybuffer';
    this.lobbyWs = ws;

    ws.onopen = () => {
      if (this.lobbyWs !== ws) return;
      ws.send(encodeWsFrame(WS_TAG_RELIABLE, helloBytes));
      this.lobbyKeepaliveTimer = setInterval(() => {
        if (this.lobbyWs === ws && ws.readyState === WebSocket.OPEN) {
          const payload = new Uint8Array(8);
          new DataView(payload.buffer).setBigUint64(0, BigInt(Math.round(performance.now() * 1000)), true);
          ws.send(encodeWsFrame(WS_TAG_PING, payload));
        }
      }, 15000);
    };

    ws.onmessage = (ev) => {
      if (this.lobbyWs !== ws) return;
      const buf = new Uint8Array(ev.data as ArrayBuffer);
      if (buf.byteLength < 1) return;
      const tag = buf[0];
      const payload = buf.subarray(1);
      if (tag === WS_TAG_PING && payload.byteLength === 8) {
        ws.send(encodeWsFrame(WS_TAG_PONG, payload));
        return;
      }
      if (tag === WS_TAG_PONG) return;
      if (tag !== WS_TAG_RELIABLE) return;

      const msg = this.sim.netDecodeLobbyMessage!(payload);
      this.handleLobbyMessage(msg);
    };

    ws.onerror = () => {
      if (this.lobbyWs !== ws) return;
      if (!isSilentReconnect && this.state.status !== 'in_raid' && this.state.status !== 'reconnecting_raid') {
        this.state.lastError = 'WebSocket connection error';
        this.emit();
      }
    };

    ws.onclose = () => {
      if (this.lobbyWs !== ws) return;
      this.clearLobbyKeepaliveTimer();
      this.lobbyWs = null;
      if (this.state.status === 'in_raid' || this.state.status === 'reconnecting_raid') {
        if (this.state.status === 'reconnecting_raid') {
          this.pendingLobbyRejoin = true;
        }
        if (!this.lobbyReconnectTimer) {
          this.lobbyReconnectTimer = setTimeout(() => {
            this.lobbyReconnectTimer = null;
            if (this.state.status === 'in_raid' || this.state.status === 'reconnecting_raid') {
              this.openLobbySocket(true);
            }
          }, 1000);
        }
        return;
      }
      this.clearQueueTimer();
      this.state.status = 'disconnected';
      if (!this.state.lastError) {
        this.state.lastError = 'Disconnected from lobby server';
      }
      this.emit();
    };
  }

  private handleLobbyMessage(msg: Record<string, unknown>): void {
    const type = String(msg.type ?? '');
    switch (type) {
      case 'welcome': {
        if (this.state.status !== 'in_raid' && this.state.status !== 'reconnecting_raid') {
          this.state.status = 'connected';
        }
        this.state.you = String(msg.name ?? this.state.you);
        this.state.lastError = '';
        try {
          const parsed = JSON.parse(String(msg.text ?? '{}')) as Record<string, unknown>;
          this.state.saveJson = parsed;
          this.state.saveRev = Number(parsed.rev ?? 0);
        } catch {
          this.state.saveJson = null;
        }
        this.emit();
        break;
      }
      case 'refused': {
        const about = String(msg.about ?? '');
        const reason = String(msg.text ?? 'refused');
        this.state.lastError = formatRefusalMessage(about, reason);
        this.emit();
        break;
      }
      case 'lobby': {
        this.state.you = String(msg.you ?? this.state.you);
        this.state.squad = Array.isArray(msg.squad)
          ? (msg.squad as Array<Record<string, unknown>>).map((m) => ({
              name: String(m.name ?? ''),
              ready: Boolean(m.ready),
              leader: Boolean(m.leader),
              classId: String(m.classId ?? m.class_id ?? 'sword'),
            }))
          : [];
        this.state.squadPreset = String(msg.preset ?? '');
        this.state.fill = Boolean(msg.fill);
        this.state.invites = (msg.invites as string[]) ?? [];
        this.state.online = (msg.online as string[]) ?? [];
        this.state.queueSquads = Number(msg.queueSquads ?? 0);
        this.state.queueSecondsLeft = Number(msg.queueSecondsLeft ?? 0);
        this.syncQueueTimer();
        if (this.pendingLobbyRejoin) {
          // The lobby's hello already re-sent raid_start; asking again would rotate the ticket a second time and
          // refuse the join that is in flight (desync review H7).
          this.pendingLobbyRejoin = false;
        }
        this.emit();
        break;
      }
      case 'invited': {
        const from = String(msg.name ?? '');
        if (from && !this.state.invites.includes(from)) {
          this.state.invites = [...this.state.invites, from];
          this.emit();
        }
        break;
      }
      case 'save': {
        this.state.saveRev = Number(msg.rev ?? this.state.saveRev);
        try {
          this.state.saveJson = JSON.parse(String(msg.text ?? '{}')) as Record<string, unknown>;
        } catch {
          // ignore malformed save preview
        }
        this.emit();
        break;
      }
      case 'raid_result': {
        if (this.state.status === 'reconnecting_raid') {
          this.clearRaidReconnectTimer();
          this.raidReconnectAttempts = 0;
          this.state.rejoining = false;
          this.state.status = 'connected';
        }
        try {
          const res = JSON.parse(String(msg.text ?? '{}')) as Record<string, unknown>;
          const outcome = String(res.outcome ?? 'ended');
          this.state.lastResultSummary = `Last raid: ${outcome.toUpperCase()}`;
          this.callbacks.onRaidResult(res);
        } catch {
          this.state.lastResultSummary = 'Raid settled';
        }
        this.emit();
        break;
      }
      case 'raid_start': {
        const port = Number(msg.port ?? 0);
        const ticket = String(msg.ticket ?? '');
        if (port > 0 && ticket) {
          // A lobby reconnect mid-raid re-sends raid_start (Lobby::on_hello -> rejoin). The raid socket we already
          // hold for that port is fine: keep it and only take the rotated ticket (desync review C8).
          const live =
            this.state.status === 'in_raid' &&
            this.state.raidPort === port &&
            this.raidWs !== null &&
            (this.raidWs.readyState === WebSocket.OPEN || this.raidWs.readyState === WebSocket.CONNECTING);
          if (live) {
            this.state.raidTicket = ticket;
            break;
          }
          this.joinRaid(port, ticket);
        }
        break;
      }
      case 'friends': {
        this.state.friends = (msg.list as OnlineFriendEntry[]) ?? [];
        this.state.friendRequestsIn = (msg.requestsIn as string[]) ?? [];
        this.state.friendRequestsOut = (msg.requestsOut as string[]) ?? [];
        this.emit();
        break;
      }
      case 'skills': {
        try {
          this.state.skillsJson = JSON.parse(String(msg.text ?? '{}')) as Record<string, unknown>;
        } catch {
          // ignore malformed skills preview
        }
        this.emit();
        break;
      }
      case 'market': {
        try {
          this.state.marketJson = JSON.parse(String(msg.text ?? '{}')) as Record<string, unknown>;
        } catch {
          // ignore malformed market preview
        }
        this.emit();
        break;
      }
    }
  }

  sendLobbyRequest(req: Record<string, unknown>): boolean {
    if (!this.lobbyWs || this.lobbyWs.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      const bytes = this.sim.netEncodeLobbyRequest!(req);
      this.lobbyWs.send(encodeWsFrame(WS_TAG_RELIABLE, bytes));
      return true;
    } catch (err) {
      this.state.lastError = String(err);
      this.emit();
      return false;
    }
  }

  setClass(cid: PlayerClassId): boolean {
    return this.sendLobbyRequest({ type: 'profile', name: 'class', text: classIdToServerClass(cid) });
  }

  setLobbyPreset(preset: string): boolean {
    return this.sendLobbyRequest({ type: 'profile', name: 'preset', text: preset });
  }

  invite(playerName: string): boolean {
    return this.sendLobbyRequest({ type: 'invite', name: playerName.trim().toLowerCase() });
  }

  acceptInvite(fromName: string): boolean {
    return this.sendLobbyRequest({ type: 'accept', name: fromName });
  }

  declineInvite(fromName: string): boolean {
    return this.sendLobbyRequest({ type: 'decline', name: fromName });
  }

  leaveSquad(): boolean {
    return this.sendLobbyRequest({ type: 'leave' });
  }

  setReady(on: boolean, fill: boolean, preset: string): boolean {
    return this.sendLobbyRequest({ type: 'ready', on, fill, preset });
  }

  sendAccountOp(op: string, args: Record<string, unknown>): boolean {
    const rid = this.accountRid++;
    return this.sendLobbyRequest({
      type: 'account',
      rid,
      rev: this.state.saveRev,
      op,
      args,
    });
  }

  sendSkill(nodeId: string, learn: boolean): boolean {
    return this.sendLobbyRequest({ type: 'skill', name: nodeId, text: learn ? 'learn' : 'unlearn' });
  }

  sendSkillBar(slots: string[]): boolean {
    return this.sendLobbyRequest({ type: 'skill_bar', text: slots.join(',') });
  }

  sendFriendRequest(name: string): boolean {
    return this.sendLobbyRequest({ type: 'friend_request', name: name.trim().toLowerCase() });
  }

  sendFriendAccept(name: string): boolean {
    return this.sendLobbyRequest({ type: 'friend_accept', name: name.trim().toLowerCase() });
  }

  sendFriendDecline(name: string): boolean {
    return this.sendLobbyRequest({ type: 'friend_decline', name: name.trim().toLowerCase() });
  }

  sendFriendRemove(name: string): boolean {
    return this.sendLobbyRequest({ type: 'friend_remove', name: name.trim().toLowerCase() });
  }

  sendMarketQuery(queryJson = '{}'): boolean {
    return this.sendLobbyRequest({ type: 'market_query', text: queryJson });
  }

  queueRaidAction(
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count = 0
  ): void {
    if (this.pendingRaidActions.length >= MAX_QUEUED_RAID_ACTIONS) {
      return;
    }
    this.pendingRaidActions.push({ op, place, index, slot, seam, count });
  }

  notifyFloorLoaded(): void {
    if (!this.isInRaid() || this.raidLoadedSent) return;
    this.raidLoadedSent = true;
    this.sim.netRaidLoaded!();
    this.flushOutbound();
  }

  joinRaid(port: number, ticket: string): void {
    this.clearRaidReconnectTimer();
    this.pendingLobbyRejoin = false;
    this.closeRaidSocket();
    const raidUrl = resolveRaidWsUrl(this.state.serverUrl, port);
    const u = new URL(raidUrl);

    this.raidSessionSeq++;
    this.raidStartTimeMs = performance.now();
    this.raidLoadedSent = false;
    this.raidReadyNotified = false;
    this.pendingRaidActions.length = 0;
    this.hasRaidRttSample = false; // a new host: its first pong sets the RTT outright (desync review H7)

    this.sim.netSetTimeUs!(0);
    this.raidPeerId = this.sim.netRaidJoin!(u.hostname || '127.0.0.1', port, ticket);

    this.state.status = 'in_raid';
    this.state.raidPort = port;
    this.state.raidTicket = ticket;
    this.state.lastError = '';
    this.state.rejoining = false;
    this.clearQueueTimer();
    this.emit();

    const ws = new WebSocket(raidUrl);
    ws.binaryType = 'arraybuffer';
    this.raidWs = ws;

    const sendPing = () => {
      if (this.raidWs === ws && ws.readyState === WebSocket.OPEN) {
        const payload = new Uint8Array(8);
        const dv = new DataView(payload.buffer);
        dv.setBigUint64(0, BigInt(Math.round(performance.now() * 1000)), true);
        ws.send(encodeWsFrame(WS_TAG_PING, payload));
      }
    };

    ws.onopen = () => {
      if (this.raidWs !== ws) return;
      this.raidReconnectAttempts = 0;
      this.sim.netSetTimeUs!(Math.max(0, (performance.now() - this.raidStartTimeMs) * 1000));
      this.sim.netOnConnected!(this.raidPeerId);
      this.flushOutbound();
      sendPing();
      // Periodic client ping for accurate RTT estimation and background-tab keepalive
      this.pingTimer = setInterval(sendPing, 500);
    };

    ws.onmessage = (ev) => {
      if (this.raidWs !== ws) return;
      const buf = new Uint8Array(ev.data as ArrayBuffer);
      if (buf.byteLength < 1) return;
      const tag = buf[0];
      const payload = buf.subarray(1);
      if (tag === WS_TAG_PING && payload.byteLength === 8) {
        ws.send(encodeWsFrame(WS_TAG_PONG, payload));
        return;
      }
      if (tag === WS_TAG_PONG && payload.byteLength === 8) {
        const dv = new DataView(payload.buffer, payload.byteOffset, 8);
        const sentUs = Number(dv.getBigUint64(0, true));
        const nowUs = Math.round(performance.now() * 1000);
        if (sentUs <= nowUs) {
          const sample = Math.max(0, Math.round((nowUs - sentUs) / 1000));
          // A tab that slept answers its ping seconds late: that is no RTT, so skip it.
          if (sample <= MAX_RTT_SAMPLE_MS) {
            this.raidRttMs = this.hasRaidRttSample ? Math.round(this.raidRttMs * 0.75 + sample * 0.25) : sample;
            this.hasRaidRttSample = true;
            this.sim.netSetRttMs!(this.raidPeerId, this.raidRttMs);
          }
        }
        return;
      }
      if (tag === WS_TAG_RELIABLE || tag === WS_TAG_UNRELIABLE) {
        this.sim.netSetTimeUs!(Math.max(0, (performance.now() - this.raidStartTimeMs) * 1000));
        this.sim.netOnPacket!(
          this.raidPeerId,
          tag === WS_TAG_RELIABLE ? 0 : 1,
          payload
        );
      }
    };

    ws.onclose = () => {
      if (this.raidWs !== ws) return;
      this.clearPingTimer();
      this.raidWs = null;
      if (this.raidPeerId > 0) {
        this.sim.netSetTimeUs!(Math.max(0, (performance.now() - this.raidStartTimeMs) * 1000));
        this.sim.netOnDisconnected!(this.raidPeerId);
      }
      if (this.state.status === 'in_raid') {
        this.beginRaidReconnect();
      }
    };
  }

  /**
   * Called once per 60 Hz simulation tick while an online raid is active.
   */
  stepRaidTick(input: FrameInput): NetRaidStatus | null {
    if (!this.isInRaid()) return null;
    this.sim.netSetTimeUs!(Math.max(0, (performance.now() - this.raidStartTimeMs) * 1000));
    const action = this.pendingRaidActions[0] ?? null;
    const stepped = this.sim.netRaidAdvance!(input, action);
    const status = this.sim.netRaidStatus!();
    // Only a stepped tick consumed the action; on a zero-step frame the session merely carries it, and the next
    // action would overwrite that carry (desync review H5). Offering it again is harmless.
    if (action !== null && stepped > 0) {
      this.pendingRaidActions.shift();
    }

    if (status.ready && !this.raidReadyNotified) {
      this.raidReadyNotified = true;
      this.state.raidFloor = status.floor;
      const sessionSeq = this.raidSessionSeq;
      const maybePromise = this.callbacks.onRaidReady({
        localActor: status.localActor,
        floor: status.floor,
        players: status.players,
      });
      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        void (maybePromise as Promise<void>).then(
          () => {
            if (sessionSeq === this.raidSessionSeq) {
              this.notifyFloorLoaded();
            }
          },
          (err) => {
            console.error('onRaidReady rejected:', err);
            if (sessionSeq === this.raidSessionSeq) {
              this.notifyFloorLoaded();
            }
          }
        );
      } else {
        this.notifyFloorLoaded();
      }
    }
    this.flushOutbound();
    return status;
  }

  /** Playtest item 9: marks a map spot (metres) for the squad. False outside a raid or when the session refuses. */
  sendTeamPing(x: number, z: number): boolean {
    if (!this.isInRaid() || !this.sim.netRaidTeamPing) return false;
    const sent = this.sim.netRaidTeamPing(x, z);
    if (sent) this.flushOutbound();
    return sent;
  }

  /** The teammates' pings since the last call (relayed by the raid host). */
  takeTeamPings(): NetTeamPing[] {
    if (!this.isInRaid() || !this.sim.netRaidTakeTeamPings) return [];
    return this.sim.netRaidTakeTeamPings();
  }

  disconnectRaidQuietly(): void {
    this.clearRaidReconnectTimer();
    this.raidReconnectAttempts = 0;
    this.pendingLobbyRejoin = false;
    this.state.rejoining = false;
    this.closeRaidSocket();
    this.sim.netRaidClose?.();
    this.state.status = this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN ? 'connected' : 'disconnected';
    this.emit();
  }

  quitRaid(): void {
    this.clearRaidReconnectTimer();
    this.raidReconnectAttempts = 0;
    this.pendingLobbyRejoin = false;
    this.state.rejoining = false;
    if (this.isInRaid()) {
      this.sim.netRaidQuit!();
      this.flushOutbound();
    }
    this.closeRaidSocket();
    this.sim.netRaidClose!();
    this.state.status = this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN ? 'connected' : 'disconnected';
    this.emit();
  }

  disconnectAll(): void {
    this.clearRaidReconnectTimer();
    this.clearLobbyTimers();
    this.clearQueueTimer();
    this.raidReconnectAttempts = 0;
    this.pendingLobbyRejoin = false;
    this.state.rejoining = false;
    this.closeRaidSocket();
    this.sim.netRaidClose?.();
    if (this.lobbyWs) {
      const ws = this.lobbyWs;
      this.lobbyWs = null;
      ws.close();
    }
    this.state.status = 'disconnected';
    this.emit();
  }

  private flushOutbound(): void {
    if (!this.raidWs || this.raidWs.readyState !== WebSocket.OPEN) return;
    while (true) {
      const frame = this.sim.netPopOutbound!();
      if (!frame) break;
      if (frame.disconnect) {
        this.raidWs.close();
        break;
      }
      const tag = frame.channel === 0 ? WS_TAG_RELIABLE : WS_TAG_UNRELIABLE;
      this.raidWs.send(encodeWsFrame(tag, frame.bytes));
    }
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearLobbyKeepaliveTimer(): void {
    if (this.lobbyKeepaliveTimer !== null) {
      clearInterval(this.lobbyKeepaliveTimer);
      this.lobbyKeepaliveTimer = null;
    }
  }

  private clearLobbyTimers(): void {
    this.clearLobbyKeepaliveTimer();
    if (this.lobbyReconnectTimer !== null) {
      clearTimeout(this.lobbyReconnectTimer);
      this.lobbyReconnectTimer = null;
    }
  }

  private clearQueueTimer(): void {
    if (this.queueTickTimer !== null) {
      clearInterval(this.queueTickTimer);
      this.queueTickTimer = null;
    }
  }

  private clearRaidReconnectTimer(): void {
    if (this.raidReconnectTimer !== null) {
      clearTimeout(this.raidReconnectTimer);
      this.raidReconnectTimer = null;
    }
  }

  private syncQueueTimer(): void {
    if (this.state.status === 'connected' && this.state.queueSecondsLeft > 0) {
      if (this.queueTickTimer === null) {
        this.queueTickTimer = setInterval(() => {
          if (this.state.status !== 'connected' || this.state.queueSecondsLeft <= 0) {
            this.clearQueueTimer();
            return;
          }
          this.state.queueSecondsLeft = Math.max(0, this.state.queueSecondsLeft - 1);
          if (this.state.queueSecondsLeft === 0) {
            this.clearQueueTimer();
          }
          this.emit();
        }, 1000);
      }
    } else {
      this.clearQueueTimer();
    }
  }

  private beginRaidReconnect(): void {
    this.clearRaidReconnectTimer();
    this.sim.netRaidClose?.();
    this.raidPeerId = 0;
    this.state.status = 'reconnecting_raid';
    this.state.rejoining = true;
    this.state.lastError = '';
    this.emit();

    const DELAYS_MS = [500, 1000, 2000, 3500, 5000];
    const scheduleNext = () => {
      if (this.state.status !== 'reconnecting_raid') return;
      if (this.raidReconnectAttempts >= DELAYS_MS.length) {
        this.disconnectRaidQuietly();
        this.callbacks.onRaidDropped('Connection to raid host lost (reconnect failed)');
        return;
      }
      const delayMs = DELAYS_MS[this.raidReconnectAttempts];
      this.raidReconnectTimer = setTimeout(() => {
        this.raidReconnectTimer = null;
        if (this.state.status !== 'reconnecting_raid') return;
        this.raidReconnectAttempts++;
        if (this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN) {
          this.sendLobbyRequest({ type: 'profile', name: 'rejoin', text: '' });
        } else {
          this.pendingLobbyRejoin = true;
          if (!this.lobbyReconnectTimer) {
            this.openLobbySocket(true);
          }
        }
        if (this.state.status === 'reconnecting_raid') {
          scheduleNext();
        }
      }, delayMs);
    };
    scheduleNext();
  }

  private closeRaidSocket(): void {
    this.raidSessionSeq++;
    this.clearPingTimer();
    this.raidPeerId = 0;
    if (this.raidWs) {
      const ws = this.raidWs;
      this.raidWs = null;
      ws.close();
    }
  }
}
