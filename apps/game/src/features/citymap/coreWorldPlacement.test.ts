import { afterEach, describe, expect, it, vi } from "vitest";
import type { Object3D } from "three";

const shadowBakePositions = vi.hoisted(() => [] as Array<{ x: number; y: number; z: number }>);

vi.mock("../khupho/world/physics", () => ({ Physics: class {} }));
vi.mock("../khupho/world/interact", () => ({ Interactions: class {} }));
vi.mock("../khupho/world/neighborhood", () => ({ buildNeighborhood: () => [] }));
vi.mock("../khupho/world/people", () => ({ buildLife: () => null, PERSON_GROUPS: [] }));
vi.mock("../khupho/world/streetProps", () => ({ loadStreetProps: async () => [] }));
vi.mock("../khupho/world/streetFurniture", () => ({ loadStreetFurniture: async () => [], placeStreetFurniture: () => {} }));
vi.mock("../khupho/world/bikeRider", () => ({ loadBikeRider: async () => null, loadBaoThu: async () => null }));
vi.mock("../khupho/world/humans", () => ({ HumanLibrary: class { static async load() { return null; } } }));
vi.mock("../khupho/world/util", () => ({ mulberry32: () => () => 0.5 }));
vi.mock("../khupho/world/materials", () => ({
  setNightEmit: () => {},
  setWet: () => {},
  windUniform: { value: 0 },
}));
vi.mock("../khupho/world/staticMerge", () => ({
  mergeDevices: () => {},
  mergeHouseShells: () => {},
  mergeRigidParts: () => {},
}));
vi.mock("../khupho/world/shadowProxy", () => ({
  buildShadowProxies: (root: Object3D) => {
    root.updateWorldMatrix(true, false);
    shadowBakePositions.push({
      x: root.matrixWorld.elements[12],
      y: root.matrixWorld.elements[13],
      z: root.matrixWorld.elements[14],
    });
  },
}));

import { buildCoreWorld } from "./coreWorld";

afterEach(() => {
  vi.unstubAllGlobals();
  shadowBakePositions.length = 0;
});

describe("the attached core neighborhood world transform", () => {
  it("builds shadow proxies at the local origin, then exposes the placed wrapper", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 1;
    });

    const target = { x: 123.5, z: -456.25 };
    let observed: { x: number; z: number } | null = null;
    let localRoot: { x: number; y: number; z: number } | null = null;
    const world = await buildCoreWorld(target.x, target.z, {
      nolife: true,
      onWorldReady: (root) => {
        observed = { x: root.position.x, z: root.position.z };
        const child = root.children[0];
        localRoot = child ? { x: child.position.x, y: child.position.y, z: child.position.z } : null;
      },
    });

    expect(shadowBakePositions).toEqual([{ x: 0, y: 0, z: 0 }]);
    expect(observed).toEqual(target);
    expect(localRoot).toEqual({ x: 0, y: 0, z: 0 });
    expect(world.root.position.x).toBeCloseTo(target.x);
    expect(world.root.position.z).toBeCloseTo(target.z);
    world.dispose();
  });
});
