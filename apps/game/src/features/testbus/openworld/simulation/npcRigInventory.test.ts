/**
 * CỔNG HỒI QUY: danh sách model người phải **đúng là** những file có rig humanoid trong repo.
 *
 * Hai lỗi đã có thật, và cả hai đều không nhìn thấy bằng mắt khi chỉ đọc code:
 *
 *  1. `cityPedestrians.NPC_MODELS` và `residents.names` (LTT) khai 14–15 file, nhưng không ai kiểm
 *     file nào thật sự **có xương**. Một cái tên gõ sai hay một file bị thay bằng mesh tĩnh sẽ lặng
 *     lẽ biến thành "NPC trượt trên hè ở tư thế bind" — đúng lỗi người dùng thấy.
 *  2. Hai họ xương trộn lẫn (UE 53 xương và Mixamo 64 xương). Không có cổng nào ghi lại chuyện đó,
 *     nên bản vá "retarget clip cho mọi NPC" trước đây im lặng bỏ qua cả họ Mixamo.
 *
 * Test đọc **chunk JSON của GLB** (không parse hình học, không dựng three) nên chạy trong vài chục
 * mili giây và không bao giờ treo như `GLTFLoader.parse` trong jsdom.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NPC_MODELS } from "../../../citymap/cityPedestrians";

const DIR = "public/assets/testbus/ow/models";

/** Đọc chunk JSON của GLB. Trả `null` nếu file không phải GLB hoặc không có chunk JSON. */
function glbJson(name: string): { nodes: Array<{ name?: string }>; skins?: Array<{ joints: number[] }>; animations?: Array<{ name?: string }> } | null {
  let buf: Buffer;
  try {
    buf = readFileSync(`${DIR}/${name}.optimized.glb`);
  } catch {
    return null;
  }
  if (buf.readUInt32LE(0) !== 0x46546c67) return null; // "glTF"
  let off = 12;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    if (type === 0x4e4f534a) return JSON.parse(buf.subarray(off + 8, off + 8 + len).toString("utf8"));
    off += 8 + len;
  }
  return null;
}

/** Tên xương của **skin đầu tiên** — đúng bộ xương mà `SkinnedMesh` của model dùng. */
function jointsOf(name: string): string[] {
  const j = glbJson(name);
  const skin = j?.skins?.[0];
  if (!j || !skin) return [];
  return skin.joints.map((i) => j.nodes[i]?.name ?? "").filter(Boolean);
}

const family = (joints: string[]): "ue" | "mixamo" | "none" =>
  joints.includes("pelvis") ? "ue" : joints.some((n) => /^(mixamorig:)?Hips$/i.test(n)) ? "mixamo" : "none";

describe("kho model người của LTT", () => {
  it("mọi model trong danh sách đều có rig humanoid — không có file mồ côi", () => {
    const broken = NPC_MODELS.filter((n) => family(jointsOf(n)) === "none");
    expect(broken).toEqual([]);
  });

  it("mọi model có rig đều có clip đi bộ dùng được — hoặc tự có, hoặc mượn được", () => {
    // Model UE không có clip riêng: mượn `juno3` qua `streetClips`. Điều kiện để mượn được là
    // **nguồn** phải có clip `walk`, và nguồn phải là rig Mixamo (bảng xương UE chỉ retarget được
    // từ Mixamo). Nếu ai đổi nguồn sang một rig không có `walk`, cả 11 NPC UE mất dáng đi.
    const src = glbJson("juno3");
    const walk = (src?.animations ?? []).find((a) => /^walk$/i.test(a.name ?? ""));
    expect(walk).toBeDefined();
    expect(family(jointsOf("juno3"))).toBe("mixamo");

    const missing = NPC_MODELS.filter((n) => {
      const fam = family(jointsOf(n));
      if (fam === "mixamo") return !(glbJson(n)?.animations ?? []).some((a) => /^walk$/i.test(a.name ?? ""));
      return false;
    });
    expect(missing).toEqual([]);
  });

  it("danh sách cư dân LTT (`residents.names`) cũng phải có rig — cùng một `streetClips` lo clip", () => {
    // `residents.ts` khai danh sách **riêng**; nó cũng đi qua `streetClips`, nên cùng bản vá họ xương.
    // Nhưng nếu ai thêm một tên không có rig vào danh sách này, triệu chứng lại là "người đi bộ không
    // có rig" — chỉ khác chỗ đứng.
    const src = readFileSync("src/features/testbus/openworld/simulation/residents.ts", "utf8");
    const block = src.slice(src.indexOf("const names = ["), src.indexOf("];", src.indexOf("const names = [")));
    const names = [...block.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(10);
    const broken = names.filter((n) => family(jointsOf(n)) === "none");
    expect(broken).toEqual([]);
  });

  it("ghi lại phân bố hai họ xương — đổi thành một họ là thay đổi có chủ ý, không lặng lẽ", () => {
    const ue = NPC_MODELS.filter((n) => family(jointsOf(n)) === "ue");
    const mixamo = NPC_MODELS.filter((n) => family(jointsOf(n)) === "mixamo");
    expect(ue.length + mixamo.length).toBe(NPC_MODELS.length);
    // So **tập hợp**, không so thứ tự: thứ tự trong `NPC_MODELS` là thứ tự đặt người dọc phố.
    expect([...mixamo].sort()).toEqual(["juno3", "manvn", "rowan"]);
  });
});
