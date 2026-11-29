// Giao thông trên phố THỦ TỤC phải do chính bộ mô phỏng của map chuẩn lái, và phải rẻ.
//
// Test này chạy `SaigonTrafficManager` thật (không cần WebGL), góp tuyến của `generateCity()` vào
// đồ thị của nó, đặt xe lên rồi bước 900 khung. Nó bắt đúng ba thứ có thể hỏng mà không thấy được
// bằng mắt: (1) tuyến thành phố không vào được đồ thị, (2) xe kẹt/NaN ở đầu phố cụt, (3) chi phí
// mỗi khung vượt ngân sách.

import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { generateCity } from "./cityGen";
import { buildCityMesh, type Part } from "./cityMesh";
import { addCityCrosswalkVisuals, cityVehicleYawCorrection, extendTrafficGraph } from "./cityTraffic";
import { buildCityPedestrianPlan } from "./cityPedestrians";
import { SaigonTrafficManager } from "../testbus/openworld/traffic";
import { sampleTurn, type SaigonRoadGraph } from "../testbus/openworld/traffic/roadGraph";
import type { RoadEdge } from "../testbus/openworld/traffic/types";
import { deriveSignalApproaches, signalBasePosition, validateApproach } from "../testbus/openworld/world/signalPlacement";
import { BUS06_ROUTE_EDGES, BusCircuit } from "../testbus/openworld/traffic/busCircuit";
import { CITY_AVENUE_MEDIAN_WIDTH_M } from "./roadSpec";
import { REAL_WORLD_BUILD_MARGIN_M, REAL_WORLD_MARGIN_M, inRealWorld } from "./realWorldFootprint";

function pathHitsBuilding(points: Array<{ x: number; z: number }>, city: ReturnType<typeof generateCity>, clearanceM = 1.5): boolean {
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.5));
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      if (city.buildings.some((building) =>
        !building.walkable &&
        x > building.x0 - clearanceM && x < building.x1 + clearanceM &&
        z > building.z0 - clearanceM && z < building.z1 + clearanceM,
      )) return true;
    }
  }
  return false;
}

type Point2 = { x: number; z: number };

function pointSegmentDistance(point: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
  return Math.hypot(point.x - a.x - dx * t, point.z - a.z - dz * t);
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const eps = 1e-9;
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  const within = (p: Point2, q: Point2, r: Point2) =>
    q.x >= Math.min(p.x, r.x) - eps && q.x <= Math.max(p.x, r.x) + eps &&
    q.z >= Math.min(p.z, r.z) - eps && q.z <= Math.max(p.z, r.z) + eps;
  if (Math.abs(abC) <= eps && within(a, c, b)) return true;
  if (Math.abs(abD) <= eps && within(a, d, b)) return true;
  if (Math.abs(cdA) <= eps && within(c, a, d)) return true;
  if (Math.abs(cdB) <= eps && within(c, b, d)) return true;
  return (abC > 0) !== (abD > 0) && (cdA > 0) !== (cdB > 0);
}

function pointInPolygon(point: Point2, polygon: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.z > point.z) !== (b.z > point.z) && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Exact Euclidean gap between two convex lane/solid footprints; touching or overlap returns zero. */
function polygonGap(a: Point2[], b: Point2[]): number {
  const edges = (polygon: Point2[]) => polygon.map((point, i) => [point, polygon[(i + 1) % polygon.length]] as const);
  const aEdges = edges(a);
  const bEdges = edges(b);
  if (
    aEdges.some(([a0, a1]) => bEdges.some(([b0, b1]) => segmentsIntersect(a0, a1, b0, b1))) ||
    pointInPolygon(a[0], b) || pointInPolygon(b[0], a)
  ) return 0;

  let best = Number.POSITIVE_INFINITY;
  for (const point of a) for (const [start, end] of bEdges) best = Math.min(best, pointSegmentDistance(point, start, end));
  for (const point of b) for (const [start, end] of aEdges) best = Math.min(best, pointSegmentDistance(point, start, end));
  return best;
}

function medianFootprint(part: Part): Point2[] {
  const ry = part.ry ?? 0;
  const axis = { x: Math.cos(ry), z: -Math.sin(ry) };
  const normal = { x: Math.sin(ry), z: Math.cos(ry) };
  const halfLength = part.sx / 2;
  const halfWidth = CITY_AVENUE_MEDIAN_WIDTH_M / 2;
  return [
    { x: part.x - axis.x * halfLength - normal.x * halfWidth, z: part.z - axis.z * halfLength - normal.z * halfWidth },
    { x: part.x + axis.x * halfLength - normal.x * halfWidth, z: part.z + axis.z * halfLength - normal.z * halfWidth },
    { x: part.x + axis.x * halfLength + normal.x * halfWidth, z: part.z + axis.z * halfLength + normal.z * halfWidth },
    { x: part.x - axis.x * halfLength + normal.x * halfWidth, z: part.z - axis.z * halfLength + normal.z * halfWidth },
  ];
}

function laneFootprint(edge: RoadEdge, minOffset: number, maxOffset: number, halfWidth: number): Point2[] {
  const normal = { x: -edge.tz, z: edge.tx };
  const point = (base: Point2, lateral: number): Point2 => ({ x: base.x + normal.x * lateral, z: base.z + normal.z * lateral });
  const low = minOffset - halfWidth;
  const high = maxOffset + halfWidth;
  return [point(edge.start, low), point(edge.end, low), point(edge.end, high), point(edge.start, high)];
}

function findEdgePath(graph: SaigonRoadGraph, startEdgeId: string, targetEdgeId: string): string[] | null {
  const parent = new Map<string, string>();
  const seen = new Set([startEdgeId]);
  const queue = [startEdgeId];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (current === targetEdgeId) break;
    for (const turnId of graph.edges.get(current)?.outgoingTurns ?? []) {
      const turn = graph.turns.get(turnId);
      if (!turn || seen.has(turn.toEdgeId)) continue;
      seen.add(turn.toEdgeId);
      parent.set(turn.toEdgeId, current);
      queue.push(turn.toEdgeId);
    }
  }
  if (!seen.has(targetEdgeId)) return null;
  const reversed = [targetEdgeId];
  let current = targetEdgeId;
  while (current !== startEdgeId) {
    const previous = parent.get(current);
    if (!previous) return null;
    current = previous;
    reversed.push(current);
  }
  return reversed.reverse();
}

describe("giao thông trên phố thủ tục", () => {
  const city = generateCity();

  it("đặt trục trước GLB trùng tiếp tuyến có hướng của từng cạnh graph", () => {
    const carModel = new THREE.Group();
    const carWheelPositions: Array<[string, number, number]> = [
      ["wheel_FL", -0.8, -2], ["wheel_FR", 0.8, -2], ["wheel_RL", -0.8, 2], ["wheel_RR", 0.8, 2],
    ];
    for (const [name, x, z] of carWheelPositions) {
      const wheel = new THREE.Object3D();
      wheel.name = name;
      wheel.position.set(x, 0, z);
      carModel.add(wheel);
    }
    const motoModel = new THREE.Group();
    const motoWheelPositions: Array<[string, number]> = [["FrontWheel", 1.2], ["RearWheel", -1.2]];
    for (const [name, z] of motoWheelPositions) {
      const wheel = new THREE.Object3D();
      wheel.name = name;
      wheel.position.z = z;
      motoModel.add(wheel);
    }

    const carCorrection = cityVehicleYawCorrection(carModel, "car");
    const motoCorrection = cityVehicleYawCorrection(motoModel, "moto");
    const axisY = new THREE.Vector3(0, 1, 0);
    const sourceForward = { car: new THREE.Vector3(0, 0, -1), moto: new THREE.Vector3(0, 0, 1) };
    const corrections = { car: carCorrection, moto: motoCorrection };
    const graph = new SaigonTrafficManager().graph;
    for (const edge of graph.edges.values()) {
      const tangent = new THREE.Vector3(edge.tx, 0, edge.tz);
      for (const kind of ["car", "moto"] as const) {
        const visualForward = sourceForward[kind].clone().applyAxisAngle(axisY, corrections[kind] + edge.yaw);
        expect(visualForward.dot(tangent), `${kind}/${edge.id}`).toBeGreaterThan(0.999);
      }
    }
  });

  it("giữ mọi làn xe trong đúng nửa phải của cặp đường hai chiều theo tangent graph", () => {
    const traffic = new SaigonTrafficManager();
    const extension = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    const forwardEdges = extension.edgeIds
      .map((id) => traffic.graph.edges.get(id)!)
      .filter((edge) => edge.id.endsWith("_F"));
    expect(forwardEdges.length).toBeGreaterThan(10);

    for (const forward of forwardEdges) {
      const reverse = traffic.graph.edges.get(forward.id.replace(/_F$/, "_R"));
      expect(reverse, forward.id).toBeDefined();
      if (!reverse) continue;
      expect(forward.fromNode).toBe(reverse.toNode);
      expect(forward.toNode).toBe(reverse.fromNode);
      expect(forward.tx * reverse.tx + forward.tz * reverse.tz).toBeLessThan(-0.999);

      // Averaging opposite centerlines recovers the surveyed street centreline at each endpoint.
      const roadStart = { x: (forward.start.x + reverse.end.x) / 2, z: (forward.start.z + reverse.end.z) / 2 };
      const roadEnd = { x: (forward.end.x + reverse.start.x) / 2, z: (forward.end.z + reverse.start.z) / 2 };
      const rightForward = { x: -forward.tz, z: forward.tx };
      const rightReverse = { x: -reverse.tz, z: reverse.tx };
      const forwardCenterOffset = (forward.start.x - roadStart.x) * rightForward.x
        + (forward.start.z - roadStart.z) * rightForward.z;
      const reverseCenterOffset = (reverse.start.x - roadEnd.x) * rightReverse.x
        + (reverse.start.z - roadEnd.z) * rightReverse.z;
      expect(forwardCenterOffset, forward.id).toBeGreaterThan(0);
      expect(reverseCenterOffset, reverse.id).toBeGreaterThan(0);
      for (const laneOffset of forward.carLaneOffsets) {
        expect(forwardCenterOffset + laneOffset, `${forward.id} lane ${laneOffset}`).toBeGreaterThan(0.92);
      }
      for (const laneOffset of reverse.carLaneOffsets) {
        expect(reverseCenterOffset + laneOffset, `${reverse.id} lane ${laneOffset}`).toBeGreaterThan(0.92);
      }
    }
  });

  it("góp được tuyến của thành phố vào đồ thị của map chuẩn", () => {
    const traffic = new SaigonTrafficManager();
    const before = traffic.graph.edges.size;
    const ext = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    expect(ext.corridors).toBeGreaterThan(0);
    expect(ext.edgeIds.length).toBeGreaterThan(ext.corridors * 2);
    // Mạng đường đã được chia ở ngã tư nhưng vẫn nằm trong đúng graph của engine.
    expect(traffic.graph.edges.size).toBe(before + ext.edgeIds.length + (ext.bus06Connector?.edgeIds.length ?? 0));
    expect(ext.signalizedIntersectionIds.length).toBeGreaterThan(0);
    for (const id of ext.edgeIds) {
      const edge = traffic.graph.edges.get(id);
      expect(edge).toBeDefined();
      expect(edge!.length).toBeGreaterThan(30);
      expect(edge!.outgoingTurns.length).toBeGreaterThan(0); // mọi đoạn đều nối qua ngã tư hoặc U-turn
      for (const p of [edge!.start, edge!.end]) {
        expect(inRealWorld(p.x, p.z, edge!.width / 2 + REAL_WORLD_MARGIN_M)).toBe(false);
      }
      for (const turnId of edge!.outgoingTurns) {
        const turn = traffic.graph.turns.get(turnId)!;
        const from = traffic.graph.edges.get(turn.fromEdgeId)!;
        const to = traffic.graph.edges.get(turn.toEdgeId)!;
        const start = sampleTurn(turn, 0);
        const end = sampleTurn(turn, turn.length);
        expect(Math.hypot(start.x - from.end.x, start.z - from.end.z)).toBeLessThan(0.02);
        expect(Math.hypot(end.x - to.start.x, end.z - to.start.z)).toBeLessThan(0.02);
        expect(start.tx * from.tx + start.tz * from.tz).toBeGreaterThan(0.98);
        expect(end.tx * to.tx + end.tz * to.tz).toBeGreaterThan(0.98);
      }
    }
    const cityApproaches = deriveSignalApproaches(traffic.graph).filter((a) => ext.signalizedIntersectionIds.includes(a.intersectionId));
    expect(cityApproaches).toHaveLength(ext.signalizedIntersectionIds.length * 4);
    for (const approach of cityApproaches) {
      expect(validateApproach(approach, traffic.graph).ok, approach.id).toBe(true);
      const pole = signalBasePosition(approach);
      expect(inRealWorld(pole.x, pole.z, REAL_WORLD_BUILD_MARGIN_M), approach.id).toBe(false);
    }
  });

  it("nối mạng thành phố với Bus 06 theo lòng đường, không cắt xuyên dãy nhà hay đổi tuyến", () => {
    const realCity = generateCity(undefined, { realWorld: true });
    const traffic = new SaigonTrafficManager();
    const ext = extendTrafficGraph(traffic.graph, realCity, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    const link = ext.bus06Connector;
    expect(link).not.toBeNull();
    if (!link) return;

    expect(ext.corridors).toBeLessThanOrEqual(10);
    expect(link.edgeIds).toHaveLength(2);
    expect(link.cityEdgeIds).toHaveLength(2);
    expect(link.streetId).toBe("st-x-0-bus06-approach");
    const lyThaiTo = realCity.streets.find((street) => street.name === "Lý Thái Tổ" && street.klass === "avenue");
    expect(lyThaiTo).toBeDefined();
    for (const path of [link.outboundPath, link.returnPath]) {
      expect(path.length).toBeGreaterThanOrEqual(4);
      for (const p of path) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual((lyThaiTo?.widthM ?? 0) / 2);
        expect(p.z).toBeGreaterThanOrEqual(Math.min(lyThaiTo!.points[0][1], lyThaiTo!.points[1][1]));
        expect(p.z).toBeLessThanOrEqual(Math.max(lyThaiTo!.points[0][1], lyThaiTo!.points[1][1]));
      }
      expect(pathHitsBuilding(path, realCity, 1.5)).toBe(false);
    }

    const turnPairs = [
      ["LTT_S_SB", link.edgeIds[0]],
      [link.edgeIds[0], link.cityEdgeIds[0]],
      [link.cityEdgeIds[1], link.edgeIds[1]],
      [link.edgeIds[1], "LTT_S_NB"],
    ] as const;
    for (const [fromId, toId] of turnPairs) {
      const turn = traffic.graph.turns.get(`${fromId}__${toId}`);
      expect(turn, `${fromId} -> ${toId}`).toBeDefined();
      expect(turn!.length).toBeGreaterThan(0);
      const from = traffic.graph.edges.get(fromId)!;
      const to = traffic.graph.edges.get(toId)!;
      const start = sampleTurn(turn!, 0);
      const end = sampleTurn(turn!, turn!.length);
      expect(Math.hypot(start.x - from.end.x, start.z - from.end.z)).toBeLessThan(0.02);
      expect(Math.hypot(end.x - to.start.x, end.z - to.start.z)).toBeLessThan(0.02);
    }

    // F adds a connected road branch to the graph; it deliberately does not rewrite Bus 06's fixed 11-edge circuit.
    for (const circuit of [traffic.busCircuit, new BusCircuit(traffic.graph)]) {
      expect(circuit.segments.filter((segment) => segment.kind === "edge").map((segment) => segment.id)).toEqual([...BUS06_ROUTE_EDGES]);
      expect(circuit.busStops.map((stop) => stop.edgeId)).toEqual(["LTT_S_NB", "LTT_M2_NB"]);
    }
    expect(ext.edgeIds).not.toContain(link.edgeIds[0]);
    expect(ext.edgeIds).not.toContain(link.edgeIds[1]);
  });

  it("xe trong bộ mô phỏng chạy xuyên nhánh từ Lý Thái Tổ vào phố sinh rồi nhập lại", () => {
    const realCity = generateCity(undefined, { realWorld: true });
    const traffic = new SaigonTrafficManager();
    const ext = extendTrafficGraph(traffic.graph, realCity, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    const link = ext.bus06Connector;
    expect(link).not.toBeNull();
    if (!link) return;
    traffic.registerCityIntersections(ext.intersectionIds);

    const cityPath = findEdgePath(traffic.graph, link.cityEdgeIds[0], link.cityEdgeIds[1]);
    expect(cityPath).not.toBeNull();
    if (!cityPath) return;
    const route = ["LTT_S_SB", link.edgeIds[0], ...cityPath, link.edgeIds[1], "LTT_S_NB"];
    for (let i = 0; i < route.length - 1; i += 1) {
      expect(traffic.graph.turns.has(`${route[i]}__${route[i + 1]}`)).toBe(true);
    }

    const first = traffic.graph.edges.get(route[0])!;
    const vehicle = traffic.spawnVehicle({
      id: "CITY_CONNECTOR_TRAVERSAL",
      category: "car",
      edgeId: route[0],
      s: first.length - 8,
      speed: 7,
      laneIndex: 0,
      halfWidth: 0.5,
      halfLength: 1.5,
    });
    const visited = [vehicle.edgeId];
    for (let frame = 0; frame < 5_000 && vehicle.edgeId !== route.at(-1); frame += 1) {
      // The route choice is deterministic for this integration probe; edge motion, signals,
      // reservations and Bézier turns still run through SaigonTrafficManager.step().
      if (!vehicle.onTurn) {
        const routeIndex = route.indexOf(vehicle.edgeId);
        if (routeIndex >= 0 && routeIndex < route.length - 1) {
          vehicle.nextTurnId = `${vehicle.edgeId}__${route[routeIndex + 1]}`;
        }
      }
      traffic.step({ dt: 1 / 60, playerX: 10_000, playerY: 100, playerZ: 10_000, playerYaw: 0, wetness: 0 });
      if (visited.at(-1) !== vehicle.edgeId) visited.push(vehicle.edgeId);
    }

    expect(visited).toEqual(route);
    expect(vehicle.edgeId).toBe("LTT_S_NB");
    expect([vehicle.x, vehicle.z, vehicle.speed].every(Number.isFinite)).toBe(true);
    expect(traffic.busCircuit.segments.filter((segment) => segment.kind === "edge").map((segment) => segment.id)).toEqual([...BUS06_ROUTE_EDGES]);
    expect(traffic.busCircuit.busStops.map((stop) => stop.edgeId)).toEqual(["LTT_S_NB", "LTT_M2_NB"]);
  });

  it("dải median cách làn xe hơi và hành lang xe máy tối thiểu 0,6 m", () => {
    const realCity = generateCity(undefined, { realWorld: true });
    const mesh = buildCityMesh(realCity);
    const traffic = new SaigonTrafficManager();
    const ext = extendTrafficGraph(traffic.graph, realCity, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    const medians = mesh.medians.map(medianFootprint);
    const edges = [...traffic.graph.edges.values()];
    let nearestCarClearance = Number.POSITIVE_INFINITY;
    let nearestMotoClearance = Number.POSITIVE_INFINITY;
    let nearestCarPair = "";
    let nearestMotoPair = "";

    for (const [medianIndex, median] of medians.entries()) {
      for (const edge of edges) {
        for (const laneOffset of edge.carLaneOffsets) {
          const clearance = polygonGap(laneFootprint(edge, laneOffset, laneOffset, 0.98), median);
          if (clearance < nearestCarClearance) {
            nearestCarClearance = clearance;
            nearestCarPair = `${edge.id} lane ${laneOffset} / median ${medianIndex}`;
          }
        }
        const motoClearance = polygonGap(laneFootprint(edge, edge.motoLatRange[0], edge.motoLatRange[1], 0.44), median);
        if (motoClearance < nearestMotoClearance) {
          nearestMotoClearance = motoClearance;
          nearestMotoPair = `${edge.id} moto / median ${medianIndex}`;
        }
      }
    }

    expect(mesh.medians.length).toBeGreaterThan(0);
    expect(ext.edgeIds.length).toBeGreaterThan(0);
    expect(nearestCarClearance, nearestCarPair).toBeGreaterThanOrEqual(1.5);
    expect(nearestMotoClearance, nearestMotoPair).toBeGreaterThanOrEqual(0.6 - 1e-6);
  });

  it("đăng ký đèn QCVN và xung đột rẽ ở các ngã tư thành phố", () => {
    const traffic = new SaigonTrafficManager();
    const ext = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    expect(traffic.registerCityIntersections(ext.intersectionIds)).toBe(ext.signalizedIntersectionIds.length);
    expect(traffic.registerCityIntersections(ext.intersectionIds)).toBe(0); // đăng ký lặp an toàn

    for (const id of ext.signalizedIntersectionIds) {
      const intersection = traffic.graph.intersections.get(id)!;
      expect(intersection.signalized).toBe(true);
      expect(traffic.signals.getSnapshot(id)).toBeDefined();
      expect([...traffic.graph.edges.values()].filter((edge) => edge.toNode === id)).toHaveLength(4);
      expect([...traffic.graph.edges.values()].filter((edge) => edge.fromNode === id)).toHaveLength(4);
      expect(intersection.turnIds).toHaveLength(12);
      for (const turnId of intersection.turnIds) {
        const turn = traffic.graph.turns.get(turnId)!;
        for (const conflictId of turn.conflicts) {
          expect(traffic.graph.turns.get(conflictId)?.conflicts.has(turnId)).toBe(true);
        }
      }
    }

    let sawAllRed = false;
    for (let time = 0; time < 50; time += 0.25) {
      traffic.signals.update(time);
      for (const id of ext.signalizedIntersectionIds) {
        const snap = traffic.signals.getSnapshot(id)!;
        expect(snap.ns.lamp !== "red" && snap.ew.lamp !== "red").toBe(false);
        if (snap.allRed) sawAllRed = true;
      }
    }
    expect(sawAllRed).toBe(true);
  });

  it("xe chạy được trên tuyến thủ tục, không kẹt, không NaN, và đủ rẻ", () => {
    const traffic = new SaigonTrafficManager();
    const ext = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
    traffic.registerCityIntersections(ext.intersectionIds);
    let n = 0;
    for (const edgeId of ext.edgeIds) {
      if (n >= 12) break;
      traffic.spawnVehicle({
        id: `T_${n}`,
        category: "car",
        edgeId,
        s: 20,
        halfWidth: 0.92,
        halfLength: 2.2,
      });
      n += 1;
    }
    expect(traffic.vehicles.length).toBe(12);

    const start = traffic.vehicles.map((v) => ({ x: v.x, z: v.z }));
    const t0 = performance.now();
    for (let i = 0; i < 900; i += 1) {
      traffic.step({ dt: 1 / 60, playerX: 0, playerY: 1.7, playerZ: -60, playerYaw: 0, wetness: 0.1 });
    }
    const perStepMs = (performance.now() - t0) / 900;

    for (const v of traffic.vehicles) {
      expect(Number.isFinite(v.x)).toBe(true);
      expect(Number.isFinite(v.z)).toBe(true);
      expect(Number.isFinite(v.speed ?? 0)).toBe(true);
    }
    // Ít nhất một nửa số xe phải đã rời chỗ đứng — nếu không thì chúng kẹt ở đầu phố cụt.
    const moved = traffic.vehicles.filter((v, i) => Math.hypot(v.x - start[i].x, v.z - start[i].z) > 5).length;
    expect(moved).toBeGreaterThanOrEqual(6);

    // Ngân sách CPU: 12 xe + toàn bộ luật của map chuẩn. 16 xe là con số dùng trong thành phố.
    expect(perStepMs).toBeLessThan(4);
  });

  it("mặc định nối toàn mạng đường xe chạy được, vạch qua đường và nút đèn trên toàn thành phố", () => {
    const realCity = generateCity(undefined, { realWorld: true });
    const fullTraffic = new SaigonTrafficManager();
    const full = extendTrafficGraph(fullTraffic.graph, realCity, { near: { x: 0, z: -60 } });
    const localTraffic = new SaigonTrafficManager();
    const local = extendTrafficGraph(localTraffic.graph, realCity, {
      near: { x: 0, z: -60 },
      radiusM: 520,
      maxCorridors: 10,
    });

    expect(full.corridors).toBeGreaterThan(10);
    expect(full.corridors).toBeGreaterThan(local.corridors);
    expect(full.corridorStreetIds).toHaveLength(full.corridors);
    expect(new Set(full.corridorStreetIds).size).toBe(full.corridors);
    expect(full.signalizedIntersectionIds.length).toBeGreaterThan(local.signalizedIntersectionIds.length);
    const crosswalkJunctionIds = new Set(full.crosswalkIds.map((id) => id.split("_CW_")[0]));
    expect(full.crosswalkIds).toHaveLength(crosswalkJunctionIds.size * 4);
    expect(crosswalkJunctionIds.size).toBeGreaterThan(full.signalizedIntersectionIds.length);
    expect(full.crosswalkIds.every((id) => fullTraffic.graph.crosswalks.has(id))).toBe(true);
    expect(fullTraffic.registerCityIntersections(full.intersectionIds)).toBe(full.signalizedIntersectionIds.length);
    expect(full.crosswalkIds.every((id) => fullTraffic.graph.intersections.get(fullTraffic.graph.crosswalks.get(id)!.intersectionId)?.crosswalkIds.includes(id))).toBe(true);
    const fullApproaches = deriveSignalApproaches(fullTraffic.graph).filter((approach) => full.signalizedIntersectionIds.includes(approach.intersectionId));
    expect(fullApproaches).toHaveLength(full.signalizedIntersectionIds.length * 4);
    for (const approach of fullApproaches) {
      expect(validateApproach(approach, fullTraffic.graph).ok, approach.id).toBe(true);
      const pole = signalBasePosition(approach);
      expect(inRealWorld(pole.x, pole.z, REAL_WORLD_BUILD_MARGIN_M), approach.id).toBe(false);
    }

    const unsignalized = full.intersectionIds.find((id) => {
      const intersection = fullTraffic.graph.intersections.get(id);
      return id.startsWith("CTY_J_") && intersection?.signalized === false &&
        intersection.turnIds.some((turnId) => (fullTraffic.graph.turns.get(turnId)?.crosswalks.length ?? 0) > 0);
    });
    expect(unsignalized).toBeDefined();
    const unsignalizedTurn = fullTraffic.graph.turns.get(fullTraffic.graph.intersections.get(unsignalized!)!.turnIds[0])!;
    fullTraffic.intersections.enterTurn("UNSIGNALIZED_RESERVATION_PROBE", unsignalizedTurn, 0);
    expect(fullTraffic.intersections.getActiveCount(unsignalized!)).toBe(1);
    fullTraffic.intersections.exitTurn("UNSIGNALIZED_RESERVATION_PROBE", unsignalized!);
    const pedestrianTurn = fullTraffic.graph.turns.get(
      fullTraffic.graph.intersections.get(unsignalized!)!.turnIds.find((turnId) =>
        (fullTraffic.graph.turns.get(turnId)?.crosswalks.length ?? 0) > 0,
      )!,
    )!;
    const approach = fullTraffic.graph.edges.get(pedestrianTurn.fromEdgeId)!;
    const pedestrianProbe = fullTraffic.spawnVehicle({
      id: "UNSIGNALIZED_CROSSWALK_PROBE",
      category: "car",
      edgeId: approach.id,
      s: approach.length - 5,
      halfWidth: 0.92,
      halfLength: 2.2,
    });
    const pedestrianDecision = fullTraffic.intersections.evaluateEntry(
      pedestrianProbe,
      pedestrianTurn,
      5,
      1,
      [pedestrianProbe],
      [{ id: "CROSSING_WALKER", x: 0, z: 0, vx: 0, vz: 0, radius: 0.4, inCrosswalkId: pedestrianTurn.crosswalks[0] }],
    );
    expect(pedestrianDecision.reason).toBe("pedestrian");
    expect(pedestrianDecision.allowed).toBe(false);

    const cityEdgeIds = [...full.edgeIds, ...(full.bus06Connector?.edgeIds ?? [])];
    const cityEdgeSet = new Set(cityEdgeIds);
    const corridorEdgeSet = new Set(full.edgeIds);
    const cityAdjacency = new Map(cityEdgeIds.map((id) => [id, new Set<string>()]));
    for (const id of cityEdgeIds) {
      const edge = fullTraffic.graph.edges.get(id)!;
      // Corridor portals retain the 24 m minimum; the two explicit Bus 06 tie-in links are short by design.
      expect(edge.length).toBeGreaterThanOrEqual(corridorEdgeSet.has(id) ? 24 : 1);
      for (const turnId of edge.outgoingTurns) {
        const toEdgeId = fullTraffic.graph.turns.get(turnId)?.toEdgeId;
        if (!toEdgeId || !cityEdgeSet.has(toEdgeId)) continue;
        cityAdjacency.get(id)!.add(toEdgeId);
        cityAdjacency.get(toEdgeId)!.add(id);
      }
    }
    const remaining = new Set(cityEdgeIds);
    let components = 0;
    while (remaining.size) {
      components += 1;
      const queue = [remaining.values().next().value as string];
      remaining.delete(queue[0]);
      for (let head = 0; head < queue.length; head += 1) {
        for (const next of cityAdjacency.get(queue[head])!) {
          if (!remaining.delete(next)) continue;
          queue.push(next);
        }
      }
    }
    expect(components).toBe(1);

    const cityIntersectionIds = new Set(full.intersectionIds);
    for (const turn of fullTraffic.graph.turns.values()) {
      if (!cityIntersectionIds.has(turn.intersectionId)) continue;
      for (const crosswalkId of turn.crosswalks) {
        expect(full.crosswalkIds).toContain(crosswalkId);
      }
    }

    const crosswalkParent = new THREE.Group();
    const crosswalkVisuals = addCityCrosswalkVisuals(crosswalkParent, fullTraffic.graph, full.crosswalkIds);
    const zebra = crosswalkVisuals.getObjectByName("city-zebra-stripes") as THREE.InstancedMesh;
    expect(crosswalkParent.children).toContain(crosswalkVisuals);
    expect(zebra).toBeDefined();
    expect(zebra.count).toBeGreaterThan(full.crosswalkIds.length * 4);
    const firstStripeMatrix = new THREE.Matrix4();
    const firstStripePosition = new THREE.Vector3();
    zebra.getMatrixAt(0, firstStripeMatrix);
    firstStripePosition.setFromMatrixPosition(firstStripeMatrix);
    expect(firstStripePosition.y).toBeCloseTo(0.022);
    zebra.geometry.dispose();
    (Array.isArray(zebra.material) ? zebra.material : [zebra.material]).forEach((material) => material.dispose());
  });

  it("benchmarks the full software and GPU traffic budgets with live city sidewalks", () => {
    const runBudget = (vehicleCap: number, software: boolean) => {
      const traffic = new SaigonTrafficManager();
      const extension = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 } });
      traffic.registerCityIntersections(extension.intersectionIds);
      const plan = buildCityPedestrianPlan(city, extension, { software });
      traffic.pedestrians.registerStaticObstacles(plan.staticObstacles);
      for (const spawn of plan.spawns) traffic.pedestrians.registerSidewalkWalker(spawn);

      const slots = extension.edgeIds.flatMap((edgeId) => [0, 1].map((laneSlot) => ({ edgeId, laneSlot })));
      const vehicleCount = Math.min(vehicleCap, slots.length);
      for (let i = 0; i < vehicleCount; i += 1) {
        const slotIndex = Math.min(slots.length - 1, Math.floor(((i + 0.5) * slots.length) / vehicleCount));
        const { edgeId, laneSlot } = slots[slotIndex];
        const edge = traffic.graph.edges.get(edgeId)!;
        const category: "moto" | "car" | "van" = i % 10 < 7 ? "moto" : i % 10 < 9 ? "car" : "van";
        const fraction = 0.18 + ((i * 37 + laneSlot * 3) % 7) * 0.1;
        traffic.spawnVehicle({
          id: `CITY_BENCH_${software ? "SOFT" : "GPU"}_${i}`,
          category,
          edgeId,
          s: edge.length * fraction,
          laneIndex: (i % 2) as 0 | 1,
          halfWidth: category === "moto" ? 0.42 : category === "van" ? 0.98 : 0.92,
          halfLength: category === "moto" ? 1.02 : category === "van" ? 1.95 : 2.2,
        });
      }

      const samples = 300;
      const warmup = 60;
      const stepInput = { dt: 1 / 60, playerX: 0, playerY: 1.7, playerZ: -60, playerYaw: 0, wetness: 0.1 };
      for (let i = 0; i < warmup; i += 1) traffic.step(stepInput);
      const t0 = performance.now();
      for (let i = 0; i < samples; i += 1) traffic.step(stepInput);
      const elapsedMs = performance.now() - t0;
      const averageMs = elapsedMs / samples;
      console.info(
          `[saigon benchmark] ${software ? "software" : "GPU"}: ${vehicleCount}/${vehicleCap} xe + ${plan.walking} người đi bộ + ${plan.gathering} tụ tập, ` +
          `${extension.corridors} tuyến / ${extension.edgeIds.length} cạnh / ${extension.signalizedIntersectionIds.length} nút / ${extension.crosswalkIds.length} vạch, ` +
          `${averageMs.toFixed(2)} ms/step`,
      );
      expect(traffic.vehicles).toHaveLength(vehicleCount);
      expect(traffic.pedestrians.agents).toHaveLength(plan.spawns.length);
      expect(averageMs).toBeLessThan(software ? 20 : 28);
    };

    runBudget(160, true);
    runBudget(260, false);
  });
});
