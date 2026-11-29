import { afterAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { buildCityMesh, type Part } from "./cityMesh";
import { generateCity, type CityRect } from "./cityGen";
import { coreWorldBuildingFootprints } from "./coreWorldFootprints";
import { buildSaigonDistricts } from "../testbus/openworld/world/saigonDistricts";
import { WorldStreamer } from "../testbus/openworld/world/WorldStreamer";

vi.mock("../testbus/openworld/world/signalBuilder", () => ({
  buildIntersectionSignals: () => ({ staticLamps: [], poles: [] }),
}));

const noop = () => {};
const makeCanvasContext = () => ({
  canvas: { width: 1, height: 1 },
  createRadialGradient: () => ({ addColorStop: noop }),
  createLinearGradient: () => ({ addColorStop: noop }),
  createPattern: () => null,
  fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
  moveTo: noop, lineTo: noop, arc: noop, rect: noop, roundRect: noop, ellipse: noop,
  quadraticCurveTo: noop, bezierCurveTo: noop, setLineDash: noop, clip: noop, arcTo: noop,
  transform: noop, setTransform: noop, fill: noop, stroke: noop, save: noop, restore: noop,
  translate: noop, rotate: noop, scale: noop, drawImage: noop, putImageData: noop,
  fillText: noop, strokeText: noop, measureText: () => ({ width: 0 }),
  getImageData: (_x: number, _y: number, width: number, height: number) => ({
    data: new Uint8ClampedArray(Math.max(1, width * height * 4)), width, height,
  }),
  createImageData: (width: number, height: number) => ({
    data: new Uint8ClampedArray(Math.max(1, width * height * 4)), width, height,
  }),
}) as unknown as CanvasRenderingContext2D;

if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = ((kind: string) => kind === "2d" ? makeCanvasContext() : null) as typeof HTMLCanvasElement.prototype.getContext;
}

const mapScene = new THREE.Scene();
const districts = buildSaigonDistricts(mapScene, new WorldStreamer(), true, noop, undefined, undefined, { horizon: false });
const mapBuildingRects: CityRect[] = districts.solids
  .filter((solid) => solid.x1 - solid.x0 >= 3.5 && solid.z1 - solid.z0 >= 3.5)
  .map(({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 }));
const city = generateCity(undefined, { realWorld: true, protectedSolidRects: mapBuildingRects });
const coreHouseRects = coreWorldBuildingFootprints(city.core.x, city.core.z);
const beforeMesh = buildCityMesh(city);
const protectedMesh = buildCityMesh(city, { protectedSolidRects: [...mapBuildingRects, ...coreHouseRects] });
const asphaltParts = (parts: readonly Part[]) => parts.filter((part) => part.color === "#5a5964" || part.color === "#605e6b");
const beforeAsphalt = asphaltParts(beforeMesh.flat);
const protectedAsphalt = asphaltParts(protectedMesh.flat);

afterAll(() => districts.dispose());

function partOverlapsRect(part: Part, rect: CityRect): boolean {
  const yaw = part.ry ?? 0;
  const forward = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const side = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const cx = (rect.x0 + rect.x1) / 2;
  const cz = (rect.z0 + rect.z1) / 2;
  const hx = (rect.x1 - rect.x0) / 2;
  const hz = (rect.z1 - rect.z0) / 2;
  return ![{ x: 1, z: 0 }, { x: 0, z: 1 }, forward, side].some((axis) => {
    const roadRadius = part.sx / 2 * Math.abs(axis.x * forward.x + axis.z * forward.z)
      + part.sz / 2 * Math.abs(axis.x * side.x + axis.z * side.z);
    const rectRadius = hx * Math.abs(axis.x) + hz * Math.abs(axis.z);
    const distance = Math.abs((part.x - cx) * axis.x + (part.z - cz) * axis.z);
    return distance >= roadRadius + rectRadius - 1e-6;
  });
}

const overlaps = (part: Part, rect: CityRect) => partOverlapsRect(part, rect);
const rectsOverlap = (a: CityRect, b: CityRect) =>
  Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.z1, b.z1) > Math.max(a.z0, b.z0);

describe("runtime city surfaces respect existing and attached buildings", () => {
  it("regression: clips the generated street off the north-row shophouses", () => {
    const rowHouse = mapBuildingRects.find((rect) =>
      rect.x0 <= 18.6 && rect.x1 >= 18.6 && rect.z0 <= -34.5 && rect.z1 >= -34.5,
    );
    expect(rowHouse).toBeDefined();
    expect(beforeAsphalt.some((part) => overlaps(part, rowHouse!))).toBe(true);
    expect(protectedAsphalt.some((part) => overlaps(part, rowHouse!))).toBe(false);
  });

  it("clips generated asphalt from every broad existing-world solid and attached core house", () => {
    const oldMapIntrusions = beforeAsphalt.filter((part) => mapBuildingRects.some((rect) => overlaps(part, rect)));
    const oldCoreIntrusions = beforeAsphalt.filter((part) => coreHouseRects.some((rect) => overlaps(part, rect)));
    expect(oldMapIntrusions.length).toBeGreaterThan(0);
    expect(oldCoreIntrusions.length).toBeGreaterThan(0);
    expect(protectedAsphalt.filter((part) =>
      [...mapBuildingRects, ...coreHouseRects].some((rect) => overlaps(part, rect)),
    )).toEqual([]);
  });

  it("keeps procedural building footprints out of the actual open-world solids", () => {
    const intruders = city.buildings.filter((building) =>
      mapBuildingRects.some((solid) => rectsOverlap(building, solid)),
    );
    expect(intruders.map((building) => `${building.id}/${building.kind}`)).toEqual([]);
  });

  it("keeps procedural buildings out of the attached core houses too", () => {
    const intruders = city.buildings.filter((building) =>
      coreHouseRects.some((house) => rectsOverlap(building, house)),
    );
    expect(intruders.map((building) => `${building.id}/${building.anchor ?? "-"}`)).toEqual([]);
  });

  it("preserves the authored anchor buildings after applying runtime solids", () => {
    const served = new Set(city.metrics.anchorsServedByRealWorld);
    const missing = city.anchors.filter((anchor) =>
      !served.has(anchor.id) && !city.buildings.some((building) => building.anchor === anchor.id),
    );
    expect(missing.map((anchor) => anchor.id)).toEqual([]);
    expect(city.metrics.anchorsMissing).toEqual([]);
  });
});
