/**
 * CỔNG HỒI QUY: cột đèn của thành phố thủ tục **đứng đúng chỗ**.
 *
 * Lỗi người dùng thấy: "đèn đặt sai vị trí" — cột mọc giữa lòng đường, hoặc tay cần không với tới làn
 * nên đèn treo lơ lửng trên vỉa hè. Engine đã có `validateApproach` (dùng cho map dựng tay) kiểm đúng
 * bốn thứ: cột ngoài bó vỉa, ngoài nửa bề rộng của làn ngược chiều, sau vạch dừng, không đè vạch đi
 * bộ, tay cần chĩa về tim đường và với tới làn xa nhất. Thành phố thủ tục **chưa từng** chạy nó.
 *
 * Đo được (bản vá này): 56 nhánh có đèn trong thành phố, **0** nhánh sai.
 */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { generateCity } from "../cityGen";
import { extendTrafficGraph } from "../cityTraffic";
import { signalizeCityIntersections } from "../citySignals";
import { deriveSignalApproaches, validateApproach } from "../../testbus/openworld/world/signalPlacement";
import { SaigonTrafficManager } from "../../testbus/openworld/traffic";

describe("cột đèn ngã tư thành phố", () => {
  const city = generateCity(undefined, { realWorld: true });
  const traffic = new SaigonTrafficManager();
  const ext = extendTrafficGraph(traffic.graph, city, { near: { x: 0, z: -60 }, radiusM: 900, maxCorridors: 24 });
  // `maxIntersections: 0` ⇒ bật pha cho mọi ngã tư nhưng không dựng cột GLB (jsdom không nạp được GLB).
  // `deriveSignalApproaches` chỉ cần `signalized`.
  signalizeCityIntersections(traffic.graph, traffic, { parent: new THREE.Group(), junctions: ext.junctions, maxIntersections: 0 });
  const wanted = new Set(ext.junctions.map((j) => j.id));
  const mine = deriveSignalApproaches(traffic.graph).filter((a) => wanted.has(a.intersectionId));

  it("có nhánh đèn thật để kiểm — không phải test rỗng", () => {
    expect(mine.length).toBeGreaterThan(24);
  });

  it("mọi cột đèn đứng ngoài lòng đường, sau vạch, không đè vạch đi bộ, tay cần với tới làn", () => {
    const bad = mine
      .map((a) => ({ id: `${a.intersectionId}:${a.edgeId}`, v: validateApproach(a, traffic.graph) }))
      .filter((x) => !x.v.ok)
      .map((x) => `${x.id} — ${x.v.problems.join("; ")}`);
    expect(bad).toEqual([]);
  });
});
