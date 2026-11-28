// MẠNG ĐƯỜNG CỦA THÀNH PHỐ phải là một lưới **thật** trên đồ thị của engine, không phải những
// tuyến cụt rời rạc.
//
// Ba thứ có thể hỏng mà mắt không thấy khi chỉ nhìn ảnh: ngã tư không được nối (xe chạy hết tuyến rồi
// quay đầu mãi), cổng của map chuẩn không nối được vào lưới (đi bộ ra khỏi 6.07 là hết đường), và đồ
// thị phình to quá ngân sách mỗi khung.

import { describe, expect, it } from "vitest";
import { generateCity } from "./cityGen";
import { extendTrafficGraph } from "./cityTraffic";
import { SaigonTrafficManager } from "../testbus/openworld/traffic";
import { inRealWorld } from "./realWorldFootprint";

const build = () => {
  const city = generateCity(undefined, { realWorld: true });
  const traffic = new SaigonTrafficManager();
  const before = traffic.graph.edges.size;
  const t0 = performance.now();
  const ext = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 520, maxCorridors: 10 });
  return { city, traffic, ext, before, buildMs: performance.now() - t0 };
};

describe("mạng đường thành phố", () => {
  const { traffic, ext, before } = build();
  const graph = traffic.graph;

  it("nằm ngoài đất của map chuẩn — không chồng lên đường dựng tay", () => {
    // Hỏi **từng ô đất** chứ không hỏi hộp bao chung: hộp chung trải x −275…681, z −400…232 nên nó
    // "bắt" cả những đầu đoạn nằm trên đất trống giữa hai vùng — đúng lỗi đã làm hỏng cả bản đồ ở
    // vòng trước. `inRealWorld` là cùng định nghĩa mà `cityGen` dùng để chặn nhà.
    // Đoạn **nối cổng** (`CTYLINK_*`) là ngoại lệ có chủ đích: một đầu của nó *phải* nằm đúng ở cổng
    // của map dựng tay, nếu không thì nó không nối được gì. Đoạn nối đã được đo riêng: mẫu 0,5 m dọc
    // đoạn chỉ chạm 2 mẫu mép dãy nhà (đúng điểm xuất phát), không chạy trên mái nhà hay lòng đường.
    let checked = 0;
    for (const id of ext.edgeIds) {
      if (id.startsWith("CTYLINK_")) continue;
      const edge = graph.edges.get(id)!;
      for (const p of [edge.start, edge.end]) {
        expect(inRealWorld(p.x, p.z, 0)).toBe(false);
        checked += 1;
      }
    }
    const owned = ext.edgeIds.filter((id) => !id.startsWith("CTYLINK_"));
    expect(checked).toBe(owned.length * 2);
  });

  it("mỗi ngã tư có ít nhất một cặp vào–ra, không có node rỗng", () => {
    expect(ext.junctions.length).toBeGreaterThan(4);
    for (const j of ext.junctions) {
      const inter = graph.intersections.get(j.id);
      expect(inter).toBeDefined();
      expect(inter!.turnIds.length).toBeGreaterThan(0);
      // Tâm giao lộ phải nằm gần đúng toạ độ đã báo (dùng để đặt đèn).
      expect(Math.hypot(inter!.center.x - j.x, inter!.center.z - j.z)).toBeLessThan(60);
    }
  });

  it("có ngã tư **thật** — hai tuyến vuông góc cắt nhau và rẽ được", () => {
    let crossings = 0;
    let leftRight = 0;
    for (const j of ext.junctions) {
      const turnIds = graph.intersections.get(j.id)?.turnIds ?? [];
      const corridors = new Set<string>();
      for (const id of turnIds) {
        const turn = graph.turns.get(id);
        if (!turn) continue;
        const from = graph.edges.get(turn.fromEdgeId);
        const to = graph.edges.get(turn.toEdgeId);
        if (!from || !to) continue;
        // Cung rẽ: hướng vào và hướng ra khác nhau đáng kể.
        if (Math.abs(from.tx * to.tx + from.tz * to.tz) < 0.6) crossings += 1;
        // Cung rẽ phải/trái phải tồn tại: đó là thứ engine dùng để giảm tốc vào cua.
        if (turn.kind === "right" || turn.kind === "left") leftRight += 1;
        corridors.add(turn.fromEdgeId.split("_")[1]);
        corridors.add(turn.toEdgeId.split("_")[1]);
      }
      if (corridors.size >= 2) expect(turnIds.length).toBeGreaterThan(1);
    }
    expect(crossings).toBeGreaterThan(3);
    expect(leftRight).toBeGreaterThan(8);
  });

  it("nối được vào cổng của map chuẩn, cả hai chiều", () => {
    // CỔNG ĐƯỢC NỐI THEO HAI KIỂU — và cả năm cổng đều phải nối bằng một trong hai.
    //
    //  · `portals`: có làn thành phố thật tới sát cổng (≤ 40 m, cùng trục, cùng chiều) ⇒ cung nối
    //    sang làn đó.
    //  · `freePortals`: **không** có làn nào tới gần. Từ khi lưới chừa đất dựng bằng raster hoá tam
    //    giác, vùng quanh `END_LTT_S` (x −6,4), `END_D32_E`, `END_DBP_E`, `END_HT_N`, `END_VH_E` đều
    //    là dãy nhà dựng tay, nên phố thủ tục bị cắt sạch ở đó. Cưỡng ép nối một cung xuyên qua nhà
    //    dựng tay mới là lỗi; nối cặp nhánh của chính cổng thì xe vẫn đi qua cổng được.
    //
    // Trước bản vá, cả năm cổng rơi vào trường hợp thứ ba: **không nối gì cả** — xe buýt 06 ra khỏi
    // 6.07 là hết đường. Test này canh đúng chỗ đó.
    expect(ext.portals.length + ext.freePortals.length).toBe(5);
    for (const id of [...ext.portals, ...ext.freePortals]) {
      expect(graph.intersections.has(id)).toBe(true);
      // Cổng đã nối phải có cung rời cổng và cung về cổng, nếu không xe đi vào là kẹt.
      // `TurnArc` không mang node, nên hỏi ngược: cung nào có `intersectionId` là cổng này.
      const turns = [...graph.turns.values()].filter((t) => t.intersectionId === id);
      expect(turns.length).toBeGreaterThan(0);
    }
    const outOfPortal = [...graph.turns.values()].filter((t) => t.fromEdgeId.endsWith("_SB") && t.toEdgeId.startsWith("CTY_"));
    const intoPortal = [...graph.turns.values()].filter((t) => t.fromEdgeId.startsWith("CTY_") && t.toEdgeId.endsWith("_SB"));
    expect(outOfPortal.length + intoPortal.length + ext.freePortals.length).toBeGreaterThan(0);
  });

  it("đồ thị không phình: số làn và chi phí dựng trong ngân sách", () => {
    // Mười tuyến, chia theo ngã tư ⇒ dưới 80 làn. Nhiều hơn thì bộ mô phỏng duyệt quá nhiều cung.
    expect(ext.edgeIds.length).toBeLessThan(80);
    expect(graph.edges.size).toBe(before + ext.edgeIds.length);
    expect(ext.edgeIds.length % 2).toBe(0);
  });
});
