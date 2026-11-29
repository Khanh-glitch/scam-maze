import { describe, expect, it } from "vitest";
import { generateCity, type CityProp, type CityStreet } from "./cityGen";
import { buildCityMesh, type Part } from "./cityMesh";
import { REAL_WORLD_MARGIN_M, inRealWorld } from "./realWorldFootprint";
import { coreWorldBuildingFootprints } from "./coreWorldFootprints";

const city = generateCity(undefined, { realWorld: true });
const mesh = buildCityMesh(city);
const asphalt = mesh.flat.filter((part) => part.color === "#5a5964" || part.color === "#605e6b");
const coreBuildingRects = coreWorldBuildingFootprints(city.core.x, city.core.z);
const coreSafeMesh = buildCityMesh(city, { protectedSolidRects: coreBuildingRects });
const coreSafeAsphalt = coreSafeMesh.flat.filter((part) => part.color === "#5a5964" || part.color === "#605e6b");
const close = (a: number, b: number, epsilon = 1e-4) => Math.abs(a - b) <= epsilon;
const angleDistance = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

function renderedPropMotos(): Part[] {
  return mesh.flat.filter((part) =>
    part.color === "#5a5f6a" && close(part.sx, 0.8) && close(part.sy, 1.05) && close(part.sz, 1.9),
  );
}

/** SAT between the rendered curb-bike box (local +Z is its long axis) and one asphalt segment. */
function bikePartHitsStreet(bike: Part, street: CityStreet): boolean {
  const yaw = bike.ry ?? 0;
  const forward = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const side = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  for (let i = 1; i < street.points.length; i += 1) {
    const [ax, az] = street.points[i - 1];
    const [bx, bz] = street.points[i];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const roadForward = { x: dx / length, z: dz / length };
    const roadSide = { x: -roadForward.z, z: roadForward.x };
    const centerX = (ax + bx) / 2;
    const centerZ = (az + bz) / 2;
    const separated = [forward, side, roadForward, roadSide].some((axis) => {
      const bikeRadius = (bike.sz / 2 + 0.12) * Math.abs(axis.x * forward.x + axis.z * forward.z)
        + (bike.sx / 2 + 0.12) * Math.abs(axis.x * side.x + axis.z * side.z);
      const roadRadius = (length / 2 + 0.15) * Math.abs(axis.x * roadForward.x + axis.z * roadForward.z)
        + street.widthM / 2 * Math.abs(axis.x * roadSide.x + axis.z * roadSide.z);
      const distance = Math.abs((bike.x - centerX) * axis.x + (bike.z - centerZ) * axis.z);
      return distance >= bikeRadius + roadRadius;
    });
    if (!separated) return true;
  }
  return false;
}

function closestStreetDirection(prop: CityProp, streets: readonly CityStreet[]): { distance: number; x: number; z: number } | null {
  let best: { distance: number; x: number; z: number } | null = null;
  for (const street of streets) {
    for (let i = 1; i < street.points.length; i += 1) {
      const [ax, az] = street.points[i - 1];
      const [bx, bz] = street.points[i];
      const dx = bx - ax;
      const dz = bz - az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-9
        ? Math.max(0, Math.min(1, ((prop.x - ax) * dx + (prop.z - az) * dz) / lengthSq))
        : 0;
      const x = ax + dx * t;
      const z = az + dz * t;
      const vx = x - prop.x;
      const vz = z - prop.z;
      const distance = Math.hypot(vx, vz);
      if (!best || distance < best.distance) best = { distance, x: vx / Math.max(distance, 1e-6), z: vz / Math.max(distance, 1e-6) };
    }
  }
  return best;
}

function partOverlapsBuilding(part: Part, building: { x0: number; x1: number; z0: number; z1: number }): boolean {
  const yaw = part.ry ?? 0;
  const forward = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const side = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const rectCenterX = (building.x0 + building.x1) / 2;
  const rectCenterZ = (building.z0 + building.z1) / 2;
  const rectHalfX = (building.x1 - building.x0) / 2;
  const rectHalfZ = (building.z1 - building.z0) / 2;
  const axes = [forward, side, { x: 1, z: 0 }, { x: 0, z: 1 }];
  return !axes.some((axis) => {
    const partRadius = (part.sx / 2) * Math.abs(axis.x * forward.x + axis.z * forward.z)
      + (part.sz / 2) * Math.abs(axis.x * side.x + axis.z * side.z);
    const buildingRadius = rectHalfX * Math.abs(axis.x) + rectHalfZ * Math.abs(axis.z);
    const distance = Math.abs((part.x - rectCenterX) * axis.x + (part.z - rectCenterZ) * axis.z);
    return distance >= partRadius + buildingRadius - 1e-6;
  });
}

function partCoversRoadPoint(part: Part, x: number, z: number): boolean {
  const yaw = part.ry ?? 0;
  const forward = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const side = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const dx = x - part.x;
  const dz = z - part.z;
  return Math.abs(dx * forward.x + dz * forward.z) <= part.sx / 2 + 1e-5
    && Math.abs(dx * side.x + dz * side.z) <= part.sz / 2 + 1e-5;
}

describe("rendered city props use their audited world transforms", () => {
  it("draws every parked CityProp scooter with its checked heading", () => {
    const props = city.props.filter((prop) => prop.kind === "moto");
    const parts = renderedPropMotos();
    const missingOrRotated = props.flatMap((prop) => {
      const part = parts.find((candidate) => close(candidate.x, prop.x) && close(candidate.z, prop.z));
      return !part || angleDistance(part.ry ?? 0, prop.rot) > 1e-4
        ? [`${prop.x.toFixed(2)},${prop.z.toFixed(2)} expected ${prop.rot.toFixed(3)} got ${part?.ry?.toFixed(3) ?? "missing"}`]
        : [];
    });
    expect(missingOrRotated.slice(0, 8)).toEqual([]);
    expect(missingOrRotated).toHaveLength(0);
  });

  it("keeps rendered CityProp scooter footprints off every asphalt segment", () => {
    const intrusions: string[] = [];
    for (const bike of renderedPropMotos()) {
      const street = city.streets.find((candidate) => bikePartHitsStreet(bike, candidate));
      if (street) intrusions.push(`${bike.x.toFixed(2)},${bike.z.toFixed(2)} → ${street.id} yaw=${(bike.ry ?? 0).toFixed(3)}`);
    }
    expect(intrusions.slice(0, 8)).toEqual([]);
    expect(intrusions).toHaveLength(0);
  });

  it("orients each generated lamp toward its nearest carriageway and renders the arm in that direction", () => {
    const lamps = city.props.filter((prop) => prop.kind === "lamp");
    const aimErrors: string[] = [];
    const missingArms: string[] = [];
    for (const lamp of lamps) {
      const assignedStreet = city.streets.find((street) => street.id === lamp.streetId);
      const nearest = assignedStreet ? closestStreetDirection(lamp, [assignedStreet]) : null;
      if (!nearest || nearest.distance < 0.1) {
        aimErrors.push(`${lamp.x.toFixed(2)},${lamp.z.toFixed(2)} missing street owner`);
        continue;
      }
      const heading = { x: Math.sin(lamp.rot), z: Math.cos(lamp.rot) };
      const dot = heading.x * nearest.x + heading.z * nearest.z;
      if (dot < 0.85) aimErrors.push(`${lamp.x.toFixed(2)},${lamp.z.toFixed(2)} dot=${dot.toFixed(2)}`);

      const armCenterX = lamp.x + heading.x;
      const armCenterZ = lamp.z + heading.z;
      const arm = mesh.details.find((part) =>
        part.color === "#5a6066" && close(part.sx, 0.09) && close(part.sy, 0.09) && close(part.sz, 2.0)
        && close(part.x, armCenterX) && close(part.z, armCenterZ) && angleDistance(part.ry ?? 0, lamp.rot) < 1e-4,
      );
      if (!arm) missingArms.push(`${lamp.x.toFixed(2)},${lamp.z.toFixed(2)} yaw=${lamp.rot.toFixed(3)}`);
    }
    expect(aimErrors.slice(0, 8)).toEqual([]);
    expect(aimErrors).toHaveLength(0);
    expect(missingArms.slice(0, 8)).toEqual([]);
    expect(missingArms).toHaveLength(0);
  });
});

describe("the attached core neighborhood owns its house footprints", () => {
  it("regression: removes generated asphalt intersections with core houses", () => {
    const oldIntersections = asphalt.filter((road) => coreBuildingRects.some((building) => partOverlapsBuilding(road, building)));
    const protectedIntersections = coreSafeAsphalt.filter((road) =>
      coreBuildingRects.some((building) => partOverlapsBuilding(road, building)),
    );
    expect(oldIntersections.length).toBeGreaterThan(0);
    expect(protectedIntersections).toEqual([]);
  });

  it("keeps procedural buildings out of the actual attached-house footprints", () => {
    const intruders = city.buildings.filter((building) =>
      coreBuildingRects.some((coreHouse) =>
        Math.min(building.x1, coreHouse.x1) > Math.max(building.x0, coreHouse.x0) &&
        Math.min(building.z1, coreHouse.z1) > Math.max(building.z0, coreHouse.z0),
      ),
    );
    expect(intruders.map((building) => `${building.id}/${building.anchor ?? "-"}`)).toEqual([]);
  });
});

describe("rendered asphalt agrees with its building-clearance plan", () => {
  it("does not cross any solid procedural building footprint", () => {
    const intrusions: string[] = [];
    const buildings = city.buildings.filter((building) => !building.walkable);
    for (const road of asphalt) {
      const c = Math.abs(Math.cos(road.ry ?? 0));
      const s = Math.abs(Math.sin(road.ry ?? 0));
      const hx = (c * road.sx + s * road.sz) / 2;
      const hz = (s * road.sx + c * road.sz) / 2;
      const roadBounds = { x0: road.x - hx, x1: road.x + hx, z0: road.z - hz, z1: road.z + hz };
      for (const building of buildings) {
        if (building.x1 <= roadBounds.x0 || building.x0 >= roadBounds.x1 || building.z1 <= roadBounds.z0 || building.z0 >= roadBounds.z1) continue;
        if (!partOverlapsBuilding(road, building)) continue;
        intrusions.push(`${road.x.toFixed(2)},${road.z.toFixed(2)} ${road.sx.toFixed(2)}x${road.sz.toFixed(2)} → ${building.id}`);
        if (intrusions.length >= 16) break;
      }
      if (intrusions.length >= 16) break;
    }
    expect(intrusions).toEqual([]);
  });

  it("renders continuous road surface outside map-owned streets and the attached core road", () => {
    const cellSize = 48;
    const buckets = new Map<string, Part[]>();
    const key = (x: number, z: number) => `${x}:${z}`;
    for (const part of asphalt) {
      const c = Math.abs(Math.cos(part.ry ?? 0));
      const s = Math.abs(Math.sin(part.ry ?? 0));
      const hx = (c * part.sx + s * part.sz) / 2;
      const hz = (s * part.sx + c * part.sz) / 2;
      const x0 = Math.floor((part.x - hx) / cellSize);
      const x1 = Math.floor((part.x + hx) / cellSize);
      const z0 = Math.floor((part.z - hz) / cellSize);
      const z1 = Math.floor((part.z + hz) / cellSize);
      for (let ix = x0; ix <= x1; ix += 1) for (let iz = z0; iz <= z1; iz += 1) {
        const bucket = buckets.get(key(ix, iz));
        if (bucket) bucket.push(part);
        else buckets.set(key(ix, iz), [part]);
      }
    }

    const missing: string[] = [];
    const cellCovered = (x: number, z: number) =>
      (buckets.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize))) ?? []).some((part) => partCoversRoadPoint(part, x, z));
    for (const street of city.streets) {
      for (let i = 1; i < street.points.length; i += 1) {
        const [ax, az] = street.points[i - 1];
        const [bx, bz] = street.points[i];
        const dx = bx - ax;
        const dz = bz - az;
        const length = Math.hypot(dx, dz);
        const samples = Math.ceil(length / 3);
        for (let sample = 1; sample < samples; sample += 1) {
          const t = sample / samples;
          const x = ax + dx * t;
          const z = az + dz * t;
          if (inRealWorld(x, z, street.widthM / 2 + REAL_WORLD_MARGIN_M + 0.25)) continue;
          if (street.id === city.core.streetId && x >= city.core.x0 && x <= city.core.x1 && Math.abs(z - city.core.z) <= 0.1) continue;
          if (cellCovered(x, z)) continue;
          missing.push(`${street.id} ${x.toFixed(1)},${z.toFixed(1)}`);
          if (missing.length >= 16) break;
        }
        if (missing.length >= 16) break;
      }
      if (missing.length >= 16) break;
    }
    expect(missing).toEqual([]);
  });
});
