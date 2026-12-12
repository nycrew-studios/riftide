import {
  ACTOR_STRIDE,
  EVENT_STRIDE,
  HIT_SOURCES,
  GADGET_STRIDE,
  HAZARD_STRIDE,
  NOVA_STRIDE,
  PROJ_STRIDE,
  RAID_OP,
  RAID_PLACE,
  SHAPE_STRIDE,
  WORN_SLOT,
  type ActorSnapshot,
  type BodyContainerInfo,
  type BotSpawnSpec,
  type ChestContainerInfo,
  type DebugShape,
  type FloorPileInfo,
  type FrameInput,
  type GadgetSnapshot,
  type HazardSnapshot,
  type HeroInventoryInfo,
  type NetOutboundFrame,
  type NetRaidStatus,
  type NetTeamPing,
  type NovaCircle,
  type PlayerClassId,
  type PlayerRosterEntry,
  type ProjectileSnapshot,
  type RaidStatusInfo,
  type ReliquaryInfo,
  type SeamInfo,
  type ShapeKind,
  type SimBridge,
  type SimEvent,
} from './types';
import { createScenarioAbi, type ScenarioAbi } from './scenarioAbi';

// Live web frames always use orders. A missing target must never grant a free swing.
type OrderArgs = [hasOrder: number, targetId: number, hasPoint: number, aimX: number, aimZ: number];

function orderArgs({ targetId, aimX, aimZ }: FrameInput): OrderArgs {
  return [
    1,
    targetId ?? -1,
    aimX !== undefined && aimZ !== undefined ? 1 : 0,
    aimX ?? 0,
    aimZ ?? 0,
  ];
}

interface CombatCoreModule {
  HEAPF32: Float32Array;
  HEAP32: Int32Array;
  HEAPU8: Uint8Array;
  UTF8ToString(ptr: number): string;
  stringToUTF8(str: string, outPtr: number, maxBytesToWrite: number): void;
  lengthBytesUTF8(str: string): number;
  _malloc(size: number): number;
  _free(ptr: number): void;

  _cc_init_poses(bundlePtr: number): number;
  _cc_last_error(): number;
  _cc_load_level(arenaPtr: number): number;
  _cc_start_raid(classPtr: number, seed: number): number;
  _cc_start_raid_ex(classPtr: number, seed: number, botsPtr: number): number;
  _cc_start_raid_with_loadout(classPtr: number, seed: number, botsPtr: number, loadoutPtr: number): number;
  _cc_set_input_and_step(
    heroId: number,
    moveX: number,
    moveZ: number,
    aimYaw: number,
    cmdMask: number,
    ...order: OrderArgs
  ): void;
  _cc_push_raid_action(
    actorId: number,
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count: number
  ): number;
  _cc_teleport_actor(actorId: number, x: number, z: number): number;
  _cc_line_clear(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r: number
  ): number;
  _cc_sight_clear_with_gadgets(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r: number
  ): number;
  _cc_actor_revealed_by_flare(observerTeam: number, actorId: number): number;
  _cc_signal_sight(viewer: number, target: number): number;
  _cc_can_start_down_action(actor: number, target: number, op: number): number;
  _cc_tick(): number;
  _cc_checksum_hex(): number;

  _cc_actors_ptr(): number;
  _cc_actor_count(): number;
  _cc_projs_ptr(): number;
  _cc_proj_count(): number;
  _cc_hazards_ptr(): number;
  _cc_hazard_count(): number;
  _cc_novas_ptr(): number;
  _cc_nova_count(): number;
  _cc_gadgets_ptr(): number;
  _cc_gadget_count(): number;
  _cc_events_ptr(): number;
  _cc_event_count(): number;
  _cc_shapes_ptr(): number;
  _cc_shape_count(): number;

  _cc_move_name(moveId: number): number;
  _cc_kind_name(kindId: number): number;
  _cc_seams_json(): number;
  _cc_reliquary_json(heroId: number): number;
  _cc_chest_json(heroId: number, chestIdx: number): number;
  _cc_inventory_json(heroId: number): number;
  _cc_cooldowns_json(actorId: number): number;
  _cc_raid_outcome(heroId: number): number;
  _cc_players_json(): number;
  _cc_bodies_json(heroId: number): number;
  _cc_piles_json(): number;
  _cc_raid_status_json(heroId: number): number;
  _cc_run_replay(scriptPtr: number): number;

  // Epic 4C: Netcode WASM exports
  _cc_net_set_time_us(nowUs: number): void;
  _cc_net_on_connected(peerId: number): void;
  _cc_net_on_disconnected(peerId: number): void;
  _cc_net_on_packet(peerId: number, channel: number, ptr: number, len: number): void;
  _cc_net_set_rtt_ms(peerId: number, rttMs: number): void;
  _cc_net_pop_outbound(): number;
  _cc_net_out_peer(): number;
  _cc_net_out_channel(): number;
  _cc_net_out_disconnect(): number;
  _cc_net_out_ptr(): number;
  _cc_net_out_len(): number;
  _cc_net_codec_ptr(): number;
  _cc_net_encode_hello(namePtr: number, codePtr: number): number;
  _cc_net_encode_lobby_json(jsonPtr: number): number;
  _cc_net_decode_lobby_msg(ptr: number, len: number): number;
  _cc_net_raid_join(hostPtr: number, port: number, ticketPtr: number): number;
  _cc_net_raid_loaded(): number;
  _cc_net_raid_quit(): number;
  _cc_net_raid_close(): void;
  _cc_net_raid_advance(
    moveX: number,
    moveZ: number,
    aimYaw: number,
    cmdMask: number,
    hasRaidAction: number,
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count: number,
    ...order: OrderArgs
  ): number;
  _cc_net_raid_status_json(): number;
  _cc_net_raid_team_ping(xM: number, zM: number): number;
  _cc_net_raid_team_pings_json(): number;
}

type ModuleFactory = (opts?: Record<string, unknown>) => Promise<CombatCoreModule>;

export interface WasmBridgeOptions {
  wasmUrl?: string;
  nodeMode?: boolean;
}

function isNodeRuntime(explicit?: boolean): boolean {
  if (explicit !== undefined) {
    return explicit;
  }
  return (
    typeof process !== 'undefined' &&
    typeof process.versions?.node === 'string' &&
    typeof window === 'undefined'
  );
}

async function loadCombatCoreModule(opts?: WasmBridgeOptions): Promise<CombatCoreModule> {
  const nodeMode = isNodeRuntime(opts?.nodeMode);

  if (nodeMode) {
    const [{ pathToFileURL, fileURLToPath }, pathMod] = await Promise.all([
      import('node:url'),
      import('node:path'),
    ]);
    let jsPath = opts?.wasmUrl;
    if (!jsPath) {
      // fileURLToPath, not URL.pathname: on Windows pathname is "/E:/..." and resolve() doubles the drive.
      const thisDir = pathMod.dirname(fileURLToPath(import.meta.url));
      jsPath = pathMod.resolve(thisDir, '../../public/wasm/combat_core.js');
    }
    const importHref = jsPath.startsWith('file://') ? jsPath : pathToFileURL(jsPath).href;
    const modExports = (await import(/* @vite-ignore */ importHref)) as {
      default: ModuleFactory;
    };
    return modExports.default();
  }

  const rawUrl = opts?.wasmUrl ?? './wasm/combat_core.js';
  const jsUrl = new URL(rawUrl, window.location.href).href;
  const baseDir = jsUrl.slice(0, jsUrl.lastIndexOf('/') + 1);
  const modExports = (await import(/* @vite-ignore */ jsUrl)) as {
    default: ModuleFactory;
  };
  return modExports.default({
    locateFile: (file: string) => `${baseDir}${file}`,
  });
}

class WasmSimBridge implements SimBridge {
  ready = false;
  private mod: CombatCoreModule;
  private moveNameCache = new Map<number, string>();
  private kindNameCache = new Map<number, string>();
  private scratchPtr = 0;
  private scratchCap = 0;
  private scratchOffset = 0;

  constructor(mod: CombatCoreModule) {
    this.mod = mod;
    this.ready = true;
  }

  private ensureScratch(bytes: number): number {
    if (bytes <= this.scratchCap && this.scratchPtr !== 0) {
      return this.scratchPtr;
    }
    const nextCap = Math.max(16384, Math.ceil(bytes / 4096) * 4096);
    const nextPtr = this.mod._malloc(nextCap);
    if (nextPtr === 0) {
      throw new Error(`WASM _malloc(${nextCap}) failed`);
    }
    if (this.scratchPtr !== 0) {
      this.mod._free(this.scratchPtr);
    }
    this.scratchPtr = nextPtr;
    this.scratchCap = nextCap;
    return this.scratchPtr;
  }

  private withScratch<T>(byteLen: number, fn: (ptr: number) => T): T {
    if (byteLen <= 0) {
      return fn(0);
    }
    const aligned = (byteLen + 7) & ~7;
    if (aligned > 65536) {
      const ptr = this.mod._malloc(byteLen);
      if (ptr === 0) {
        throw new Error(`WASM _malloc(${byteLen}) failed`);
      }
      try {
        return fn(ptr);
      } finally {
        this.mod._free(ptr);
      }
    }
    if (this.scratchOffset === 0) {
      this.ensureScratch(aligned);
    }
    if (this.scratchPtr !== 0 && this.scratchOffset + aligned <= this.scratchCap) {
      const prevOffset = this.scratchOffset;
      const ptr = this.scratchPtr + prevOffset;
      this.scratchOffset = prevOffset + aligned;
      try {
        return fn(ptr);
      } finally {
        this.scratchOffset = prevOffset;
      }
    }
    const ptr = this.mod._malloc(byteLen);
    if (ptr === 0) {
      throw new Error(`WASM _malloc(${byteLen}) failed`);
    }
    try {
      return fn(ptr);
    } finally {
      this.mod._free(ptr);
    }
  }

  private withCString<T>(text: string, fn: (ptr: number) => T): T {
    const byteLen = this.mod.lengthBytesUTF8(text) + 1;
    return this.withScratch(byteLen, (ptr) => {
      this.mod.stringToUTF8(text, ptr, byteLen);
      return fn(ptr);
    });
  }

  private lastError(): string {
    return this.mod.UTF8ToString(this.mod._cc_last_error());
  }

  init(posesBundleJson: string): void {
    this.moveNameCache.clear();
    this.kindNameCache.clear();
    const ok = this.withCString(posesBundleJson, (ptr) => this.mod._cc_init_poses(ptr));
    if (!ok) {
      throw new Error(`cc_init_poses failed: ${this.lastError()}`);
    }
  }

  loadLevel(arenaJson: string): void {
    const ok = this.withCString(arenaJson, (ptr) => this.mod._cc_load_level(ptr));
    if (!ok) {
      throw new Error(`cc_load_level failed: ${this.lastError()}`);
    }
  }

  startRaid(classKind: PlayerClassId, seed = 1337, bots: BotSpawnSpec[] = []): number {
    const heroId = this.withCString(classKind, (classPtr) => {
      if (bots.length === 0) {
        return this.mod._cc_start_raid(classPtr, seed >>> 0);
      }
      return this.withCString(JSON.stringify(bots), (botsPtr) =>
        this.mod._cc_start_raid_ex(classPtr, seed >>> 0, botsPtr)
      );
    });
    if (heroId < 0) {
      throw new Error(`cc_start_raid("${classKind}") failed: ${this.lastError()}`);
    }
    return heroId;
  }

  startRaidWithLoadout(
    classKind: PlayerClassId,
    seed = 1337,
    bots: BotSpawnSpec[] = [],
    loadoutJson = ''
  ): number {
    const heroId = this.withCString(classKind, (classPtr) =>
      this.withCString(bots.length > 0 ? JSON.stringify(bots) : '', (botsPtr) =>
        this.withCString(loadoutJson, (loadoutPtr) =>
          this.mod._cc_start_raid_with_loadout(classPtr, seed >>> 0, botsPtr, loadoutPtr)
        )
      )
    );
    if (heroId < 0) {
      throw new Error(`cc_start_raid_with_loadout("${classKind}") failed: ${this.lastError()}`);
    }
    return heroId;
  }

  setInputAndStep(heroId: number, input: FrameInput): void {
    this.mod._cc_set_input_and_step(
      heroId | 0,
      input.moveX,
      input.moveZ,
      input.aimYaw,
      input.cmdMask >>> 0,
      ...orderArgs(input)
    );
  }

  pushRaidAction(
    actorId: number,
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count = 0
  ): void {
    this.mod._cc_push_raid_action(
      actorId | 0,
      op | 0,
      place | 0,
      index | 0,
      slot | 0,
      seam | 0,
      count | 0
    );
  }

  teleportActor(actorId: number, x: number, z: number): void {
    this.mod._cc_teleport_actor(actorId | 0, x, z);
  }

  getTick(): number {
    return this.mod._cc_tick();
  }

  getChecksumHex(): string {
    return this.mod.UTF8ToString(this.mod._cc_checksum_hex());
  }

  getMoveName(moveId: number): string {
    if (moveId < 0) {
      return '';
    }
    const cached = this.moveNameCache.get(moveId);
    if (cached !== undefined) {
      return cached;
    }
    const name = this.mod.UTF8ToString(this.mod._cc_move_name(moveId | 0));
    this.moveNameCache.set(moveId, name);
    return name;
  }

  getKindName(kindId: number): string {
    if (kindId < 0) {
      return '';
    }
    const cached = this.kindNameCache.get(kindId);
    if (cached !== undefined) {
      return cached;
    }
    const name = this.mod.UTF8ToString(this.mod._cc_kind_name(kindId | 0));
    this.kindNameCache.set(kindId, name);
    return name;
  }

  getActors(): ActorSnapshot[] {
    const count = this.mod._cc_actor_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_actors_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: ActorSnapshot[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * ACTOR_STRIDE;
      const kindId = f32[o + 1] | 0;
      const moveId = f32[o + 12] | 0;
      out[i] = {
        id: f32[o + 0] | 0,
        kindId,
        kind: this.getKindName(kindId),
        active: f32[o + 2] !== 0,
        team: f32[o + 3] | 0,
        hp: f32[o + 4],
        maxHp: f32[o + 5],
        ko: f32[o + 6] !== 0,
        x: f32[o + 7],
        y: f32[o + 8],
        z: f32[o + 9],
        faceX: f32[o + 10],
        faceZ: f32[o + 11],
        moveId,
        moveName: this.getMoveName(moveId),
        moveFrame: f32[o + 13] | 0,
        moveDuration: f32[o + 14] | 0,
        moveActiveStart: f32[o + 15] | 0,
        moveActiveEnd: f32[o + 16] | 0,
        heldMask: f32[o + 17] | 0,
        stamina: f32[o + 18],
        mana: f32[o + 19],
        reactPhase: f32[o + 20] | 0,
        reactFrame: f32[o + 21] | 0,
        wakeState: f32[o + 22] | 0,
        walkSpeed: f32[o + 23],
        weaponRarity: f32[o + 24] | 0,
        gearRarityMax: f32[o + 25] | 0,
        regenHp: f32[o + 26] | 0,
        regenTicks: f32[o + 27] | 0,
        hurtRadius: f32[o + 28],
        hurtHeight: f32[o + 29],
        basicReach: f32[o + 30],
        basicRecovery: f32[o + 31],
        basicInterval: f32[o + 32],
        basicWindupLeft: f32[o + 33],
        reactionTicksLeft: f32[o + 34] | 0,
      };
    }
    return out;
  }

  getProjectiles(): ProjectileSnapshot[] {
    const count = this.mod._cc_proj_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_projs_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: ProjectileSnapshot[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * PROJ_STRIDE;
      out[i] = {
        id: f32[o + 0] | 0,
        owner: f32[o + 1] | 0,
        team: f32[o + 2] | 0,
        x: f32[o + 3],
        y: f32[o + 4],
        z: f32[o + 5],
        vx: f32[o + 6],
        vz: f32[o + 7],
        radius: f32[o + 8],
        kind: f32[o + 9] | 0,
      };
    }
    return out;
  }

  getHazards(): HazardSnapshot[] {
    const count = this.mod._cc_hazard_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_hazards_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: HazardSnapshot[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * HAZARD_STRIDE;
      out[i] = {
        id: f32[o + 0] | 0,
        owner: f32[o + 1] | 0,
        team: f32[o + 2] | 0,
        x: f32[o + 3],
        z: f32[o + 4],
        radius: f32[o + 5],
        active: f32[o + 6] !== 0,
        progress: f32[o + 7],
        nova: f32[o + 8] !== 0,
      };
    }
    return out;
  }

  getNovaCircles(): NovaCircle[] {
    const count = this.mod._cc_nova_count();
    if (count <= 0) return [];
    const base = this.mod._cc_novas_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const circles: NovaCircle[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const o = base + i * NOVA_STRIDE;
      circles[i] = {
        owner: f32[o] | 0,
        x: f32[o + 1],
        z: f32[o + 2],
        radius: f32[o + 3],
        phase: f32[o + 4] === 0 ? 'cast' : 'fuse',
      };
    }
    return circles;
  }

  getGadgets(): GadgetSnapshot[] {
    const count = this.mod._cc_gadget_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_gadgets_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: GadgetSnapshot[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * GADGET_STRIDE;
      out[i] = {
        id: f32[o + 0] | 0,
        owner: f32[o + 1] | 0,
        team: f32[o + 2] | 0,
        kind: f32[o + 3] | 0,
        x: f32[o + 4],
        z: f32[o + 5],
        radius: f32[o + 6],
        ticksLeft: f32[o + 7] | 0,
        durationTicks: f32[o + 8] | 0,
      };
    }
    return out;
  }

  getEvents(): SimEvent[] {
    const count = this.mod._cc_event_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_events_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: SimEvent[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * EVENT_STRIDE;
      out[i] = {
        tick: f32[o + 0] | 0,
        type: f32[o + 1] | 0,
        actor: f32[o + 2] | 0,
        other: f32[o + 3] | 0,
        move: f32[o + 4] | 0,
        value: f32[o + 5] | 0,
        value2: f32[o + 6] | 0,
        reaction: f32[o + 7] | 0,
        detail: f32[o + 8] | 0,
        x: f32[o + 9],
        z: f32[o + 10],
        damage: f32[o + 11],
        hitSource: HIT_SOURCES[f32[o + 12] | 0],
      };
    }
    return out;
  }

  getDebugShapes(): DebugShape[] {
    const count = this.mod._cc_shape_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_shapes_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: DebugShape[] = new Array(count);

    for (let i = 0; i < count; i++) {
      const o = base + i * SHAPE_STRIDE;
      out[i] = {
        actorId: f32[o + 0] | 0,
        isHurtbox: f32[o + 1] !== 0,
        kind: (f32[o + 2] | 0) as ShapeKind,
        ax: f32[o + 3],
        ay: f32[o + 4],
        az: f32[o + 5],
        bx: f32[o + 6],
        by: f32[o + 7],
        bz: f32[o + 8],
        radius: f32[o + 9],
        inner: f32[o + 10],
        angleFrom: f32[o + 11],
        angleTo: f32[o + 12],
        active: f32[o + 13] !== 0,
      };
    }
    return out;
  }

  getActorHitboxes(actorId: number): DebugShape[] {
    const count = this.mod._cc_shape_count();
    if (count <= 0) {
      return [];
    }
    const base = this.mod._cc_shapes_ptr() >> 2;
    const f32 = this.mod.HEAPF32;
    const out: DebugShape[] = [];

    for (let i = 0; i < count; i++) {
      const o = base + i * SHAPE_STRIDE;
      if ((f32[o + 0] | 0) !== actorId || f32[o + 1] !== 0) {
        continue;
      }
      out.push({
        actorId,
        isHurtbox: false,
        kind: (f32[o + 2] | 0) as ShapeKind,
        ax: f32[o + 3],
        ay: f32[o + 4],
        az: f32[o + 5],
        bx: f32[o + 6],
        by: f32[o + 7],
        bz: f32[o + 8],
        radius: f32[o + 9],
        inner: f32[o + 10],
        angleFrom: f32[o + 11],
        angleTo: f32[o + 12],
        active: f32[o + 13] !== 0,
      });
    }
    return out;
  }

  lineClear(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r = 0.05
  ): boolean {
    return this.mod._cc_line_clear(x0, y0, z0, x1, y1, z1, r) !== 0;
  }

  sightClearWithGadgets(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r = 0.05
  ): boolean {
    return this.mod._cc_sight_clear_with_gadgets(x0, y0, z0, x1, y1, z1, r) !== 0;
  }

  canStartDownAction(actor: number, target: number, op: number): boolean {
    return this.mod._cc_can_start_down_action(actor, target, op) !== 0;
  }

  signalSight(viewer: number, target: number): boolean {
    return this.mod._cc_signal_sight(viewer, target) !== 0;
  }

  isActorRevealedByFlare(actorId: number, observerTeam = 1): boolean {
    return this.mod._cc_actor_revealed_by_flare(observerTeam | 0, actorId | 0) !== 0;
  }

  useUtilitySlot(heroId: number, beltSlotIndex: number, throwDistCm = 500): void {
    const clamped = Math.max(0, Math.min(3, beltSlotIndex | 0));
    this.pushRaidAction(
      heroId,
      RAID_OP.USE_UTILITY,
      RAID_PLACE.WORN,
      WORN_SLOT.UTILITY_1 + clamped,
      -1,
      -1,
      Math.max(0, Math.min(1000, throwDistCm | 0))
    );
  }

  reliquary(heroId: number): ReliquaryInfo | null {
    return JSON.parse(this.mod.UTF8ToString(this.mod._cc_reliquary_json(heroId)));
  }

  getSeams(): SeamInfo[] {
    const text = this.mod.UTF8ToString(this.mod._cc_seams_json());
    return JSON.parse(text) as SeamInfo[];
  }

  getChestInfo(heroId: number, chestIdx: number): ChestContainerInfo {
    const text = this.mod.UTF8ToString(this.mod._cc_chest_json(heroId | 0, chestIdx | 0));
    return JSON.parse(text) as ChestContainerInfo;
  }

  getBodies(heroId: number): BodyContainerInfo[] {
    const text = this.mod.UTF8ToString(this.mod._cc_bodies_json(heroId | 0));
    return JSON.parse(text) as BodyContainerInfo[];
  }

  getPiles(): FloorPileInfo[] {
    const text = this.mod.UTF8ToString(this.mod._cc_piles_json());
    return JSON.parse(text) as FloorPileInfo[];
  }

  getRaidStatus(heroId: number): RaidStatusInfo {
    const text = this.mod.UTF8ToString(this.mod._cc_raid_status_json(heroId | 0));
    return JSON.parse(text) as RaidStatusInfo;
  }

  getPlayers(): PlayerRosterEntry[] {
    const text = this.mod.UTF8ToString(this.mod._cc_players_json());
    return JSON.parse(text) as PlayerRosterEntry[];
  }

  getHeroInventory(heroId: number): HeroInventoryInfo {
    const text = this.mod.UTF8ToString(this.mod._cc_inventory_json(heroId | 0));
    return JSON.parse(text) as HeroInventoryInfo;
  }

  getCooldowns(actorId: number): { q: number; w: number; e: number; r: number; tonic: number; utility?: number } {
    const text = this.mod.UTF8ToString(this.mod._cc_cooldowns_json(actorId | 0));
    return JSON.parse(text);
  }

  getRaidOutcome(heroId: number): 'playing' | 'extracted' | 'fallen' {
    const code = this.mod._cc_raid_outcome(heroId | 0);
    if (code === 1) {
      return 'extracted';
    }
    if (code === 2) {
      return 'fallen';
    }
    return 'playing';
  }

  runReplayScript(scriptJson: string): ReturnType<SimBridge['runReplayScript']> {
    const text = this.withCString(scriptJson, (ptr) =>
      this.mod.UTF8ToString(this.mod._cc_run_replay(ptr))
    );
    return JSON.parse(text);
  }

  // ---- Epic 4C: Netcode WASM Bridge ----

  netSetTimeUs(nowUs: number): void {
    this.mod._cc_net_set_time_us(nowUs);
  }

  netOnConnected(peerId: number): void {
    this.mod._cc_net_on_connected(peerId | 0);
  }

  netOnDisconnected(peerId: number): void {
    this.mod._cc_net_on_disconnected(peerId | 0);
  }

  netOnPacket(peerId: number, channel: number, bytes: Uint8Array): void {
    const len = bytes.byteLength;
    this.withScratch(len, (ptr) => {
      if (len > 0 && ptr !== 0) {
        this.mod.HEAPU8.set(bytes, ptr);
      }
      this.mod._cc_net_on_packet(peerId | 0, channel | 0, ptr, len | 0);
    });
  }

  netSetRttMs(peerId: number, rttMs: number): void {
    this.mod._cc_net_set_rtt_ms(peerId | 0, rttMs | 0);
  }

  netPopOutbound(): NetOutboundFrame | null {
    if (!this.mod._cc_net_pop_outbound()) {
      return null;
    }
    const peer = this.mod._cc_net_out_peer();
    const channel = this.mod._cc_net_out_channel();
    const disconnect = this.mod._cc_net_out_disconnect() !== 0;
    const ptr = this.mod._cc_net_out_ptr();
    const len = this.mod._cc_net_out_len();
    const bytes = len > 0 && ptr !== 0 ? this.mod.HEAPU8.slice(ptr, ptr + len) : new Uint8Array(0);
    return { peer, channel, disconnect, bytes };
  }

  netEncodeHello(name: string, joinCode: string): Uint8Array {
    const len = this.withCString(name, (nPtr) =>
      this.withCString(joinCode, (cPtr) => this.mod._cc_net_encode_hello(nPtr, cPtr))
    );
    if (len <= 0) {
      throw new Error(`cc_net_encode_hello failed: ${this.lastError()}`);
    }
    const ptr = this.mod._cc_net_codec_ptr();
    return this.mod.HEAPU8.slice(ptr, ptr + len);
  }

  netEncodeLobbyRequest(req: Record<string, unknown>): Uint8Array {
    const len = this.withCString(JSON.stringify(req), (ptr) =>
      this.mod._cc_net_encode_lobby_json(ptr)
    );
    if (len <= 0) {
      throw new Error(`cc_net_encode_lobby_json failed: ${this.lastError()}`);
    }
    const ptr = this.mod._cc_net_codec_ptr();
    return this.mod.HEAPU8.slice(ptr, ptr + len);
  }

  netDecodeLobbyMessage(bytes: Uint8Array): Record<string, unknown> {
    const len = bytes.byteLength;
    return this.withScratch(len, (ptr) => {
      if (len > 0 && ptr !== 0) {
        this.mod.HEAPU8.set(bytes, ptr);
      }
      const text = this.mod.UTF8ToString(this.mod._cc_net_decode_lobby_msg(ptr, len | 0));
      return JSON.parse(text) as Record<string, unknown>;
    });
  }

  netRaidJoin(host: string, port: number, ticket: string): number {
    const peerId = this.withCString(host, (hPtr) =>
      this.withCString(ticket, (tPtr) => this.mod._cc_net_raid_join(hPtr, port | 0, tPtr))
    );
    if (peerId <= 0) {
      throw new Error(`cc_net_raid_join failed: ${this.lastError()}`);
    }
    return peerId;
  }

  netRaidLoaded(): boolean {
    return this.mod._cc_net_raid_loaded() !== 0;
  }

  netRaidQuit(): boolean {
    return this.mod._cc_net_raid_quit() !== 0;
  }

  netRaidClose(): void {
    this.mod._cc_net_raid_close();
  }

  netRaidAdvance(
    input: FrameInput,
    raidAction?: { op: number; place: number; index: number; slot: number; seam: number; count: number } | null
  ): number {
    return this.mod._cc_net_raid_advance(
      input.moveX,
      input.moveZ,
      input.aimYaw,
      input.cmdMask >>> 0,
      raidAction ? 1 : 0,
      raidAction ? raidAction.op | 0 : 0,
      raidAction ? raidAction.place | 0 : -1,
      raidAction ? raidAction.index | 0 : 0,
      raidAction ? raidAction.slot | 0 : -1,
      raidAction ? raidAction.seam | 0 : -1,
      raidAction ? raidAction.count | 0 : 0,
      ...orderArgs(input)
    );
  }

  netRaidStatus(): NetRaidStatus {
    const text = this.mod.UTF8ToString(this.mod._cc_net_raid_status_json());
    return JSON.parse(text) as NetRaidStatus;
  }

  netRaidTeamPing(x: number, z: number): boolean {
    return this.mod._cc_net_raid_team_ping(x, z) !== 0;
  }

  netRaidTakeTeamPings(): NetTeamPing[] {
    const text = this.mod.UTF8ToString(this.mod._cc_net_raid_team_pings_json());
    return JSON.parse(text) as NetTeamPing[];
  }

  scenarioAbi(): ScenarioAbi | null {
    return createScenarioAbi(this.mod);
  }
}

export async function createWasmSimBridge(opts?: WasmBridgeOptions): Promise<SimBridge> {
  const mod = await loadCombatCoreModule(opts);
  return new WasmSimBridge(mod);
}
