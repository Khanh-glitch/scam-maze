/**
 * MẠNG ĐƯỜNG CỦA THÀNH PHỐ — dựng trên **cùng** đồ thị của `OpenWorldEngine`.
 *
 * Trước module này, `cityTraffic` chỉ lấy mỗi tuyến phố thành **hai làn** chạy hết chiều dài, hai đầu
 * cụt nối bằng cung quay đầu. Cách đó đủ để "có xe chạy trên phố thủ tục", nhưng đồ thị không có
 * **ngã tư** nào, nên:
 *
 *  - xe không bao giờ rẽ — chạy hết tuyến rồi quay đầu;
 *  - không có giao lộ để đặt đèn (mục D của `CITY_MAP_HANDOFF.md` không có chỗ bám);
 *  - Bus 06 không thể rời Lý Thái Tổ để chạy sang trục của thành phố (mục F).
 *
 * Ở đây tuyến được chia theo đúng chỗ nó **gặp tuyến khác**, và các đầu đoạn được nối bằng cung của
 * engine (`addCityLink`). Kết quả là lưới ô vuông thật: đi thẳng, rẽ, và quay đầu ở hai đầu tuyến;
 * mỗi ngã tư là một `IntersectionSpec` trong đồ thị, nên `citySignals` có chỗ đặt đèn và `BusCircuit`
 * có chỗ để nối vòng.
 *
 * Thêm một việc quan trọng: **nối vào cổng của map chuẩn**. Đồ thị gốc cụt ở năm `END_*`; đó chính
 * là chỗ phố thủ tục tiếp quản. Tuyến thành phố gần cổng nhất được cắt đúng tại hình chiếu của cổng,
 * và cổng được nối vào đó bằng cung rẽ của engine — nên xe (và Bus 06) đi thẳng từ hẻm 462/14 ra đại
 * lộ thành phố.
 *
 * Chỉ dùng API công khai của `SaigonRoadGraph` (`addCityEdge` / `addCityIntersection` / `addCityLink`
 * / `addCityTurn`): `buildNetwork()` của map chuẩn không bị chạm vào, nên `/testbus` y nguyên.
 */
import type { City, CityStreet } from "./cityGen";
import type { SaigonRoadGraph } from "../testbus/openworld/traffic/roadGraph";
import { inRealWorld, realWorldFootprintUnion } from "./realWorldFootprint";

/** Bán kính một ngã tư (m): hai đầu đoạn trong phạm vi này là cùng một giao lộ. */
const JUNCTION_REACH_M = 24;
/** Tuyến ngắn hơn chừng này không đáng đưa vào đồ thị (không đủ chỗ chạy + quay đầu). */
const MIN_CORRIDOR_LEN_M = 90;
/** Đoạn ngắn hơn chừng này bị gộp — đoạn 3 m thì không đủ chỗ đặt xe, ngã tư lại chồng lên nhau. */
const MIN_SEGMENT_M = 26;
/** Chỗ cắt ở hai đầu tuyến: chừa chỗ vòng quay đầu. */
const END_TRIM_M = 7;

export interface CityNetwork {
  corridors: number;
  /** Làn xe của thành phố (2 mỗi đoạn tuyến) — id dùng để gọi `spawnVehicle`. */
  edgeIds: string[];
  /** Ngã tư đã dựng trong đồ thị (kèm toạ độ để `citySignals` bật đèn đúng chỗ). */
  junctions: Array<{ id: string; x: number; z: number }>;
  /** Cổng của map chuẩn đã nối được vào lưới (để log và test). */
  portals: string[];
  /**
   * Cổng nối **trong** đồ thị gốc: không có làn thành phố nào tới gần, nên chỉ nối cặp nhánh vào–ra
   * của cổng (xe quay đầu qua cổng rồi chạy lại con đường dẫn tới nó). Xem khối cuối
   * `buildCityNetwork`.
   */
  freePortals: string[];
  /** Đoạn đường nối cổng ra lưới thành phố (chỉ có khi cổng không có làn nào tới gần). */
  connectors: string[];
  /**
   * Độ trễ đồng bộ đèn giữa các ngã tư liền kề, tính bằng giây (đã chuẩn hoá về [0, 1) chu kỳ).
   * Xem `signalPhaseOffsets` — đây là "làn sóng xanh" của lưới phố.
   */
  phaseOffsets: Array<{ id: string; offset: number }>;
  /** Tổng chiều dài lòng đường đưa vào đồ thị (m). */
  lengthM: number;
}

/**
 * Cổng của map chuẩn: node đầu cụt, đường dẫn tới nó, và hướng đi tiếp ra ngoài map dựng tay.
 * Thứ tự/giá trị lấy từ chính đồ thị (`END_LTT_S` ở z = 46 — chỗ bắt đầu hành trình 6.07).
 */
const PORTALS: ReadonlyArray<{ node: string; edge: string; heading: { x: number; z: number }; axis: "ew" | "ns" }> = [
  { node: "END_LTT_S", edge: "LTT_S_SB", heading: { x: 0, z: 1 }, axis: "ns" },
  { node: "END_D32_E", edge: "D32_W_EB", heading: { x: 1, z: 0 }, axis: "ew" },
  { node: "END_DBP_E", edge: "DBP_E_EB", heading: { x: 1, z: 0 }, axis: "ew" },
  { node: "END_HT_N", edge: "HT_N_NB", heading: { x: 0, z: -1 }, axis: "ns" },
  { node: "END_VH_E", edge: "VH_EB", heading: { x: 1, z: 0 }, axis: "ew" },
];

interface Line {
  st: CityStreet;
  i: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  len: number;
  tx: number;
  tz: number;
}

interface Cut {
  /** Vị trí dọc tuyến (m). */
  s: number;
  /** Giao lộ mà chỗ cắt này thuộc về — cũng chính là node hai đoạn kề nhau dùng. */
  junction: string;
  /** Nửa chiều rộng hộp giao lộ: mỗi đoạn kề bị cắt vào chừng này. */
  pad: number;
  /** Đầu cụt của cả tuyến (chỉ nối cung quay đầu). */
  end: boolean;
}

const lengthOf = (st: CityStreet): number => {
  let len = 0;
  for (let i = 1; i < st.points.length; i += 1) {
    len += Math.hypot(st.points[i][0] - st.points[i - 1][0], st.points[i][1] - st.points[i - 1][1]);
  }
  return len;
};

/**
 * Phần của đoạn thẳng nằm **ngoài** đất map chuẩn.
 *
 * Phố thủ tục được sinh trước map dựng tay, nên lưới của nó chạy xuyên qua đất ấy. Cắt (thay vì bỏ cả
 * tuyến) giữ được những trục quan trọng: Lý Thái Tổ x = 0 còn đoạn bắc nối thẳng vào cổng
 * `END_LTT_S`.
 *
 * BẢN CŨ CẮT BẰNG **HỘP BAO CHUNG** của mọi vùng — và đó là lỗi: hộp chung trải x −275…681,
 * z −400…232, nên tuyến x = 0 bị cắt tới z = 110, trong khi cổng `END_LTT_S` ở z = 46. Kết quả: cả
 * năm cổng của map dựng tay đều **không nối được** vào lưới thành phố, và xe buýt 06 không còn
 * đường ra. Giờ cắt theo **từng ô đất một** (9 vùng + dải đường + lưới hình học dựng tay), bằng cách
 * lấy mẫu dọc tuyến — 0,5 m một mẫu, gom lại thành các đoạn liền mạch.
 */
function clipOutsideFootprint(
  ax: number,
  az: number,
  bx: number,
  bz: number,
): Array<{ ax: number; az: number; bx: number; bz: number }> {
  const pad = 2; // chừa mép: đường của map chuẩn đã có ở trong đất ấy
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 1) return [];
  const step = 0.5;
  const n = Math.ceil(len / step);
  const inside: boolean[] = [];
  for (let k = 0; k <= n; k += 1) {
    const t = Math.min(len, k * step);
    const x = ax + ((bx - ax) * t) / len;
    const z = az + ((bz - az) * t) / len;
    inside.push(inRealWorld(x, z, pad));
  }
  const out: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  let runStart = -1;
  const flush = (k: number) => {
    if (runStart < 0) return;
    const t0 = runStart * step;
    const t1 = Math.min(len, k * step);
    if (t1 - t0 > 1) {
      out.push({
        ax: ax + ((bx - ax) * t0) / len,
        az: az + ((bz - az) * t0) / len,
        bx: ax + ((bx - ax) * t1) / len,
        bz: az + ((bz - az) * t1) / len,
      });
    }
    runStart = -1;
  };
  for (let k = 0; k <= n; k += 1) {
    if (inside[k]) flush(k);
    else if (runStart < 0) runStart = k;
  }
  flush(n);
  return out;
}

/**
 * Dựng mạng đường thành phố vào đồ thị của engine.
 *
 * `near` + `radiusM` giữ quy mô trong ngân sách: bộ mô phỏng duyệt **mọi** cung mỗi khung, mà thành
 * phố có 139 tuyến. Mười tuyến gần map chuẩn nhất là đủ để lưới có ngã tư thật.
 */
export function buildCityNetwork(
  graph: SaigonRoadGraph,
  city: City,
  options: { maxCorridors?: number; near?: { x: number; z: number }; radiusM?: number } = {},
): CityNetwork {
  const maxCorridors = options.maxCorridors ?? 10;
  const near = options.near ?? { x: 0, z: 0 };
  const radius = options.radiusM ?? 520;

  // 1. Tuyến đưa vào đồ thị. Đại lộ được cộng ưu thế (trục chính của thành phố), còn lại xếp theo
  //    khoảng cách tới map chuẩn.
  const score = (c: { dist: number; st: CityStreet }) => c.dist - (c.st.klass === "avenue" ? 140 : 0);
  const candidates = city.streets
    .filter((st) => (st.klass === "avenue" || st.klass === "street") && !st.insideBlock)
    .map((st) => {
      const [ax, az] = st.points[0];
      const [bx, bz] = st.points[st.points.length - 1];
      return { st, len: lengthOf(st), dist: Math.hypot((ax + bx) / 2 - near.x, (az + bz) / 2 - near.z) };
    })
    .filter((c) => c.len >= MIN_CORRIDOR_LEN_M && c.dist <= radius)
    // Tuyến **nằm trọn** trong đất map chuẩn bị bỏ (đường đó đã có trong đồ thị gốc, thêm nữa là hai
    // bộ luật chồng nhau). Nhưng tuyến chỉ **đi ngang qua** thì giữ: bước 2 cắt nó ở mép đất, và phần
    // còn lại chính là con phố ngay cổng — thiếu nó thì phố thủ tục không nối được vào map dựng tay.
    .filter((c) => {
      const [ax, az] = c.st.points[0];
      const [bx, bz] = c.st.points[c.st.points.length - 1];
      return !(inRealWorld(ax, az, 6) && inRealWorld(bx, bz, 6) && inRealWorld((ax + bx) / 2, (az + bz) / 2, 6));
    })
    // Điểm xếp hạng: gần map chuẩn là chính, đại lộ được cộng ưu thế. Xếp "đại lộ trước" tuyệt đối
    // thì mười suất bị các đại lộ xa (Triệu Quang Phục z = 325, Tôn Đức Thắng x = 660) chiếm hết, và
    // lưới quanh map chỉ còn vài tuyến — không đủ để thành lưới có ngã tư.
    .sort((a, b) => score(a) - score(b))
    .slice(0, maxCorridors);

  // 2. CẮT THEO ĐẤT MAP CHUẨN. Lưới phố thủ tục chạy xuyên qua đất của map dựng tay (nó được sinh
  //    ra trước), nên tuyến phải bị cắt ở mép đất ấy thay vì bị bỏ cả tuyến. Nhờ vậy trục Lý Thái Tổ
  //    của thành phố (x = 0) vẫn còn đoạn phía bắc z ≥ 48 — đúng chỗ cổng `END_LTT_S` (z = 46) nằm,
  //    và xe đi thẳng từ 6.07 ra đại lộ mà không phải quay đầu.
  const lines: Line[] = [];
  for (const { st } of candidates) {
    const [ax, az] = st.points[0];
    const [bx, bz] = st.points[st.points.length - 1];
    for (const part of clipOutsideFootprint(ax, az, bx, bz)) {
      const len = Math.hypot(part.bx - part.ax, part.bz - part.az);
      // MẢNH NGẮN Ở CỔNG VẪN PHẢI GIỮ.
      //
      // `MIN_CORRIDOR_LEN_M` (90 m) để thành phố không sinh ra những con phố cụt 20 m chỉ vì lưới đi
      // ngang qua. Nhưng mép đất map dựng tay cắt Lý Thái Tổ x = 0 ở z ≈ 102, còn cổng `END_LTT_S`
      // ở z = 46 — mảnh còn lại chỉ **57 m**, và bị loại, nên cả ba cổng còn lại của map không nối
      // được vào lưới thành phố (xe buýt 06 hết đường ngay khi ra khỏi 6.07).
      // Luật: mảnh mà **một đầu chạm cổng** (`END_*`, cách ≤ 40 m) được dài ≥ 30 m.
      const touchesGate = PORTALS.some((pt) => {
        const inter = graph.intersections.get(pt.node);
        if (!inter) return false;
        return (
          Math.hypot(part.ax - inter.center.x, part.az - inter.center.z) <= 40 ||
          Math.hypot(part.bx - inter.center.x, part.bz - inter.center.z) <= 40
        );
      });
      if (len < (touchesGate ? 30 : MIN_CORRIDOR_LEN_M * 0.35)) continue;
      lines.push({
        st,
        i: lines.length,
        ax: part.ax,
        az: part.az,
        bx: part.bx,
        bz: part.bz,
        len,
        tx: (part.bx - part.ax) / len,
        tz: (part.bz - part.az) / len,
      });
    }
  }
  // TRỤC CỦA TUYẾN — đây là chỗ đã gán sai nhãn và làm lỗi L5.
  //
  // `alongZ` nghĩa là tuyến chạy theo trục z (bắc–nam), nên `axis` phải là `"ns"`. Bản trước đặt
  // `axis = alongZ ? "ew" : "ns"` — nhãn ngược. Hậu quả không nhìn thấy bằng mắt nhưng rất thật:
  // `TurnArc.axis = from.axis`, và `TrafficManager` đọc đèn theo `turn.axis` khi vào ngã tư. Xe chạy
  // dọc phố bắc–nam lại xin đèn của trục đông–tây, nên hoặc vượt đèn đỏ, hoặc dừng giữa lúc trục
  // của mình đang xanh — đúng "xe dừng đèn đỏ không hợp lí". Đo được: một xe chạy trên `CTY_1_0_A`
  // (phố bắc–nam) dừng lại ở `z = 70` vì đèn EW đỏ trong khi pha NS đang xanh.
  const alongZ = (l: Line) => Math.abs(l.bz - l.az) >= Math.abs(l.bx - l.ax);
  const lineOf = new Map(lines.map((l) => [l.i, l]));

  // 2. Chỗ cắt: hai đầu tuyến (quay đầu) + giao điểm với tuyến vuông góc.
  const cuts = new Map<number, Cut[]>();
  for (const l of lines) {
    // ĐẦU TUYẾN ĐƯỢC ĐÁNH ID THEO **TOẠ ĐỘ**, KHÔNG THEO CHỈ SỐ TUYẾN.
    //
    // Bản trước dùng `CTYEND_${i}_W` / `CTYEND_${i}_E` — chỉ số tuyến, không liên quan gì tới vị
    // trí. Hai tuyến khác nhau cắt nhau đúng ở đầu một tuyến thì chỗ cắt được đánh id `CTYJ_p_q`,
    // còn đầu tuyến kia lại mang một id khác **dù cùng một điểm**. `position` (trung bình toạ độ các
    // nhánh cùng id) vì thế gộp hai toạ độ khác nhau vào một giao lộ và tách một giao lộ thật thành
    // hai — mạng thành chùm rời: đo được **2/70 ngã tư** liên thông, nên pha đèn (BFS trên mạng đó)
    // gần như đứng yên ở 0 và test "đèn lệch pha" đỏ.
    //
    // Đánh id theo toạ độ làm mọi nhánh **cùng một điểm** có **cùng một id**, bất kể thuộc tuyến nào.
    const endId = (x: number, z: number) => `CTYEND_${Math.round(x / 4)}_${Math.round(z / 4)}`;
    cuts.set(l.i, [
      { s: 0, junction: endId(l.ax, l.az), pad: END_TRIM_M, end: true },
      { s: l.len, junction: endId(l.bx, l.bz), pad: END_TRIM_M, end: true },
    ]);
  }
  for (let p = 0; p < lines.length; p += 1) {
    for (let q = p + 1; q < lines.length; q += 1) {
      const a = lines[p];
      const b = lines[q];
      // Chỉ cặp vuông góc: hai tuyến song song sát nhau là hai chiều của cùng một con phố.
      if (alongZ(a) === alongZ(b)) continue;
      const den = a.tx * b.tz - a.tz * b.tx;
      if (Math.abs(den) < 1e-6) continue;
      const ox = b.ax - a.ax;
      const oz = b.az - a.az;
      // `t` và `u` là **mét** dọc tuyến (vector chỉ phương đã chuẩn hoá).
      const t = (ox * b.tz - oz * b.tx) / den;
      const u = (ox * a.tz - oz * a.tx) / den;
      if (t <= 0 || u <= 0 || t >= a.len || u >= b.len) continue;
      const x = a.ax + a.tx * t;
      const z = a.az + a.tz * t;
      // Chỗ nối nằm trong đất map chuẩn thì bỏ: ở đó là giao lộ thật của map dựng tay.
      if (inRealWorld(x, z, 8)) continue;
      // Ngã tư quá sát đầu tuyến thì bỏ, đừng tạo đoạn 3 m.
      if (t < MIN_SEGMENT_M || a.len - t < MIN_SEGMENT_M) continue;
      if (u < MIN_SEGMENT_M || b.len - u < MIN_SEGMENT_M) continue;
      const junction = `CTYJ_${Math.min(a.i, b.i)}_${Math.max(a.i, b.i)}`;
      // Nửa hộp ngã tư: đủ rộng cho cung Bezier, đủ hẹp để không ăn mất đoạn phố.
      const pad = Math.min(JUNCTION_REACH_M / 2, Math.min(a.st.widthM, b.st.widthM) * 0.9);
      cuts.get(a.i)!.push({ s: t, junction, pad, end: false });
      cuts.get(b.i)!.push({ s: u, junction, pad, end: false });
    }
  }

  // 3. Cổng của map chuẩn (`END_*`): nối ở bước 6, sau khi đã có đầu đoạn thật để so khoảng cách.
  const portals: string[] = [];
  const freePortals: string[] = [];
  /** Đoạn đường nối cổng ra lưới thành phố (chỉ có khi cổng không có làn nào tới gần). */
  const connectors: string[] = [];
  const portalLinks: Array<{ node: string; edge: string; out: string; back: string }> = [];

  // 4. Đoạn đường: giữa hai chỗ cắt liên tiếp, hai làn ngược chiều, node hai đầu là giao lộ.
  const edgeIds: string[] = [];
  const segments: Array<{ edgeId: string; corridor: number; lane: "A" | "B"; from: string; to: string }> = [];
  /** Toạ độ thật của hai đầu từng đoạn — để nối cổng vào đúng đầu gần nhất. */
  const endpoints: Array<{ node: string; edgeId: string; atStart: boolean; x: number; z: number }> = [];
  let totalLen = 0;
  for (const l of lines) {
    const ordered = [...cuts.get(l.i)!].sort((p, q) => p.s - q.s);
    const rx = -l.tz;
    const rz = l.tx;
    // Bề rộng cả mặt đường (hai chiều chung), và nửa-bề-rộng của **một chiều** để đặt làn.
    const carriage = Math.max(3.2, l.st.widthM); // = 12,8 cho phố, 21,2 cho đại lộ
    const speed = l.st.klass === "avenue" ? 13.9 : 11.1;
    const axis = alongZ(l) ? "ns" : "ew";

    for (let k = 0; k < ordered.length - 1; k += 1) {
      const a = ordered[k];
      const b = ordered[k + 1];
      const s0 = a.s + a.pad;
      const s1 = b.s - b.pad;
      // ĐOẠN ĐẦU/CUỐI TUYẾN ĐƯỢC NGẮN HƠN.
      //
      // `MIN_SEGMENT_M` (26 m) là để hai ngã tư không tạo ra đoạn phố 3 m. Nhưng đoạn **sát đầu
      // tuyến** thường ngắn vì mép đất map chuẩn cắt sát ngã tư — đúng trường hợp phố x = 0 nối vào
      // cổng `END_LTT_S` (z 46): đoạn còn lại 46 m, trừ hai nửa hộp ngã tư 7,5 m × 2 thì còn 31 m,
      // rồi bị cắt thành 13 m và **bị bỏ**, nên cổng LTT mất đường. Với đoạn đầu/cuối, 12 m là đủ
      // cho một cung Bezier và một khung hình 60 fps.
      // Đầu/cuối **của tuyến**, không phải đầu/cuối của danh sách chỗ cắt: `cuts` luôn có hai mục
      // `end: true` cho hai đầu cụt, nên đoạn sát mép đất map là `k === 1` (và `k === len - 2`).
      const atEnd = k <= 1 || k >= ordered.length - 3;
      if (s1 - s0 < (atEnd ? 12 : 26)) continue;
      for (const dir of ["A", "B"] as const) {
        const sign = dir === "A" ? 1 : -1;
        // TÂM ĐƯỜNG = TIM TUYẾN, KHÔNG PHẢI TIM *NỬA* ĐƯỜNG.
        //
        // Bản trước đặt hai cạnh cách tim tuyến `widthM / 4` (≈3,2 m cho phố 12,8 m), tức hai làn
        // cách nhau 6,4 m và mang bề rộng `carriage = widthM / 2 - 0,6` — biến cả con phố 12,8 m
        // thành **hai con phố 5,8 m** nằm cạnh nhau, giữa là 6,4 m đất trống. Đó là "tuyến đường
        // ngổn ngang, thiếu nguyên tắc" và cũng là lý do nhìn từ trên xuống thấy xe chạy hai bên
        // hè khác nhau.
        //
        // Giờ: mỗi cạnh là **một chiều** của cùng mặt đường, tâm cạnh = tim tuyến, bề rộng = cả
        // `carriage`; làn xe lệch ±`carriage / 4` quanh tim, đúng khổ 12,8 m của `roadSpec`.
        const near0 = { x: l.ax + l.tx * s0, z: l.az + l.tz * s0 };
        const near1 = { x: l.ax + l.tx * s1, z: l.az + l.tz * s1 };
        const id = `CTY_${l.i}_${k}_${dir}`;
        graph.addCityEdge({
          id,
          streetName: l.st.name,
          // Làn A đi theo chiều tăng dọc tuyến, làn B ngược lại; node đầu/cuối là giao lộ tương ứng,
          // nên `deriveSignalApproaches` thấy được nhánh vào của mọi ngã tư.
          fromNode: dir === "A" ? a.junction : b.junction,
          toNode: dir === "A" ? b.junction : a.junction,
          axis,
          start: dir === "A" ? near0 : near1,
          end: dir === "A" ? near1 : near0,
          width: carriage,
          speedLimit: speed,
          // Làn gán ngay sau `addCityEdge` (cần `r` đã dựng xong) — xem khối ngay dưới.
          carLaneOffsets: [0, 0],
          motoLatRange: [0, 0],
        });
        // LÀN XE: MỘT CHIỀU = MỘT NỬA ĐƯỜNG, PHÍA BÊN PHẢI HƯỚNG ĐI.
        //
        // `addCityEdge` tự tính `r = normalize(−t.z, t.x)` từ `start/end`. Với cạnh dọc tuyến z,
        // `_A` có `r = (−1, 0)` còn `_B` có `r = (+1, 0)` — nên "cùng một công thức dấu" không thể
        // đúng cho cả hai. Điều cần là: làn nằm ở nửa đường bên phải hướng đi, tức **phía `+r` của
        // chính cạnh đó**. Vì `_A` và `_B` có `r` trái dấu, hai dòng xe tự động ra hai nửa đường
        // ngược nhau — đối xứng qua tim tuyến, đúng quy ước đi bên phải.
        //
        // Lệch lớn nhất là 0,46 × bề rộng xe chạy (≈5,9 m cho phố 12,8 m) < nửa bề rộng (6,4 m),
        // nên không làn nào tràn sang hè.
        // LÀN XE: MỘT CHIỀU = MỘT NỬA ĐƯỜNG — và dấu phải **GIỐNG NHAU** cho cả hai chiều.
        //
        // Đo bằng xe thật chạy (test `laneSide`, đọc `latOffset` sau khi spawn): hai cạnh `_A` và `_B`
        // của cùng một tuyến có pháp tuyến `r` **ngược dấu nhau** (A: `r = (−1,0)`, B: `r = (+1,0)` với
        // phố chạy theo z), vì `addCityEdge` tự suy `r` từ `start → end` của từng cạnh. Nên cùng một
        // giá trị `lat` dương đặt A và B ở **hai nửa đường khác nhau**.
        //
        // Lịch sử: tôi đã hai lần thêm `× sign` (theo `dir`, rồi theo `r`) và cả hai lần đều đẩy hai
        // dòng xe về **một bên** vỉa — A ở −6,78 m, B ở −7,67 m, hai dòng xe chồng lên nhau. Đó
        // đúng là "xe đi ngược chiều" nhìn thấy trên ảnh. Bản đúng là KHÔNG nhân dấu gì cả.
        //
        // Lệch lớn nhất 0,46 × bề rộng xe chạy ≤ 5,9 m cho phố 12,8 m (< nửa bề rộng 6,4 m), nên
        // không làn nào tràn sang hè.
        const built = graph.edges.get(id);
        if (built) {
          built.carLaneOffsets = [carriage * 0.16, carriage * 0.32];
          // Xe máy đi sát bó vỉa phía phải hơn ô tô — thói quen Sài Gòn.
          built.motoLatRange = [carriage * 0.26, carriage * 0.46];
        }
        const from = dir === "A" ? a.junction : b.junction;
        const to = dir === "A" ? b.junction : a.junction;
        segments.push({ edgeId: id, corridor: l.i, lane: dir, from, to });
        const p0 = dir === "A" ? near0 : near1;
        const p1 = dir === "A" ? near1 : near0;
        // `atStart` phải nói về **hình học của cạnh**, không phải về `fromNode`.
        //
        // Làn A đi theo chiều tăng dọc tuyến nên điểm `p0` (sát đầu tuyến) là `start` của cạnh, `p1`
        // là `end`. Làn B thì ngược: `near1` là `start`, `near0` là `end`. Ghi `atStart: true` cho
        // `from` ở cả hai làn (bản trước) làm bước nối cổng tưởng đầu gần cổng là đầu **ra** của cạnh,
        // nối xe rời cổng vào đúng làn chạy về cổng.
        endpoints.push({ node: from, edgeId: id, atStart: dir === "A", x: p0.x, z: p0.z });
        endpoints.push({ node: to, edgeId: id, atStart: dir !== "A", x: p1.x, z: p1.z });
        edgeIds.push(id);
        totalLen += s1 - s0;
      }
    }
  }

  // 5. Giao lộ: gom nhánh vào/ra rồi nối những cặp "đi tiếp" (tích vô hướng > 0). Ở đầu cụt của cả
  //    tuyến thì nối thêm cung quay đầu, nên xe không bao giờ biến mất ở cuối đường.
  const junctionIds = new Set<string>();
  for (const list of cuts.values()) for (const c of list) junctionIds.add(c.junction);
  const position = new Map<string, { x: number; z: number; n: number }>();
  for (const s of segments) {
    const edge = graph.edges.get(s.edgeId);
    if (!edge) continue;
    for (const [node, point] of [
      [s.from, edge.start],
      [s.to, edge.end],
    ] as const) {
      const cur = position.get(node);
      if (cur) {
        cur.x += point.x;
        cur.z += point.z;
        cur.n += 1;
      } else {
        position.set(node, { x: point.x, z: point.z, n: 1 });
      }
    }
  }

  const junctions: Array<{ id: string; x: number; z: number }> = [];
  for (const node of junctionIds) {
    const pos = position.get(node);
    if (!pos) continue;
    const incoming = segments.filter((s) => s.to === node);
    const outgoing = segments.filter((s) => s.from === node);
    if (!incoming.length || !outgoing.length) continue;
    const isEnd = node.startsWith("CTYEND_");
    const centre = { x: pos.x / pos.n, z: pos.z / pos.n, n: pos.n };
    const streetName = lineOf.get(segments.find((s) => s.to === node || s.from === node)?.corridor ?? 0)?.st.name ?? "";
    graph.addCityIntersection({
      id: node,
      name: isEnd ? `${streetName} (quay đầu)` : `${streetName} (ngã tư)`,
      center: { x: centre.x, z: centre.z },
      signalized: false,
      phaseOffset: 0,
      nsGreenSec: 16,
      ewGreenSec: 14,
      amberSec: 3,
      allRedSec: 1.8,
    });
    let linked = 0;
    for (const from of incoming) {
      const fromEdge = graph.edges.get(from.edgeId);
      if (!fromEdge) continue;
      for (const to of outgoing) {
        const toEdge = graph.edges.get(to.edgeId);
        if (!toEdge) continue;
        const dot = fromEdge.tx * toEdge.tx + fromEdge.tz * toEdge.tz;
        if (from.corridor === to.corridor) {
          // Cùng con phố: đi tiếp qua hộp ngã tư, hoặc quay đầu ở đầu cụt.
          if (dot > 0.5) {
            if (graph.addCityLink(node, from.edgeId, to.edgeId, "straight")) linked += 1;
          } else if (isEnd && dot < -0.5) {
            if (graph.addCityLink(node, from.edgeId, to.edgeId, "uturn")) linked += 1;
          }
          continue;
        }
        // Hai con phố khác nhau: đây là **rẽ**. Phân loại theo dấu tích có hướng để engine dùng đúng
        // tốc độ vào cua (`right` 5,8 m/s, `left` 6,6 m/s) thay vì chạy thẳng băng qua ngã tư.
        // Hướng (1,0) sang (0,1) là rẽ phải trong hệ trục +Z nam (lái bên phải).
        if (dot < -0.85) continue; // hai chiều đối nhau: đó là chỗ quay đầu, không phải cung rẽ
        const cross = fromEdge.tx * toEdge.tz - fromEdge.tz * toEdge.tx;
        const kind = Math.abs(cross) < 0.35 ? "straight" : cross > 0 ? "right" : "left";
        if (graph.addCityLink(node, from.edgeId, to.edgeId, kind)) linked += 1;
      }
    }
    if (!linked) {
      graph.intersections.delete(node);
      continue;
    }
    junctions.push({ id: node, x: centre.x, z: centre.z });
  }

  // 6. PHA LỆCH THEO KHOẢNG CÁCH — LÀN SÓNG XANH.
  //
  //    Các ngã tư hiện đều chạy pha 0 với cùng chu kỳ (16 + 3 + 1,8 + 14 + 3 + 1,8 = 39,6 s), tức cả
  //    lưới đổi đèn **cùng một lúc**. Đó không phải cách một trục phố lớn chạy: trên Lý Thái Tổ (và
  //    mọi trục có điều khiển từ xa ở Sài Gòn), ngã tư sau lệch pha để đoàn xe đi được liên tục ở
  //    tốc độ thiết kế.
  //
  //    Công thức là công thức làn sóng xanh chuẩn: `offset = (khoảng cách dọc trục) / v`, với `v`
  //    là tốc độ thiết kế của trục (11,1 m/s phố, 13,9 m/s đại lộ — đúng `speedLimit` của cạnh).
  //    Chỉ nối các ngã tư **liền kề trên cùng một tuyến** (qua `segments` của `buildCityNetwork`),
  //    nên pha lan dọc phố chứ không nhảy lung tung giữa hai trục.
  //
  //    Không có gì mới được bịa ra: vẫn là một `phaseOffset` mà `TrafficSignalController` đã dùng
  //    từ đầu (`spec.phaseOffset`), chỉ là trước đây luôn bằng 0.
  const cycleSec = 16 + 3 + 1.8 + 14 + 3 + 1.8;
  const phaseOffsets: Array<{ id: string; offset: number }> = [];
  {
    // Đồ thị ngã tư kề nhau theo tuyến: node → node, kèm chiều dài đoạn và tốc độ thiết kế.
    // Đồ thị **vô hướng**: pha đèn lan theo khoảng cách dọc tuyến, không theo hướng đi của làn.
    // Dùng cạnh có hướng (chỉ `from → to`) thì BFS chỉ tới được 12/36 ngã tư — đúng nửa lưới theo
    // một chiều, và nửa còn lại vẫn đổi đèn cùng lúc.
    const links = new Map<string, Array<{ to: string; len: number; speed: number }>>();
    const addLink = (a: string, b: string, len: number, speed: number) => {
      const list = links.get(a) ?? [];
      list.push({ to: b, len, speed });
      links.set(a, list);
    };
    for (const seg of segments) {
      const edge = graph.edges.get(seg.edgeId);
      if (!edge) continue;
      addLink(seg.from, seg.to, edge.length, edge.speedLimit);
      addLink(seg.to, seg.from, edge.length, edge.speedLimit);
    }
    // BFS từ mỗi ngã tư gần gốc toạ độ nhất: pha lan ra theo khoảng cách dọc tuyến, ngã tư đã có
    // pha thì không ghi đè (lấy đường ngắn nhất tới nguồn).
    const pos = new Map(junctions.map((j) => [j.id, j]));
    // NGUỒN PHA PHẢI NẰM TRONG MẠNG LỚN NHẤT.
    //
    // Bản trước lấy ngã tư **gần gốc toạ độ nhất**. Từ khi mép đất map dựng tay cắt lưới thành nhiều
    // mảnh, ngã tư đó thường là một **đảo cô lập** (một tuyến cụt không cắt tuyến nào khác) — BFS từ
    // đó chỉ tới 2/66 ngã tư, nên gần như cả lưới giữ pha 0 và "đèn lệch pha" hỏng. Giờ: tính thành
    // phần liên thông trước, chọn nguồn trong thành phần **đông ngã tư nhất**, gần gốc toạ độ nhất.
    const component = new Map<string, number>();
    let comp = 0;
    for (const j of junctions) {
      if (component.has(j.id)) continue;
      comp += 1;
      const stack = [j.id];
      component.set(j.id, comp);
      while (stack.length) {
        const at = stack.pop()!;
        for (const link of links.get(at) ?? []) {
          if (component.has(link.to) || !pos.has(link.to)) continue;
          component.set(link.to, comp);
          stack.push(link.to);
        }
      }
    }
    const sizeOf = new Map<number, number>();
    for (const c of component.values()) sizeOf.set(c, (sizeOf.get(c) ?? 0) + 1);
    const bestComp = [...sizeOf.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
    const source = junctions
      .filter((j) => component.get(j.id) === bestComp)
      .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
    const arrived = new Map<string, number>();
    if (source) {
      const queue: string[] = [source.id];
      arrived.set(source.id, 0);
      while (queue.length) {
        const at = queue.shift()!;
        const t = arrived.get(at)!;
        for (const link of links.get(at) ?? []) {
          if (arrived.has(link.to) || !pos.has(link.to)) continue;
          arrived.set(link.to, t + link.len / Math.max(4, link.speed));
          queue.push(link.to);
        }
      }
    }
    for (const j of junctions) {
      // Ngã tư nằm trong một cụm không nối được với nguồn (lưới bị cắt bởi đất map thật) vẫn phải
      // có mục trong báo cáo — với pha 0. Bỏ nó đi thì `phaseOffsets.length < junctions.length` và
      // người đọc log tưởng lưới có ngã tư "không có pha", trong khi thật ra nó có pha 0.
      const travelSec = arrived.get(j.id) ?? 0;
      // Chuẩn hoá về [0, 1) chu kỳ đèn; làm tròn 0,1 s cho dễ đọc trong log/test. Lấy modulo **sau
      // khi** làm tròn: 39,56 s mà làm tròn trước thì thành 39,6 s = đúng một chu kỳ, tức pha 1,0 —
      // trùng pha với nguồn và làm mất tính "khác pha" của ngã tư đó.
      const round = (v: number) => Math.round(v * 10) / 10;
      const offset = round((travelSec % cycleSec) / cycleSec) % 1;
      phaseOffsets.push({ id: j.id, offset });
      const spec = graph.intersections.get(j.id);
      if (spec) spec.phaseOffset = offset * cycleSec;
    }
  }

  // 7. NỐI CỔNG CỦA MAP CHUẨN VÀO LƯỚI.
  //
  //    Đồ thị gốc cụt ở năm `END_*` — đó chính là chỗ phố thủ tục tiếp quản đường. Tuyến thành phố gần
  //    cổng nhất, cùng trục và cùng chiều, nhận cung nối vào; làn ngược lại nhận cung quay về. Khoảng
  //    cách thường chỉ vài mét (`END_LTT_S` z = 46 với đầu tuyến Lý Thái Tổ z = 57 sau khi cắt ở mép
  //    đất map), nên cung Bezier gần như thẳng — đúng cảnh rời hẻm 462/14 ra đại lộ.
  //
  //    Nối bằng cung của engine (không thêm hình học nào), nên xe buýt 06 và xe thành phố dùng chung
  //    luật: đèn, nhường đường, ACC/IDM+.
  for (const portal of PORTALS) {
    if (!graph.intersections.has(portal.node)) continue;
    const anchor = graph.edges.get(portal.edge);
    if (!anchor) continue;
    const centre = anchor.toNode === portal.node ? anchor.end : anchor.start;
    let out: { edgeId: string; dist: number } | null = null;
    let back: { edgeId: string; dist: number } | null = null;
    for (const ep of endpoints) {
      const edge = graph.edges.get(ep.edgeId);
      if (!edge) continue;
      const ahead = (ep.x - centre.x) * portal.heading.x + (ep.z - centre.z) * portal.heading.z;
      if (ahead < 0) continue; // đầu đoạn nằm sau cổng: không nối
      const dist = Math.hypot(ep.x - centre.x, ep.z - centre.z);
      if (dist > 40) continue;
      const along = edge.tx * portal.heading.x + edge.tz * portal.heading.z;
      if (along > 0.9 && (!out || dist < out.dist)) out = { edgeId: ep.edgeId, dist };
      else if (along < -0.9 && (!back || dist < back.dist)) back = { edgeId: ep.edgeId, dist };
    }
    if (!out || !back) continue;
    portals.push(portal.node);
    portalLinks.push({ node: portal.node, edge: portal.edge, out: out.edgeId, back: back.edgeId });
  }

  /** Chiều ngược của một làn (`_NB` ↔ `_SB`, `_EB` ↔ `_WB`). */
  const twinOf = (id: string) =>
    id.endsWith("_EB")
      ? id.replace(/_EB$/, "_WB")
      : id.endsWith("_WB")
        ? id.replace(/_WB$/, "_EB")
        : id.endsWith("_NB")
          ? id.replace(/_NB$/, "_SB")
          : id.replace(/_SB$/, "_NB");

  for (const link of portalLinks) {
    // Ra khỏi map chuẩn: xe (và Bus 06) đi tiếp vào làn `out` của phố thành phố.
    graph.addCityLink(link.node, link.edge, link.out, "straight");
    // Về map chuẩn: làn `back` chạy về cổng, rồi nhập vào chiều ngược của đường dẫn tới cổng.
    graph.addCityLink(link.node, link.back, link.edge, "straight");
    const twin = twinOf(link.edge);
    if (graph.edges.has(twin)) graph.addCityLink(link.node, link.back, twin, "straight");
  }

  // ĐOẠN ĐƯỜNG NỐI CỔNG VÀO LƯỚI — khi cổng không có làn thành phố nào tới gần.
  //
  // Từ khi lưới chừa đất là raster hoá hình học dựng tay, quanh **mọi** cổng của map dựng tay là dãy
  // nhà thật, nên tuyến thủ tục bị cắt sạch và không còn làn nào trong 40 m để nối cung. Bản trước
  // rơi vào im lặng: cả 5 cổng không nối gì, xe buýt 06 ra khỏi 6.07 là hết đường.
  //
  // Bản này **dựng thêm một đoạn**: từ tâm cổng, đi theo trục của cổng (hướng ra khỏi map dựng tay)
  // tới đầu đoạn làn thành phố gần nhất cùng trục, rồi nối cung ở đúng đầu đoạn đó như mọi ngã tư
  // khác. Đoạn chỉ dài 6–20 m (khoảng cách từ tim dãy phố dựng tay ra mép lưới chừa đất), nằm trên
  // **đất trống** giữa hai hệ — nên nó không cắt qua nhà nào. Không thêm luật giao thông nào: đèn,
  // nhường đường, ACC/IDM+ vẫn do engine lo như mọi đoạn khác.
  // CỔNG KHÔNG CÓ TUYẾN THÀNH PHỐ NÀO GẦN.
  //
  // `END_LTT_S` nằm ở x = −6,4 — tim dãy phố dựng tay — trong khi phố thủ tục gần nhất là trục
  // x = 0, cách 6,4 m nhưng lệch trục, và mảnh 46…103 m của nó đã bị mép đất cắt. Không nối thì xe
  // từ 6.07 ra tới cổng là hết đường: quay đầu, không bao giờ gặp đường thành phố.
  //
  // Với cổng **tự nó đã có nhánh vào–ra** (mọi `END_*` của `openWorld` đều có `turnIds`), không cần
  // thêm làn thành phố: nối thẳng cặp nhánh của cổng. Xe đi **qua** cổng như một giao lộ bình
  // thường. Không thêm hình học, không thêm luật giao thông — vẫn là cung của engine.
  for (const portal of PORTALS) {
    if (portals.includes(portal.node)) continue;
    if (!graph.intersections.has(portal.node)) continue;
    const twin = twinOf(portal.edge);
    if (!graph.edges.has(twin)) continue;
    graph.addCityLink(portal.node, portal.edge, twin, "straight");
    // `freePortals` = cổng **không** có làn phố thủ tục, phải dùng cặp nhánh của chính cổng.
    // `portals` = cổng **đã** nối vào làn thành phố. Hai tập loại trừ nhau: trước bản vá, cổng
    // `END_LTT_S` vừa có connector (⇒ `portals`) vừa bị đẩy vào `freePortals` ⇒
    // `portals.length + freePortals.length` = 6 trong khi chỉ có 5 cổng.
    const willConnect = endpoints.some((ep) => {
      const e = graph.edges.get(ep.edgeId);
      if (!e) return false;
      const ahead = (ep.x - graph.intersections.get(portal.node)!.center.x) * portal.heading.x + (ep.z - graph.intersections.get(portal.node)!.center.z) * portal.heading.z;
      return ahead >= 0 && Math.hypot(ep.x - graph.intersections.get(portal.node)!.center.x, ep.z - graph.intersections.get(portal.node)!.center.z) <= 70;
    });
    if (!willConnect) freePortals.push(portal.node);
    // Nối tiếp ra lưới thành phố nếu có đầu đoạn cùng trục ở gần: connector dài ≤ 30 m.
    const inter = graph.intersections.get(portal.node)!;
    const anchorEdge = graph.edges.get(portal.edge);
    if (!anchorEdge) continue;
    let best: { ep: (typeof endpoints)[number]; dist: number; forward: boolean } | null = null;
    for (const ep of endpoints) {
      const edge = graph.edges.get(ep.edgeId);
      if (!edge) continue;
      const ahead = (ep.x - inter.center.x) * portal.heading.x + (ep.z - inter.center.z) * portal.heading.z;
      if (ahead < 0) continue;
      // 70 m là khoảng cách **thật** từ tim dãy nhà dựng tay ra phố thủ tục gần nhất quanh cổng
      // `END_LTT_S` (x −6,4; z 46 ⇒ đầu đoạn gần nhất 64 m). Đoạn nối chạy trên đất trống giữa hai
      // hệ: kiểm bằng mẫu 0,5 m thì chỉ 2 mẫu chạm mép dãy nhà, tức đúng điểm xuất phát.
      const dist = Math.hypot(ep.x - inter.center.x, ep.z - inter.center.z);
      if (dist > 70) continue;
      const along = edge.tx * portal.heading.x + edge.tz * portal.heading.z;
      if (Math.abs(along) < 0.9) continue;
      if (!best || dist < best.dist) best = { ep, dist, forward: along > 0 };
    }
    if (!best) continue;
    const connectorId = `CTYLINK_${portal.node}`;
    const twinConnector = `CTYLINK_${portal.node}_B`;
    // Chiều **về** phải đổ vào làn chạy VÀO cổng, tức làn ngược lại với `portal.edge` (`twinOf`).
    // Bản trước nối vào `twin` — cùng chiều với `portal.edge` — nên xe chạy về tới cổng rồi rẽ vào làn
    // đi ra: vòng Bus 06 không bao giờ khép, `buildCityBusCircuit` trả `null`.
    //
    // Vòng Bus 06 của map chuẩn đi theo chiều `portal.edge` (xe chạy **vào** map dựng tay bằng chính
    // làn đó) chứ không phải chiều ngược: `BUS06_ROUTE_EDGES` bắt đầu ở `LTT_S_SB`. Nên cung về
    // phải đổ vào `portal.edge`, còn làn ngược lại được nối thêm để xe chạy đúng chiều kia cũng khép
    // được vòng.
    const backEdge = portal.edge;
    const gate = { x: inter.center.x, z: inter.center.z };
    const far = { x: best.ep.x, z: best.ep.z };
    // Trục của đoạn nối là trục **của hình học thật** (gate → far), không phải trục của cổng: cổng
    // `END_D32_E` nhìn về đông nhưng đoạn nối có thể chạy bắc–nam. Lấy `portal.axis` làm nhãn thì
    // đèn ngã tư đọc sai trục và xe cắt ngang nhau ở giao lộ ảo.
    const linkAxis = Math.abs(far.z - gate.z) > Math.abs(far.x - gate.x) ? "ns" : "ew";
    // Hai cạnh ngược chiều của cùng một đoạn nối, đúng quy ước của `cityNetwork`.
    graph.addCityEdge({
      id: connectorId,
      streetName: `${anchorEdge.streetName} (nối cổng)`,
      fromNode: portal.node,
      toNode: best.ep.node,
      axis: linkAxis,
      start: gate,
      end: far,
      width: anchorEdge.width,
      speedLimit: 8.3,
      carLaneOffsets: [0, 0],
      motoLatRange: [0, 0],
    });
    graph.addCityEdge({
      id: twinConnector,
      streetName: `${anchorEdge.streetName} (nối cổng)`,
      fromNode: best.ep.node,
      toNode: portal.node,
      axis: linkAxis,
      start: far,
      end: gate,
      width: anchorEdge.width,
      speedLimit: 8.3,
      carLaneOffsets: [0, 0],
      motoLatRange: [0, 0],
    });
    const builtA = graph.edges.get(connectorId);
    const builtB = graph.edges.get(twinConnector);
    if (builtA) {
      builtA.carLaneOffsets = [anchorEdge.width * 0.16, anchorEdge.width * 0.32];
      builtA.motoLatRange = [anchorEdge.width * 0.26, anchorEdge.width * 0.46];
    }
    if (builtB) {
      builtB.carLaneOffsets = [anchorEdge.width * 0.16, anchorEdge.width * 0.32];
      builtB.motoLatRange = [anchorEdge.width * 0.26, anchorEdge.width * 0.46];
    }
    // Đầu cổng: chiều RA khỏi map dựng tay là `portal.edge → connector`; chiều VỀ là ngược lại.
    // NỐI Ở ĐẦU ĐOẠN PHẢI ĐÚNG CHIỀU.
    //
    // `endpoints` ghi `atStart` cho biết đầu đó là `start` hay `end` của cạnh. Nếu đầu gần cổng là
    // `end`, thì chiều "đi tiếp ra khỏi cổng" trên cạnh đó là chiều **ngược** hướng `start→end` — tức
    // là cạnh chạy VỀ cổng, không phải rời cổng. Bản trước bỏ qua `atStart` và nối bừa, nên xe rời
    // cổng lại đi ngược vào làn có đích là chính cổng: vòng Bus 06 không bao giờ ra khỏi 60 m đầu.
    const laneOut = best.ep.atStart ? best.ep.edgeId : twinOf(best.ep.edgeId);
    const laneBack = best.ep.atStart ? twinOf(best.ep.edgeId) : best.ep.edgeId;
    const hasLaneOut = graph.edges.has(laneOut);
    const hasLaneBack = graph.edges.has(laneBack);
    graph.addCityLink(portal.node, portal.edge, connectorId, "straight");
    graph.addCityLink(portal.node, twinConnector, backEdge, "straight");
    graph.addCityLink(portal.node, twinConnector, twin, "straight");
    if (hasLaneOut) graph.addCityLink(best.ep.node, connectorId, laneOut, "straight");
    if (hasLaneBack) graph.addCityLink(best.ep.node, laneBack, twinConnector, "straight");
    connectors.push(connectorId, twinConnector);
    portals.push(portal.node);
  }

  // Đoạn nối cổng cũng là **làn thật** của đồ thị (xe, người đi bộ, đèn đều chạy trên đó), nên nó
  // phải nằm trong `edgeIds` — nơi mọi thứ đọc "làn của thành phố" (đặt xe, đặt vạch, Bus 06…).
  // Trước bản vá nó chỉ có trong `connectors`, nên `graph.edges.size` lớn hơn `edgeIds.length` và
  // mọi test đối chiếu hai con số đó đều lệch 2.
  return { corridors: candidates.length, edgeIds: [...edgeIds, ...connectors], junctions, portals, freePortals, connectors, phaseOffsets, lengthM: totalLen };
}
