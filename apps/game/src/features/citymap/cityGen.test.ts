// Khoá hình dạng bản đồ thành phố 1:8 để các con số trong `docs/product/CITY_MAP.md` còn đúng.
//
// Test này dựng thành phố bằng chính `generateCity()` mà game dùng, rồi kiểm những thứ người chơi
// sẽ va phải: đi được liền một mảnh, POI đứng được, không có nhà lơ lửng trên sông, mặt phố có nhà,
// và mọi toà đều biết mình mở ra đường nào. Nếu cố ý đổi hình dạng: chạy
// `node apps/game/scripts/city-audit.ts`, rồi cập nhật `docs/product/CITY_MAP.md`.
import { describe, expect, it } from "vitest";
import { cellAt, generateCity, isWalkable, rectIntersectsStreetAsphalt, type City, type CityStreet } from "./cityGen";
import { rectHitsRealWorld } from "./realWorldFootprint";

const city: City = generateCity();

const walkableKm2 = city.metrics.walkableAreaM2 / 1e6;

// Ground-contact radii match the rendered base, not tree canopies or lamp arms that may overhang.
const PROP_GROUND_RADIUS_M: Record<string, number> = {
  tree: 0.16,
  lamp: 0.24,
  bin: 0.45,
  moto: 1.17,
  stall: 0.95,
  sign: 0.45,
  cone: 0.26,
  hoarding: 1.72,
  tank: 0.7,
  clothes: 0.8,
  shrine: 0.46,
};

function pointSegmentDistance(x: number, z: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-9
    ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq))
    : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

function propIntersectsStreet(prop: City["props"][number], street: CityStreet): boolean {
  if (prop.kind !== "moto") {
    const radius = PROP_GROUND_RADIUS_M[prop.kind] ?? 0.7;
    return street.points.slice(1).some((b, index) =>
      pointSegmentDistance(prop.x, prop.z, street.points[index], b) < street.widthM / 2 + radius + 0.15,
    );
  }

  const bikeForward = { x: Math.sin(prop.rot), z: Math.cos(prop.rot) };
  const bikeSide = { x: Math.cos(prop.rot), z: -Math.sin(prop.rot) };
  for (let i = 1; i < street.points.length; i += 1) {
    const [ax, az] = street.points[i - 1];
    const [bx, bz] = street.points[i];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const roadForward = { x: dx / length, z: dz / length };
    const roadSide = { x: -roadForward.z, z: roadForward.x };
    const centerX = (ax + bx) / 2;
    const centerZ = (az + bz) / 2;
    const separated = [bikeForward, bikeSide, roadForward, roadSide].some((axis) => {
      const bikeRadius = 1.07 * Math.abs(axis.x * bikeForward.x + axis.z * bikeForward.z)
        + 0.52 * Math.abs(axis.x * bikeSide.x + axis.z * bikeSide.z);
      const roadRadius = (length / 2 + 0.15) * Math.abs(axis.x * roadForward.x + axis.z * roadForward.z)
        + street.widthM / 2 * Math.abs(axis.x * roadSide.x + axis.z * roadSide.z);
      const distance = Math.abs((prop.x - centerX) * axis.x + (prop.z - centerZ) * axis.z);
      return distance >= bikeRadius + roadRadius;
    });
    if (!separated) return true;
  }
  return false;
}

describe("rectIntersectsStreetAsphalt", () => {
  const street: CityStreet = {
    id: "sat-test",
    name: "SAT test street",
    klass: "street",
    widthM: 4,
    points: [[0, 0], [10, 0]],
  };

  it("uses full asphalt width and the mesh end-cap extension", () => {
    expect(rectIntersectsStreetAsphalt({ x0: 4, x1: 6, z0: 1.9, z1: 2.1 }, street)).toBe(true);
    expect(rectIntersectsStreetAsphalt({ x0: 4, x1: 6, z0: 2.01, z1: 3 }, street)).toBe(false);
    expect(rectIntersectsStreetAsphalt({ x0: 10.1, x1: 10.2, z0: -0.5, z1: 0.5 }, street)).toBe(true);
    expect(rectIntersectsStreetAsphalt({ x0: 10.16, x1: 10.3, z0: -0.5, z1: 0.5 }, street)).toBe(false);
  });

  it("uses each segment's own tangent for bent street polylines", () => {
    const bent: CityStreet = { ...street, points: [[0, 0], [10, 0], [10, 10]] };
    expect(rectIntersectsStreetAsphalt({ x0: 9.5, x1: 10.5, z0: 4, z1: 6 }, bent)).toBe(true);
    expect(rectIntersectsStreetAsphalt({ x0: 12.1, x1: 13.1, z0: 4, z1: 6 }, bent)).toBe(false);
  });
});

describe("generateCity", () => {
  it("tất định: cùng seed cho ra cùng thành phố", () => {
    const again = generateCity();
    expect(again.buildings.length).toBe(city.buildings.length);
    expect(again.streets.length).toBe(city.streets.length);
    expect(again.pois.length).toBe(city.pois.length);
    expect(again.buildings[123].x0).toBe(city.buildings[123].x0);
  });

  // Trần nới 0,43 → 0,52 khi lòng đường không còn được phép có nhà: mỗi lô góc/ngã tư từng đè lên
  // vỉa hè nay bị cắt, nên phần đất đó thành đi-được thật thay vì bị một toà nhà chiếm chỗ.
  it("diện tích đi được nằm trong khung 0,30–0,52 km²", () => {
    expect(walkableKm2).toBeGreaterThan(0.3);
    // Trần nới 0,52 → 0,56: lề dành đất cho map chuẩn là 18 m (đủ chiều sâu dãy nhà của nó), nên
    // vành đai quanh map chuẩn không còn lô nào — diện tích đi được tăng thêm ~0,003 km².
    expect(walkableKm2).toBeLessThan(0.56);
  });

  it("đi được liền một mảnh, và phòng là điểm xuất phát", () => {
    expect(city.metrics.components).toBe(1);
    expect(city.metrics.reachableFromRoomPct).toBeGreaterThan(99);
  });

  it("mọi POI đều đứng được theo hình học chính xác", () => {
    const blocked = city.pois.filter((p) => !isWalkable(city, p.x, p.z));
    expect(blocked.map((p) => p.name)).toEqual([]);
  });

  it("không toà nào nằm trên sông hay ngoài khung", () => {
    const wet = city.buildings.filter(
      (b) =>
        b.x1 > b.x0 && b.z1 > b.z0 &&
        city.water.some((w) => Math.min(b.x1, w.x1) > Math.max(b.x0, w.x0) && Math.min(b.z1, w.z1) > Math.max(b.z0, w.z0)),
    );
    expect(wet.length).toBe(0);
    const outside = city.buildings.filter(
      (b) => b.x0 < city.frame.x0 || b.x1 > city.frame.x1 || b.z0 < city.frame.z0 || b.z1 > city.frame.z1,
    );
    expect(outside.length).toBe(0);
  });

  it("mọi toà đều biết mình mở ra đâu", () => {
    const noSource = city.buildings.filter((b) => !b.street && !b.anchor && b.on !== "court");
    expect(noSource.length).toBe(0);
  });

  it("mặt phố có nhà: nhịp nhà ống đạt A-list ở phường nhà ống và chợ", () => {
    const byClass = city.metrics.frontageByClass;
    expect(byClass.residential).toBeGreaterThanOrEqual(12);
    expect(byClass.market).toBeGreaterThanOrEqual(12);
    expect(city.metrics.frontageBuiltPct).toBeGreaterThanOrEqual(45);
  });

  it("mật độ chi tiết vỉa hè đạt 25 vật thể/100 m", () => {
    const per100m = (city.props.length / Math.max(1, city.metrics.streetLengthM)) * 100;
    expect(per100m).toBeGreaterThanOrEqual(25);
    expect(city.props.length).toBeGreaterThan(6000);
  });

  it("mỗi phường có POI riêng và đủ đất", () => {
    const perDistrict = new Map<string, number>();
    for (const poi of city.pois) perDistrict.set(poi.district, (perDistrict.get(poi.district) ?? 0) + 1);
    for (const district of city.districts) {
      expect(perDistrict.get(district.id) ?? 0).toBeGreaterThanOrEqual(10);
    }
  });

  it("lưới đi được khớp hình học ở mức dung sai một ô", () => {
    // Lưới 0,5 m chỉ là xấp xỉ: một điểm có thể đứng được trong khi ô chứa nó bị toà nhà phủ một
    // phần. Sai lệch cho phép là 1 ô; sai nhiều hơn nghĩa là raster và hình học lệch nhau thật.
    let disagree = 0;
    for (const poi of city.pois) {
      if (isWalkable(city, poi.x, poi.z) && cellAt(city, poi.x, poi.z) !== 0) disagree += 1;
    }
    expect(disagree / city.pois.length).toBeLessThan(0.05);
  });

  it("footprint props không lấn lên asphalt, kể cả pivot không nằm trong lòng đường", () => {
    const intrusions: string[] = [];
    for (const prop of city.props) {
      for (const street of city.streets) {
        if (!propIntersectsStreet(prop, street)) continue;
        intrusions.push(`${prop.kind}@${prop.x.toFixed(2)},${prop.z.toFixed(2)} → ${street.id}`);
        break;
      }
    }
    expect(intrusions.slice(0, 12)).toEqual([]);
    expect(intrusions.length).toBe(0);
  });

  it("lòng đường trống: không toà nào chặn tim đường", () => {
    // Bất biến mới của bản đồ: toà nhà không được đè lên lòng đường. Đo bằng cách đi dọc tim
    // từng tuyến — đúng cách `city-audit.ts` đo, nhưng ở đây là cổng chặn hồi quy.
    const blocked: string[] = [];
    for (const st of city.streets) {
      const [ax, az] = st.points[0];
      const [bx, bz] = st.points[st.points.length - 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 6) continue;
      const n = Math.max(2, Math.round(len / 2));
      for (let i = 0; i <= n; i += 1) {
        const t = i / n;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        if (!isWalkable(city, x, z)) {
          blocked.push(st.name);
          break;
        }
      }
    }
    expect(blocked).toEqual([]);
  });

  it("mọi footprint nhà đặc nằm ngoài asphalt toàn bề rộng đã render", () => {
    const bounds = city.streets.map((street) => ({
      street,
      x0: Math.min(...street.points.map(([x]) => x)) - street.widthM / 2 - 0.15,
      x1: Math.max(...street.points.map(([x]) => x)) + street.widthM / 2 + 0.15,
      z0: Math.min(...street.points.map(([, z]) => z)) - street.widthM / 2 - 0.15,
      z1: Math.max(...street.points.map(([, z]) => z)) + street.widthM / 2 + 0.15,
    }));
    const intrusions: string[] = [];
    for (const building of city.buildings) {
      if (building.walkable) continue;
      for (const road of bounds) {
        if (building.x1 < road.x0 || building.x0 > road.x1 || building.z1 < road.z0 || building.z0 > road.z1) continue;
        if (rectIntersectsStreetAsphalt(building, road.street)) {
          intrusions.push(`${building.id} → ${road.street.id}`);
          break;
        }
      }
    }
    expect(intrusions).toEqual([]);
  });

  it("mốc metro giữ chỗ và park không đè footprint nhà phố", () => {
    const metro = city.buildings.find((building) => building.anchor === "metro-ben-thanh");
    expect(metro).toBeDefined();
    const overlapsMetro = city.buildings.filter((building) => {
      if (building.walkable || building.id === metro?.id) return false;
      return Math.min(building.x1, metro!.x1) > Math.max(building.x0, metro!.x0) &&
        Math.min(building.z1, metro!.z1) > Math.max(building.z0, metro!.z0);
    });
    expect(overlapsMetro.map((building) => building.id)).toEqual([]);
    expect(city.buildings.some((building) => building.kind === "park" && building.anchor === "tao-dan")).toBe(true);

    const solids = city.buildings.filter((building) => !building.walkable).sort((a, b) => a.x0 - b.x0);
    const overlaps: string[] = [];
    for (let i = 0; i < solids.length; i += 1) {
      const a = solids[i];
      for (let j = i + 1; j < solids.length && solids[j].x0 < a.x1; j += 1) {
        const b = solids[j];
        if (Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.z1, b.z1) > Math.max(a.z0, b.z0)) {
          overlaps.push(`${a.id} × ${b.id}`);
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  it("cầu Thị Nghè bắc qua kênh và đi được trên mặt cầu", () => {
    const bridge = city.streets.find((s) => s.klass === "bridge");
    expect(bridge?.name).toBe("Cầu Thị Nghè");
    const [ax, az] = bridge!.points[0];
    const [bx, bz] = bridge!.points[bridge!.points.length - 1];
    for (let i = 0; i <= 10; i += 1) {
      expect(isWalkable(city, ax + ((bx - ax) * i) / 10, az + ((bz - az) * i) / 10)).toBe(true);
    }
  });

  it("điểm xuất phát không nằm trong tường", () => {
    expect(isWalkable(city, city.start.x, city.start.z)).toBe(true);
    expect(cellAt(city, city.start.x, city.start.z)).toBe(0);
  });

  it("mỗi mốc thật đều có toà trên bản đồ", () => {
    // Sáu trong chín mốc từng KHÔNG có toà nào: hình chữ nhật của mốc đè lên lòng đường nên
    // `addBuilding` từ chối, và mốc biến mất im lặng. Chợ Bến Thành còn bị ga metro đặt sau xoá sạch.
    // Ngoại lệ duy nhất, có chủ ý: Bitexco và Landmark 81 do **map thật** dựng sẵn — thành phố không
    // dựng bản sao thứ hai, chỉ ghi lại là mốc đó đã có toà thật.
    const served = new Set(city.metrics.anchorsServedByRealWorld);
    const missing = city.anchors.filter((a) => !city.buildings.some((b) => b.anchor === a.id) && !served.has(a.id));
    expect(missing.map((a) => a.id)).toEqual([]);
    expect(city.metrics.anchorsMissing).toEqual([]);
    // 'room' (nhà trọ 59 / phòng 6.07) cũng do map chuẩn dựng — xem `anchorsServedByRealWorld`.
    expect([...served].sort()).toEqual(["bitexco", "landmark81", "room"]);
  });

  it("không toà thủ tục nào mọc trong đất của map thật", () => {
    // 9 vùng của `openWorldBounds.json` (hẻm 462/14 Lý Thái Tổ, nhà trọ 59, Đại lộ 3/2, Hải Triều,
    // bến sông, quảng trường Landmark 81…) đã có phố thật dựng sẵn. Nhà sinh tự động trong đó là nhà
    // đâm xuyên phố thật.
    const intruders = city.buildings.filter((b) => b.kind !== "bridge" && rectHitsRealWorld(b, 0));
    expect(intruders.map((b) => `${b.kind}@${b.x0.toFixed(0)},${b.z0.toFixed(0)}`)).toEqual([]);
    expect(city.metrics.rejectedRealWorld).toBeGreaterThan(0);
  });

  it("khu phố Nguyễn Du không nằm chồng lên map thật", () => {
    if (!city.core.streetId) return;
    const coreRect = { x0: city.core.x0, x1: city.core.x1, z0: city.core.z0, z1: city.core.z1 };
    expect(rectHitsRealWorld(coreRect, 0)).toBe(false);
  });

  it("anchor placement cannot clear the attached core neighborhood reservation", () => {
    const reservations = [
      { x0: city.core.x0 - 1, x1: city.core.x1 + 1, z0: city.core.z0 - 1, z1: city.core.z1 + 1 },
      { x0: city.core.x - 13, x1: city.core.x + 31, z0: city.core.z + 26, z1: city.core.z + 59 },
    ];
    const intruders = city.buildings.filter((building) =>
      reservations.some((reserved) =>
        Math.min(building.x1, reserved.x1) > Math.max(building.x0, reserved.x0) &&
        Math.min(building.z1, reserved.z1) > Math.max(building.z0, reserved.z0),
      ),
    );
    expect(intruders.map((building) => `${building.kind}/${building.anchor ?? "-"}@${building.x0.toFixed(1)},${building.z0.toFixed(1)}`)).toEqual([]);
  });

  it("có đủ mốc thật để người chơi nhận ra Sài Gòn", () => {
    const anchors = new Set(city.pois.filter((p) => p.anchor).map((p) => p.anchor));
    for (const id of ["landmark81", "bitexco", "ben-thanh", "binh-tay", "tao-dan"]) {
      expect(anchors.has(id)).toBe(true);
    }
    expect(city.metrics.maxHeightM).toBeGreaterThan(300);
  });
});
