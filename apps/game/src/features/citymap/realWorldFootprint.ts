/**
 * BẢN ĐỒ THẬT NẰM TRONG THÀNH PHỐ — vùng đất mà thành phố sinh tự động **không được** dựng nhà.
 *
 * `features/testbus/openworld` là Sài Gòn dựng tay của game: hẻm 462/14 Lý Thái Tổ (Quận 10), sân
 * nhà trọ 59 với phòng 6.07 của nhân vật chính, Đại lộ 3/2, Hải Triều, Đại lộ Đông, bến sông Bình
 * Thạnh, quảng trường Landmark 81, Bitexco và Landmark 81. Toàn bộ hình học đó giờ được dựng thẳng
 * vào scene của `/saigon` (xem `realWorld.ts`) tại đúng toạ độ gốc của nó.
 *
 * Vì vậy `cityGen` phải chừa đất: không lô nào, không toà tháp nào của thành phố được mọc trong 9
 * vùng dưới đây, và hai toà Bitexco / Landmark 81 do map thật dựng — thành phố không dựng bản sao
 * thứ hai (đã chốt với người dùng: "giữ toà của map thật").
 *
 * Số liệu **không** chép tay: đọc thẳng `openWorldBounds.json` — cùng file mà `isWithinOpenWorld`
 * của game dùng, nên vùng chừa đất không thể lệch khỏi vùng đi được thật.
 */
import raw from "../testbus/openworld/world/openWorldBounds.json";

export interface RealWorldRect {
  id: string;
  name: string;
  district: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

type RawBounds = { rects: RealWorldRect[] };
const bounds = raw as unknown as RawBounds;

/** 9 vùng đi được của map thật, theo toạ độ của chính nó = toạ độ thành phố. */
export const REAL_WORLD_RECTS: readonly RealWorldRect[] = bounds.rects;

/**
 * Chỗ đứng của hai toà tháp map thật dựng sẵn. Phải khớp `BITEXCO_POS` / `LANDMARK81_POS` trong
 * `testbus/openworld/world/saigonDistricts.ts` — `realWorld.test.ts` đọc file đó và so số, nên nếu
 * ai dời toà thì test đỏ chứ không âm thầm lệch.
 */
export const REAL_WORLD_TOWERS: Readonly<Record<string, { x: number; z: number }>> = {
  bitexco: { x: 94, z: -186 },
  landmark81: { x: 26, z: -356 },
};

/** Lề quanh vùng map thật: lô sinh tự động không được chạm mép đường của map thật. */
export const REAL_WORLD_MARGIN_M = 2;

/**
 * Lề dành cho **nhà** của thành phố quanh map chuẩn.
 *
 * `openWorldBounds.json` là vùng **đi được**, không phải vùng **đã dựng**: dãy nhà phố Lý Thái Tổ,
 * dãy trọ 462/14, nhà trong hẻm đều nằm ngoài hình chữ nhật đi được, sâu 10–18 m. Thành phố sinh
 * tự động mà chỉ chừa 2 m thì nhà của nó mọc xuyên qua nhà của map chuẩn — đúng hiện tượng "nhà
 * cửa ngỗn ngang chồng lấn". Mặt đường thì vẫn chỉ cần 2 m (đường nối vào đường).
 */
export const REAL_WORLD_BUILD_MARGIN_M = 18;

/**
 * DẢI ĐƯỜNG DỰNG TAY DÀI HƠN `openWorldBounds.json` — biên tập lại vùng chừa đất.
 *
 * Người dùng báo "Lý Thái Tổ bị hư, nhiều nhà xây lấn đường". Đo trên hình học thật thì ra đúng:
 * mesh mặt đường của `buildStreet` chạy `x −13…0, z −195…99`, còn `ly-thai-to` trong
 * `openWorldBounds.json` chỉ tới **z = 48** — đó là vùng **đi được**, không phải vùng đã **dựng**.
 * Cộng lề nhà 18 m cũng chỉ tới z = 66, nên 8 căn (`bd-985…992`, x −25…−12) mọc **trên mặt đường**
 * ở z 67…99. Trước bản vá, `planAudit` không thấy vì nó chỉ đọc dữ liệu thành phố, không đọc hình học
 * map thật.
 *
 * Vùng dưới đây **không chép tay từ ảnh**: nó là hộp bao của chính các mesh mặt đường/vỉa của
 * `buildStreet`, làm tròn ra 0,5 m và cộng 1 m lề. `realClearance.test.ts` dựng map thật và so số với
 * bảng này, nên nếu ai đổi chiều dài phố thì test đỏ chứ không âm thầm để nhà mọc lại lên đường.
 */
export const REAL_WORLD_PAVED_RECTS: readonly RealWorldRect[] = [
  {
    // HAI dải mặt đường của `buildStreet` **đo được** (không chép tay từ ảnh — lần đầu tôi chép
    // −13…1 và để 8 căn nhà mọc lại lên đường):
    //   · dải chính Lý Thái Tổ / hẻm 462/14: x −19,6…−12,8, z −195…99  → cộng 1 m lề;
    //   · dải ngang (hẻm 462/14 chạy đông–tây): x 0…6,8, z −70…99.
    // Hộp bao chung của hai dải là x −21…8, z −196…100, nhưng dùng hộp đó sẽ **chặn oan** lòng
    // đường phố thủ tục x = 0 ở z 60…100 — chính con phố nối vào cổng `END_LTT_S`. Nên khai báo
    // từng dải, đúng như hình học của chúng.
    id: "ltt-paved",
    name: "Lý Thái Tổ · mặt đường dọc",
    district: "Quận 10",
    x0: -21,
    x1: -11.5,
    z0: -196,
    z1: 100,
  },
  {
    id: "ltt-paved-cross",
    name: "Hẻm 462/14 · mặt đường ngang",
    district: "Quận 10",
    x0: -1,
    x1: 8,
    z0: -71,
    z1: 100,
  },
];


/** Mọi **hình chữ nhật** phải chừa đất: 9 vùng đi được + dải đường dựng tay.
 *
 * Hình học dựng tay **không** nằm ở đây — nó nằm trong bitmap `RESERVE_*`, vì hộp bao của các mesh
 * gộp nuốt cả lòng đường (xem tài liệu `RESERVE_RUNS`). */
export const REAL_WORLD_ALL_RECTS: readonly RealWorldRect[] = [...REAL_WORLD_RECTS, ...REAL_WORLD_PAVED_RECTS];

/**
 * HÌNH HỌC DỰNG TAY — **bitmap ô 2 m**, sinh tự động từ chính map thật.
 *
 * `RESERVE_RUNS` là run-length của lưới 2 m, gốc `(RESERVE_X0, RESERVE_Z0)`, quét theo hàng (z tăng,
 * rồi x tăng). Mỗi run là `ô-bỏ-qua:số-ô-đặc`, các run nối bằng dấu cách, đọc **tuần tự**.
 *
 * VÌ SAO KHÔNG PHẢI HÌNH CHỮ NHẬT. Bảng cũ (391 hộp bao) vừa bỏ sót hình học, vừa chặn oan đất
 * trống. Lý do: mỗi mesh của Sài Gòn dựng tay thường là **một dãy nhà gộp** — 36 tam giác trải
 * 64 × 327 m. Hộp bao của nó nuốt cả lòng đường, trong khi hình học thật chỉ là những khối 8 × 12 m
 * rải dọc phố. Raster hoá tam giác xuống ô 2 m mới là thứ đo được hình dạng.
 *
 * VÌ SAO Ô 2 m. Nhà nhỏ nhất trong map là 4 × 6 m; ô 2 m vẫn giữ được hình dạng, và toàn map chỉ tốn
 * 633 run ≈ 4 KB.
 *
 * CÁCH SINH LẠI: `npx vitest run src/features/citymap/tools/genRealReserve.test.ts` rồi chép
 * `RESERVE_*` từ `/tmp/realReserve.json`. `realClearance.test.ts` canh bitmap khớp hình học thật.
 */
export const RESERVE_CELL_M = 2;
export const RESERVE_X0 = -47;
export const RESERVE_Z0 = -451;
export const RESERVE_W = 100;
export const RESERVE_H = 300;
/** Run-length của lưới chừa đất: từng run `ô-bỏ-qua:số-ô`, nối bằng dấu cách. */
export const RESERVE_RUNS: string =
  "96:4 3561:10 31:10 49:10 31:10 49:10 31:10 49:10 " +
  "31:11 47:11 31:11 47:11 31:11 47:11 31:11 47:11 " +
  "31:10 49:10 31:10 49:10 31:10 49:10 90:10 632:10 " +
  "47:10 33:10 47:10 33:10 47:10 33:10 47:10 33:10 " +
  "47:10 33:10 47:10 33:10 47:10 33:10 47:10 33:10 " +
  "47:10 36:4 53:4 557:2 7:2 7:2 7:2 71:2 " +
  "7:2 7:2 7:2 751:8 92:8 10:3 79:8 10:3 " +
  "79:8 92:8 92:8 26:8 58:8 26:8 58:8 26:8 " +
  "58:8 26:8 58:8 26:8 92:8 92:8 92:8 76:3 " +
  "13:8 76:3 13:8 225:10 76:10 4:10 76:10 4:10 " +
  "76:10 4:10 57:8 11:10 4:10 49:6 2:8 11:10 " +
  "4:10 49:6 2:8 11:10 4:10 49:6 2:8 11:10 " +
  "4:10 49:6 2:8 11:10 4:10 41:3 5:6 2:8 " +
  "11:10 4:10 41:3 5:6 2:8 11:10 63:6 2:8 " +
  "84:6 2:8 84:6 2:8 84:6 268:8 92:8 92:8 " +
  "18:6 68:8 18:6 68:8 10:3 5:6 68:8 10:3 " +
  "5:6 68:8 18:6 68:8 18:6 68:8 18:6 68:8 " +
  "18:6 94:6 94:6 433:4 94:8 37:5 9:5 35:10 " +
  "36:5 7:7 28:2 4:12 35:6 5:8 28:2 4:12 " +
  "35:7 4:8 33:14 34:7 7:5 33:14 34:4 9:6 " +
  "33:14 34:4 1:1 6:7 33:14 34:4 1:2 5:7 " +
  "34:12 30:13 4:7 34:12 30:11 8:5 35:10 31:9 " +
  "8:7 36:8 32:9 1:1 6:7 28:2 8:4 34:9 " +
  "1:2 3:9 28:2 54:4 3:5 85:7 4:8 81:4 " +
  "10:5 81:4 1:1 8:5 81:7 7:5 73:5 3:7 " +
  "8:4 73:5 3:4 88:5 3:4 88:5 95:5 8:1 " +
  "98:3 97:3 198:1 82:7 8:4 81:7 8:5 80:7 " +
  "5:2 1:4 81:7 5:2 86:7 10:1 82:7 8:4 " +
  "7:5 84:2 1:2 5:6 85:3 6:4 88:2 7:4 " +
  "96:4 77:5 4:3 7:5 76:5 4:3 7:5 76:5 " +
  "14:5 76:5 14:5 76:5 14:5 93:1 2:4 86:1 " +
  "5:3 1:4 84:5 3:3 1:4 81:5 1:2 3:1 " +
  "1:6 81:7 7:5 73:5 3:7 7:5 73:5 7:2 " +
  "7:3 76:5 6:4 6:2 77:5 3:7 7:5 73:5 " +
  "3:4 1:2 7:5 81:4 10:5 81:4 96:4 101:2 " +
  "93:7 81:7 5:8 80:7 10:2 81:7 93:7 10:2 " +
  "81:7 5:7 93:6 97:1 8:1 86:5 8:7 80:8 " +
  "3:2 1:6 76:13 3:1 1:2 5:14 61:5 3:4 " +
  "7:5 1:14 61:12 7:5 1:14 61:12 8:4 1:14 " +
  "61:12 4:8 1:14 61:9 1:1 5:8 1:14 65:5 " +
  "9:1 1:4 80:5 8:1 2:4 80:6 6:8 80:8 " +
  "3:9 73:5 5:6 2:2 1:3 76:5 2:9 2:9 " +
  "73:5 2:9 4:7 73:5 2:8 7:5 1:14 58:5 " +
  "6:4 7:5 1:14 32:8 25:8 7:5 1:14 32:8 " +
  "25:5 1:1 8:5 1:14 10:8 2:10 2:8 25:5 " +
  "10:5 25:8 2:10 2:8 29:1 8:1 1:1 29:8 " +
  "2:10 2:8 24:3 10:8 25:8 2:10 2:8 14:7 " +
  "3:3 3:2 4:9 25:8 2:10 2:8 14:7 3:3 " +
  "1:5 4:8 10:6 1:7 1:8 2:10 2:8 14:7 " +
  "3:3 2:4 4:1 1:15 1:6 1:7 1:8 2:10 " +
  "2:8 14:7 4:8 8:13 1:6 1:7 1:8 2:10 " +
  "2:8 14:7 4:8 6:1 1:13 1:6 1:7 56:7 " +
  "5:17 1:6 1:7 56:5 1:1 5:8 10:6 1:7 " +
  "56:5 7:8 10:6 1:7 56:5 10:5 10:6 64:5 " +
  "10:5 76:11 6:7 76:12 5:7 76:13 5:6 76:12 " +
  "7:5 76:13 6:5 83:5 5:5 2:22 58:8 5:45 " +
  "42:5 1:1 6:45 42:5 9:44 35:5 6:1 8:3 " +
  "4:38 35:5 2:7 4:47 35:5 2:9 2:9 14:24 " +
  "35:5 2:9 2:6 5:10 18:8 35:5 2:6 1:2 " +
  "2:9 2:10 2:10 49:5 2:8 7:5 2:10 2:10 " +
  "3:10 43:8 7:5 2:10 2:10 3:10 43:7 5:4 " +
  "6:10 2:10 3:10 43:5 7:8 2:10 2:10 3:10 " +
  "43:5 8:1 1:5 2:10 2:10 3:10 32:7 4:5 " +
  "10:5 2:10 2:10 3:10 32:7 6:6 7:5 14:10 " +
  "3:10 32:7 6:7 6:5 27:10 32:7 8:5 3:3 " +
  "74:7 5:7 3:9 81:4 1:2 4:3 1:4 81:4 " +
  "1:2 7:5 81:7 7:5 81:7 7:5 81:4 10:5 " +
  "81:4 10:5 81:4 11:4 81:4 10:5 81:4 1:1 " +
  "6:1 1:5 80:8 5:6 81:8 3:8 81:5 1:1 " +
  "5:7 82:4 8:6 82:7 7:4 82:7 6:5 82:7 " +
  "6:5 82:4 10:4 82:4 1:1 8:4 82:7 7:4 " +
  "85:5 4:2 86:8 3:8 81:6 5:8 81:4 1:1 " +
  "8:5 81:7 7:5 81:7 7:5 81:6 8:5 81:4 " +
  "10:5 180:3 14:3 80:3 14:3 80:3 14:3 80:3 " +
  "14:3 79:4 14:3 79:4 14:3 79:4 14:3 79:4 " +
  "14:3 79:3 15:3 79:3 15:3 79:3 15:3 79:3 " +
  "15:3 79:3 15:4 78:3 15:4 78:3 15:4 78:3 " +
  "15:4 78:3 16:3 78:3 16:3 78:3 16:3 78:3 " +
  "16:3 77:4 16:3 77:4 16:3 77:4 16:3 77:4 " +
  "16:3";

export const RESERVE_GRID: Uint8Array = (() => {
  const g = new Uint8Array(RESERVE_W * RESERVE_H);
  let at = 0;
  for (const run of RESERVE_RUNS.split(" ")) {
    const [skip, len] = run.split(":").map(Number);
    at += skip;
    g.fill(1, at, at + len);
    at += len;
  }
  return g;
})();

/** Ô 2 m tại (x, z) có hình học dựng tay thật không. */
function reserveAt(x: number, z: number): boolean {
  const i = Math.floor((x - RESERVE_X0) / RESERVE_CELL_M);
  const j = Math.floor((z - RESERVE_Z0) / RESERVE_CELL_M);
  if (i < 0 || j < 0 || i >= RESERVE_W || j >= RESERVE_H) return false;
  return RESERVE_GRID[j * RESERVE_W + i] === 1;
}

/** Hình chữ nhật (mở rộng thêm `margin`) có phủ ô chừa đất nào không. */
function reserveHitsRect(rect: { x0: number; x1: number; z0: number; z1: number }, margin: number): boolean {
  const i0 = Math.floor((rect.x0 - margin - RESERVE_X0) / RESERVE_CELL_M);
  const i1 = Math.floor((rect.x1 + margin - RESERVE_X0) / RESERVE_CELL_M);
  const j0 = Math.floor((rect.z0 - margin - RESERVE_Z0) / RESERVE_CELL_M);
  const j1 = Math.floor((rect.z1 + margin - RESERVE_Z0) / RESERVE_CELL_M);
  for (let j = Math.max(0, j0); j <= Math.min(RESERVE_H - 1, j1); j += 1) {
    const row = j * RESERVE_W;
    for (let i = Math.max(0, i0); i <= Math.min(RESERVE_W - 1, i1); i += 1) {
      if (RESERVE_GRID[row + i] === 1) return true;
    }
  }
  return false;
}

const hit = (r: RealWorldRect, x: number, z: number, margin: number) =>
  x >= r.x0 - margin && x <= r.x1 + margin && z >= r.z0 - margin && z <= r.z1 + margin;

/**
 * Hộp bao chung của 9 vùng đi được — ranh ngoài của map chuẩn.
 *
 * Dùng cho đai chuyển tiếp (`transitionBelt.ts`): đai chạy dọc **mép ngoài** của map, nên cần biết
 * mép đó ở đâu chứ không phải từng vùng một. Không dùng cho việc kiểm chồng lấn (việc đó phải so
 * từng hình chữ nhật, vì map chuẩn không phải một khối đặc).
 */
export function realWorldFootprintUnion(): { x0: number; x1: number; z0: number; z1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const r of REAL_WORLD_ALL_RECTS) {
    x0 = Math.min(x0, r.x0);
    x1 = Math.max(x1, r.x1);
    z0 = Math.min(z0, r.z0);
    z1 = Math.max(z1, r.z1);
  }
  return { x0, x1, z0, z1 };
}

/** Điểm (x, z) có nằm trong (hoặc sát) vùng của map thật không. */
export function inRealWorld(x: number, z: number, margin = 0): boolean {
  if (margin === 0 ? reserveAt(x, z) : reserveHitsRect({ x0: x, x1: x, z0: z, z1: z }, margin)) return true;
  return REAL_WORLD_ALL_RECTS.some((r) => hit(r, x, z, margin));
}

/** Hình chữ nhật này có chạm vùng của map thật không. */
export function rectHitsRealWorld(
  rect: { x0: number; x1: number; z0: number; z1: number },
  margin = REAL_WORLD_MARGIN_M,
): boolean {
  if (reserveHitsRect(rect, margin)) return true;
  return REAL_WORLD_ALL_RECTS.some(
    (r) =>
      Math.min(rect.x1, r.x1 + margin) > Math.max(rect.x0, r.x0 - margin) &&
      Math.min(rect.z1, r.z1 + margin) > Math.max(rect.z0, r.z0 - margin),
  );
}

/** Toà tháp này do map thật dựng (thành phố không được dựng lại). */
export function isRealWorldTower(anchorId: string): boolean {
  return Object.prototype.hasOwnProperty.call(REAL_WORLD_TOWERS, anchorId);
}
