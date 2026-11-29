import { describe, expect, it } from "vitest";
import { generateCity, type CityStreet } from "./cityGen";
import { buildCityMesh } from "./cityMesh";
import { CITY_AVENUE_MEDIAN_WIDTH_M, CITY_AVENUE_WIDTH } from "./roadSpec";

type ParkedBikeFootprint = { x: number; z: number; yaw: number; halfLength: number; halfWidth: number };

function parkedBikeIntersectsAsphalt(bike: ParkedBikeFootprint, street: CityStreet): boolean {
  const bikeForward = { x: Math.cos(bike.yaw), z: -Math.sin(bike.yaw) };
  const bikeSide = { x: Math.sin(bike.yaw), z: Math.cos(bike.yaw) };
  for (let i = 1; i < street.points.length; i += 1) {
    const [ax, az] = street.points[i - 1];
    const [bx, bz] = street.points[i];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const roadForward = { x: dx / length, z: dz / length };
    const roadSide = { x: -roadForward.z, z: roadForward.x };
    const center = { x: (ax + bx) / 2, z: (az + bz) / 2 };
    const halfLength = length / 2 + 0.15;
    const halfWidth = street.widthM / 2;
    const axes = [bikeForward, bikeSide, roadForward, roadSide];
    const separated = axes.some((axis) => {
      const bikeRadius = (bike.halfLength + 0.12) * Math.abs(axis.x * bikeForward.x + axis.z * bikeForward.z)
        + (bike.halfWidth + 0.12) * Math.abs(axis.x * bikeSide.x + axis.z * bikeSide.z);
      const roadRadius = halfLength * Math.abs(axis.x * roadForward.x + axis.z * roadForward.z)
        + halfWidth * Math.abs(axis.x * roadSide.x + axis.z * roadSide.z);
      const distance = Math.abs((bike.x - center.x) * axis.x + (bike.z - center.z) * axis.z);
      return distance >= bikeRadius + roadRadius;
    });
    if (!separated) return true;
  }
  return false;
}

/**
 * Hình học mà trang `/saigon` vẽ. Test này giữ đúng những thứ từng hỏng im lặng:
 * NaN trong ma trận (khối biến mất), toà nhà không có mái, và số khối phình to bất thường.
 */
describe("buildCityMesh", () => {
  const city = generateCity();
  const mesh = buildCityMesh(city);
  const all = [
    ...mesh.boxes, ...mesh.flat, ...mesh.details, ...mesh.prisms, ...mesh.gables,
    ...mesh.trunks, ...mesh.canopies, ...mesh.drums,
  ];

  it("không có khối nào chứa NaN hoặc số âm", () => {
    expect(all.length).toBeGreaterThan(10_000);
    const bad = all.filter((p) =>
      ![p.x, p.y, p.z, p.sx, p.sy, p.sz].every(Number.isFinite) || p.sx < 0 || p.sy < 0 || p.sz < 0,
    );
    expect(bad).toHaveLength(0);
  });

  it("mỗi toà nhà có thân (khối cao hơn 1 m) và không nằm ngoài khung quá xa", () => {
    const F = city.frame;
    const outside = all.filter((p) =>
      p.x < F.x0 - 60 || p.x > F.x1 + 60 || p.z < F.z0 - 60 || p.z > F.z1 + 60,
    );
    // đồ án cho phép: mốc nhô ra ngoài khung (Landmark ở góc), nên chỉ kiểm tỉ lệ
    expect(outside.length / all.length).toBeLessThan(0.02);
  });

  it("có tháp cao, có mái dốc, có chi tiết mặt tiền — thành phố không phải toàn hộp", () => {
    expect(mesh.stats.towers).toBeGreaterThan(300);
    expect(mesh.stats.steppedBuildings).toBeGreaterThan(100);
    // Ngưỡng cũ 800, rồi 700. Từ khi lề dành cho map chuẩn là 18 m (đủ chiều sâu dãy nhà của nó,
    // không phải chỉ 2 m như lề đường), thành phố mất thêm ~90 lô sát mép map chuẩn — còn ~661 mái
    // dốc: vẫn là "thành phố không phải toàn hộp", chỉ khác là đất đó do map chuẩn dựng.
    expect(mesh.stats.gabledRoofs).toBeGreaterThan(600);
    expect(mesh.details.length).toBeGreaterThan(5_000);
    expect(mesh.drums.length).toBeGreaterThan(300);
    expect(mesh.stats.maxY).toBeGreaterThan(200);
  });

  it("9 mốc thật đều có nhãn đúng độ cao toà", () => {
    expect(mesh.anchors).toHaveLength(city.anchors.length + 1); // +1 nhãn "Khu phố gốc"
    const landmark = mesh.anchors.find((a) => a.id === "landmark81");
    expect(landmark?.y).toBeGreaterThan(400);
    const core = mesh.anchors.find((a) => a.id === "core-street");
    expect(core?.name).toContain(city.core.streetName);
  });

  it("đai chuyển tiếp có hè, bó vỉa, cây, đèn và mặt phố thấp tầng đã lọc", () => {
    const belt = mesh.stats.transitionBelt;
    expect(belt.surfaceTiles).toBeGreaterThan(0);
    expect(belt.curbs).toBeGreaterThan(0);
    expect(belt.lowRiseBuildings).toBeGreaterThan(0);
    expect(belt.trees).toBeGreaterThan(0);
    expect(belt.lamps).toBeGreaterThan(0);
  });

  it("đại lộ dài có dải phân cách nổi thật, nằm trong khổ đường đã quy định", () => {
    expect(CITY_AVENUE_WIDTH).toBe(21.2);
    expect(CITY_AVENUE_MEDIAN_WIDTH_M).toBe(1.2);
    expect(mesh.stats.physicalMedians).toBeGreaterThan(10);
    expect(mesh.stats.medianLengthM).toBeGreaterThan(1_000);
    expect(mesh.medianSolids).toHaveLength(mesh.medians.length);
    expect(mesh.poleSolids).toHaveLength(mesh.poles.length);
    expect(mesh.poleSolids.length).toBeGreaterThan(500);
    for (let i = 0; i < mesh.poles.length; i += 1) {
      const pole = mesh.poles[i];
      const solid = mesh.poleSolids[i];
      expect(solid.x0).toBeLessThan(pole.x);
      expect(solid.x1).toBeGreaterThan(pole.x);
      expect(solid.z0).toBeLessThan(pole.z);
      expect(solid.z1).toBeGreaterThan(pole.z);
    }
    for (let i = 0; i < mesh.medians.length; i += 1) {
      const median = mesh.medians[i];
      const solid = mesh.medianSolids[i];
      // 0.88 m planted centre + two 0.16 m raised kerbs = 1.2 m, reserved inside (not added to) 21.2 m.
      expect(median.sz + 0.32).toBeCloseTo(CITY_AVENUE_MEDIAN_WIDTH_M, 6);
      expect(median.sy).toBeGreaterThan(0);
      expect(median.color).toBe("#6d7952");
      expect(median.sx).toBeGreaterThan(0);
      expect(median.sx).toBeLessThan(500);
      expect(solid.x0).toBeLessThan(solid.x1);
      expect(solid.z0).toBeLessThan(solid.z1);
      expect(city.buildings.some((b) => !b.walkable && solid.x0 < b.x1 && solid.x1 > b.x0 && solid.z0 < b.z1 && solid.z1 > b.z0)).toBe(false);
    }
  });

  it("xe máy dựng trên hè không chồng footprint lên asphalt hoặc miệng giao lộ", () => {
    expect(city.props.filter((prop) => prop.kind === "moto").length).toBeGreaterThan(1_000);
    expect(mesh.parkedBikeFootprints.length).toBeGreaterThan(250);
    const intrusions: string[] = [];
    for (const bike of mesh.parkedBikeFootprints) {
      for (const street of city.streets) {
        if (!parkedBikeIntersectsAsphalt(bike, street)) continue;
        intrusions.push(`${bike.x.toFixed(2)},${bike.z.toFixed(2)} → ${street.id}`);
        break;
      }
    }
    expect(intrusions.slice(0, 12)).toEqual([]);
    expect(intrusions.length).toBe(0);
  });

  it("đường có bó vỉa: vỉa hè cao hơn lòng đường", () => {
    const road = mesh.flat.filter((b) => b.color === "#5a5964" || b.color === "#605e6b");
    const walk = mesh.flat.filter((b) => b.color === "#8e8b86");
    expect(road.length).toBeGreaterThan(50);
    expect(walk.length).toBeGreaterThan(50);
    const roadTop = Math.max(...road.map((b) => b.y + b.sy));
    const walkTop = Math.max(...walk.map((b) => b.y + b.sy));
    expect(walkTop).toBeGreaterThan(roadTop);
  });
});
