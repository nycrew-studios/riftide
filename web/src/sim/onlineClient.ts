import type { FrameInput, NetRaidStatus, PlayerClassId, SimBridge } from './types';

// Wire framing tags matching netcode/include/net/ws_transport.h
const WS_TAG_RELIABLE = 0x00;
const WS_TAG_UNRELIABLE = 0x01;
const WS_TAG_PING = 0x02;
const WS_TAG_PONG = 0x03;

export interface LobbySquadMember {
  name: string;
  ready: boolean;
  leader: boolean;
}

export interface OnlineFriendEntry {
  name: string;
  online: boolean;
  inRaid: boolean;
}

export interface OnlineLobbyState {
  status: 'disconnected' | 'connecting' | 'connected' | 'in_raid';
  serverUrl: string;
  you: string;
  squad: LobbySquadMember[];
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
  private pingTimer: ReturnType<typeof setInterval> | null = null;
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

  private emit(): void {
    this.callbacks.onLobbyChange(this.getState());
  }

  connectLobby(serverUrl: string, callsign: string, joinCode = '', authToken?: string): void {
    this.disconnectAll();
    const cleanUrl = serverUrl.trim();
    const cleanName = callsign.trim().toLowerCase();
    this.state = {
      ...this.state,
      status: 'connecting',
      serverUrl: cleanUrl,
      you: cleanName,
      lastError: '',
      rejoining: false,
    };
    this.emit();

    let helloBytes: Uint8Array;
    try {
      const token = getOrCreateAuthToken(cleanName, authToken);
      const wireJoinCode = token ? `${joinCode.trim()}:${token}` : joinCode.trim();
      helloBytes = this.sim.netEncodeHello!(cleanName, wireJoinCode);
    } catch (err) {
      this.state.status = 'disconnected';
      this.state.lastError = String(err);
      this.emit();
      return;
    }

    const ws = new WebSocket(cleanUrl);
    ws.binaryType = 'arraybuffer';
    this.lobbyWs = ws;

    ws.onopen = () => {
      if (this.lobbyWs !== ws) return;
      ws.send(encodeWsFrame(WS_TAG_RELIABLE, helloBytes));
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
      this.state.lastError = 'WebSocket connection error';
      this.emit();
    };

    ws.onclose = () => {
      if (this.lobbyWs !== ws) return;
      this.lobbyWs = null;
      if (this.state.status !== 'in_raid') {
        this.state.status = 'disconnected';
        if (!this.state.lastError) {
          this.state.lastError = 'Disconnected from lobby server';
        }
        this.emit();
      }
    };
  }

  private handleLobbyMessage(msg: Record<string, unknown>): void {
    const type = String(msg.type ?? '');
    switch (type) {
      case 'welcome': {
        this.state.status = 'connected';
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
        this.state.squad = (msg.squad as LobbySquadMember[]) ?? [];
        this.state.fill = Boolean(msg.fill);
        this.state.invites = (msg.invites as string[]) ?? [];
        this.state.online = (msg.online as string[]) ?? [];
        this.state.queueSquads = Number(msg.queueSquads ?? 0);
        this.state.queueSecondsLeft = Number(msg.queueSecondsLeft ?? 0);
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
    return this.sendLobbyRequest({ type: 'skill', name: nodeId, on: learn });
  }

  sendSkillBar(slots: string[]): boolean {
    return this.sendLobbyRequest({ type: 'skill_bar', text: JSON.stringify(slots) });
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
    this.closeRaidSocket();
    const raidUrl = resolveRaidWsUrl(this.state.serverUrl, port);
    const u = new URL(raidUrl);

    this.raidSessionSeq++;
    this.raidStartTimeMs = performance.now();
    this.raidLoadedSent = false;
    this.raidReadyNotified = false;
    this.pendingRaidActions.length = 0;

    this.sim.netSetTimeUs!(0);
    this.raidPeerId = this.sim.netRaidJoin!(u.hostname || '127.0.0.1', port, ticket);

    this.state.status = 'in_raid';
    this.state.raidPort = port;
    this.state.raidTicket = ticket;
    this.state.lastError = '';
    this.emit();

    const ws = new WebSocket(raidUrl);
    ws.binaryType = 'arraybuffer';
    this.raidWs = ws;

    ws.onopen = () => {
      if (this.raidWs !== ws) return;
      this.sim.netSetTimeUs!(Math.max(0, (performance.now() - this.raidStartTimeMs) * 1000));
      this.sim.netOnConnected!(this.raidPeerId);
      this.flushOutbound();
      // Periodic client ping for accurate RTT estimation
      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          const payload = new Uint8Array(8);
          const dv = new DataView(payload.buffer);
          dv.setBigUint64(0, BigInt(Math.round(performance.now() * 1000)), true);
          ws.send(encodeWsFrame(WS_TAG_PING, payload));
        }
      }, 500);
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
          this.raidRttMs = Math.round(this.raidRttMs * 0.75 + sample * 0.25);
          this.sim.netSetRttMs!(this.raidPeerId, this.raidRttMs);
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
        this.state.status = this.lobbyWs && this.lobbyWs.readyState === WebSocket.OPEN ? 'connected' : 'disconnected';
        this.callbacks.onRaidDropped('Connection to raid host closed');
        this.emit();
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
    if (action !== null && (stepped > 0 || status.presentTick > 0)) {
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

  quitRaid(): void {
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
