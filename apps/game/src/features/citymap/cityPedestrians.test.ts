import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { generateCity } from "./cityGen";
import { extendTrafficGraph } from "./cityTraffic";
import { addCityPedestrianPopulation, buildCityPedestrianPlan, resolveRealNpcVisualBudget } from "./cityPedestrians";
import { inRealWorld } from "./realWorldFootprint";
import { SaigonTrafficManager } from "../testbus/openworld/traffic";

function walkCell(city: ReturnType<typeof generateCity>, x: number, z: number): number {
  const i = Math.floor((x - city.frame.x0) / city.walk.step);
  const j = Math.floor((z - city.frame.z0) / city.walk.step);
  if (i < 0 || j < 0 || i >= city.walk.nx || j >= city.walk.nz) return -1;
  return city.walk.cells[j * city.walk.nx + i];
}

describe("citywide sidewalk life", () => {
  it("places walkers on public sidewalks across the full graph and adds storefront activity", () => {
    const city = generateCity(undefined, { realWorld: true });
    const traffic = new SaigonTrafficManager();
    const extension = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 } });
    traffic.registerCityIntersections(extension.intersectionIds);
    const plan = buildCityPedestrianPlan(city, extension, { software: true });

    expect(plan.corridorsUsed).toBeGreaterThan(10);
    expect(plan.walking).toBe(78);
    expect(plan.gathering).toBe(18);
    expect(plan.staticObstacles.length).toBeGreaterThan(city.buildings.filter((building) => !building.walkable).length);

    const walkers = plan.spawns.filter((spawn) => spawn.route?.length === 2);
    expect(walkers.length).toBe(plan.walking);
    expect(walkers.every((walker) => walker.canCross && walker.crossingAxis)).toBe(true);
    expect(walkers.every((walker) => walkCell(city, walker.x, walker.z) === 0)).toBe(true);
    expect(new Set(plan.spawns.filter((spawn) => spawn.activity === "vendor").map((spawn) => spawn.id)).size).toBeGreaterThan(0);
    expect(plan.spawns.some((spawn) => spawn.activity === "talking" || spawn.activity === "queue" || spawn.activity === "phone")).toBe(true);

    const sidewalkSamples = walkers.flatMap((walker) => {
      const [a, b] = walker.route!;
      const distance = Math.hypot(b.x - a.x, b.z - a.z);
      const count = Math.ceil(distance / 2);
      return Array.from({ length: count + 1 }, (_, i) => ({
        x: a.x + ((b.x - a.x) * i) / count,
        z: a.z + ((b.z - a.z) * i) / count,
      }));
    });
    expect(sidewalkSamples.every((point) => walkCell(city, point.x, point.z) === 0 && !inRealWorld(point.x, point.z, 1.8))).toBe(true);

    const xs = walkers.map((walker) => walker.x);
    const zs = walkers.map((walker) => walker.z);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(220);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(220);
  });

  it("keeps a nonzero skinned-rig LOD on software renderers instead of degrading to unrigged crowd primitives", () => {
    expect(resolveRealNpcVisualBudget(false)).toBe(14);
    expect(resolveRealNpcVisualBudget(true)).toBeGreaterThan(0);
    expect(resolveRealNpcVisualBudget(true)).toBeLessThan(resolveRealNpcVisualBudget(false));
    expect(resolveRealNpcVisualBudget(true, 0)).toBe(0);
    expect(resolveRealNpcVisualBudget(true, 2)).toBe(2);
  });

  it("uses the same TrafficManager pedestrian brain and removes city agents cleanly", () => {
    const city = generateCity(undefined, { realWorld: true });
    const traffic = new SaigonTrafficManager();
    const extension = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 } });
    traffic.registerCityIntersections(extension.intersectionIds);
    const before = traffic.pedestrians.agents.length;
    const parent = new THREE.Group();
    const population = addCityPedestrianPopulation(traffic, city, extension, parent, {
      software: true,
      maxWalkers: 24,
      maxGathering: 6,
      maxRealNpcVisuals: 0,
    });

    expect(population.walkingCount).toBe(24);
    expect(population.gatheringCount).toBe(6);
    expect(population.count).toBe(30);
    expect(traffic.pedestrians.agents.length).toBe(before + population.count);
    expect(parent.children).toContain(population.root);
    population.update(1 / 60, 0, -60);
    expect(population.root.getObjectByName("city-crowd-torsos")).toBeDefined();
    expect(population.root.getObjectByName("city-crowd-legs")).toBeDefined();

    population.dispose();
    expect(traffic.pedestrians.agents.length).toBe(before);
    expect(parent.children).not.toContain(population.root);
  });
});
