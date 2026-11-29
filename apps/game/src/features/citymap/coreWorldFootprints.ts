import { coreLots } from "../khupho/world/streetPlan";
import type { CityRect } from "./cityGen";

/**
 * Ground footprints of the hand-built neighborhood houses in their attached city-world coordinates.
 * `coreLots()` describes frontage lots; the alley rows are rotated and front yards sit just outside
 * those lot rectangles, so transform the same origins/rotations used by `buildNeighborhood()` here.
 */
export function coreWorldBuildingFootprints(originX: number, originZ: number): CityRect[] {
  return coreLots().map((lot) => {
    const width = lot.W;
    const depth = lot.D ?? 14;
    const yard = lot.yard ?? 0;

    if (lot.side === "S") {
      // buildNeighborhood: place(spec, x0, z0, 0); the yard is local -Z.
      return {
        x0: originX + lot.x0,
        x1: originX + lot.x1,
        z0: originZ + lot.z0 - yard,
        z1: originZ + lot.z0 + depth,
      };
    }
    if (lot.side === "N") {
      // buildNeighborhood: place(spec, x1, z1, PI); the local yard rotates toward +Z.
      return {
        x0: originX + lot.x1 - width,
        x1: originX + lot.x1,
        z0: originZ + lot.z1 - depth,
        z1: originZ + lot.z1 + yard,
      };
    }
    if (lot.side === "alleyW") {
      // Rotation -PI/2 turns local depth toward -X and frontage width toward +Z.
      return {
        x0: originX + lot.x1 - depth,
        x1: originX + lot.x1 + yard,
        z0: originZ + lot.z0,
        z1: originZ + lot.z0 + width,
      };
    }
    // Rotation +PI/2 has the same world-facing bounds; the lot's x0 is the house's local origin.
    return {
      x0: originX + lot.x0 - depth,
      x1: originX + lot.x0 + yard,
      z0: originZ + lot.z0,
      z1: originZ + lot.z0 + width,
    };
  });
}
