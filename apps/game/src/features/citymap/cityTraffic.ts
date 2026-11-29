/**
 * GIAO THÔNG LAN RA PHỐ THỦ TỤC — kế thừa bộ mô phỏng của map chuẩn, không dựng bộ thứ hai.
 *
 * `features/testbus/openworld/traffic` đã có đủ luật: đèn QCVN 41:2024, ACC/IDM+, sublane Sài Gòn,
 * OBB/SAT, người qua đường, còi, LOD 3 tầng. Đường thành phố được góp vào **chính** đồ thị đó:
 * các trục thẳng sạch khỏi map dựng tay được chia đoạn ở ngã tư thật, có pha đèn và cung rẽ,
 * còn hai đầu tuyến vẫn quay đầu. Xe chạy trên phố thủ tục vì vậy dùng nguyên bộ mô phỏng của game.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { City, CityStreet } from './cityGen';
import type { SaigonRoadGraph } from '../testbus/openworld/traffic/roadGraph';
import type { SaigonTrafficManager } from '../testbus/openworld/traffic';
import { wheelRadius, wheelSpinSigns } from '../testbus/openworld/simulation/vehicleCrew';
import { CITY_AVENUE_MEDIAN_WIDTH_M, CITY_AVENUE_WIDTH } from './roadSpec';
import { REAL_WORLD_BUILD_MARGIN_M, REAL_WORLD_MARGIN_M, REAL_WORLD_RECTS, inRealWorld } from './realWorldFootprint';

export interface CityTrafficExtension {
  /** Tuyến phố thủ tục đã góp vào đồ thị (mỗi trục có thể bị chia thành nhiều cạnh). */
  corridors: number;
  /** Stable source street IDs covered by this graph extension (used for sidewalk/NPC placement). */
  corridorStreetIds: string[];
  /** Cạnh một chiều trên phố thủ tục — id dùng để gọi `spawnVehicle`. */
  edgeIds: string[];
  /** All city junction/terminal IDs; register these so IntersectionManager can reserve unsignalized turns too. */
  intersectionIds: string[];
  /** Four-approach junctions with signal phases; the visual builder only receives these IDs. */
  signalizedIntersectionIds: string[];
  /** Zebra crossings attached to the same intersection, signal and vehicle-yield graph. */
  crosswalkIds: string[];
  /** Road-following graph link between the fixed Bus 06 terminus and the generated Lý Thái Tổ corridor. */
  bus06Connector: {
    streetId: string;
    approachNodeId: string;
    edgeIds: [string, string];
    cityEdgeIds: [string, string];
    outboundPath: Array<{ x: number; z: number }>;
    returnPath: Array<{ x: number; z: number }>;
  } | null;
}

type StreetAxis = "ew" | "ns";

interface StreetCandidate {
  st: CityStreet;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  tx: number;
  tz: number;
  axis: StreetAxis;
  len: number;
  dist: number;
  trim: number;
}

interface CityCrossing {
  id: string;
  x: number;
  z: number;
  roads: Set<number>;
}

interface RouteNode {
  id: string;
  x: number;
  z: number;
  along: number;
  stopOffset: number;
}

const axisOf = (dx: number, dz: number): StreetAxis => (Math.abs(dx) >= Math.abs(dz) ? "ew" : "ns");
const sidewalkWidthOf = (street: CityStreet): number => (street.klass === "avenue" ? 2.8 : street.klass === "alley" ? 0.45 : 1.6);
const MIN_CITY_EDGE_M = 24;
const SIGNAL_CLEARANCE_M = REAL_WORLD_BUILD_MARGIN_M + 20;
const MOTO_HALF_WIDTH_M = 0.44;
const MEDIAN_MOTO_CLEARANCE_M = 0.6;

function motoLateralRange(street: CityStreet, carriage: number): [number, number] {
  let maxOffset = carriage * 0.42;
  if (street.klass === "avenue" && street.widthM >= CITY_AVENUE_WIDTH - 1e-6) {
    // Each avenue carriageway is centered one quarter of the full corridor from its centerline.
    // Reserve enough room at its inner edge for a 0.44 m-half-width motorbike plus 0.6 m clearance
    // from the physical 1.2 m centre island; the former symmetric 0.42 range left only 6 cm.
    const medianSafeOffset =
      street.widthM / 4 - CITY_AVENUE_MEDIAN_WIDTH_M / 2 - MOTO_HALF_WIDTH_M - MEDIAN_MOTO_CLEARANCE_M;
    maxOffset = Math.min(maxOffset, Math.max(0, medianSafeOffset));
  }
  return [-maxOffset, maxOffset];
}

function lengthOf(st: CityStreet): number {
  let len = 0;
  for (let i = 1; i < st.points.length; i += 1) {
    len += Math.hypot(st.points[i][0] - st.points[i - 1][0], st.points[i][1] - st.points[i - 1][1]);
  }
  return len;
}

function pointSegmentDistance(x: number, z: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const denom = dx * dx + dz * dz;
  const t = denom > 1e-9 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / denom)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/** Build a clipped, real-street approach from the Bus 06 south terminus without duplicating map-owned road. */
function makeBus06Approach(city: City, graph: SaigonRoadGraph, near: { x: number; z: number }): StreetCandidate | null {
  const southbound = graph.edges.get("LTT_S_SB");
  const terminus = graph.intersections.get("END_LTT_S")?.center;
  if (!southbound || !terminus) return null;

  const source = city.streets
    .filter((street) => street.name === "Lý Thái Tổ" && street.klass === "avenue" && !street.insideBlock && street.points.length === 2)
    .map((street) => ({ street, distance: pointSegmentDistance(terminus.x, terminus.z, street.points[0], street.points[1]) }))
    .sort((a, b) => a.distance - b.distance)[0];
  if (!source || source.distance > source.street.widthM / 2 + REAL_WORLD_MARGIN_M) return null;

  const street = source.street;
  const [a, b] = street.points;
  if (Math.abs(a[0] - b[0]) > 0.75) return null;
  const x = (a[0] + b[0]) / 2;
  const clearance = street.widthM / 2 + REAL_WORLD_MARGIN_M;
  const zMin = Math.min(a[1], b[1]);
  const zMax = Math.max(a[1], b[1]);
  const blocked = REAL_WORLD_RECTS
    .filter((r) => x >= r.x0 - clearance && x <= r.x1 + clearance)
    .map((r) => [Math.max(zMin, r.z0 - clearance), Math.min(zMax, r.z1 + clearance)] as [number, number])
    .filter(([lo, hi]) => hi > lo)
    .sort((u, v) => u[0] - v[0]);
  const merged: Array<[number, number]> = [];
  for (const interval of blocked) {
    const last = merged.at(-1);
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
    else merged.push([...interval]);
  }

  const safeIntervals: Array<[number, number]> = [];
  let cursor = zMin;
  for (const [lo, hi] of merged) {
    if (lo - cursor > 1) safeIntervals.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (zMax - cursor > 1) safeIntervals.push([cursor, zMax]);

  // The nearest safe interval must also have room for at least one useful city-road segment.
  const options = safeIntervals
    .map(([lo, hi]) => {
      const routeZ = terminus.z;
      if (routeZ < lo) return { start: lo + 0.5, end: hi - 0.5, distance: lo - routeZ };
      if (routeZ > hi) return { start: hi - 0.5, end: lo + 0.5, distance: routeZ - hi };
      // If the terminus itself lies in a safe interval, continue toward its farther end.
      return routeZ - lo >= hi - routeZ
        ? { start: routeZ, end: lo + 0.5, distance: 0 }
        : { start: routeZ, end: hi - 0.5, distance: 0 };
    })
    .filter((p) => Math.abs(p.end - p.start) >= Math.max(90, MIN_CITY_EDGE_M * 2))
    .sort((u, v) => u.distance - v.distance);
  const chosen = options[0];
  if (!chosen) return null;

  // Orient the clipped centerline from the existing route toward the open procedural network.
  const approachStreet: CityStreet = {
    ...street,
    id: `${street.id}-bus06-approach`,
    points: [[x, chosen.start], [x, chosen.end]],
  };
  if (!REAL_WORLD_RECTS.every((r) => streetGapFromRect(approachStreet, "ns", r) >= clearance - 1e-6)) return null;

  const dx = approachStreet.points[1][0] - approachStreet.points[0][0];
  const dz = approachStreet.points[1][1] - approachStreet.points[0][1];
  const len = Math.hypot(dx, dz);
  return {
    st: approachStreet,
    ax: approachStreet.points[0][0],
    az: approachStreet.points[0][1],
    bx: approachStreet.points[1][0],
    bz: approachStreet.points[1][1],
    tx: dx / len,
    tz: dz / len,
    axis: "ns",
    len,
    dist: Math.hypot(x - near.x, (chosen.start + chosen.end) / 2 - near.z),
    trim: Math.min(7, len * 0.12),
  };
}

/** Point of a real perpendicular crossing, if two orthogonal centerlines meet within both segments. */
function crossingPoint(a: StreetCandidate, b: StreetCandidate): { x: number; z: number } | null {
  if (a.axis === b.axis) return null;
  const horizontal = a.axis === "ew" ? a : b;
  const vertical = a.axis === "ns" ? a : b;
  const x = vertical.ax;
  const z = horizontal.az;
  const within = (v: number, p0: number, p1: number) => v >= Math.min(p0, p1) && v <= Math.max(p0, p1);
  return within(x, horizontal.ax, horizontal.bx) && within(z, vertical.az, vertical.bz) ? { x, z } : null;
}

/** Minimum centerline distance from one orthogonal street segment to a protected rectangle. */
function streetGapFromRect(st: CityStreet, axis: StreetAxis, rect: (typeof REAL_WORLD_RECTS)[number]): number {
  const [a, b] = [st.points[0], st.points[st.points.length - 1]];
  if (axis === "ew") {
    const dx = Math.max(rect.x0 - Math.max(a[0], b[0]), 0, Math.min(a[0], b[0]) - rect.x1);
    const dz = Math.max(rect.z0 - a[1], 0, a[1] - rect.z1);
    return Math.hypot(dx, dz);
  }
  const dx = Math.max(rect.x0 - a[0], 0, a[0] - rect.x1);
  const dz = Math.max(rect.z0 - Math.max(a[1], b[1]), 0, Math.min(a[1], b[1]) - rect.z1);
  return Math.hypot(dx, dz);
}

function cityTurnKind(from: { tx: number; tz: number }, to: { tx: number; tz: number }): "straight" | "right" | "left" | "uturn" {
  const dot = from.tx * to.tx + from.tz * to.tz;
  if (dot < -0.85) return "uturn";
  if (dot > 0.85) return "straight";
  // In the game's +Z-south coordinate frame, a positive XZ cross product is a right turn.
  return from.tx * to.tz - from.tz * to.tx > 0 ? "right" : "left";
}

/**
 * Góp toàn bộ mạng đường xe chạy được vào đồ thị giao thông của map chuẩn.
 *
 * Mặc định không giới hạn bán kính hay số tuyến: các trục thẳng, công cộng, đủ rộng cho xe được
 * chia đoạn tại những giao lộ phù hợp, gắn đèn và vạch qua đường; hai đầu cụt vẫn có cung quay đầu.
 * Chín vùng map dựng tay và hẻm trong khối được bảo vệ/loại khỏi mạng ô tô. Có thể truyền giới hạn
 * `maxCorridors`/`radiusM` chỉ cho chẩn đoán hoặc một cảnh con.
 */
export function extendTrafficGraph(
  graph: SaigonRoadGraph,
  city: City,
  options: { maxCorridors?: number; near?: { x: number; z: number }; radiusM?: number } = {},
): CityTrafficExtension {
  const maxCorridors = options.maxCorridors === undefined ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(options.maxCorridors));
  const near = options.near ?? { x: 0, z: 0 };
  const radius = options.radiusM === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.radiusM);

  const eligibleCandidates: StreetCandidate[] = city.streets
    .filter((st) => (st.klass === "avenue" || st.klass === "street" || st.klass === "bridge") && !st.insideBlock && st.points.length === 2)
    .filter((st) => st.widthM >= 6)
    .map((st) => {
      const [ax, az] = st.points[0];
      const [bx, bz] = st.points[1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = lengthOf(st);
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      return { st, ax, az, bx, bz, tx: dx / Math.max(len, 1e-6), tz: dz / Math.max(len, 1e-6), axis: axisOf(dx, dz), len, dist: Math.hypot(mx - near.x, mz - near.z), trim: Math.min(7, len * 0.12) };
    })
    // The city plan's current arterial grid uses straight orthogonal centerlines. Do not invent a
    // straight traffic edge for a bent polyline: it must be represented by real graph segments first.
    .filter((c) => Math.min(Math.abs(c.bx - c.ax), Math.abs(c.bz - c.az)) <= 0.75)
    .filter((c) => c.len >= MIN_CITY_EDGE_M * 2 && c.dist <= radius)
    .filter((c) => {
      const [ax, az] = c.st.points[0];
      const [bx, bz] = c.st.points[1];
      if (inRealWorld(ax, az, 6) || inRealWorld(bx, bz, 6) || inRealWorld((ax + bx) / 2, (az + bz) / 2, 6)) return false;
      const roadClearance = c.st.widthM / 2 + REAL_WORLD_MARGIN_M;
      return REAL_WORLD_RECTS.every((r) => streetGapFromRect(c.st, c.axis, r) >= roadClearance);
    })
    .sort((a, b) => a.dist - b.dist);

  // Reserve one of the corridor slots for an actual Lý Thái Tổ approach from Bus 06's southern
  // terminus. The full generated street overlaps map-owned geometry, so only its first clear,
  // road-following segment is added; the original 11-edge Bus 06 circuit itself stays untouched.
  let busApproach = maxCorridors >= 2 ? makeBus06Approach(city, graph, near) : null;
  if (busApproach && busApproach.dist > radius) busApproach = null;
  let ordinaryCandidates = eligibleCandidates.slice(0, busApproach ? maxCorridors - 1 : maxCorridors);
  if (busApproach) {
    const terminus = graph.intersections.get("END_LTT_S")?.center ?? near;
    const joiningRoad = eligibleCandidates
      .map((candidate) => ({ candidate, crossing: crossingPoint(busApproach!, candidate) }))
      .filter((entry): entry is { candidate: StreetCandidate; crossing: { x: number; z: number } } => entry.crossing !== null)
      .sort((a, b) => Math.hypot(a.crossing.x - terminus.x, a.crossing.z - terminus.z) - Math.hypot(b.crossing.x - terminus.x, b.crossing.z - terminus.z))[0]?.candidate;
    if (!joiningRoad) {
      busApproach = null;
      ordinaryCandidates = eligibleCandidates.slice(0, maxCorridors);
    } else if (!ordinaryCandidates.includes(joiningRoad)) {
      // Keep the nearest crossing in the selected graph even if a caller lowers maxCorridors.
      ordinaryCandidates = ordinaryCandidates.length
        ? [...ordinaryCandidates.slice(0, -1), joiningRoad].sort((a, b) => a.dist - b.dist)
        : [];
      if (!ordinaryCandidates.length) {
        busApproach = null;
        ordinaryCandidates = eligibleCandidates.slice(0, maxCorridors);
      }
    }
  }
  const candidates = busApproach ? [...ordinaryCandidates, busApproach] : ordinaryCandidates;

  // Find real perpendicular crossings among the selected city streets, but never put new signal
  // poles/arms within the protected 18 m building envelope (plus their own footprint allowance).
  const crossingByKey = new Map<string, CityCrossing>();
  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i];
    for (let j = i + 1; j < candidates.length; j += 1) {
      const b = candidates[j];
      if (a.axis === b.axis) continue;
      const horizontal = a.axis === "ew" ? a : b;
      const vertical = a.axis === "ns" ? a : b;
      const x = vertical.ax;
      const z = horizontal.az;
      const within = (v: number, p0: number, p1: number) => v >= Math.min(p0, p1) && v <= Math.max(p0, p1);
      if (!within(x, horizontal.ax, horizontal.bx) || !within(z, vertical.az, vertical.bz)) continue;
      if (inRealWorld(x, z, SIGNAL_CLEARANCE_M)) continue;

      const alongHorizontal = Math.abs(x - horizontal.ax);
      const alongVertical = Math.abs(z - vertical.az);
      const horizontalStop = vertical.st.widthM / 2 + 2.5;
      const verticalStop = horizontal.st.widthM / 2 + 2.5;
      // A true T/corner junction only has road on one side of a corridor endpoint. Keep it when
      // that side can hold a complete approach; requiring room on both sides silently disconnects
      // streets whose centerlines meet at their shared endpoint.
      const horizontalReach = Math.max(alongHorizontal, horizontal.len - alongHorizontal);
      const verticalReach = Math.max(alongVertical, vertical.len - alongVertical);
      if (horizontalReach < horizontal.trim + horizontalStop + MIN_CITY_EDGE_M) continue;
      if (verticalReach < vertical.trim + verticalStop + MIN_CITY_EDGE_M) continue;

      const key = `${Math.round(x * 10)}:${Math.round(z * 10)}`;
      const crossing = crossingByKey.get(key);
      if (crossing) {
        crossing.roads.add(i);
        crossing.roads.add(j);
      } else {
        crossingByKey.set(key, { id: "", x, z, roads: new Set([i, j]) });
      }
    }
  }
  const crossings = [...crossingByKey.values()].sort((a, b) => a.x - b.x || a.z - b.z);
  crossings.forEach((crossing, i) => { crossing.id = `CTY_J_${i}`; });

  interface PreparedRoute {
    routeNodes: RouteNode[];
    startPortal: RouteNode;
    endPortal: RouteNode;
    includeStartTerminal: boolean;
    includeEndTerminal: boolean;
  }
  const routePlans = new Map<number, PreparedRoute>();
  for (const [i, candidate] of candidates.entries()) {
    const { ax, az, bx, bz, tx, tz, len, trim } = candidate;
    const startId = `CTYN_${i}_S`;
    const endId = `CTYN_${i}_E`;
    const crossingNodes: RouteNode[] = crossings
      .filter((crossing) => crossing.roads.has(i))
      .map((crossing) => {
        const crossingWidth = Math.max(...[...crossing.roads].filter((road) => road !== i).map((road) => candidates[road].st.widthM));
        const along = (crossing.x - ax) * tx + (crossing.z - az) * tz;
        return { id: crossing.id, x: crossing.x, z: crossing.z, along, stopOffset: crossingWidth / 2 + 2.5 };
      })
      .sort((a, b) => a.along - b.along);
    const firstCrossing = crossingNodes[0];
    const lastCrossing = crossingNodes.at(-1);
    const includeStartTerminal = !firstCrossing || firstCrossing.along - trim >= firstCrossing.stopOffset + MIN_CITY_EDGE_M;
    const includeEndTerminal = !lastCrossing || len - trim - lastCrossing.along >= lastCrossing.stopOffset + MIN_CITY_EDGE_M;
    const startPortal: RouteNode = { id: startId, x: ax + tx * trim, z: az + tz * trim, along: trim, stopOffset: 0 };
    const endPortal: RouteNode = { id: endId, x: bx - tx * trim, z: bz - tz * trim, along: len - trim, stopOffset: 0 };
    const routeNodes = [
      ...(includeStartTerminal ? [startPortal] : []),
      ...crossingNodes,
      ...(includeEndTerminal ? [endPortal] : []),
    ].sort((a, b) => a.along - b.along);
    routePlans.set(i, { routeNodes, startPortal, endPortal, includeStartTerminal, includeEndTerminal });
  }

  // Count real incoming approaches after stop-line offsets. A 2- or 3-leg endpoint junction stays
  // connected but is not given a four-way traffic signal. Portals suppressed for insufficient run-up
  // are never counted, so this cannot create a visually convincing but unusable short approach.
  const crossingApproachCounts = new Map(crossings.map((crossing) => [crossing.id, 0]));
  for (const { routeNodes } of routePlans.values()) {
    for (let n = 1; n < routeNodes.length; n += 1) {
      const before = routeNodes[n - 1];
      const after = routeNodes[n];
      if (after.along - before.along - before.stopOffset - after.stopOffset < MIN_CITY_EDGE_M) continue;
      if (crossingApproachCounts.has(before.id)) crossingApproachCounts.set(before.id, crossingApproachCounts.get(before.id)! + 1);
      if (crossingApproachCounts.has(after.id)) crossingApproachCounts.set(after.id, crossingApproachCounts.get(after.id)! + 1);
    }
  }

  const nodes = new Map<string, { signalized: boolean; name: string; terminal: boolean }>();
  const edgeIds: string[] = [];
  const speedFor = (st: CityStreet) => st.klass === "avenue" || st.klass === "bridge" ? 13.9 : 11.1;
  const laneFor = (st: CityStreet) => Math.max(1.2, st.widthM / 4);
  const carriageFor = (st: CityStreet) => Math.max(2.6, st.widthM / 2 - 0.6);

  // Nodes are created before their edges so every graph edge has an actual junction owner.
  let litJunctionIndex = 0;
  for (const crossing of crossings) {
    const roads = [...crossing.roads].map((road) => candidates[road]);
    const signalized = (crossingApproachCounts.get(crossing.id) ?? 0) >= 4;
    const name = `${signalized ? "Ngã tư" : "Nút giao"} ${roads.map((road) => road.st.name).join(" × ")}`;
    graph.addCityIntersection({
      id: crossing.id,
      name,
      center: { x: crossing.x, z: crossing.z },
      signalized,
      phaseOffset: signalized ? (litJunctionIndex++ * 6.4) % 42.6 : 0,
      nsGreenSec: 18,
      ewGreenSec: 15,
      amberSec: 3,
      allRedSec: 1.8,
    });
    nodes.set(crossing.id, { signalized, name, terminal: false });
  }

  for (const [i, candidate] of candidates.entries()) {
    const { st, tx, tz, axis } = candidate;
    const nx = -tz;
    const nz = tx;
    const { routeNodes, startPortal, endPortal, includeStartTerminal, includeEndTerminal } = routePlans.get(i)!;
    const startId = `CTYN_${i}_S`;
    const endId = `CTYN_${i}_E`;

    if (includeStartTerminal) {
      graph.addCityIntersection({
        id: startId,
        name: `${st.name} (đầu phố)`,
        center: { x: startPortal.x, z: startPortal.z },
        signalized: false,
        phaseOffset: 0,
        nsGreenSec: 15,
        ewGreenSec: 12,
        amberSec: 3,
        allRedSec: 1.8,
      });
      nodes.set(startId, { signalized: false, name: st.name, terminal: true });
    }
    if (includeEndTerminal) {
      graph.addCityIntersection({
        id: endId,
        name: `${st.name} (cuối phố)`,
        center: { x: endPortal.x, z: endPortal.z },
        signalized: false,
        phaseOffset: 0,
        nsGreenSec: 15,
        ewGreenSec: 12,
        amberSec: 3,
        allRedSec: 1.8,
      });
      nodes.set(endId, { signalized: false, name: st.name, terminal: true });
    }

    const carriage = carriageFor(st);
    const lane = laneFor(st);
    const common = {
      streetName: st.name,
      axis,
      width: carriage,
      speedLimit: speedFor(st),
      carLaneOffsets: [-carriage * 0.22, carriage * 0.22],
      motoLatRange: motoLateralRange(st, carriage),
    };
    let segmentIndex = 0;
    for (let n = 1; n < routeNodes.length; n += 1) {
      const before = routeNodes[n - 1];
      const after = routeNodes[n];
      const usableLength = after.along - before.along - before.stopOffset - after.stopOffset;
      if (usableLength < MIN_CITY_EDGE_M) continue;
      const x0 = before.x + tx * before.stopOffset;
      const z0 = before.z + tz * before.stopOffset;
      const x1 = after.x - tx * after.stopOffset;
      const z1 = after.z - tz * after.stopOffset;
      const from = { x: x0 + nx * lane, z: z0 + nz * lane };
      const to = { x: x1 + nx * lane, z: z1 + nz * lane };
      const reverseFrom = { x: x1 - nx * lane, z: z1 - nz * lane };
      const reverseTo = { x: x0 - nx * lane, z: z0 - nz * lane };
      const edgeA = `CTY_${i}_S${segmentIndex}_F`;
      const edgeB = `CTY_${i}_S${segmentIndex}_R`;
      graph.addCityEdge({ id: edgeA, fromNode: before.id, toNode: after.id, start: from, end: to, ...common });
      graph.addCityEdge({ id: edgeB, fromNode: after.id, toNode: before.id, start: reverseFrom, end: reverseTo, ...common });
      edgeIds.push(edgeA, edgeB);
      segmentIndex += 1;
    }
  }

  // Crossings (lit or yield-controlled) receive every non-U-turn movement. Only true dead-end
  // portals keep a U-turn so vehicles can loop instead of vanishing from the procedural network.
  for (const [intersectionId, node] of nodes) {
    const incoming = edgeIds.map((id) => graph.edges.get(id)!).filter((edge) => edge.toNode === intersectionId);
    const outgoing = edgeIds.map((id) => graph.edges.get(id)!).filter((edge) => edge.fromNode === intersectionId);
    for (const from of incoming) {
      const reverse = outgoing.find((to) => to.toNode === from.fromNode);
      if (node.terminal) {
        if (reverse) graph.addCityTurn(intersectionId, from.id, reverse.id, "uturn", { weight: 1 });
        continue;
      }
      for (const to of outgoing) {
        if (to.id === reverse?.id) continue;
        const kind = cityTurnKind(from, to);
        graph.addCityTurn(intersectionId, from.id, to.id, kind, {
          weight: kind === "straight" ? 0.6 : kind === "right" ? 0.25 : 0.15,
          motoRtor: kind === "right",
        });
      }
    }
  }

  const crosswalkIds: string[] = [];
  for (const crossing of crossings) {
    const roadIds = [...crossing.roads];
    if (roadIds.length !== 2) continue;
    const horizontal = roadIds.map((road) => candidates[road]).find((road) => road.axis === "ew");
    const vertical = roadIds.map((road) => candidates[road]).find((road) => road.axis === "ns");
    if (!horizontal || !vertical) continue;

    const hSidewalk = sidewalkWidthOf(horizontal.st);
    const vSidewalk = sidewalkWidthOf(vertical.st);
    // Two zebra strips across each road, placed on the actual sidewalks of the perpendicular road.
    // This lets a walker follow either side of a corridor and continue through the crossing legally.
    for (const side of [-1, 1] as const) {
      const nsId = `${crossing.id}_CW_NS_${side < 0 ? "W" : "E"}`;
      graph.addCityCrosswalk({
        id: nsId,
        intersectionId: crossing.id,
        pedAxis: "ns",
        parallelVehicleAxis: "ns",
        a: {
          x: crossing.x + side * (vertical.st.widthM / 2 + vSidewalk / 2),
          z: crossing.z - horizontal.st.widthM / 2 - hSidewalk / 2,
        },
        b: {
          x: crossing.x + side * (vertical.st.widthM / 2 + vSidewalk / 2),
          z: crossing.z + horizontal.st.widthM / 2 + hSidewalk / 2,
        },
        halfWidth: 1.6,
      });
      crosswalkIds.push(nsId);

      const ewId = `${crossing.id}_CW_EW_${side < 0 ? "N" : "S"}`;
      graph.addCityCrosswalk({
        id: ewId,
        intersectionId: crossing.id,
        pedAxis: "ew",
        parallelVehicleAxis: "ew",
        a: {
          x: crossing.x - vertical.st.widthM / 2 - vSidewalk / 2,
          z: crossing.z + side * (horizontal.st.widthM / 2 + hSidewalk / 2),
        },
        b: {
          x: crossing.x + vertical.st.widthM / 2 + vSidewalk / 2,
          z: crossing.z + side * (horizontal.st.widthM / 2 + hSidewalk / 2),
        },
        halfWidth: 1.6,
      });
      crosswalkIds.push(ewId);
    }
  }

  let bus06Connector: CityTrafficExtension["bus06Connector"] = null;
  if (busApproach) {
    const approachIndex = candidates.indexOf(busApproach);
    const route = routePlans.get(approachIndex);
    const approachNodeId = route?.routeNodes[0]?.id;
    const approachEdgePrefix = `CTY_${approachIndex}_`;
    const addedEdges = edgeIds.map((id) => graph.edges.get(id)!).filter(Boolean);
    const cityOutbound = addedEdges.find((edge) => edge.id.startsWith(approachEdgePrefix) && edge.fromNode === approachNodeId);
    const cityReturn = addedEdges.find((edge) => edge.id.startsWith(approachEdgePrefix) && edge.toNode === approachNodeId);
    const fixedSouthbound = graph.edges.get("LTT_S_SB");
    const fixedNorthbound = graph.edges.get("LTT_S_NB");
    if (route && approachNodeId && cityOutbound && cityReturn && fixedSouthbound && fixedNorthbound) {
      const advance = (p: { x: number; z: number }, edge: { tx: number; tz: number }, distance: number) => ({
        x: p.x + edge.tx * distance,
        z: p.z + edge.tz * distance,
      });
      const retreat = (p: { x: number; z: number }, edge: { tx: number; tz: number }, distance: number) => ({
        x: p.x - edge.tx * distance,
        z: p.z - edge.tz * distance,
      });
      // Each short connector stays on the Lý Thái Tổ asphalt: start just beyond the fixed edge,
      // join the generated lane before its clipped safe endpoint, and return on the opposite lane.
      const outboundStart = advance(fixedSouthbound.end, fixedSouthbound, 2);
      const outboundEnd = retreat(cityOutbound.start, cityOutbound, 2);
      const returnStart = advance(cityReturn.end, cityReturn, 2);
      const returnEnd = retreat(fixedNorthbound.start, fixedNorthbound, 2);
      const outboundId = "CTY_BUS06_LTT_CITY";
      const returnId = "CTY_BUS06_CITY_LTT";
      const connectorCommon = {
        streetName: "Lý Thái Tổ · nối Bus 06",
        axis: "ns" as const,
        width: Math.min(fixedSouthbound.width, fixedNorthbound.width, cityOutbound.width, cityReturn.width),
        speedLimit: Math.min(fixedSouthbound.speedLimit, fixedNorthbound.speedLimit, cityOutbound.speedLimit, cityReturn.speedLimit),
        carLaneOffsets: fixedSouthbound.carLaneOffsets,
        motoLatRange: fixedSouthbound.motoLatRange,
      };
      graph.addCityEdge({
        id: outboundId,
        fromNode: fixedSouthbound.toNode,
        toNode: approachNodeId,
        start: outboundStart,
        end: outboundEnd,
        ...connectorCommon,
      });
      graph.addCityEdge({
        id: returnId,
        fromNode: approachNodeId,
        toNode: fixedNorthbound.fromNode,
        start: returnStart,
        end: returnEnd,
        ...connectorCommon,
      });
      graph.addCityTurn(fixedSouthbound.toNode, fixedSouthbound.id, outboundId, cityTurnKind(fixedSouthbound, graph.edges.get(outboundId)!), { weight: 0.3 });
      graph.addCityTurn(approachNodeId, outboundId, cityOutbound.id, "straight", { weight: 0.7 });
      graph.addCityTurn(approachNodeId, cityReturn.id, returnId, "straight", { weight: 0.7 });
      graph.addCityTurn(fixedNorthbound.fromNode, returnId, fixedNorthbound.id, cityTurnKind(graph.edges.get(returnId)!, fixedNorthbound), { weight: 0.3 });
      bus06Connector = {
        streetId: busApproach.st.id,
        approachNodeId,
        edgeIds: [outboundId, returnId],
        cityEdgeIds: [cityOutbound.id, cityReturn.id],
        outboundPath: [fixedSouthbound.end, outboundStart, outboundEnd, cityOutbound.start, cityOutbound.end].map((p) => ({ x: p.x, z: p.z })),
        returnPath: [cityReturn.start, cityReturn.end, returnStart, returnEnd, fixedNorthbound.start].map((p) => ({ x: p.x, z: p.z })),
      };
    }
  }

  return {
    corridors: candidates.length,
    corridorStreetIds: candidates.map((candidate) => candidate.st.id),
    edgeIds,
    intersectionIds: [...nodes.keys()],
    signalizedIntersectionIds: crossings.filter((crossing) => nodes.get(crossing.id)?.signalized).map((crossing) => crossing.id),
    crosswalkIds,
    bus06Connector,
  };
}

/** Render the dynamic graph's zebra markings in one instanced draw call. */
export function addCityCrosswalkVisuals(
  parent: THREE.Object3D,
  graph: SaigonRoadGraph,
  crosswalkIds: readonly string[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = "city-traffic-crosswalks";
  const crosswalks = crosswalkIds.flatMap((id) => {
    const crosswalk = graph.crosswalks.get(id);
    return crosswalk ? [crosswalk] : [];
  });
  const stripeCount = crosswalks.reduce((count, cw) => count + Math.max(1, Math.floor(cw.length / 1.05)), 0);
  if (!stripeCount) {
    parent.add(group);
    return group;
  }

  const stripes = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: 0xf2f0e8, emissive: 0x111111 }),
    stripeCount,
  );
  stripes.name = "city-zebra-stripes";
  stripes.castShadow = false;
  stripes.receiveShadow = false;
  stripes.frustumCulled = false;

  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  let index = 0;
  for (const cw of crosswalks) {
    const dx = cw.b.x - cw.a.x;
    const dz = cw.b.z - cw.a.z;
    const length = Math.hypot(dx, dz);
    if (length < 1) continue;
    const tx = dx / length;
    const tz = dz / length;
    const yaw = -Math.atan2(tz, tx) - Math.PI / 2;
    rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const count = Math.max(1, Math.floor(length / 1.05));
    for (let i = 0; i < count; i += 1) {
      const along = Math.min(length - 0.22, 0.45 + i * 1.05);
      const t = along / length;
      // Asphalt tops at y=0; lift the 3.5 cm paint just 4.5 mm to avoid z-fighting while keeping it below the raised sidewalk.
      position.set(cw.a.x + dx * t, 0.022, cw.a.z + dz * t);
      scale.set(cw.halfWidth * 2, 0.035, 0.42);
      matrix.compose(position, rotation, scale);
      stripes.setMatrixAt(index++, matrix);
    }
  }
  stripes.count = index;
  stripes.instanceMatrix.needsUpdate = true;
  stripes.computeBoundingSphere();
  group.add(stripes);
  parent.add(group);
  return group;
}

/** Vehicle models reused from the main Saigon simulation, including a real rider for city scooters. */
const CAR_MODELS = [
  '/assets/testbus/ow/models/vehicles/taxi_corolla.glb',
  '/assets/testbus/ow/models/vehicles/savanna.glb',
  '/assets/testbus/ow/models/vehicles/mula_van.glb',
];
const MOTO_MODEL = '/assets/testbus/ow/models/bike-rider.optimized.glb';

type LoadedCityVehicle = {
  category: 'moto' | 'car' | 'van';
  url: string;
  scene: THREE.Group;
};

/** Rotate a model's measured front axle onto the graph's +Z vehicle-forward axis. */
export function cityVehicleYawCorrection(
  model: THREE.Object3D,
  category: LoadedCityVehicle['category'],
): number {
  model.updateWorldMatrix(true, true);
  const front: THREE.Vector3[] = [];
  const rear: THREE.Vector3[] = [];
  model.traverse((node) => {
    const name = node.name.toLowerCase();
    if (!/(wheel|tire|tyre|banh)/.test(name)) return;
    if (/(front|_fl|_fr)/.test(name)) front.push(node.getWorldPosition(new THREE.Vector3()));
    else if (/(rear|_rl|_rr)/.test(name)) rear.push(node.getWorldPosition(new THREE.Vector3()));
  });

  const mean = (points: THREE.Vector3[]) => points.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / points.length);
  let forward = front.length && rear.length ? mean(front).sub(mean(rear)) : new THREE.Vector3();
  forward.y = 0;
  // These checked-in GLBs have their wheel pairs named explicitly. Keep a category fallback in case
  // a lower-detail replacement omits those nodes: all current cars/van face -Z, the scooter faces +Z.
  if (forward.lengthSq() < 1e-8) forward = category === 'moto' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 0, -1);
  forward.normalize();
  return -Math.atan2(forward.x, forward.z);
}

/**
 * Populate the entire procedural street graph with a dense, citywide mix of Vietnamese scooters and cars.
 * The TrafficManager remains the only simulation; visual rigs use its vehicle LOD and are hidden at long range.
 */
export async function spawnCityVehicles(
  traffic: SaigonTrafficManager,
  extension: CityTrafficExtension,
  parent: THREE.Object3D,
  options: { perEdge?: number; maxVehicles?: number; isCancelled?: () => boolean } = {},
): Promise<{ spawned: number; motorcycles: number; cars: number }> {
  const perEdge = Math.max(1, Math.floor(options.perEdge ?? 2));
  const maxVehicles = Math.max(0, Math.floor(options.maxVehicles ?? 240));
  if (options.isCancelled?.() || !extension.edgeIds.length || maxVehicles === 0) {
    return { spawned: 0, motorcycles: 0, cars: 0 };
  }

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [loadedCars, loadedMoto] = await Promise.all([
    Promise.all(CAR_MODELS.map((url) => loader.loadAsync(url).catch(() => null))),
    loader.loadAsync(MOTO_MODEL).catch(() => null),
  ]);
  if (options.isCancelled?.()) return { spawned: 0, motorcycles: 0, cars: 0 };
  const models: LoadedCityVehicle[] = [];
  loadedCars.forEach((gltf, i) => {
    if (!gltf) return;
    const url = CAR_MODELS[i];
    models.push({ category: /mula_van/i.test(url) ? 'van' : 'car', url, scene: gltf.scene });
  });
  if (loadedMoto) models.push({ category: 'moto', url: MOTO_MODEL, scene: loadedMoto.scene });
  if (!models.length) {
    console.warn('[citymap] không tải được model xe của map chuẩn', [...CAR_MODELS, MOTO_MODEL].join(', '));
    return { spawned: 0, motorcycles: 0, cars: 0 };
  }

  const byCategory = {
    moto: models.filter((model) => model.category === 'moto'),
    car: models.filter((model) => model.category === 'car'),
    van: models.filter((model) => model.category === 'van'),
  };
  const categoryIndex = { moto: 0, car: 0, van: 0 };
  const slots = extension.edgeIds.flatMap((edgeId) =>
    Array.from({ length: perEdge }, (_, laneSlot) => ({ edgeId, laneSlot })),
  );
  const target = Math.min(maxVehicles, slots.length);
  if (!target) return { spawned: 0, motorcycles: 0, cars: 0 };

  let spawned = 0;
  let motorcycles = 0;
  let cars = 0;
  for (let i = 0; i < target; i += 1) {
    // Stratified sampling keeps traffic spread over the full street graph instead of filling the first corridors only.
    const slotIndex = Math.min(slots.length - 1, Math.floor(((i + 0.5) * slots.length) / target));
    const { edgeId, laneSlot } = slots[slotIndex];
    const edge = traffic.graph.edges.get(edgeId);
    if (!edge) continue;

    // 18/25 scooters, 5/25 cars and 2/25 vans (72/20/8%), like a busy Saigon mixed fleet.
    const cycle = i % 25;
    const requestedCategory: LoadedCityVehicle['category'] = cycle < 18 ? 'moto' : cycle < 23 ? 'car' : 'van';
    const pool = byCategory[requestedCategory].length
      ? byCategory[requestedCategory]
      : byCategory.car.length
        ? byCategory.car
        : models;
    const selected = pool[categoryIndex[requestedCategory]++ % pool.length];
    const category = selected.category;

    const root = new THREE.Group();
    root.name = `city-vehicle-${spawned}`;
    const chassis = new THREE.Group();
    let visual: THREE.Object3D;
    if (category === 'moto') {
      // The shared optimized scooter asset contains distance LODs; use its detailed rider+bike level nearby.
      const detailed = selected.scene.getObjectByName('BikeRider_LOD0');
      visual = detailed ? detailed.clone(true) : selected.scene.clone(true);
      visual.scale.setScalar(1.9);
    } else {
      visual = selected.scene.clone(true);
    }
    visual.rotation.y += cityVehicleYawCorrection(visual, category);
    chassis.add(visual);
    root.add(chassis);
    parent.add(root);

    const wheels: THREE.Object3D[] = [];
    visual.traverse((node) => {
      if (wheels.length < 4 && /wheel|banh|tire/i.test(node.name)) wheels.push(node);
    });
    const signs = wheels.length ? wheelSpinSigns(chassis, wheels, new THREE.Vector3(0, 0, 1)) : [];
    const radius = wheels[0] ? wheelRadius(wheels[0], category === 'moto' ? 0.27 : 0.33) : category === 'moto' ? 0.27 : 0.33;
    const fraction = 0.18 + ((spawned * 37 + laneSlot * 3) % 7) * 0.1;
    const s = Math.max(1, Math.min(edge.length - 1, edge.length * fraction));

    try {
      traffic.spawnVehicle({
        id: `CITY_VEH_${spawned}`,
        category,
        edgeId,
        s,
        laneIndex: category === 'moto' ? 1 : (spawned % 2) as 0 | 1,
        halfWidth: category === 'moto' ? 0.42 : category === 'van' ? 0.98 : 0.92,
        halfLength: category === 'moto' ? 1.02 : category === 'van' ? 1.95 : 2.2,
        rig: {
          root,
          chassis,
          wheels: wheels.map((node, index) => ({
            node,
            sign: signs[index] ?? 1,
            isFront: /front|dianteira/i.test(node.name) || (category !== 'moto' && index < 2),
            baseYaw: node.rotation.y,
          })),
          wheelRadius: radius,
          lights: null,
        },
      });
      if (category === 'moto') motorcycles += 1;
      else cars += 1;
      spawned += 1;
    } catch (err) {
      console.warn('[citymap] không đặt được xe lên', edgeId, err);
      root.removeFromParent();
    }
  }
  console.info('[citymap] phân bố xe trên toàn mạng:', spawned, 'xe ·', motorcycles, 'xe máy ·', cars, 'ô tô/van');
  return { spawned, motorcycles, cars };
}
