/**
 * CỔNG HỒI QUY: mỗi mẫu đồ vỉa hè phải trỏ vào **file thật** và **node thật** trong file đó.
 *
 * Vì sao cần: `PROP_TEMPLATES` khai `{ url, node }`, nhưng `placeStreetPropAssets` nạp GLB và tìm
 * node theo tên; nếu tên node sai một ký tự, nó **im lặng** dựng cả scene thay vì đúng cái xe máy —
 * và cả lô đồ trở thành một mớ hình chồng nhau. Nếu `url` sai, `load` ném và `cityLayer` chỉ
 * `console.warn`, để lại **đồ giả** ở đúng chỗ lẽ ra có asset thật. Cả hai lỗi đều không lộ ra
 * trong test nào đang có, và đều là "NPC/đồ dùng đồ giả" theo đúng nghĩa người dùng nêu.
 *
 * Test đọc **chunk JSON của GLB** (không parse hình học, không dựng three) nên chạy trong vài chục
 * mili giây — `GLTFLoader.parse` treo vô hạn với file lớn trong jsdom.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { PROP_TEMPLATES } from "../cityStreetProps";

interface GltfJson {
  nodes?: Array<{ name?: string; children?: number[] }>;
  scenes?: Array<{ nodes?: number[] }>;
}

function glbJson(url: string): GltfJson | null {
  // `url` là đường dẫn web (`/assets/…`); file nằm dưới `public/`.
  const path = `public${url}`;
  if (!existsSync(path)) return null;
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) return null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    if (type === 0x4e4f534a) return JSON.parse(buf.subarray(off + 8, off + 8 + len).toString("utf8"));
    off += 8 + len;
  }
  return null;
}

/** Tên của mọi node **có hình học thật sự** (node cha rỗng không tính là một cái xe máy). */
function meshNodes(j: GltfJson): Set<string> {
  const out = new Set<string>();
  for (const n of j.nodes ?? []) if (n.name && n.children === undefined) out.add(n.name);
  return out;
}

const templates = Object.entries(PROP_TEMPLATES).flatMap(([kind, list]) => (list ?? []).map((t) => ({ kind, ...t })));

describe("mẫu đồ vỉa hè trỏ đúng asset thật", () => {
  it("có mẫu để kiểm — không phải test rỗng", () => {
    expect(templates.length).toBeGreaterThanOrEqual(10);
  });

  it("mọi `url` đều là file GLB có thật trong `public/`", () => {
    const missing = templates.filter((t) => glbJson(t.url) === null).map((t) => `${t.kind}:${t.id} → ${t.url}`);
    expect(missing).toEqual([]);
  });

  it("mọi `node` khai báo đều **có thật** trong file — sai tên là cả lô dựng nhầm scene", () => {
    const bad: string[] = [];
    for (const t of templates) {
      if (!t.node) continue; // không khai `node` ⇒ cố ý dùng cả scene
      const j = glbJson(t.url);
      if (!j) continue; // đã bị test trước bắt
      const names = new Set((j.nodes ?? []).map((n) => n.name));
      if (!names.has(t.node)) bad.push(`${t.kind}:${t.id} → node "${t.node}" không có trong ${t.url}`);
    }
    expect(bad).toEqual([]);
  });

  it("mẫu không khai `node` phải là file **một vật thể** — không thì cả bộ sưu tập thành một đống", () => {
    // `street-props.optimized.glb` gói 34 node là **nhiều vật thể khác nhau** (thùng rác, tủ đổi pin,
    // xe bánh mì…): dùng cả scene thì mỗi chỗ đặt ra cả bộ 34 món chồng lên nhau. Đó là lý do mọi mẫu
    // trỏ vào file này **phải** khai `node`.
    //
    // Một chiếc xe máy lại đúng là nhiều mảnh rời (bike-pcx: 12 root — grips, yên, bánh, sườn…), nên
    // ngưỡng phải là "số vật thể", không phải "số root". Lấy 16 làm ranh giới: xe đúng 12, bộ sưu tập 34.
    const bad: string[] = [];
    for (const t of templates) {
      if (t.node) continue;
      const j = glbJson(t.url);
      if (!j) continue;
      const roots = j.scenes?.[0]?.nodes ?? [];
      if (roots.length > 16) bad.push(`${t.kind}:${t.id} → ${t.url} có ${roots.length} root (bộ sưu tập, phải khai node)`);
    }
    expect(bad).toEqual([]);
  });
});
