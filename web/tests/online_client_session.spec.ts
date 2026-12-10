// Desync review C8 / H5 / H7: OnlineClient's raid-socket bookkeeping, driven with a stub sim bridge and a fake
// WebSocket (no server, no WASM).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineClient } from '../src/sim/onlineClient';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  binaryType = 'blob';
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: ArrayBuffer }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  send(data: Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  /** Deliver a pong for a ping sent `rttMs` ago. */
  pong(rttMs: number): void {
    const payload = new Uint8Array(9);
    payload[0] = 0x03; // WS_TAG_PONG
    new DataView(payload.buffer).setBigUint64(1, BigInt(Math.round((performance.now() - rttMs) * 1000)), true);
    this.onmessage?.({ data: payload.buffer });
  }
}

interface StubSim {
  joins: number;
  rtts: number[];
  advanceReturns: number;
  advancedActions: unknown[];
}

function makeClient(stub: StubSim): OnlineClient {
  const sim = {
    netSetTimeUs: () => {},
    netRaidJoin: () => {
      stub.joins++;
      return stub.joins;
    },
    netOnConnected: () => {},
    netOnDisconnected: () => {},
    netOnPacket: () => {},
    netRaidClose: () => {},
    netSetRttMs: (_peer: number, ms: number) => stub.rtts.push(ms),
    netRaidAdvance: (_input: unknown, action: unknown) => {
      stub.advancedActions.push(action);
      return stub.advanceReturns;
    },
    netRaidStatus: () => ({ ready: false, presentTick: 120, corrections: [], players: [] }),
    netPopOutbound: () => null,
  };
  return new OnlineClient(sim as never, {
    onLobbyChange: () => {},
    onRaidReady: () => {},
    onRaidDropped: () => {},
    onRaidResult: () => {},
  });
}

describe('OnlineClient raid session (desync review)', () => {
  const g = globalThis as unknown as { WebSocket?: unknown };
  let prevWs: unknown;
  let stub: StubSim;
  let client: OnlineClient;

  beforeEach(() => {
    vi.spyOn(performance, 'now').mockReturnValue(60_000);
    prevWs = g.WebSocket;
    g.WebSocket = FakeWebSocket;
    FakeWebSocket.instances = [];
    stub = { joins: 0, rtts: [], advanceReturns: 1, advancedActions: [] };
    client = makeClient(stub);
    (client as unknown as { state: { serverUrl: string } }).state.serverUrl = 'ws://127.0.0.1:8080/ws/lobby';
  });

  afterEach(() => {
    client.disconnectRaidQuietly();
    g.WebSocket = prevWs;
    vi.restoreAllMocks();
  });

  it('C8: a raid_start for the raid already open only refreshes the ticket', () => {
    client.joinRaid(27100, 'ticket-1');
    const first = FakeWebSocket.instances[0];
    first.open();
    (client as unknown as { handleLobbyMessage(m: Record<string, unknown>): void }).handleLobbyMessage({
      type: 'raid_start',
      port: 27100,
      ticket: 'ticket-2',
    });
    expect(FakeWebSocket.instances.length).toBe(1);
    expect(first.readyState).toBe(FakeWebSocket.OPEN);
    expect(stub.joins).toBe(1);
    expect(client.getState().raidTicket).toBe('ticket-2');
  });

  it('H7: the first pong of a raid sets the RTT outright, and a new raid starts over', () => {
    client.joinRaid(27100, 'ticket-1');
    FakeWebSocket.instances[0].open();
    FakeWebSocket.instances[0].pong(180);
    expect(stub.rtts.at(-1)).toBeGreaterThanOrEqual(175);

    client.disconnectRaidQuietly();
    client.joinRaid(27101, 'ticket-9');
    FakeWebSocket.instances[1].open();
    FakeWebSocket.instances[1].pong(40);
    expect(stub.rtts.at(-1)).toBeLessThanOrEqual(45);
  });

  it('H5: a queued action stays queued while the session steps zero ticks', () => {
    client.joinRaid(27100, 'ticket-1');
    FakeWebSocket.instances[0].open();
    client.queueRaidAction(1, 2, 3, 4, -1);
    client.queueRaidAction(5, 6, 7, 8, -1);
    stub.advanceReturns = 0;
    client.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    client.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    stub.advanceReturns = 1;
    client.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    client.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const ops = stub.advancedActions.map((a) => (a as { op: number } | null)?.op ?? null);
    // The first action is offered until a tick steps; only then does the second follow.
    expect(ops).toEqual([1, 1, 1, 5]);
  });
});
