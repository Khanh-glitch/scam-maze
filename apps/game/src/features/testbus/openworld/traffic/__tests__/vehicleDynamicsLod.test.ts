import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { updateVehicleDynamicsAndRig } from "../vehicleDynamics";
import type { VehicleAgent } from "../types";

describe("city traffic visual LOD", () => {
  it("hides only the far detailed vehicle rig while keeping its world pose current", () => {
    const root = new THREE.Group();
    const chassis = new THREE.Group();
    const vehicle = {
      x: 42,
      z: -86,
      yaw: 0.4,
      lodTier: 2,
      speed: 0,
      latVel: 0,
      wheelBase: 2.5,
      steerAngle: 0,
      accel: 0,
      waitTime: 0,
      brakeLevel: 0,
      blinker: 0,
      rig: { root, chassis, wheels: [], wheelRadius: 0.3, lights: null },
    } as unknown as VehicleAgent;

    updateVehicleDynamicsAndRig(vehicle, 1 / 60, 0, 0, 0, 0, 0);
    expect(root.visible).toBe(false);
    expect(root.position.x).toBe(42);
    expect(root.position.z).toBe(-86);

    vehicle.lodTier = 1;
    updateVehicleDynamicsAndRig(vehicle, 1 / 60, 0, 0, 0, 0, 0);
    expect(root.visible).toBe(true);
    expect(root.position.x).toBe(42);
    expect(root.rotation.y).toBeCloseTo(0.4);
  });
});
