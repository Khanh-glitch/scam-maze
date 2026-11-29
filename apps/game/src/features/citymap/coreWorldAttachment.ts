import type * as THREE from "three";
import type { CoreWorld } from "./coreWorld";

/**
 * Owns the short interval between a core world's scene root becoming visible and its async build finishing.
 * The page drives `update` from its frame loop and releases the same world/root on route unmount.
 */
export interface CoreWorldAttachment {
  attachRoot(root: THREE.Group): void;
  attachWorld(world: CoreWorld): void;
  update(dt: number, elapsedSeconds: number): void;
  dispose(): void;
}

export function createCoreWorldAttachment(parent: THREE.Object3D): CoreWorldAttachment {
  let root: THREE.Group | null = null;
  let world: CoreWorld | null = null;
  let disposed = false;

  const attachRoot = (next: THREE.Group) => {
    if (disposed) {
      next.removeFromParent();
      return;
    }
    if (root && root !== next && root.parent === parent) parent.remove(root);
    root = next;
    if (root.parent !== parent) parent.add(root);
  };

  return {
    attachRoot,
    attachWorld(next) {
      if (disposed) {
        next.dispose();
        return;
      }
      world = next;
      attachRoot(next.root);
    },
    update(dt, elapsedSeconds) {
      world?.update(dt, elapsedSeconds);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      world?.dispose();
      world = null;
      root?.removeFromParent();
      root = null;
    },
  };
}
