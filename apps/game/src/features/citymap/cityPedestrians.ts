import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import type { City, CityProp, CityStreet } from "./cityGen";
import type { HumanPresenceSystem } from "../testbus/openworld/simulation/humanPresence";
import type { SaigonTrafficManager } from "../testbus/openworld/traffic";
import type { PedestrianActivity, PedestrianAxis, PedestrianStaticObstacle, PedestrianWaypoint, SmartPedestrianAgent } from "../testbus/openworld/traffic/pedestrianBrain";
import { upgradeHumanMaterials } from "../testbus/openworld/simulation/humanRealism";
import { disposeScene } from "../testbus/openworld/simulation/scene-kit";
import { streetClips, type StreetClips } from "../testbus/openworld/simulation/streetClips";
import type { CityTrafficExtension } from "./cityTraffic";
import { inRealWorld } from "./realWorldFootprint";

const CURB_HEIGHT = 0.17;
const WALKER_RADIUS = 0.34;
const WALKER_VIEW_RADIUS = 220;
const REAL_NPC_VISUAL_RADIUS = 46;
const DEFAULT_REAL_NPC_BUDGET = 14;
const SOFTWARE_REAL_NPC_BUDGET = 4;
const HUMAN_COLLISION_RADIUS = 20;

/** Keep a small, visible skinned-GLB LOD in software mode without restoring the full rig cost. */
export function resolveRealNpcVisualBudget(software: boolean, requested = DEFAULT_REAL_NPC_BUDGET): number {
  const budget = Math.max(0, Math.floor(Number.isFinite(requested) ? requested : DEFAULT_REAL_NPC_BUDGET));
  return software ? Math.min(budget, SOFTWARE_REAL_NPC_BUDGET) : budget;
}

const RESIDENT_MODEL_ASSETS = [
  { key: "npc-alan.optimized", file: "npc-alan.optimized.glb", vendor: false },
  { key: "npc-sofia.optimized", file: "npc-sofia.optimized.glb", vendor: false },
  { key: "npc-linmei.optimized", file: "npc-linmei.optimized.glb", vendor: false },
  { key: "manvn.optimized", file: "manvn.optimized.glb", vendor: false },
  { key: "banhmi-vendor.optimized", file: "banhmi-vendor.optimized.glb", vendor: true },
] as const;

export interface CityPedestrianSpawn {
  id: string;
  x: number;
  z: number;
  baseSpeed: number;
  canCross: boolean;
  seed: number;
  route?: readonly PedestrianWaypoint[];
  routeIndex?: number;
  routeDirection?: 1 | -1;
  crossingAxis?: PedestrianAxis;
  crossingDelay?: number;
  activity: PedestrianActivity;
}

export interface CityPedestrianPlan {
  spawns: CityPedestrianSpawn[];
  staticObstacles: PedestrianStaticObstacle[];
  walking: number;
  gathering: number;
  corridorsUsed: number;
}

export interface CityPedestrianPopulationOptions {
  software?: boolean;
  maxWalkers?: number;
  maxGathering?: number;
  /** Number of nearest walkers using real skinned NPC GLBs; the instanced crowd remains the distant LOD. */
  maxRealNpcVisuals?: number;
  humanPresence?: HumanPresenceSystem;
}

interface SidewalkCorridor {
  street: CityStreet;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
  axis: PedestrianAxis;
  sidewalkOffset: number;
}

interface SidewalkSegment {
  corridor: SidewalkCorridor;
  side: -1 | 1;
  from: number;
  to: number;
}

interface PresenceProxy {
  object: THREE.Object3D;
  unregister: () => void;
}

interface ResidentTemplate {
  key: string;
  vendor: boolean;
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
  clips: StreetClips;
}

interface ResidentVisual {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  walkAction?: THREE.AnimationAction;
  idleAction?: THREE.AnimationAction;
  walkSpeed: number;
  moving: boolean;
}

const CLOTHES = ["#a84432", "#355a72", "#7a5a43", "#55775b", "#49475b", "#b28a45", "#d4d1c5", "#793e60", "#567d8f"];
const TROUSERS = ["#343a43", "#4b4841", "#555c63", "#373a35", "#62544b", "#343a57"];
const SKIN = ["#f0c5a0", "#d9a47e", "#bd825d", "#e2b38d", "#a96d4c"];

function hash(value: string | number): number {
  const text = String(value);
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function sidewalkWidth(street: CityStreet): number {
  return street.klass === "avenue" ? 2.8 : street.klass === "alley" ? 0.45 : 1.6;
}

function isWalkable(city: City, x: number, z: number): boolean {
  const i = Math.floor((x - city.frame.x0) / city.walk.step);
  const j = Math.floor((z - city.frame.z0) / city.walk.step);
  if (i < 0 || j < 0 || i >= city.walk.nx || j >= city.walk.nz) return false;
  return city.walk.cells[j * city.walk.nx + i] === 0;
}

function makeCorridor(street: CityStreet): SidewalkCorridor | null {
  if (street.insideBlock || street.points.length !== 2 || street.widthM < 6) return null;
  if (street.klass !== "avenue" && street.klass !== "street" && street.klass !== "bridge") return null;
  const [a, b] = street.points;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 48 || Math.min(Math.abs(dx), Math.abs(dz)) > 0.75) return null;
  const tx = dx / length;
  const tz = dz / length;
  return {
    street,
    ax: a[0],
    az: a[1],
    bx: b[0],
    bz: b[1],
    tx,
    tz,
    nx: -tz,
    nz: tx,
    length,
    axis: Math.abs(dx) >= Math.abs(dz) ? "ew" : "ns",
    sidewalkOffset: street.widthM / 2 + sidewalkWidth(street) / 2 + 0.05,
  };
}

function sidewalkPoint(corridor: SidewalkCorridor, along: number, side: -1 | 1): PedestrianWaypoint {
  const s = Math.max(0, Math.min(corridor.length, along));
  return {
    x: corridor.ax + corridor.tx * s + corridor.nx * corridor.sidewalkOffset * side,
    z: corridor.az + corridor.tz * s + corridor.nz * corridor.sidewalkOffset * side,
  };
}

function sidewalkPathClear(city: City, corridor: SidewalkCorridor, side: -1 | 1, from: number, to: number): boolean {
  const samples = Math.max(2, Math.ceil((to - from) / 2));
  for (let i = 0; i <= samples; i += 1) {
    const p = sidewalkPoint(corridor, from + ((to - from) * i) / samples, side);
    if (!isWalkable(city, p.x, p.z) || inRealWorld(p.x, p.z, 1.8)) return false;
  }
  return true;
}

/** Split a road's sidewalk at map-owned footprints instead of discarding an otherwise usable street. */
function collectSidewalkSegments(city: City, corridors: readonly SidewalkCorridor[]): SidewalkSegment[] {
  const segments: SidewalkSegment[] = [];
  const sampleStep = 2.5;
  const minimumLength = 22;

  for (const corridor of corridors) {
    const trim = Math.min(7, corridor.length * 0.08);
    const first = trim;
    const last = corridor.length - trim;
    if (last - first < minimumLength + sampleStep * 3) continue;

    for (const side of [-1, 1] as const) {
      let runStart: number | null = null;
      let runEnd = first;
      const commitRun = () => {
        if (runStart === null) return;
        // Keep agents away from a blocked sample cell at either end of a usable sidewalk section.
        const from = runStart + sampleStep;
        const to = runEnd - sampleStep;
        if (to - from >= minimumLength && sidewalkPathClear(city, corridor, side, from, to)) {
          segments.push({ corridor, side, from, to });
        }
        runStart = null;
      };

      const sampleCount = Math.ceil((last - first) / sampleStep);
      for (let i = 0; i <= sampleCount; i += 1) {
        const along = Math.min(last, first + i * sampleStep);
        const point = sidewalkPoint(corridor, along, side);
        const clear = isWalkable(city, point.x, point.z) && !inRealWorld(point.x, point.z, 1.8);
        if (clear) {
          if (runStart === null) runStart = along;
          runEnd = along;
        } else {
          commitRun();
        }
      }
      commitRun();
    }
  }
  return segments;
}

function nearestSidewalk(city: City, corridors: readonly SidewalkCorridor[], x: number, z: number): {
  point: PedestrianWaypoint;
  corridor: SidewalkCorridor;
} | null {
  let best: { point: PedestrianWaypoint; corridor: SidewalkCorridor; distance: number } | null = null;
  for (const corridor of corridors) {
    const vx = x - corridor.ax;
    const vz = z - corridor.az;
    const along = Math.max(7, Math.min(corridor.length - 7, vx * corridor.tx + vz * corridor.tz));
    const centerX = corridor.ax + corridor.tx * along;
    const centerZ = corridor.az + corridor.tz * along;
    const sideDot = (x - centerX) * corridor.nx + (z - centerZ) * corridor.nz;
    const firstSide: -1 | 1 = sideDot < 0 ? -1 : 1;
    for (const side of [firstSide, firstSide === 1 ? -1 : 1] as const) {
      const point = sidewalkPoint(corridor, along, side);
      const distance = Math.hypot(point.x - x, point.z - z);
      if (distance > 36 || !isWalkable(city, point.x, point.z) || inRealWorld(point.x, point.z, 1.8)) continue;
      if (!best || distance < best.distance) best = { point, corridor, distance };
    }
  }
  return best ? { point: best.point, corridor: best.corridor } : null;
}

function makeStaticObstacles(city: City): PedestrianStaticObstacle[] {
  const obstacles: PedestrianStaticObstacle[] = [];
  for (const building of city.buildings) {
    if (building.walkable) continue;
    obstacles.push({
      id: `building:${building.id}`,
      x0: building.x0,
      x1: building.x1,
      z0: building.z0,
      z1: building.z1,
    });
  }
  const radiusByKind: Record<CityProp["kind"], number> = {
    tree: 0.68,
    lamp: 0.28,
    bin: 0.36,
    moto: 0.9,
    stall: 0.82,
    sign: 0.32,
    cone: 0.24,
    hoarding: 0.85,
    tank: 0.48,
    clothes: 0.72,
    shrine: 0.68,
  };
  city.props.forEach((prop, index) => {
    const r = radiusByKind[prop.kind];
    obstacles.push({
      id: `prop:${index}`,
      x0: prop.x - r,
      x1: prop.x + r,
      z0: prop.z - r,
      z1: prop.z + r,
    });
  });
  return obstacles;
}

/** Pure placement plan: easy to validate without WebGL or starting a second simulation. */
export function buildCityPedestrianPlan(
  city: City,
  extension: CityTrafficExtension,
  options: Pick<CityPedestrianPopulationOptions, "software" | "maxWalkers" | "maxGathering"> = {},
): CityPedestrianPlan {
  const software = Boolean(options.software);
  const walkerLimit = Math.max(0, Math.floor(options.maxWalkers ?? (software ? 78 : 150)));
  const gatheringLimit = Math.max(0, Math.floor(options.maxGathering ?? (software ? 18 : 36)));
  const streetById = new Map(city.streets.map((street) => [street.id, street]));
  const corridors = extension.corridorStreetIds
    .map((id) => streetById.get(id))
    .filter((street): street is CityStreet => Boolean(street))
    .map(makeCorridor)
    .filter((corridor): corridor is SidewalkCorridor => corridor !== null);
  const sidewalkSegments = collectSidewalkSegments(city, corridors);
  const corridorsUsed = new Set(sidewalkSegments.map((segment) => segment.corridor.street.id)).size;
  const spawns: CityPedestrianSpawn[] = [];
  let walking = 0;

  if (sidewalkSegments.length && walkerLimit) {
    const allocation = new Array<number>(sidewalkSegments.length).fill(0);
    const segmentForWalker = (i: number) =>
      Math.min(sidewalkSegments.length - 1, Math.floor(((i + 0.5) * sidewalkSegments.length) / walkerLimit));
    for (let i = 0; i < walkerLimit; i += 1) allocation[segmentForWalker(i)] += 1;
    const ordinal = new Array<number>(sidewalkSegments.length).fill(0);

    for (let i = 0; i < walkerLimit; i += 1) {
      const segmentIndex = segmentForWalker(i);
      const segment = sidewalkSegments[segmentIndex];
      const { corridor, side, from, to } = segment;
      const localOrdinal = ordinal[segmentIndex]++;
      const segmentCount = allocation[segmentIndex];
      const seed = hash(`walk:${corridor.street.id}:${side}:${segmentIndex}:${localOrdinal}`);
      const evenPosition = (localOrdinal + 0.5) / segmentCount;
      const jitter = (((seed >>> 8) % 1000) / 999 - 0.5) * Math.min(0.16, 0.32 / segmentCount);
      const positionT = Math.max(0.12, Math.min(0.88, evenPosition + jitter));
      const route = [sidewalkPoint(corridor, from, side), sidewalkPoint(corridor, to, side)];
      const x = route[0].x + (route[1].x - route[0].x) * positionT;
      const z = route[0].z + (route[1].z - route[0].z) * positionT;
      if (!isWalkable(city, x, z) || inRealWorld(x, z, 1.8)) continue;

      const routeIndex: 0 | 1 = positionT < 0.5 ? 0 : 1;
      spawns.push({
        id: `CITY_WALK_${i}`,
        x,
        z,
        baseSpeed: 0.78 + ((seed >>> 20) % 6) * 0.09,
        canCross: true,
        seed: 1000 + i,
        route,
        routeIndex,
        routeDirection: routeIndex === 0 ? 1 : -1,
        crossingAxis: corridor.axis,
        crossingDelay: 2 + (i % 7),
        activity: "walking",
      });
      walking += 1;
    }
  }

  let gathering = 0;
  const activityBudget = gatheringLimit;
  if (activityBudget >= 2) {
    const stallSites = city.props
      .filter((prop) => prop.kind === "stall" && !inRealWorld(prop.x, prop.z, 2))
      .map((prop, index) => ({ prop, key: hash(`stall:${index}:${prop.x}:${prop.z}`) }))
      .sort((a, b) => a.key - b.key);
    const poiSites = city.pois
      .filter((poi) => poi.tier === "shop" || poi.tier === "venue")
      .map((poi) => ({ poi, key: hash(`poi:${poi.id}`) }))
      .sort((a, b) => a.key - b.key);
    let groupIndex = 0;

    const addGroup = (anchor: { x: number; z: number }, activityA: PedestrianActivity, activityB: PedestrianActivity, seed: number): boolean => {
      const spot = nearestSidewalk(city, corridors, anchor.x, anchor.z);
      if (!spot) return false;
      const { point, corridor } = spot;
      const tangentOffset = 0.72;
      const candidates = [
        { x: point.x - corridor.tx * tangentOffset, z: point.z - corridor.tz * tangentOffset },
        { x: point.x + corridor.tx * tangentOffset, z: point.z + corridor.tz * tangentOffset },
      ];
      const first = isWalkable(city, candidates[0].x, candidates[0].z) ? candidates[0] : point;
      const second = isWalkable(city, candidates[1].x, candidates[1].z) ? candidates[1] : point;
      spawns.push({
        id: `CITY_GATHER_${groupIndex}_A`,
        x: first.x,
        z: first.z,
        baseSpeed: 0,
        canCross: false,
        seed: 5000 + seed,
        activity: activityA,
      });
      spawns.push({
        id: `CITY_GATHER_${groupIndex}_B`,
        x: second.x,
        z: second.z,
        baseSpeed: 0,
        canCross: false,
        seed: 5100 + seed,
        activity: activityB,
      });
      groupIndex += 1;
      gathering += 2;
      return true;
    };

    // Some stalls/POIs sit inside a block with no usable sidewalk within reach. Try the remaining
    // deterministic sites rather than silently losing part of the configured gathering budget.
    for (let i = 0; i < stallSites.length && gathering < activityBudget; i += 1) {
      const prop = stallSites[i].prop;
      addGroup(prop, "vendor", i % 3 === 0 ? "queue" : "talking", i);
    }
    for (let i = 0; i < poiSites.length && gathering < activityBudget; i += 1) {
      const poi = poiSites[i].poi;
      addGroup(poi, "talking", i % 2 === 0 ? "phone" : "queue", 100 + i);
    }
  }

  return {
    spawns,
    staticObstacles: makeStaticObstacles(city),
    walking,
    gathering,
    corridorsUsed,
  };
}

/** Instanced city crowd visuals + collision proxies; movement and crosswalk decisions stay in TrafficManager. */
export class CityPedestrianPopulation {
  readonly root = new THREE.Group();
  readonly plan: CityPedestrianPlan;
  private readonly traffic: SaigonTrafficManager;
  private readonly presence?: HumanPresenceSystem;
  private readonly agents: SmartPedestrianAgent[];
  private readonly instanceMeshes: THREE.InstancedMesh[] = [];
  private readonly collisionRoot = new THREE.Group();
  private readonly realNpcVisuals = new Map<string, ResidentVisual>();
  private residentTemplates: ResidentTemplate[] = [];
  private readonly maxRealNpcVisuals: number;
  private readonly npcVisualsEnabled: boolean;
  private readonly software: boolean;
  private readonly presenceProxies = new Map<string, PresenceProxy>();
  private readonly visibleIds = new Set<string>();
  private readonly seeds = new Map<string, number>();
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private time = 0;
  private disposed = false;

  constructor(
    traffic: SaigonTrafficManager,
    city: City,
    extension: CityTrafficExtension,
    parent: THREE.Object3D,
    options: CityPedestrianPopulationOptions = {},
  ) {
    this.traffic = traffic;
    this.presence = options.humanPresence;
    this.software = Boolean(options.software);
    this.maxRealNpcVisuals = resolveRealNpcVisualBudget(
      this.software,
      options.maxRealNpcVisuals ?? DEFAULT_REAL_NPC_BUDGET,
    );
    this.npcVisualsEnabled = this.maxRealNpcVisuals > 0;
    this.plan = buildCityPedestrianPlan(city, extension, options);
    this.root.name = "saigon-city-pedestrian-life";
    this.collisionRoot.name = "saigon-city-pedestrian-colliders";
    this.root.add(this.collisionRoot);
    this.traffic.pedestrians.registerStaticObstacles(this.plan.staticObstacles);
    this.agents = this.plan.spawns.map((spawn) => {
      this.seeds.set(spawn.id, spawn.seed);
      return this.traffic.pedestrians.registerSidewalkWalker(spawn);
    });
    this.createInstancedVisuals(this.software);
    parent.add(this.root);
    if (this.npcVisualsEnabled) void this.loadResidentTemplates();
  }

  get count(): number {
    return this.agents.length;
  }

  get walkingCount(): number {
    return this.plan.walking;
  }

  get gatheringCount(): number {
    return this.plan.gathering;
  }

  get realNpcVisualCount(): number {
    return this.realNpcVisuals.size;
  }

  get activeCollisionCount(): number {
    return this.presenceProxies.size;
  }

  update(dt: number, cameraX: number, cameraZ: number): void {
    if (this.disposed) return;
    this.time += Math.min(0.05, Math.max(0, dt));
    const visible: SmartPedestrianAgent[] = [];
    const distances = new Map<string, number>();

    for (const agent of this.agents) {
      const distanceSq = (agent.x - cameraX) ** 2 + (agent.z - cameraZ) ** 2;
      distances.set(agent.id, distanceSq);
      const wasVisible = this.visibleIds.has(agent.id);
      const threshold = wasVisible ? WALKER_VIEW_RADIUS + 28 : WALKER_VIEW_RADIUS;
      const isVisible = distanceSq <= threshold * threshold;
      if (isVisible) {
        this.visibleIds.add(agent.id);
        visible.push(agent);
      } else {
        this.visibleIds.delete(agent.id);
      }
      this.updatePresenceProxy(agent, distanceSq);
    }

    this.updateResidentVisuals(visible, distances, dt);
    this.writeInstances(visible.filter((agent) => !this.realNpcVisuals.has(agent.id)));
    if (this.presenceProxies.size) this.root.updateMatrixWorld(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const agent of this.agents) {
      this.traffic.pedestrians.unregisterSidewalkWalker(agent.id);
      this.presenceProxies.get(agent.id)?.unregister();
    }
    this.presenceProxies.clear();
    for (const visual of this.realNpcVisuals.values()) {
      visual.mixer.stopAllAction();
      visual.root.removeFromParent();
    }
    this.realNpcVisuals.clear();
    for (const template of this.residentTemplates) disposeScene(template.scene);
    this.residentTemplates = [];
    this.traffic.pedestrians.registerStaticObstacles([]);
    for (const mesh of this.instanceMeshes) {
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material) => material.dispose());
    }
    this.root.removeFromParent();
    this.root.clear();
  }

  private async loadResidentTemplates(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const loaded = (await Promise.all(RESIDENT_MODEL_ASSETS.map(async (asset) => {
      try {
        const gltf = await loader.loadAsync(`/assets/testbus/ow/models/${asset.file}`);
        return { asset, gltf };
      } catch (error) {
        console.warn(`[citymap] không tải được resident GLB ${asset.file}`, error);
        return null;
      }
    }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    if (this.disposed) {
      loaded.forEach(({ gltf }) => disposeScene(gltf.scene));
      return;
    }

    const templates: ResidentTemplate[] = [];
    for (const { asset, gltf } of loaded) {
      const clips = await streetClips(asset.key, gltf.scene, gltf.animations);
      if (this.disposed) {
        loaded.forEach(({ gltf: loadedScene }) => disposeScene(loadedScene.scene));
        return;
      }
      upgradeHumanMaterials(gltf.scene);
      gltf.scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.castShadow = !this.software;
        node.receiveShadow = false;
      });
      templates.push({ key: asset.key, vendor: asset.vendor, scene: gltf.scene, animations: gltf.animations, clips });
    }
    if (!templates.length) {
      console.warn("[citymap] không có resident GLB nào tải được; giữ crowd instanced làm fallback");
      return;
    }
    this.residentTemplates = templates;
  }

  private updateResidentVisuals(
    visible: readonly SmartPedestrianAgent[],
    distances: ReadonlyMap<string, number>,
    dt: number,
  ): void {
    if (!this.npcVisualsEnabled || !this.residentTemplates.length) return;
    const candidates = visible
      .filter((agent) => {
        const oldRadius = this.realNpcVisuals.has(agent.id) ? REAL_NPC_VISUAL_RADIUS + 8 : REAL_NPC_VISUAL_RADIUS;
        return (distances.get(agent.id) ?? Number.POSITIVE_INFINITY) <= oldRadius * oldRadius;
      })
      .sort((a, b) => (distances.get(a.id) ?? Infinity) - (distances.get(b.id) ?? Infinity))
      .slice(0, this.maxRealNpcVisuals);
    const selected = new Set(candidates.map((agent) => agent.id));

    for (const [id, visual] of this.realNpcVisuals) {
      if (selected.has(id)) continue;
      visual.mixer.stopAllAction();
      visual.root.removeFromParent();
      this.realNpcVisuals.delete(id);
    }

    for (const agent of candidates) {
      let visual = this.realNpcVisuals.get(agent.id);
      if (!visual) {
        const created = this.createResidentVisual(agent);
        if (!created) continue;
        visual = created;
        this.realNpcVisuals.set(agent.id, visual);
      }
      visual.root.position.set(agent.x, CURB_HEIGHT, agent.z);
      visual.root.rotation.y = agent.yaw;
      visual.root.visible = true;

      const moving = agent.activity === "walking" && agent.speed > 0.12;
      if (moving !== visual.moving) {
        if (moving && visual.walkAction) {
          visual.walkAction.reset().fadeIn(0.18).play();
          visual.idleAction?.fadeOut(0.18);
        } else {
          visual.idleAction?.reset().fadeIn(0.22).play();
          visual.walkAction?.fadeOut(0.22);
        }
        visual.moving = moving && Boolean(visual.walkAction);
      }
      if (visual.walkAction) {
        visual.walkAction.timeScale = Math.max(0.15, Math.min(2.2, agent.speed / visual.walkSpeed));
      }
      visual.mixer.update(Math.min(0.05, Math.max(0, dt)));
    }
  }

  private createResidentVisual(agent: SmartPedestrianAgent): ResidentVisual | null {
    const vendorTemplates = this.residentTemplates.filter((template) => template.vendor);
    const residentTemplates = this.residentTemplates.filter((template) => !template.vendor);
    const options = agent.activity === "vendor" && vendorTemplates.length ? vendorTemplates : residentTemplates;
    const pool = options.length ? options : this.residentTemplates;
    if (!pool.length) return null;
    const seed = this.seeds.get(agent.id) ?? hash(agent.id);
    const template = pool[seed % pool.length];
    const model = cloneSkinned(template.scene);
    const bounds = new THREE.Box3().setFromObject(model, true);
    const size = bounds.getSize(new THREE.Vector3());
    const targetHeight = template.vendor ? 1.55 : 1.58 + ((seed >>> 5) % 5) * 0.04;
    const scale = targetHeight / Math.max(size.y, 0.1);
    const center = bounds.getCenter(new THREE.Vector3());
    model.scale.multiplyScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = !this.software;
      node.receiveShadow = false;
    });

    const root = new THREE.Group();
    root.name = `city-real-npc-${agent.id}`;
    root.userData.asset = template.key;
    root.position.set(agent.x, CURB_HEIGHT, agent.z);
    root.rotation.y = agent.yaw;
    root.add(model);
    this.root.add(root);

    const mixer = new THREE.AnimationMixer(model);
    const walkClip = template.clips.walk;
    const idleClip = template.clips.idle ?? template.animations.find((clip) => /idle/i.test(clip.name));
    const walkAction = walkClip ? mixer.clipAction(walkClip) : undefined;
    const idleAction = idleClip ? mixer.clipAction(idleClip) : undefined;
    if (walkAction) walkAction.setLoop(THREE.LoopRepeat, Infinity).play().setEffectiveWeight(0);
    if (idleAction) idleAction.setLoop(THREE.LoopRepeat, Infinity).play().setEffectiveWeight(1);
    return {
      root,
      mixer,
      walkAction,
      idleAction,
      walkSpeed: Math.max(0.25, template.clips.walkSpeedAt(targetHeight)),
      moving: false,
    };
  }

  private createInstancedVisuals(software: boolean): void {
    const count = this.agents.length;
    if (!count) return;
    const torsoGeometry = new THREE.CapsuleGeometry(0.17, 0.38, 3, 7);
    const headGeometry = new THREE.SphereGeometry(0.105, 9, 7);
    const legGeometry = new THREE.CapsuleGeometry(0.055, 0.44, 3, 6);
    const armGeometry = new THREE.CapsuleGeometry(0.043, 0.38, 3, 6);
    const torsoMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    const headMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0 });
    const pantsMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    const armMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    const torso = new THREE.InstancedMesh(torsoGeometry, torsoMaterial, count);
    const head = new THREE.InstancedMesh(headGeometry, headMaterial, count);
    const legs = new THREE.InstancedMesh(legGeometry, pantsMaterial, count * 2);
    const arms = new THREE.InstancedMesh(armGeometry, armMaterial, count * 2);
    torso.name = "city-crowd-torsos";
    head.name = "city-crowd-heads";
    legs.name = "city-crowd-legs";
    arms.name = "city-crowd-arms";
    for (const mesh of [torso, head, legs, arms]) {
      mesh.frustumCulled = false;
      mesh.castShadow = !software && mesh === torso;
      mesh.receiveShadow = false;
      this.root.add(mesh);
      this.instanceMeshes.push(mesh);
    }

    this.writeInstances(this.agents);
  }

  private writeInstances(agents: readonly SmartPedestrianAgent[]): void {
    const [torso, head, legs, arms] = this.instanceMeshes;
    if (!torso || !head || !legs || !arms) return;
    const stride = new THREE.Vector3();
    let limbIndex = 0;

    agents.forEach((agent, index) => {
      const moving = agent.activity === "walking" && agent.speed > 0.12;
      const seed = this.seeds.get(agent.id) ?? index;
      torso.setColorAt(index, this.color.set(CLOTHES[seed % CLOTHES.length]));
      head.setColorAt(index, this.color.set(SKIN[(seed >>> 3) % SKIN.length]));
      const phase = this.time * (2.4 + agent.speed * 2.2) + (seed % 97) * 0.17;
      const step = moving ? Math.sin(phase) * 0.34 : 0;
      const yaw = agent.yaw;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const forwardX = Math.sin(yaw);
      const forwardZ = Math.cos(yaw);

      this.dummy.position.set(agent.x, CURB_HEIGHT + 0.99, agent.z);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      torso.setMatrixAt(index, this.dummy.matrix);

      this.dummy.position.set(agent.x, CURB_HEIGHT + 1.48, agent.z);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.updateMatrix();
      head.setMatrixAt(index, this.dummy.matrix);

      let armGesture = 0;
      if (agent.activity === "talking") armGesture = Math.sin(this.time * 2.8 + seed) * 0.2;
      else if (agent.activity === "vendor") armGesture = Math.sin(this.time * 1.9 + seed) * 0.28;
      else if (agent.activity === "phone") armGesture = -0.62;

      for (let side = 0; side < 2; side += 1) {
        const sign = side === 0 ? -1 : 1;
        const legSwing = side === 0 ? step : -step;
        stride.set(
          rightX * sign * 0.095 + forwardX * Math.sin(legSwing) * 0.085,
          0,
          rightZ * sign * 0.095 + forwardZ * Math.sin(legSwing) * 0.085,
        );
        this.dummy.position.set(agent.x + stride.x, CURB_HEIGHT + 0.275, agent.z + stride.z);
        this.dummy.rotation.set(legSwing, yaw, 0, "YXZ");
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        legs.setColorAt(limbIndex, this.color.set(TROUSERS[(seed >>> 6) % TROUSERS.length]));
        legs.setMatrixAt(limbIndex, this.dummy.matrix);

        const armSwing = moving ? -legSwing * 0.62 : armGesture;
        const armZ = agent.activity === "phone" && side === 1 ? 0.12 : 0;
        stride.set(rightX * sign * 0.22, 0, rightZ * sign * 0.22 + forwardZ * armZ);
        this.dummy.position.set(agent.x + stride.x, CURB_HEIGHT + 0.98, agent.z + stride.z);
        this.dummy.rotation.set(armSwing, yaw, side === 0 ? 0.08 : -0.08, "YXZ");
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        arms.setColorAt(limbIndex, this.color.set(CLOTHES[seed % CLOTHES.length]));
        arms.setMatrixAt(limbIndex, this.dummy.matrix);
        limbIndex += 1;
      }
    });

    torso.count = agents.length;
    head.count = agents.length;
    legs.count = limbIndex;
    arms.count = limbIndex;
    for (const mesh of [torso, head, legs, arms]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private updatePresenceProxy(agent: SmartPedestrianAgent, distanceSq: number): void {
    if (!this.presence) return;
    const existing = this.presenceProxies.get(agent.id);
    const threshold = existing ? HUMAN_COLLISION_RADIUS + 5 : HUMAN_COLLISION_RADIUS;
    if (distanceSq > threshold * threshold) {
      if (existing) {
        existing.unregister();
        existing.object.removeFromParent();
        this.presenceProxies.delete(agent.id);
      }
      return;
    }
    if (!existing) {
      const object = new THREE.Object3D();
      object.name = `city-human-collider-${agent.id}`;
      this.collisionRoot.add(object);
      const unregister = this.presence.register({
        id: `presence:${agent.id}`,
        label: { en: "Street Resident", vi: "Người đi đường" },
        object,
        radius: WALKER_RADIUS,
        canSidestep: true,
        onBump: (dx, dz, strength) => {
          agent.vx += dx * strength * 0.42;
          agent.vz += dz * strength * 0.42;
        },
      });
      this.presenceProxies.set(agent.id, { object, unregister });
    }
    const proxy = this.presenceProxies.get(agent.id)?.object;
    if (proxy) proxy.position.set(agent.x, CURB_HEIGHT, agent.z);
  }
}

export function addCityPedestrianPopulation(
  traffic: SaigonTrafficManager,
  city: City,
  extension: CityTrafficExtension,
  parent: THREE.Object3D,
  options: CityPedestrianPopulationOptions = {},
): CityPedestrianPopulation {
  return new CityPedestrianPopulation(traffic, city, extension, parent, options);
}
