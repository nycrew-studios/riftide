// Desync review C8 / H5 / H7: OnlineClient's raid-socket bookkeeping, driven with a stub sim bridge and a fake
// WebSocket (no server, no WASM).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { UnifiedInput } from '../src/sim/input';
import { OnlineClock } from '../src/sim/onlineClock';
import { OnlineClient, type OnlineClientCallbacks } from '../src/sim/onlineClient';
import { CMD, type FrameInput } from '../src/sim/types';
import { SquadPingSender } from '../src/ui/squadSignals';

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
  drop(): void {
    this.close();
    this.onclose?.();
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

const neutral = { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 };
const moving = { moveX: 1, moveZ: 0, aimYaw: 1.5, cmdMask: 1 };
const player = { actor: 7, name: 'ana', team: 3, slot: 7 };

function makeStub() {
  return {
    joins: 0, rtts: [] as number[], advanceReturns: 1, advancedActions: [] as unknown[],
    inputs: [] as FrameInput[], ping: vi.fn(() => true),
    message: {} as Record<string, unknown>, request: vi.fn((_req: unknown) => new Uint8Array([1])),
    loaded: vi.fn(() => true), quit: vi.fn(), dropped: vi.fn(), result: vi.fn(),
    bind: vi.fn<OnlineClientCallbacks['onRaidReady']>(),
    status: { active: true, ready: false, dropped: false, localActor: player.actor, floor: 'sunken_vault',
      presentTick: 120, corrections: [], players: [player] },
  };
}

type StubSim = ReturnType<typeof makeStub>;

function makeClient(stub: StubSim): OnlineClient {
  const sim = {
    netEncodeHello: () => new Uint8Array([1]),
    netDecodeLobbyMessage: () => stub.message,
    netEncodeLobbyRequest: stub.request,
    netSetTimeUs: () => {},
    netRaidJoin: () => {
      stub.status.ready = false;
      stub.joins++;
      return stub.joins;
    },
    netOnConnected: () => {},
    netOnDisconnected: () => {},
    netOnPacket: () => {},
    netRaidClose: () => {},
    netRaidQuit: stub.quit,
    netRaidLoaded: stub.loaded,
    netRaidTeamPing: stub.ping,
    netSetRttMs: (_peer: number, ms: number) => stub.rtts.push(ms),
    netRaidAdvance: (input: FrameInput, action: unknown) => {
      stub.inputs.push({ ...input });
      stub.advancedActions.push(action);
      return stub.advanceReturns;
    },
    netRaidStatus: () => ({ ...stub.status }),
    netPopOutbound: () => null,
  };
  return new OnlineClient(sim as never, {
    onLobbyChange: () => {},
    onRaidReady: stub.bind,
    onRaidDropped: stub.dropped,
    onRaidResult: stub.result,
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
    stub = makeStub();
    client = makeClient(stub);
    Object.assign((client as unknown as { state: object }).state, {
      serverUrl: 'ws://127.0.0.1:8080/ws/lobby', you: player.name,
    });
  });

  afterEach(() => {
    client.disconnectAll();
    vi.useRealTimers();
    g.WebSocket = prevWs;
    vi.restoreAllMocks();
  });

  it('#23: only a silent reconnect keeps the account save and private Market mail', () => {
    const url = client.getState().serverUrl;
    const lobby = client as unknown as {
      handleLobbyMessage(message: Record<string, unknown>): void;
      openLobbySocket(silent: boolean): void;
    };
    client.connectLobby(url, 'seller', '', 'seller-token');
    lobby.handleLobbyMessage({ type: 'welcome', name: 'seller', text: '{"rev":9,"gold":100}' });
    lobby.handleLobbyMessage({ type: 'market', text: '{"mail":[{"id":3,"gold":85}]}' });
    lobby.handleLobbyMessage({ type: 'skills', text: '{"hero":"sword"}' });
    client.joinRaid(27100, 'seller-ticket');
    FakeWebSocket.instances[0].close();
    lobby.openLobbySocket(true);
    expect(client.getState()).toMatchObject({
      status: 'in_raid', you: 'seller', saveRev: 9, saveJson: { gold: 100 },
      marketJson: { mail: [{ id: 3, gold: 85 }] }, skillsJson: { hero: 'sword' }, raidTicket: 'seller-ticket',
    });

    client.connectLobby(url, 'buyer', '', 'buyer-token');
    expect(client.getState()).toMatchObject({
      status: 'connecting', you: 'buyer', saveRev: 0, saveJson: null, marketJson: null, skillsJson: null, raidTicket: '',
    });
    lobby.handleLobbyMessage({ type: 'welcome', name: 'buyer', text: '{"rev":1,"gold":50}' });
    expect(client.getState()).toMatchObject({ you: 'buyer', saveRev: 1, saveJson: { gold: 50 }, marketJson: null });
    client.disconnectAll();
  });

  it('#69: a disconnect cannot consume Help or send an old position on rejoin', () => {
    const sender = new SquadPingSender((x, z) => client.sendTeamPing(x, z));
    client.joinRaid(27100, 'ticket-1');
    const first = FakeWebSocket.instances[0];
    first.open();
    stub.status.ready = true;
    client.stepRaidTick(neutral);
    // The session can still accept a packet before the browser delivers onclose.
    first.readyState = FakeWebSocket.CLOSING;
    expect(sender.submitHelp(1, 2, true, 100)).toBe('offline');
    first.close();
    expect(sender.submit(3, 4, 110)).toBe('offline');
    first.onclose?.();
    expect(client.isReconnectingRaid()).toBe(true);
    expect(sender.submitHelp(5, 6, true, 120)).toBe('offline');
    client.joinRaid(27100, 'ticket-2');
    expect(sender.submitHelp(7, 8, true, 130)).toBe('offline');
    FakeWebSocket.instances[1].open();
    expect(sender.submitHelp(7, 8, true, 135)).toBe('offline');
    expect(stub.ping).not.toHaveBeenCalled();
    stub.status.ready = true;
    client.stepRaidTick(neutral);
    expect(sender.submitHelp(9, 10, true, 140)).toBe('sent');
    expect(sender.submitHelp(9, 10, true, 400)).toBe('repeat');
    expect(stub.ping).toHaveBeenCalledExactlyOnceWith(9, 10);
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
    stub.status.ready = true;
    client.stepRaidTick(neutral);
    stub.advancedActions.length = 0;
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

  describe('SPEC-0021 AC-84/85 · same-tab raid recovery', () => {
    const delays = [500, 1000, 2000, 3500, 5000];
    let lobby: FakeWebSocket;
    function receive(message: Record<string, unknown>) {
      stub.message = message;
      lobby.onmessage!({ data: new Uint8Array([0, 1]).buffer });
    }
    function openRaid(port = 27100) {
      receive({ type: 'raid_start', port, ticket: String(100 + stub.joins) });
      const socket = FakeWebSocket.instances.at(-1)!;
      expect(socket.readyState).toBe(FakeWebSocket.CONNECTING);
      socket.open();
      return socket;
    }
    function waitForRequest(i: number) {
      vi.advanceTimersByTime(delays[i] - 1);
      expect(stub.request).toHaveBeenCalledTimes(i);
      vi.advanceTimersByTime(1);
      expect(stub.request).toHaveBeenCalledTimes(i + 1);
      expect(stub.request).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'profile', name: 'rejoin' }));
      expect(client.isReconnectingRaid()).toBe(true);
    }
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      client.connectLobby(client.getState().serverUrl, player.name, '', 'test-token');
      lobby = FakeWebSocket.instances[0];
      lobby.open();
      receive({ type: 'welcome', name: player.name, text: '{}' });
      const first = openRaid();
      stub.status.ready = true;
      client.stepRaidTick(neutral);
      expect(stub.loaded).toHaveBeenCalledTimes(1);
      client.queueRaidAction(1, 2, 3, 4, -1);
      first.drop();
      expect(client.isReconnectingRaid()).toBe(true);
      stub.inputs.length = stub.advancedActions.length = 0;
    });

    it('does not reset retries on open and reports only one drop after five failed handshakes', () => {
      for (let i = 0; i < delays.length; i++) {
        waitForRequest(i);
        const socket = openRaid();
        client.stepRaidTick(moving);
        expect(stub.dropped).not.toHaveBeenCalled();
        socket.drop();
      }
      vi.advanceTimersByTime(30000);
      expect(stub.request).toHaveBeenCalledTimes(5);
      expect(stub.dropped).toHaveBeenCalledTimes(1);
      expect(stub.quit).not.toHaveBeenCalled();
      expect(stub.result).not.toHaveBeenCalled();
      expect(client.getState()).toMatchObject({ status: 'connected', rejoining: false });
      expect(lobby.readyState).toBe(FakeWebSocket.OPEN);
    });

    it('gives the last lobby reply and then the ready snapshot five seconds each', () => {
      delays.forEach((_, i) => waitForRequest(i));
      vi.advanceTimersByTime(4999);
      expect(stub.dropped).not.toHaveBeenCalled();
      openRaid();
      vi.advanceTimersByTime(4999);
      expect(client.isReconnectingRaid()).toBe(true);
      stub.status.ready = true;
      client.stepRaidTick(moving);
      vi.advanceTimersByTime(30000);
      expect(client.isReconnectingRaid()).toBe(false);
      expect(stub.loaded).toHaveBeenCalledTimes(2);
      expect(stub.dropped).not.toHaveBeenCalled();
      expect(stub.request).toHaveBeenCalledTimes(5);
    });

    it('ends recovery once when the lobby never returns a ticket', () => {
      delays.forEach((_, i) => waitForRequest(i));
      vi.advanceTimersByTime(4999);
      expect(stub.dropped).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(stub.dropped).toHaveBeenCalledTimes(1);
      expect(client.isReconnectingRaid()).toBe(false);
      expect(stub.quit).not.toHaveBeenCalled();
    });

    it('times out an open socket without a snapshot and waits for the next retry delay', () => {
      waitForRequest(0);
      const socket = openRaid();
      vi.advanceTimersByTime(4999);
      expect(socket.readyState).toBe(FakeWebSocket.OPEN);
      vi.advanceTimersByTime(1);
      expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
      socket.onclose?.(); // The delayed browser close event belongs to the expired session.
      waitForRequest(1);
    });

    it('sends only neutral frames through snapshot and async map binding, then accepts fresh input', async () => {
      let finish!: () => void;
      const bound = new Promise<void>(resolve => { finish = resolve; });
      stub.bind.mockReturnValueOnce(bound);
      waitForRequest(0);
      openRaid();
      expect(client.isInRaid()).toBe(true);
      for (const ready of [false, true, true]) {
        stub.status.ready = ready;
        client.queueRaidAction(5, 6, 7, 8, -1);
        client.stepRaidTick(moving);
        expect(client.isReconnectingRaid()).toBe(true);
        expect(client.sendTeamPing(4, 9)).toBe(false);
      }
      expect(stub.ping).not.toHaveBeenCalled();
      expect(stub.inputs).toEqual([neutral, neutral, neutral]);
      expect(stub.advancedActions).toEqual([null, null, null]);
      expect(stub.bind).toHaveBeenCalledTimes(2);
      expect(stub.bind.mock.calls[1][0]).toMatchObject({ localActor: player.actor, floor: 'sunken_vault', players: [player] });
      expect(stub.loaded).toHaveBeenCalledTimes(1);
      finish();
      await bound;
      expect(client.isReconnectingRaid()).toBe(false);
      expect(stub.loaded).toHaveBeenCalledTimes(2);
      client.stepRaidTick(moving);
      expect(stub.inputs.at(-1)).toEqual(moving);
      expect(stub.advancedActions.at(-1)).toBeNull();
      client.queueRaidAction(9, 2, 3, 4, -1);
      client.stepRaidTick(moving);
      expect(stub.advancedActions.at(-1)).toMatchObject({ op: 9 });
      expect(client.sendTeamPing(4, 9)).toBe(true);
    });

    it('never gives control to a replacement snapshot for another actor', () => {
      waitForRequest(0);
      openRaid();
      stub.status.ready = true;
      stub.status.localActor = 8;
      stub.status.players = [player, { ...player, actor: 8, slot: 8, name: 'bo' }];
      client.stepRaidTick(moving);
      expect(stub.inputs.at(-1)).toEqual(neutral);
      expect(stub.bind).toHaveBeenCalledTimes(1);
      expect(stub.loaded).toHaveBeenCalledTimes(1);
      expect(client.isReconnectingRaid()).toBe(true);
      expect(client.sendTeamPing(4, 9)).toBe(false);
    });

    it('ignores late tickets after cancelling until another explicit ready request', () => {
      waitForRequest(0);
      client.disconnectRaidQuietly();
      receive({ type: 'raid_start', port: 27100, ticket: 'late' });
      expect(stub.joins).toBe(1);
      expect(client.isInRaid()).toBe(false);
      expect(client.setReady(true, false, '')).toBe(true);
      openRaid();
      expect(stub.joins).toBe(2);
    });

    it('ignores unreadable and unrelated results while waiting for the real outcome', () => {
      waitForRequest(0);
      receive({ type: 'raid_result', text: '{' });
      expect(stub.result).not.toHaveBeenCalled();
      stub.result.mockReturnValueOnce(false);
      receive({ type: 'raid_result', text: '{"actor":8,"outcome":"died","home":[]}' });
      expect(client.getState().lastResultSummary).toBe('');
      waitForRequest(1);
    });

    it('does not expire the snapshot deadline while binding the received floor', async () => {
      let complete!: () => void;
      const bound = new Promise<void>(resolve => { complete = resolve; });
      stub.bind.mockReturnValueOnce(bound);
      waitForRequest(0);
      openRaid();
      stub.status.ready = true;
      client.stepRaidTick(neutral);
      vi.advanceTimersByTime(6500);
      expect(stub.request).toHaveBeenCalledTimes(1);
      complete();
      await bound;
      expect(client.isReconnectingRaid()).toBe(false);
      expect(stub.loaded).toHaveBeenCalledTimes(2);
    });

    it('keeps recovery active when the host cannot accept the floor acknowledgment', () => {
      waitForRequest(0);
      openRaid();
      stub.status.ready = true;
      stub.loaded.mockReturnValueOnce(false);
      client.stepRaidTick(neutral);
      expect(client.isReconnectingRaid()).toBe(true);
      expect(client.isInRaid()).toBe(false);
      waitForRequest(1);
    });

    it.each(['disconnect', 'result'])('cancels pending retries on %s', reason => {
      waitForRequest(0);
      if (reason === 'disconnect') client.disconnectAll();
      else receive({ type: 'raid_result', text: '{"actor":7,"outcome":"died","home":[]}' });
      vi.advanceTimersByTime(30000);
      expect(stub.request).toHaveBeenCalledTimes(1);
      expect(stub.result).toHaveBeenCalledTimes(reason === 'result' ? 1 : 0);
      expect(stub.dropped).not.toHaveBeenCalled();
      expect(stub.quit).not.toHaveBeenCalled();
      expect(client.isReconnectingRaid()).toBe(false);
    });

    it('ignores late map completion and socket closure after a different session starts', async () => {
      let finish!: () => void;
      const bound = new Promise<void>(resolve => { finish = resolve; });
      stub.bind.mockReturnValueOnce(bound);
      waitForRequest(0);
      const stale = openRaid();
      stub.status.ready = true;
      client.stepRaidTick(moving);
      expect(stub.bind).toHaveBeenCalledTimes(2);
      client.disconnectRaidQuietly();
      const next = openRaid(27101);
      stale.onclose?.();
      finish();
      await bound;
      expect(stub.loaded).toHaveBeenCalledTimes(1);
      stub.status.ready = true;
      client.stepRaidTick(neutral);
      vi.advanceTimersByTime(30000);
      expect(stub.loaded).toHaveBeenCalledTimes(2);
      expect(next.readyState).toBe(FakeWebSocket.OPEN);
      expect(stub.dropped).not.toHaveBeenCalled();
      expect(stub.request).toHaveBeenCalledTimes(1);
    });
  });
});

describe('SPEC-0021 AC-89 · online clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('counts shared time only once on a high refresh display', () => {
    const step = vi.fn();
    const clock = new OnlineClock(step);
    clock.sync(1, false);
    for (let frame = 1; frame <= 250; frame++) {
      vi.advanceTimersByTime(4);
      clock.pump();
      clock.sync(1, false); // a lobby update is not a new raid
      clock.pump();
    }
    expect(step).toHaveBeenCalledTimes(60);
    expect(step).toHaveBeenLastCalledWith(false);
    clock.sync(null, false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the hidden cadence and cancels all work on manual stepping or exit', () => {
    const step = vi.fn();
    const clock = new OnlineClock(step);
    clock.sync(2, false);
    vi.advanceTimersByTime(1010);
    expect(step).toHaveBeenCalledTimes(60);
    clock.sync(2, true);
    vi.advanceTimersByTime(199);
    expect(step).toHaveBeenCalledTimes(60);
    vi.advanceTimersByTime(1);
    expect(step).toHaveBeenCalledTimes(72);
    expect(step).toHaveBeenLastCalledWith(true);
    clock.sync(null, true);
    vi.advanceTimersByTime(1000);
    clock.pump();
    expect(step).toHaveBeenCalledTimes(72);
  });

  it.each(['pause', 'hide'])('continues ticking through %s with one release and no repeated press', reason => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { search: '?touch=1' } }));
    const canvas = Object.assign(new EventTarget(), { style: {} }) as HTMLCanvasElement;
    const input = new UnifiedInput(canvas);
    const camera = new PerspectiveCamera();
    const frames: FrameInput[] = [];
    let paused = false;
    const clock = new OnlineClock(hidden => {
      frames.push(paused || hidden ? input.neutralFrame() : input.sample(camera, 0, 0));
    });
    input.setEnabled(true);
    clock.sync(5, false);
    input.setTouchMove(1, 0);
    input.setTouchHeavy(true);
    vi.advanceTimersByTime(100);
    clock.pump();
    expect(frames.map(f => f.cmdMask)).toEqual([1 << CMD.HEAVY, 0, 0, 0, 0, 0]);
    expect(frames.every(f => f.moveX === 1)).toBe(true);

    paused = reason === 'pause';
    input.setEnabled(false);
    clock.sync(5, reason === 'hide');
    vi.advanceTimersByTime(200);
    clock.pump();
    expect(frames).toHaveLength(18);
    expect(frames[6]).toMatchObject({ moveX: 0, moveZ: 0, cmdMask: 1 << CMD.HEAVY_RELEASE });
    paused = false;
    input.setEnabled(true);
    clock.sync(5, false);
    vi.advanceTimersByTime(100);
    clock.pump();
    expect(frames).toHaveLength(24);
    expect(frames.slice(7).every(f => f.moveX === 0 && f.moveZ === 0 && f.cmdMask === 0)).toBe(true);
    clock.sync(null, false);
  });

  it('stops a hidden batch on exit and starts a new session at its own first boundary', () => {
    const step = vi.fn();
    const clock = new OnlineClock(step);
    step.mockImplementationOnce(() => clock.sync(null, true));
    clock.sync(6, true);
    vi.advanceTimersByTime(1000);
    expect(step).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    clock.sync(7, false);
    vi.advanceTimersByTime(10);
    expect(clock.pump()).toBeCloseTo(0.6);
    expect(step).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10);
    expect(clock.pump()).toBeCloseTo(0.2);
    expect(step).toHaveBeenCalledTimes(2);
    expect(step).toHaveBeenLastCalledWith(false);
    clock.sync(null, false);
  });

  it('bounds visible catch-up and does not step a replacement with old debt', () => {
    let now = 0;
    const time = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const step = vi.fn();
      const clock = new OnlineClock(step);
      clock.sync(3, false);
      now = 500;
      clock.pump();
      expect(step).toHaveBeenCalledTimes(4);
      step.mockImplementationOnce(() => clock.sync(4, false));
      now += 250;
      clock.pump();
      clock.pump();
      expect(step).toHaveBeenCalledTimes(5);
      clock.sync(4, true);
      now += 8000;
      clock.pump();
      expect(step).toHaveBeenCalledTimes(125);
      clock.sync(null, false);
    } finally {
      time.mockRestore();
    }
  });
});
