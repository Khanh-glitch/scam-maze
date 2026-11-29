import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { retargetClip } from "../../../khupho/world/retarget";

/**
 * Walk and idle clips for the street NPCs. Most NPC files (npc-alan, npc-sofia, ...) ship a 53-bone rig with no
 * clips, so they used to slide along the pavement in their bind pose. Like the khupho neighborhood, they borrow
 * juno3's Mixamo walk and idle, retargeted onto their own skeleton once per model file.
 */
const SOURCE = "/assets/testbus/ow/models/juno3.optimized.glb";
/** juno3's walk covers this many metres per second at the source's own height (measured in khupho). */
const SOURCE_WALK_SPEED = 1.359;
const SOURCE_HEIGHT = 1.7;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
let source: Promise<{ scene: T.Object3D; clips: T.AnimationClip[] } | null> | null = null;
const cache = new Map<string, Promise<StreetClips>>();

export interface StreetClips {
  walk?: T.AnimationClip;
  idle?: T.AnimationClip;
  /** Metres per second the walk clip covers for a model `height` metres tall at timeScale 1. */
  walkSpeedAt(height: number): number;
}

function loadSource() {
  source ??= loader
    .loadAsync(SOURCE)
    .then((g) => ({ scene: g.scene, clips: g.animations }))
    .catch(() => null);
  return source;
}

/**
 * HAI HỌ RIG trong cùng một danh sách model — đây là gốc của "NPC không có rig".
 *
 * `streetClips` cũ chỉ nhận ra rig UE (`pelvis`, `thigh_l`, … — 11/14 model của LTT: npc-alice,
 * npc-alan, npc-sofia, npc-nguoigia, npc-arthur, npc-freya, npc-linmei, npc-napole, npc-yoshida,
 * npc-archetype, npc-blackguy). Ba model còn lại (`juno3`, `rowan`, `manvn`) dùng bộ xương Mixamo
 * (`mixamorig:Hips`, `mixamorig:LeftUpLeg`, … hoặc `Hips`, `LeftUpLeg`).
 *
 * Với rig Mixamo, `retargetClip` ném ngay ở `bones.get('pelvis')!` (không có xương đó), cú ném bị
 * `catch` trong `streetClips` nuốt, và hàm trả về `{ walk: undefined, idle: undefined }`. Hệ quả:
 * mọi model Mixamo — trong đó có **chính nguồn clip** `juno3` — chạy trên hè ở **tư thế bind**, hai
 * tay dang ngang, không bước. Người dùng thấy đúng "người đi bộ không có rig".
 *
 * Nhận rig bằng **xương thật** chứ không bằng tên file: file nào có `pelvis` thì dùng bảng UE, file
 * nào chỉ có `Hips`/`mixamorig:Hips` thì dùng bảng Mixamo, và clip của chính nó dùng được nguyên
 * bản (không cần retarget).
 */
export type RigFamily = "ue" | "mixamo" | "none";

/** Nhận họ xương của một model đã nạp. `none` = không phải humanoid, không gắn được clip. */
export function rigFamilyOf(root: T.Object3D): RigFamily {
  let ue = false;
  let mixamo = false;
  root.traverse((o) => {
    const n = o.name;
    if (!n) return;
    if (n === "pelvis") ue = true;
    else if (/^(mixamorig:)?Hips$/i.test(n)) mixamo = true;
  });
  if (ue) return "ue";
  if (mixamo) return "mixamo";
  return "none";
}

/**
 * `key` identifies the model file, `rest` is the loaded scene before anything is posed or scaled, `own` its clips.
 */
export function streetClips(key: string, rest: T.Object3D, own: T.AnimationClip[]): Promise<StreetClips> {
  let p = cache.get(key);
  if (p) return p;
  const ownWalk = own.find((c) => /^walk$/i.test(c.name));
  const ownIdle = own.find((c) => /^idle$/i.test(c.name));
  const restClone = cloneSkinned(rest);
  const family = rigFamilyOf(restClone);
  p = (async (): Promise<StreetClips> => {
    const fixed = (h: number) => (SOURCE_WALK_SPEED * h) / SOURCE_HEIGHT;
    if (ownWalk && ownIdle) return { walk: ownWalk, idle: ownIdle, walkSpeedAt: fixed };
    // Chỉ rig UE mới cần mượn clip của juno3 (nó không tự có clip). Rig Mixamo (`juno3`, `rowan`,
    // `manvn`) đã có clip riêng nên nhánh này không tới được nữa; nếu tới thì cũng **không** được
    // retarget — bảng xương UE sẽ không khớp và clip sinh ra rỗng.
    const src = family === "ue" ? await loadSource() : null;
    if (!src) return { walk: ownWalk, idle: ownIdle, walkSpeedAt: fixed };
    const pick = (name: string) => src.clips.find((c) => c.name === name);
    const make = (name: string) => {
      const clip = pick(name);
      if (!clip) return undefined;
      try {
        return retargetClip(cloneSkinned(src.scene), cloneSkinned(restClone), clip, name);
      } catch (error) {
        console.warn(`[testbus] could not retarget ${name} onto ${key}`, error);
        return undefined;
      }
    };
    // `family === "none"`: không phải humanoid ⇒ trả clip gốc (có thể rỗng). Không bịa.
    if (!ownWalk && family !== "ue") return { walk: undefined, idle: ownIdle, walkSpeedAt: fixed };
    return { walk: ownWalk ?? make("walk"), idle: ownIdle ?? make("idle"), walkSpeedAt: fixed };
  })();
  cache.set(key, p);
  return p;
}
