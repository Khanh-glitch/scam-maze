import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { CoreWorld } from "./coreWorld";
import { createCoreWorldAttachment } from "./coreWorldAttachment";

function fakeWorld(root: THREE.Group, update = vi.fn(), dispose = vi.fn()) {
  return { root, update, dispose } as unknown as CoreWorld;
}

describe("core world scene attachment", () => {
  it("mounts the early root, updates the completed world, and disposes both", () => {
    const scene = new THREE.Scene();
    const attachment = createCoreWorldAttachment(scene);
    const root = new THREE.Group();
    const update = vi.fn();
    const dispose = vi.fn();

    attachment.attachRoot(root);
    expect(root.parent).toBe(scene);
    attachment.attachWorld(fakeWorld(root, update, dispose));
    attachment.update(1 / 60, 1.25);
    expect(update).toHaveBeenCalledWith(1 / 60, 1.25);

    attachment.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(root.parent).toBeNull();
  });

  it("releases a world that finishes after unmount", () => {
    const scene = new THREE.Scene();
    const attachment = createCoreWorldAttachment(scene);
    const root = new THREE.Group();
    const dispose = vi.fn();

    attachment.dispose();
    attachment.attachRoot(root);
    attachment.attachWorld(fakeWorld(root, vi.fn(), dispose));

    expect(root.parent).toBeNull();
    expect(dispose).toHaveBeenCalledOnce();
    expect(() => attachment.update(1 / 60, 1)).not.toThrow();
  });

  it("can mount the neighborhood beneath a visibility-controlled outdoor group", () => {
    const scene = new THREE.Scene();
    const outdoor = new THREE.Group();
    scene.add(outdoor);
    const attachment = createCoreWorldAttachment(outdoor);
    const root = new THREE.Group();

    attachment.attachRoot(root);
    expect(root.parent).toBe(outdoor);
    outdoor.visible = false;
    expect(root.visible).toBe(true);
    expect(outdoor.visible).toBe(false);

    attachment.dispose();
    expect(root.parent).toBeNull();
  });
});
