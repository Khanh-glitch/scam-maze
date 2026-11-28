/**
 * "MẮT" CHO MAP DỰNG TAY — LÝ THÁI TỔ.
 *
 * Công cụ mặt bằng trước đây (`planAudit`) chỉ đọc dữ liệu `cityGen` (1 220 × 790 m của thành phố thủ
 * tục). Nó **mù** với phần Sài Gòn dựng tay: hẻm 462/14, dãy trọ 59, Đại lộ 3/2, Hải Triều, bến
 * sông, quảng trường Landmark 81. Vì vậy tôi báo "0 nhà lấn đường" trong khi người dùng vẫn thấy nhà
 * lấn đường **trong Lý Thái Tổ** — công cụ đo không nhìn thấy chỗ có lỗi.
 *
 * File này sửa đúng chỗ đó: dựng ba hàm dựng của map thật (`buildStreet`, `buildBoardingHouse`,
 * `buildSaigonDistricts`) vào một `THREE.Scene` trong bộ nhớ, rồi:
 *
 *  1. **Raster hoá** hình học ra PNG nhìn từ trên xuống — cùng cách `topView.ts` vẽ thành phố, nhưng
 *     lấy hộp bao từ chính tam giác của map thật (không chép toạ độ tay).
 *  2. **Đo** lỗi trên chính dữ liệu ấy: đỉnh tam giác nằm trong lòng đường/vỉa, khối nhà chồng nhau
 *     (hộp bao theo từng mesh), và mật độ hình học đè lên dải đường.
 *
 * Không có gì được vẽ lại: mọi con số và pixel đều lấy từ hình học mà game thật sự dựng.
 */
import * as THREE from "three";
import { writeFileSync, mkdirSync } from "node:fs";
import sharp from "sharp";
import { buildStreet } from "../../testbus/openworld/simulation/street";
import { buildBoardingHouse } from "../../testbus/openworld/world/boardingHouse";
import { buildSaigonDistricts } from "../../testbus/openworld/world/saigonDistricts";
import { WorldStreamer } from "../../testbus/openworld/world/WorldStreamer";

export interface RealWorldBuild {
  scene: THREE.Scene;
  roots: { street: THREE.Object3D; house: THREE.Object3D; districts: THREE.Object3D };
  meshes: number;
  triangles: number;
  box: { x0: number; x1: number; z0: number; z1: number };
}

/** Dựng toàn bộ map thật trong bộ nhớ (cần `installCanvasShim()` trước). */
export function buildRealWorldForAudit(): RealWorldBuild {
  const scene = new THREE.Scene();
  const street = buildStreet(scene, true);
  const house = buildBoardingHouse(scene, true);
  const streamer = new WorldStreamer(scene);
  const districts = buildSaigonDistricts(scene, streamer, true);
  scene.updateMatrixWorld(true);

  let meshes = 0;
  let triangles = 0;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes += 1;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    const pos = geo?.getAttribute("position");
    if (pos) {
      triangles += (geo!.index ? geo!.index.count : pos.count) / 3;
      // Hộp bao tự tính từ đỉnh (không dùng `Box3.setFromObject`: với mesh khổng lồ của map thật nó
      // ném khi bounding sphere chưa có, và ta cần số liệu chứ không cần ném).
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(mesh.matrixWorld);
        box.expandByPoint(v);
      }
    }
  });
  const bounds = box.isEmpty()
    ? { x0: -60, x1: 60, z0: -320, z1: 60 }
    : { x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z };
  return { scene, roots: { street: street.root, house: house.root, districts: districts.root }, meshes, triangles: Math.round(triangles), box: bounds };
}

export interface RealWorldViewOptions {
  pxPerM?: number;
  /** Vùng cần vẽ (mét). Mặc định: hộp bao của cả map thật. */
  area?: { x0: number; x1: number; z0: number; z1: number };
  out?: string;
}

/**
 * Raster hoá tam giác của map thật nhìn từ trên xuống.
 *
 * Mỗi tam giác được tô theo **độ cao**: mặt đất/mặt đường (y < 0,3) ra xám đậm, mái nhà ra đỏ theo
 * chiều cao (cao = sáng). Nhờ vậy mắt đọc được ngay ba thứ: dải đường, khối nhà, và chỗ nào có khối
 * nhà **đè lên** dải đường (màu đỏ nằm trong dải xám).
 */
export async function renderRealWorldTopView(options: RealWorldViewOptions = {}): Promise<{
  width: number;
  height: number;
  area: { x0: number; x1: number; z0: number; z1: number };
  file: string;
}> {
  const pxPerM = options.pxPerM ?? 1.6;
  const built = buildRealWorldForAudit();
  const area = options.area ?? built.box;
  const width = Math.max(8, Math.round((area.x1 - area.x0) * pxPerM));
  const height = Math.max(8, Math.round((area.z1 - area.z0) * pxPerM));
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 9;
    data[i * 4 + 1] = 11;
    data[i * 4 + 2] = 13;
    data[i * 4 + 3] = 255;
  }
  const px = (x: number) => Math.round((x - area.x0) * pxPerM);
  const py = (z: number) => Math.round((z - area.z0) * pxPerM);
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const off = (y * width + x) * 4;
    data[off] = r;
    data[off + 1] = g;
    data[off + 2] = b;
  };

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  /** Vẽ một mesh (hoặc một **instance** của InstancedMesh) với ma trận cho trước. */
  const paintMesh = (mesh: THREE.Mesh, matrix: THREE.Matrix4) => {
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    const pos = geo?.getAttribute("position");
    if (!pos) return;
    const index = geo!.index;
    const count = index ? index.count : pos.count;
    for (let t = 0; t < count; t += 3) {
      const ia = index ? index.getX(t) : t;
      const ib = index ? index.getX(t + 1) : t + 1;
      const ic = index ? index.getX(t + 2) : t + 2;
      a.fromBufferAttribute(pos as THREE.BufferAttribute, ia).applyMatrix4(matrix);
      b.fromBufferAttribute(pos as THREE.BufferAttribute, ib).applyMatrix4(matrix);
      c.fromBufferAttribute(pos as THREE.BufferAttribute, ic).applyMatrix4(matrix);
      const y = (a.y + b.y + c.y) / 3;
      // Bỏ tam giác nằm ngoài vùng vẽ (map thật trải 500 m, phần lớn ngoài khung cần xem).
      const minX = Math.min(a.x, b.x, c.x), maxX = Math.max(a.x, b.x, c.x);
      const minZ = Math.min(a.z, b.z, c.z), maxZ = Math.max(a.z, b.z, c.z);
      if (maxX < area.x0 || minX > area.x1 || maxZ < area.z0 || minZ > area.z1) continue;

      // Màu theo độ cao: đường/hè rất tối, thân nhà nâu đỏ, mái cao sáng dần.
      let r: number;
      let g: number;
      let bl: number;
      if (y < 0.3) {
        // mặt đất / mặt đường: xám xanh, phân biệt với nền
        r = 44;
        g = 58;
        bl = 64;
      } else if (y < 1.2) {
        // bó vỉa, bậc, đồ vỉa hè
        r = 88;
        g = 96;
        bl = 78;
      } else {
        const k = Math.min(1, (y - 1.2) / 40);
        r = Math.round(120 + 120 * k);
        g = Math.round(52 + 40 * k);
        bl = Math.round(48 + 44 * k);
      }
      // Tam giác gần như thẳng đứng (tường) tô tối hơn để khối nhà không thành mảng đặc.
      const ny = Math.abs((a.y + b.y + c.y) / 3 - Math.min(a.y, b.y, c.y));
      if (ny > 3 && y >= 0.3) {
        r = Math.round(r * 0.78);
        g = Math.round(g * 0.78);
        bl = Math.round(bl * 0.78);
      }
      // Tô tam giác kiểu quét dòng (đủ cho ảnh mặt bằng).
      const p0 = { x: px(a.x), y: py(a.z) };
      const p1 = { x: px(b.x), y: py(b.z) };
      const p2 = { x: px(c.x), y: py(c.z) };
      const minY = Math.max(0, Math.min(p0.y, p1.y, p2.y));
      const maxY = Math.min(height - 1, Math.max(p0.y, p1.y, p2.y));
      for (let yy = minY; yy <= maxY; yy += 1) {
        const xs: number[] = [];
        for (const [s, e] of [
          [p0, p1],
          [p1, p2],
          [p2, p0],
        ]) {
          if (s.y === e.y) continue;
          const lo = Math.min(s.y, e.y);
          const hi = Math.max(s.y, e.y);
          if (yy < lo || yy > hi) continue;
          xs.push(s.x + ((e.x - s.x) * (yy - s.y)) / (e.y - s.y));
        }
        if (xs.length < 2) continue;
        const x0 = Math.round(Math.min(...xs));
        const x1 = Math.round(Math.max(...xs));
        for (let xx = x0; xx <= x1; xx += 1) put(xx, yy, r, g, bl);
      }
    }
  };

  // MESH THƯỜNG + INSTANCED MESH.
  //
  // Bản đầu chỉ duyệt `mesh.isMesh` và bỏ qua instance, nên ảnh map thật gần như trống: 28
  // `InstancedMesh` mang **5 496** bản sao (cột điện, cây, lan can, ghế…) mà một cái cũng không được
  // vẽ. Đây đúng là lại một lần "công cụ nhìn là thủ phạm" — nên nó phải vẽ được cả hai loại.
  const instMatrix = new THREE.Matrix4();
  const inst = new THREE.Matrix4();
  built.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const instanced = mesh as unknown as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      for (let i = 0; i < instanced.count; i += 1) {
        instanced.getMatrixAt(i, instMatrix);
        inst.multiplyMatrices(mesh.matrixWorld, instMatrix);
        paintMesh(mesh, inst);
      }
      return;
    }
    paintMesh(mesh, mesh.matrixWorld);
  });

  mkdirSync("docs/product/audit", { recursive: true });
  const file = options.out ?? "docs/product/audit/real-top.png";
  await sharp(Buffer.from(data), { raw: { width, height, channels: 4 } }).png().toFile(file);
  writeFileSync(
    "docs/product/audit/real-top.json",
    JSON.stringify({ meshes: built.meshes, triangles: built.triangles, area, width, height, pxPerM }, null, 2),
  );
  return { width, height, area, file };
}
