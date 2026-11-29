/**
 * CỔNG HỒI QUY: **họ xương** của model người phải được nhận đúng.
 *
 * Lỗi thật đứng sau "người đi bộ không có rig": `streetClips` chỉ nhận rig UE (`pelvis`, `thigh_l`).
 * Ba model dùng bộ xương Mixamo (`juno3`, `rowan`, `manvn` — trong đó `juno3` **là nguồn clip**) bị
 * đưa vào `retargetClip`, hàm này ném ngay ở `bones.get("pelvis")!` vì rig Mixamo không có xương
 * `pelvis`. Cú ném bị `catch` nuốt, `streetClips` trả `{ walk: undefined }`, và NPC chạy trên hè ở
 * **tư thế bind**: hai tay dang ngang, hai chân không bước.
 *
 * Test chỉ dựng cây xương bằng tay (không nạp GLB: `GLTFLoader` không parse nổi file 2,2 MB trong
 * jsdom — nó treo vô hạn). Cái cần canh là **luật nhận rig**, không phải phần đọc file.
 */
import { describe, expect, it } from "vitest";
import * as T from "three";
import { rigFamilyOf } from "./streetClips";

function rig(names: string[]): T.Object3D {
  const root = new T.Group();
  let parent: T.Object3D = root;
  for (const n of names) {
    const bone = new T.Bone();
    bone.name = n;
    parent.add(bone);
    // Bone kế tiếp là con của bone trước — đúng hình dạng chuỗi xương thật.
    parent = bone;
  }
  root.updateMatrixWorld(true);
  return root;
}

describe("nhận họ xương của model người", () => {
  it("rig UE (npc-alice, npc-alan, …) — 11/14 model của LTT", () => {
    expect(rigFamilyOf(rig(["Root", "pelvis", "spine_01", "neck_01", "head", "thigh_l"]))).toBe("ue");
  });

  it("rig Mixamo có tiền tố (juno3, rowan) — chính là model nguồn clip", () => {
    expect(rigFamilyOf(rig(["mixamorig:Hips", "mixamorig:Spine", "mixamorig:Head", "mixamorig:LeftUpLeg"]))).toBe("mixamo");
  });

  it("rig Mixamo không tiền tố (manvn)", () => {
    expect(rigFamilyOf(rig(["Hips", "Spine", "Neck", "Head", "LeftUpLeg"]))).toBe("mixamo");
  });

  it("không phải humanoid thì trả none, không đoán bừa", () => {
    expect(rigFamilyOf(rig(["RootNode", "Body", "Wheel"]))).toBe("none");
  });

  it("`pelvis` thắng `Hips` khi model mang cả hai (không được nhận nhầm họ)", () => {
    expect(rigFamilyOf(rig(["Hips", "pelvis", "thigh_l"]))).toBe("ue");
  });
});
