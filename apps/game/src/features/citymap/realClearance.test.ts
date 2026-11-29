/**
 * CỔNG HỒI QUY: thành phố thủ tục **không được** mọc lên hình học dựng tay.
 *
 * Vì sao có file này: `planAudit` chỉ đọc `cityGen` nên nó báo "0 lỗi" trong khi Lý Thái Tổ đầy nhà
 * đè đường. Cửa ải cũ chỉ canh thành phố tự sinh; đây canh **giao diện giữa hai hệ**.
 *
 * Bốn thứ được canh:
 *  1. lưới chừa đất `RESERVE_*` khớp hình học thật (sinh lại thì ra đúng số ô, sai số 0);
 *  2. mặt đường dựng tay nằm trong `REAL_WORLD_PAVED_RECTS`;
 *  3. **0** nhà thủ tục đè lên hình học dựng tay (kiểm theo **ô 2 m**, không theo hộp bao);
 *  4. **0** nhà thủ tục nằm trong vùng đi được của map thật.
 */
import { describe, expect, it } from "vitest";
import { installCanvasShim } from "./tools/canvasShim";
import { buildRealWorldForAudit } from "./tools/realTopView";
import { extractRealFootprints, encodeReserveRuns, buildingsOnReal } from "./realOverlap";
import { generateCity } from "./cityGen";
import { REAL_WORLD_PAVED_RECTS, RESERVE_RUNS, inRealWorld } from "./realWorldFootprint";

installCanvasShim();

describe("thành phố thủ tục vs hình học dựng tay", () => {
  const scene = buildRealWorldForAudit().scene;
  const footprints = extractRealFootprints(scene, { cellM: 2 });

  it("lưới chừa đất khớp hình học thật", () => {
    // Nếu ai sửa phố dựng tay mà không sinh lại lưới, đây là chỗ đỏ.
    const now = encodeReserveRuns(footprints, 2);
    expect(now.runs).toBe(RESERVE_RUNS.trim());
  });

  it("mặt đường dựng tay nằm trong vùng chừa đất đã khai báo", () => {
    // Mặt đường là tấm phẳng dày 0,16 m nên bị luật `minThicknessM` loại ở lưới chính — đo riêng.
    const ground = extractRealFootprints(scene, { cellM: 2, minTop: -1, minThicknessM: 0.05 });
    const road = ground.filter((f) => f.top < 1.2 && f.z1 - f.z0 > 100);
    expect(road.length).toBeGreaterThan(0);
    for (const f of road) {
      expect(
        REAL_WORLD_PAVED_RECTS.some((r) => r.x0 <= f.x0 + 0.01 && r.x1 >= f.x1 - 0.01 && r.z0 <= f.z0 + 0.01 && r.z1 >= f.z1 - 0.01),
      ).toBe(true);
    }
  });

  it("không nhà thủ tục nào đè lên hình học dựng tay", () => {
    const city = generateCity(undefined, { realWorld: true });
    const hits = buildingsOnReal(city.buildings, footprints);
    expect(hits.map((h) => `${h.id} đè ${Math.round(h.hits[0].cells[0])},${Math.round(h.hits[0].cells[1])}`)).toEqual([]);
  });

  it("không khối dựng tay nào ĐỨNG GIỮA lòng đại lộ Lý Thái Tổ", () => {
    // Lỗi người dùng thấy bằng mắt: "nhà xây lấn đường / trên đường" ở khu Lý Thái Tổ. Đo đúng cái
    // mắt thấy: hai dải nhựa của LTT là x −20…−13 và x 0…7, khoảng giữa (x −13…0) **phải trống** —
    // nó là lòng đường hai chiều. Khối dựng tay nào có ô 2 m rơi vào đó là nhà đứng trên nhựa.
    //
    // Đo theo **ô phủ thật**, không theo hộp bao: một mesh của `saigonDistricts` gộp cả hai dãy nhà
    // hai bên đường, hộp bao của nó trùm qua lòng đường dù không có tam giác nào ở giữa. Và chỉ tính
    // khối **đứng trên mặt đất** (`bottom ≤ 0,35`): ban công, mái tôn, biển hiệu nhô ra trên hè là
    // đúng kiểu Sài Gòn, không phải lỗi.
    const all = extractRealFootprints(scene, { cellM: 2, minTop: -3, minThicknessM: 0.02 });
    const mid: Array<[number, number]> = [];
    for (const f of all) {
      if (f.top <= 2.5 || f.bottom > 0.35) continue;
      for (let i = 0; i < f.cells.length; i += 2) {
        const cx = f.cells[i];
        const cz = f.cells[i + 1];
        if (cx > -13 && cx < 0 && cz > -196 && cz < 100) mid.push([cx, cz]);
      }
    }
    expect(mid.slice(0, 8)).toEqual([]);
  });

  it("không nhà thủ tục nào nằm trong vùng đi được của map thật", () => {
    const city = generateCity(undefined, { realWorld: true });
    const inside = city.buildings.filter((b) => !b.walkable && inRealWorld((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2));
    expect(inside.map((b) => b.id)).toEqual([]);
  });
});
