/**
 * ĐO CHỒNG LẤN GIỮA THÀNH PHỐ THỦ TỤC VÀ MAP DỰNG TAY — cùng định nghĩa, dùng cho cả sinh bảng chừa
 * đất lẫn cổng hồi quy.
 *
 * Vì sao cần file này: `planAudit` chỉ đọc dữ liệu `cityGen`, nên nó **mù** với Lý Thái Tổ — tôi đã
 * báo "0 nhà lấn đường" trong khi người dùng vẫn thấy nhà mọc trên đường LTT. Đo trên hình học thật
 * thì ra 12 nhà nằm trên mặt đường dựng tay (z 67…99, nơi `openWorldBounds.json` dừng ở z 48) và
 * 1 018 nhà đè lên khối nhà dựng tay.
 *
 * Hai cái bẫy đo đã gặp, ghi lại để không lặp:
 *
 *  1. **Mesh nền trời** (`StaticBatchedMeshes`, cao tới 256 m, hộp bao x −160…204 m) *chứa* gần như
 *     cả thành phố. Đếm nó là "công trình dựng tay" thì mọi nhà đều thành "đè lên map thật" — đo
 *     được 1 030 → 817 → 580 → 46 → 16, toàn số ảo cho tới khi tìm đúng hai thước đo:
 *     **rộng ở cả hai chiều > 90 m** (backdrop là dải) và **đỉnh > 90 m** (toà dựng tay cao nhất 68 m).
 *     Lọc theo độ đặc **không** dùng được — mỗi toà dựng tay là một mesh riêng nên cũng thưa (0,02–0,28),
 *     y như backdrop.
 *  2. **Mesh mặt đất/hộp cát** phẳng (y < 0,6) không phải công trình; nhưng **mặt đường** cũng phẳng
 *     và phải tính. Phân biệt bằng hình dạng: mặt đường là dải mỏng (một chiều ≫ chiều kia) hoặc
 *     nằm trong vùng đi được.
 */
import * as THREE from "three";

export interface RealFootprint {
  /** Hộp bao XZ. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Đỉnh cao nhất của mesh (m) — để tách mặt đường khỏi khối nhà. */
  top: number;
  /**
   * Đáy thấp nhất của mesh (m).
   *
   * `top` một mình **không** phân biệt được nhà với mái hiên: ban công, mái tôn, biển hiệu đều là khối
   * có `top` 3–12 m và phủ kín vài ô 2 m — y như một căn nhà. Cái khác là **đáy**: nhà đứng trên mặt
   * đất (`bottom ≤ 0,3`), mái hiên lơ lửng (`bottom ≥ 2,5`). Thiếu số này thì mọi phép đo "nhà lấn
   * lòng đường" đều đếm cả ban công và báo sai.
   */
  bottom: number;
  /** Tỷ lệ ô có đỉnh trong hộp bao (0…1). Nền trời < 0,12; dãy nhà phố ≈ 0,5–1. */
  occupied: number;
  /** Số tam giác — dùng để xếp hạng khi in mẫu. */
  tris: number;
  /** Index của mesh (để log). */
  index: number;
  /** Cạnh ô raster đã dùng (m). */
  cellM: number;
  /** Tâm các ô 2 m mà hình học thật sự phủ, dạng [x, z, x, z, …]. */
  cells: number[];
}

export interface ExtractOptions {
  /**
   * Bỏ mesh **rộng hơn** ngưỡng này (m) ở **cả hai** chiều — đó là backdrop/skyline.
   *
   * Đây là thước đo đúng, và đã sai hai lần trước khi tìm ra:
   *  · lọc theo "độ đặc" không dùng được: mỗi mesh dựng tay là **một toà riêng**, nên hộp bao chỉ
   *    chứa đúng toà đó và độ đặc 0,02–0,28 — giống hệt backdrop thưa;
   *  · nhưng backdrop của Sài Gòn **luôn** là một dải rộng: mesh phủ cả bờ sông (98…155 m × 69 m,
   *    cao 256 m) hoặc cả dãy phố xa (142…154 m × 82 m, cao 106 m). Toà dựng tay thật thì 10–40 m.
   * Ngưỡng 90 m tách sạch hai nhóm (xem `tools/realTopView.test.ts`).
   */
  maxSpanM?: number;
  /** Bỏ mesh có đỉnh thấp hơn ngưỡng (mặt đất, hộp cát). */
  minTop?: number;
  /**
   * Cao hơn ngưỡng này là backdrop, không phải toà nhà dựng tay (tháp Landmark 81 tĩnh 461 m nằm ở
   * mesh khác). Toà thật trong map: cao nhất đo được 68 m; backdrop: 106/162/256 m.
   */
  maxTopM?: number;
}

/**
 * RÚT HÌNH HỌC DỰNG TAY — bằng cách **raster hoá tam giác**, không bằng hộp bao.
 *
 * Lịch sử sai của file này, ghi lại vì nó đã tiêu tốn bốn vòng đo:
 *
 *  1. **Hộp bao thuần** (`Box3`): nền trời phủ x −160…204 m ⇒ 1 030 "nhà đè map thật", vô nghĩa.
 *  2. **Độ đặc theo đỉnh** (lưới 24×24 trên các đỉnh): tách được nền trời, nhưng mỗi toà dựng tay là
 *     một mesh riêng nên cũng "thưa" 0,02–0,28 — trùng nhóm với backdrop. Lọc theo ngưỡng độ đặc thì
 *     hoặc giữ backdrop, hoặc mất toà thật.
 *  3. **Kích thước hộp bao** (> 90 m ở cả hai chiều = backdrop): đúng với nền trời, nhưng Sài Gòn
 *     dựng tay còn có **dãy nhà gộp**: một mesh 36 tam giác trải 64 × 327 m. Hộp bao của nó nuốt cả
 *     lòng đường, nên nó vừa chặn đất của đường vừa "nhận" chợ An Đông là đã có toà.
 *  4. **Raster hoá tam giác** (bản này): chiếu từng tam giác xuống XZ, đánh dấu ô 2 m mà nó thật sự
 *     phủ. Dãy nhà gộp có `occupancy` 0,03 (3 căn nhà trong hộp 64 × 327 m); một toà đơn lẻ có
 *     `occupancy` ≈ 1,0 (hộp bao của nó chính là nó). Đây mới là thứ phân biệt được **hình học**
 *     với **hộp bao của hình học**.
 *
 * Thêm nữa: footprint giữ luôn **danh sách ô đã phủ**, nên phép kiểm chồng lấn là kiểm ô thật
 * (`realOverlap`), không phải giao hai hình chữ nhật.
 */
export interface ExtractOptions {
  /** Cạnh ô raster (m). 2 m là đủ cho nhà 8–30 m và đủ nhanh. */
  cellM?: number;
  /** Bỏ footprint có `occupancy` thấp hơn ngưỡng — đó là mesh gộp nhiều toà hoặc backdrop. */
  minOccupancy?: number;
  /** Bỏ mesh rộng hơn ngưỡng này ở **cả hai** chiều (nền trời, mặt nước horizon). */
  maxSpanM?: number;
  /** Bỏ mesh có đỉnh thấp hơn ngưỡng (hộp cát, mảng phẳng dưới đất). */
  minTop?: number;
  /** Bỏ mesh cao hơn ngưỡng — backdrop tháp (256 m), không phải toà dựng tay (cao nhất 68 m). */
  maxTopM?: number;
  /**
   * Bỏ mesh **dày** dưới ngưỡng này (m): mặt phẳng nền, bến sông, mảng sân.
   *
   * Cần luật này vì raster hoá phẳng một tấm nền 560 × 86 m ở y = 1 cho ra 12 040 ô đặc — trông y
   * hệt một toà nhà khổng lồ. Toà dựng tay thật **luôn** dày ≥ 3 m (nhà thấp nhất 2,8 m).
   */
  minThicknessM?: number;
}

/**
 * Rút hình học dựng tay của một cây scene.
 *
 * Hai loại đối tượng, hai cách duyệt:
 *  · `Mesh` thường: raster hoá hình học của nó với `matrixWorld`;
 *  · `InstancedMesh`: **từng bản sao** có ma trận riêng (`matrixWorld × getMatrixAt(i)`). Bản đầu bỏ
 *    qua loại này nên 5 496 bản sao (cột điện, cây, lan can) không được tính — và tệ hơn, các mesh
 *    "một cái" của cả dãy phố lại bị cắt theo ngưỡng độ đặc nên gần như không còn gì trong Lý Thái Tổ.
 *    Cùng một lỗi đã làm ảnh `real-top.png` trống ở vòng trước; lần này là bitmap chừa đất.
 */
export function extractRealFootprints(scene: THREE.Object3D, options: ExtractOptions = {}): RealFootprint[] {
  const cellM = options.cellM ?? 2;
  const minOccupancy = options.minOccupancy ?? 0;
  const maxSpanM = options.maxSpanM ?? 90;
  const minTop = options.minTop ?? 0.6;
  const maxTopM = options.maxTopM ?? 90;
  const minThicknessM = options.minThicknessM ?? 2.5;
  const out: RealFootprint[] = [];
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const ax: number[] = [];
  const ay: number[] = [];
  const az: number[] = [];
  const instance = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  let index = 0;

  /** Một "vật thể" = một mesh + một ma trận; trả về footprint hay null theo các luật lọc. */
  const measure = (geo: THREE.BufferGeometry, matrix: THREE.Matrix4): RealFootprint | null => {
    const pos = geo.getAttribute("position");
    if (!pos || pos.count < 12) return null;
    box.makeEmpty();
    ax.length = 0;
    ay.length = 0;
    az.length = 0;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(matrix);
      box.expandByPoint(v);
      ax.push(v.x);
      ay.push(v.y);
      az.push(v.z);
    }
    if (box.max.y < minTop || box.max.y > maxTopM) return null;
    if (box.max.y - box.min.y < minThicknessM) return null;
    const sx = box.max.x - box.min.x;
    const sz = box.max.z - box.min.z;
    if (sx < 2 || sz < 2) return null;
    if (sx > maxSpanM && sz > maxSpanM) return null;
    const gx0 = Math.floor(box.min.x / cellM);
    const gz0 = Math.floor(box.min.z / cellM);
    const gw = Math.ceil(box.max.x / cellM) - gx0 + 1;
    const gh = Math.ceil(box.max.z / cellM) - gz0 + 1;
    if (gw * gh > 2_000_000) return null;
    const grid = new Uint8Array(gw * gh);
    const idx = geo.index;
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    for (let t = 0; t < triCount; t += 1) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const px = [ax[i0], ax[i1], ax[i2]];
      const pz = [az[i0], az[i1], az[i2]];
      // Tam giác gần như đứng (chiếu xuống thành đoạn) không phủ ô nào.
      const area2 = Math.abs((px[1] - px[0]) * (pz[2] - pz[0]) - (px[2] - px[0]) * (pz[1] - pz[0]));
      if (area2 < cellM * cellM * 0.25) continue;
      const cx0 = Math.max(gx0, Math.floor(Math.min(...px) / cellM));
      const cx1 = Math.min(gx0 + gw - 1, Math.floor(Math.max(...px) / cellM));
      const cz0 = Math.max(gz0, Math.floor(Math.min(...pz) / cellM));
      const cz1 = Math.min(gz0 + gh - 1, Math.floor(Math.max(...pz) / cellM));
      for (let gz = cz0; gz <= cz1; gz += 1) {
        const zc = (gz + 0.5) * cellM;
        for (let gx = cx0; gx <= cx1; gx += 1) {
          const xc = (gx + 0.5) * cellM;
          const d0 = (px[1] - px[0]) * (zc - pz[0]) - (pz[1] - pz[0]) * (xc - px[0]);
          const d1 = (px[2] - px[1]) * (zc - pz[1]) - (pz[2] - pz[1]) * (xc - px[1]);
          const d2 = (px[0] - px[2]) * (zc - pz[2]) - (pz[0] - pz[2]) * (xc - px[2]);
          if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) grid[(gz - gz0) * gw + (gx - gx0)] = 1;
        }
      }
    }
    let filled = 0;
    for (const c of grid) filled += c;
    if (!filled) return null;
    const occupancy = filled / (gw * gh);
    if (occupancy < minOccupancy) return null;
    const cells: number[] = [];
    for (let j = 0; j < gh; j += 1) {
      for (let i = 0; i < gw; i += 1) {
        if (!grid[j * gw + i]) continue;
        cells.push((gx0 + i + 0.5) * cellM, (gz0 + j + 0.5) * cellM);
      }
    }
    return {
      x0: box.min.x,
      x1: box.max.x,
      z0: box.min.z,
      z1: box.max.z,
      top: box.max.y,
      bottom: box.min.y,
      occupied: occupancy,
      tris: Math.round((idx ? idx.count : pos.count) / 3),
      index,
      cellM,
      cells,
    };
  };

  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    index += 1;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    const inst = mesh as unknown as THREE.InstancedMesh;
    if (inst.isInstancedMesh) {
      for (let i = 0; i < inst.count; i += 1) {
        inst.getMatrixAt(i, instance);
        world.multiplyMatrices(mesh.matrixWorld, instance);
        const fp = measure(geo, world);
        if (fp) out.push(fp);
      }
      return;
    }
    const fp = measure(geo, mesh.matrixWorld);
    if (fp) out.push(fp);
  });
  return out;
}

/**
 * Có chồng lấn không — **và** footprint kia có đặc không.
 *
 * Một hình chữ nhật thưa (nền trời) không phải "công trình dựng tay" dù hộp bao của nó phủ cả thành
 * phố, nên nó không được tính là chồng lấn.
 */
export function realOverlap(b: { x0: number; x1: number; z0: number; z1: number }, f: RealFootprint): boolean {
  // Giao hộp bao trước cho nhanh, rồi mới hỏi ô thật: hình chữ nhật của nhà phải chứa **ít nhất một
  // ô mà hình học dựng tay thật sự phủ**. Nhờ vậy hộp bao của dãy nhà gộp không còn làm nhà thủ tục
  // "đè" lên một khoảng trống giữa hai căn.
  if (!(Math.min(b.x1, f.x1) > Math.max(b.x0, f.x0) && Math.min(b.z1, f.z1) > Math.max(b.z0, f.z0))) return false;
  const half = f.cellM / 2;
  for (let i = 0; i < f.cells.length; i += 2) {
    const x = f.cells[i];
    const z = f.cells[i + 1];
    if (x >= b.x0 - half && x <= b.x1 + half && z >= b.z0 - half && z <= b.z1 + half) return true;
  }
  return false;
}

/** Nhà thủ tục có nằm trên một footprint dựng tay nào không. */
export function buildingsOnReal(
  buildings: ReadonlyArray<{ id: string; x0: number; x1: number; z0: number; z1: number; walkable?: boolean }>,
  footprints: readonly RealFootprint[],
): Array<{ id: string; hits: RealFootprint[] }> {
  const out: Array<{ id: string; hits: RealFootprint[] }> = [];
  for (const b of buildings) {
    if (b.walkable) continue;
    const hits = footprints.filter((f) => realOverlap(b, f));
    if (hits.length) out.push({ id: b.id, hits });
  }
  return out;
}

/**
 * Xuất lưới ô 2 m của các footprint thành RLE `(skip:len)` — **hàm duy nhất** dùng cho việc sinh
 * `RESERVE_RUNS`, để script sinh và bộ giải mã không bao giờ lệch nhau.
 *
 * Bài học: bản đầu tự viết vòng mã hoá trong script và reset `skip` ở mỗi ô đặc, làm mất gần hết ô
 * (chỉ còn 4 229 thay vì 16 415). Dùng một hàm, và canh bằng test.
 */
export function encodeReserveRuns(
  footprints: readonly RealFootprint[],
  cellM = 2,
): { x0: number; z0: number; w: number; h: number; runs: string; cells: number } {
  const set = new Set<string>();
  for (const f of footprints) {
    for (let i = 0; i < f.cells.length; i += 2) set.add(`${f.cells[i]},${f.cells[i + 1]}`);
  }
  const pts = [...set].map((k) => k.split(",").map(Number));
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const z0 = Math.min(...zs);
  const w = Math.round((Math.max(...xs) - x0) / cellM) + 1;
  const h = Math.round((Math.max(...zs) - z0) / cellM) + 1;
  const grid = new Uint8Array(w * h);
  for (const [x, z] of pts) grid[Math.round((z - z0) / cellM) * w + Math.round((x - x0) / cellM)] = 1;
  const runs: string[] = [];
  let run = 0;
  let skip = 0;
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i]) {
      run += 1;
    } else {
      if (run) {
        runs.push(`${skip}:${run}`);
        run = 0;
        skip = 0;
      }
      skip += 1;
    }
  }
  if (run) runs.push(`${skip}:${run}`);
  return { x0, z0, w, h, runs: runs.join(" "), cells: pts.length };
}
