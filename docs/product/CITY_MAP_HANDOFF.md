# SÀI GÒN 2026 — BÀN GIAO PHẦN BẢN ĐỒ CUỐI

Cập nhật: 2026-11-28 · nguồn triển khai: PR #3 đã merge vào `Khanh-glitch/scam-maze/main`; A–I cùng traffic/NPC/tree LOD, performance/material follow-up và geometry hardening đều đã commit. Visual sign-off vẫn chờ preview trình duyệt.

Tài liệu này để **một người/agent khác tiếp tục mà không cần hỏi lại**. Đọc hết mục 2–4 trước khi sửa
dòng nào: ba mục đó là hợp đồng kiến trúc, không phải gợi ý.

---

## 1. Trạng thái

| Việc | Trạng thái |
| --- | --- |
| `/saigon` chạy trên **chính** `OpenWorldEngine` của `/testbus` | xong (`SaigonEnginePage.tsx`) |
| A. Gắn khu phố gốc vào scene/runtime | xong (`f1007db`; `coreWorldAttachment.ts`) |
| B. Đai chuyển tiếp lọc khỏi map dựng tay | xong (`a4ce3a1`; `cityMesh.ts`) |
| C. Vân đất 9 km tất định | xong (`c3e18f2`; `cityLayer.ts`) |
| D. Giao lộ, xung đột rẽ, đèn QCVN + vạch qua đường | xong; runtime nối 24 tuyến / 174 cạnh thành phố / 48 nút qua đường / 192 crosswalk / 19 nút đèn / 29 nút không đèn; 76 hướng tiếp cận đèn hợp lệ và toàn graph (kể cả 2 connector Bus 06) liên thông |
| E. Dải phân cách vật lý trên đại lộ | xong; 28 đoạn / 2.692,6 m, rộng tổng 1,2 m **bên trong** 21,2 m; có collider; test clearance ≥1,5 m ô tô / ≥0,6 m xe máy |
| F. Nối mạng Bus 06 với phố sinh | xong; mô phỏng một xe của traffic manager đi từ `LTT_S_SB` qua nhánh phố sinh rồi nhập lại `LTT_S_NB`; circuit cố định 11 cạnh, 2 trạm và luật cũ không đổi |
| Mở biên giới + vật cản nhà, median và cột đèn | xong (`engine.cityBounds` + `engine.citySolids`) |
| G. Telemetry | overlay `/saigon?debug=1` có draw calls, triangles, RAF frame interval, batch/chunk, cây LOD, tuyến/đèn/crosswalk/median, xe và NPC/walker/gathering |
| H. Giao thông đông kiểu phố buôn bán | xong; một `TrafficManager`, 2 slot/cạnh, mix 72% xe máy / 20% ô tô / 8% van; 160 xe software hoặc tối đa 260 xe GPU (giới hạn cứng trên mạng 174 cạnh thành phố) |
| I. Người đi bộ + sinh hoạt vỉa hè | xong; đăng ký vào cùng pedestrian brain; 78 walkers + 18 tụ tập software, 150 walkers + tối đa 36 tụ tập GPU, vạch qua đường đồng bộ đèn; LOD gần camera dùng tối đa 14 resident GLB có skin/mixer trong 46 m, crowd xa vẫn instanced |
| Cây trên máy yếu | xong; cùng tán rộng/thân phân nhánh kiểu Lý Thái Tổ, sample 1/2 cây, 12 thẻ lá/cây và tắt bóng; không còn fallback tán nón |
| Performance follow-up: chia chunk + culling | xong; mặc định ô 320 m, detail cull 260 m, props 180 m, shadow-caster distance 340 m |
| Chất lượng hình khối / vật liệu | đã tích hợp: mid-rise giật cấp, wall/roof material groups, asphalt + pavement tách map |
| Hardening render / placement | xong bằng regression trên seed `scammaze-saigon-2026`: 139 tuyến, 605 asphalt parts; 1.467 xe máy và 881 đèn được render đúng transform; wrapper khu phố đặt đúng mà shadow proxy vẫn bake ở gốc local |
| Kiểm bằng mắt / xác nhận hình ảnh cuối | người dùng xác nhận screenshot `/saigon` cho thấy một toà nhà nằm lên lòng đường — đây là lỗi thật, không phải visual pass. Đã thêm clearance/regression cho nhà–asphalt và các solid dựng tay; code tests pass, nhưng chưa có kiểm tra hình ảnh mới nên visual sign-off vẫn chờ preview (§6–7.1) |

A–I, traffic/NPC/tree LOD, performance/material follow-up và geometry hardening đã commit trong PR #3 trên fork; bản port này tách riêng phần bản đồ để gửi upstream. Visual sign-off vẫn pending.

---

## 2. Kiến trúc — ĐÃ ĐẢO CHIỀU, KHÔNG ĐƯỢC ĐẢO LẠI

Nguồn: `apps/game/src/features/citymap/SaigonEnginePage.tsx`

```
/saigon  (?engine=0 → CityPage cũ)
  └─ new OpenWorldEngine(el)                  ← runtime của /testbus, nguyên bản
       ├─ renderer ACES + EffectComposer      ← của engine
       ├─ AtmosphereSystem                    ← trời, PMREM 3 chế độ, sương, mưa, sấm
       ├─ street / districts / boardingHouse  ← map dựng tay, đúng 9 vùng đi được
       ├─ traffic: SaigonTrafficManager       ← đèn QCVN 41:2024, ACC/IDM+, sublane, OBB
       └─ scene
            ├─ (engine tự dựng) map chuẩn
            └─ outdoorRoot (engine ẩn khi Room 6.07 đóng)
                 ├─ core world / city signals / zebra crosswalks / vehicles / pedestrian population
                 └─ addCityLayer(..., { parent: outdoorRoot })
                      ├─ nền 9 km (y −0,12)
                      ├─ cityMesh: đường, hè, bó vỉa, median vật lý, nhà, cây, cột đèn, props
                      └─ chunked InstancedMesh + distance/shadow culling; gió shader cây (uTime)
```

Ba câu phải thuộc:

1. **Engine là gốc.** Không dựng renderer/đèn/trời/vật liệu thứ hai trong `cityLayer` hay trong trang.
   Mọi thứ ánh sáng–không khí–giao thông là của engine.
2. **Thành phố là khách.** Nó chỉ *thêm hình*, và phải **nhường** đất cho map chuẩn.
3. **Hai trang dùng chung `addCityLayer`** (`/saigon` engine và `CityPage` cũ). Sửa hình học ở một nơi,
   không được fork bản thứ hai.

### Đường dữ liệu

- `cityGen.ts` → dữ liệu quy hoạch (`City`): khối, lô, đường, hẻm, prop, mốc, `core`.
- `cityMesh.ts` → hình học (`CityMesh`): các mảng `Part` (`boxes, flat, kerbs, medians, prisms, gables,
  trunks, canopies, details, drums, poles`) + `medianSolids`, `poleSolids`, `anchors`, `stats.steppedBuildings`.
- `cityLayer.ts` → vật liệu, instancing theo chunk, cây thật, GLB, distance LOD/shadow culling; trả `chunks` để đo số batch.
  Mặc định `chunk=320`; `chunk=0` tắt chia ô để chẩn đoán; giá trị 1–95 dùng mặc định an toàn 320; detail 260 m, props 180 m.
- `realWorldFootprint.ts` → 9 vùng của map chuẩn + lề (đường 2 m, **nhà 18 m**) + 2 toà thật.

### API của engine (giữ nguyên tên)

```ts
// OpenWorldEngine
public get outdoorRoot(): T.Group; // nhóm ngoài trời, engine ẩn khi Room 6.07 đóng
public cityBounds: { x0: number; x1: number; z0: number; z1: number } | null = null;
public citySolids: Solid[] = [];   // AABB, cùng kiểu với boarding.ts:rect()
```

- `outdoorRoot`: cha chung cho thành phố, khu phố gốc, đèn giao thông và xe mô phỏng; giữ toàn bộ nội dung ngoài trời đồng bộ với visibility portal.
- `cityBounds`: vùng đi được mở rộng ra thành phố (`isWithinOpenWorld` chặn cứng ở mép 9 vùng).
- `citySolids`: AABB của nhà thành phố, median, cột đèn đường và cột đèn giao thông; cùng một collision pass của engine.
- `/testbus` không set hai biến này ⇒ hành vi **y như trước**. Đây là điều kiện không được phá.

---

## 3. Bản đồ file

| File | Vai trò | Ghi chú |
| --- | --- | --- |
| `citymap/SaigonEnginePage.tsx` | trang `/saigon` mới | mount engine → cấy thành phố dưới `outdoorRoot` → nối giao thông → mở biên giới → debug overlay |
| `citymap/cityLayer.ts` | **cấy** thành phố vào runtime | nền 9 km, ô 320 m mặc định, distance/shadow culling, asphalt/pavement/facade materials, cây thật, đồ GLB |
| `citymap/cityMesh.ts` | hình học thành phố | `partHitsRealMap`, chia tấm phẳng 24 m, mid-rise stepped roofs, median 1,2 m + collision AABBs cho median/cột đèn; road-cut intervals được sort/merge trước khi tạo asphalt |
| `citymap/cityGen.ts` (2427) | quy hoạch | lề 18 m cho lô + prop; `anchorsServedByRealWorld` gồm `room`; prop curb lưu `streetId`, hướng đèn/xe máy được kiểm tra với geometry render |
| `citymap/coreWorld.ts` | đặt khu phố gốc | dựng và bake shadow proxy ở gốc local; sau đó mới dịch wrapper, callback và scene nhận wrapper đã đặt |
| `citymap/cityVisualRegression.test.ts` | render regressions | seed thật: scooter yaw/footprint, lamp hướng/arm, building clearance và liên tục asphalt |
| `citymap/coreWorldPlacement.test.ts` | placement regression | xác nhận proxy-build ở (0,0,0), local root vẫn gốc, callback nhìn thấy wrapper ở offset cuối |
| `citymap/roadSpec.ts` (20) | khổ đường | `CITY_STREET_WIDTH = ROAD_WIDTH` (12,8, import từ engine) |
| `citymap/realWorldFootprint.ts` (80) | vùng map chuẩn | đọc `openWorldBounds.json`, `REAL_WORLD_BUILD_MARGIN_M = 18` |
| `citymap/cityTraffic.ts` | nối đồ thị giao thông | toàn mạng đủ điều kiện, giao lộ/đèn/crosswalk/yield links, `bus06Connector` không đổi tuyến Bus 06, `spawnCityVehicles` dùng chung traffic LOD |
| `citymap/cityPedestrians.ts` | đời sống vỉa hè | chọn sidewalk route hợp lệ, group vendor/talking/phone/queue, instanced crowd + collision proxies; tối đa 14 clone skinned resident GLB gần camera (46 m), crowd xa instanced; chuyển động vẫn thuộc `TrafficManager.pedestrians` |
| `testbus/openworld/traffic/vehicleDynamics.ts` | LOD rig xe | ẩn rig chi tiết ở tier xa nhưng traffic vẫn được mô phỏng |
| `citymap/CityPage.tsx` | bản viewer legacy, `?engine=0` | dùng chung chunk resolver và gọi `CityLayer.update()` trong RAF |
| `testbus/openworld/world/OpenWorldEngine.ts` | engine | `outdoorRoot` + `cityBounds`/`citySolids`; `/testbus` không cấy thành phố nên hành vi giữ nguyên |
| `testbus/openworld/world/saigonDistricts.ts` | map dựng tay | nhóm chân trời có `name = "hcmc-skyline-horizon"` để trang gỡ |
| `citymap/realClearance.test.ts` | test ranh giới | kiểm 0 mảnh (kể cả median) / 0 nhà / 0 prop chồng map chuẩn + ba khổ đường |

---

## 4. Bất biến (vi phạm là hỏng, kể cả khi ảnh trông "được")

1. **Không chồng lấn.** Mọi `Part` của thành phố phải cách 9 vùng của map chuẩn: mặt phẳng ≥ 2 m,
   vật đứng ≥ 18 m (`REAL_WORLD_BUILD_MARGIN_M`). Lý do: `openWorldBounds.json` là vùng **đi được**,
   dãy nhà map chuẩn sâu 10–18 m **ngoài** nó.
2. **Không bỏ nguyên tấm lớn.** Tấm phẳng > 24 m phải chia ô rồi mới lọc, nếu không sẽ có hố nền.
3. **Cao độ nối:** mặt nhựa thành phố = 0,0 m (bằng `street.ts`), hè/bó vỉa = 0,17 m (`CURB_HEIGHT`).
   Lệch là thấy bậc ở chỗ nối.
4. **Khổ đường:** 12,8 m (phố) / 7,2 m (phố nhỏ) / 21,2 m (đại lộ). Không bịa số mới; đọc `roadSpec.ts`.
5. **Không xoá thành phố, không thu nhỏ thành phố, không đổi seed** để "cho dễ".
6. **Không đụng `/testbus`**: engine phải chạy y như cũ khi không cấy thành phố.
7. **Không dựng hệ đèn/trời/vật liệu thứ hai.** Thiếu gì thì lấy của engine (`AtmosphereSystem`,
   `pbrTextures`, `SaigonBotanicalBatch`, `streetPropsGlb`, `TrafficSignalController`).
8. **Chất lượng ≥ 90% bản gốc**; 10% chỉ hi sinh ở phần tích hợp và không được kéo chất lượng xuống.
9. **Median không nới lòng đường.** Dải tổng rộng 1,2 m nằm trong hành lang đại lộ 21,2 m, dừng cách miệng giao lộ; AABB của nó phải được thêm vào `engine.citySolids`.
10. **Bus 06 giữ nguyên tuyến cố định.** 11 cạnh, hai trạm và luật của `BusRouteController` không đổi; chỉ nối đồ thị bằng tuyến đường Lý Thái Tổ đã kiểm tra, không cắt thẳng qua dãy nhà.

---

## 5. Kiểm chứng (chạy trước mỗi commit)

```bash
cd apps/game
npx tsc -b --noEmit
npx vitest run src/features/citymap src/features/testbus/openworld/world/signalPlacement.test.ts src/features/testbus/openworld/traffic
npx vite build
```

Probe toàn mạng mới nhất (không phải browser/GPU render benchmark): 24 tuyến / 174 cạnh thành phố có hướng / 48 nút qua đường / 192 zebra crosswalk / 19 nút có đèn / 29 nút không đèn; có 76 hướng tiếp cận đèn hợp lệ. Cả 176 cạnh gồm 174 cạnh phố và 2 connector Bus 06 tạo một thành phần liên thông; cạnh phố ngắn nhất 25,8 m. Mô phỏng budget thành phố sau warm-up: software 160 xe + 78 walkers + 18 người sinh hoạt = **2,65 ms/bước**; GPU 260 xe + 150 walkers + 36 người sinh hoạt = **4,82 ms/bước** (cap cứng 260). Đây là thời gian bước mô phỏng, không phải GPU render time. Test cũng xác nhận walker nằm trong walk-grid và ngoài vùng map dựng tay, vạch gắn graph/yield links, NPC được đăng ký/dọn trong cùng `TrafficManager`.

Giữ nguyên probe hình học: median 28 đoạn / 2.692,6 m; 0 AABB median chạm nhà sinh; ô tô cách
median ≥1,5 m, xe máy (đã trừ nửa bề rộng xe) ≥0,6 m. Đầu median tại cổ chai nối map thật lùi 18 m;
các đầu khác 8 m. Một traffic agent đã đi từ `LTT_S_SB` qua nhánh phố sinh rồi nhập `LTT_S_NB` trong
2.554 frame (42,57 s mô phỏng), không NaN/kẹt; **Bus 06 giữ circuit cố định**.

Xác nhận cập nhật 2026-11-28: `corepack pnpm -r typecheck` pass; full Vitest **298 file / 2.657 test pass** (có cảnh báo asset URL/canvas của jsdom; không làm test fail); `corepack pnpm -r build` và `git diff --check` pass. Sáu suite thành phố/placement gần nhất pass **47/47**. Các suite hình học bao gồm regression tòa nhà–asphalt, solid map dựng tay và footprint nhà khu phố gốc; các kết quả này là kiểm tra code, không thay cho visual check.

Đã đo trực tiếp seed mặc định `scammaze-saigon-2026` bằng `generateCity()` + `buildCityMesh()` trong một Vitest probe tạm, tự xoá ngay sau khi chạy — **không dùng `scripts/city-audit.ts`, không tạo audit artifact**. Geometry thực tế: 139 streets/139 road spans, 605 asphalt parts, 10.906 props (5.151 curb-owned); 1.467/1.467 xe máy được mesh render và 881/881 đèn có pole render. Regression trên cùng seed xác nhận không có scooter lệch yaw/chạm asphalt, đèn quay sai hướng/thiếu arm, nhà chồng mặt đường hay mẫu asphalt bị hở ngoài vùng map-owned.

Placement probe xác nhận shadow-proxy build thấy local origin `(0, 0, 0)`, local child vẫn ở gốc, nhưng `onWorldReady` nhận wrapper đã đặt tại `(123,5; -456,25)`; props/physics tiếp tục đổi về wrapper-local. Kiểm GLB xe thật: taxi Corolla, Savanna, Mula Van hiệu chỉnh −180°, bike rider gần 0°, khớp hướng tiến dự kiến; resident GLB tải/parse được, clip Walk retarget ra 53 tracks / 1.083 s trên ba rig Alan/Sofia/Linmei. HTTP probe preview 5174 trả 200 cho `/saigon?debug=1`, trang `SaigonEnginePage.tsx` và `street-props.optimized.glb`. Hình ảnh WebGL vẫn cần người dùng xác nhận trên preview (§6–7.1); không chạy Chromium screenshot trong sandbox.

Một điểm cần nhớ: **`citySolids.length` = nhà + median + cột đèn đường + cột đèn giao thông**;
`cityBuildingSolids` chỉ đếm riêng nhà. `citySolids` được quét tuyến tính trong collision pass, nên nếu
thêm collider số lượng lớn thì phải benchmark bước đi trong preview.

---

## 6. Chỗ chặn duy nhất: không nhìn được bằng mắt trong sandbox

Chromium headless + SwiftShader 3,9 GB RAM **crash GPU process** khi render engine (`Page crashed!`)
sau ~55 s — kể cả `/testbus` thuần, nên không phải lỗi phần cấy. Đã thử: 320×220, `city=0&veh=0`,
chụp `toDataURL` thay CDP screenshot, cờ phần mềm. Không cứu được; không lặp lại cách này.

**Sửa nhận định trước:** người dùng đã chỉ rõ screenshot có một toà nhà nằm lên lòng đường. Đó là lỗi
nhìn thấy được trong ảnh; nhận định trước rằng không có overlap/offset rõ là sai. Regression mới kiểm
nhà với asphalt và solid map dựng tay, cùng các footprint nhà khu phố gốc; tests pass nhưng không chứng
minh được viewport đã hết lỗi. Chưa có visual inspection mới sau các thay đổi này, vì vậy không gọi đây
là visual pass.

Dev server preview mới đang mở ở port 5175; trong preview panel, mở `/saigon?debug=1` để hiện
telemetry overlay (route, page module và GLB đều trả HTTP 200). Cần kiểm lại đúng khu vực/góc chụp nơi
nhà nằm lên đường, sau đó xem thêm biên map và median. Không chạy lại Chromium/SwiftShader screenshot
trong sandbox và không thêm pixel-ratio probe chỉ để vượt qua lỗi GPU.

Pose kiểm tra sẵn có (nhận `?t=x,z&ty=&yaw=&pitch=`):

- Nguyễn Trãi: `?t=-98,56&ty=0.05&yaw=0.9&pitch=0.02`
- Lý Thái Tổ nhìn về Bitexco: `?t=-6,-70&yaw=3.1416&pitch=0.02`
- Từ ban công phòng 6.07 nhìn ra thành phố: mặc định (spawn trong phòng)
- Trên cao: `?t=20,-120&ty=4&yaw=0&pitch=-0.42`

---

## 7. Còn lại

### 7.1 Kiểm bằng mắt trong preview thật — simulation benchmark đã pass
`SaigonEnginePage` gắn telemetry lên `window.__saigonEngine.getRenderStats()`:
- `calls`, `triangles`: renderer báo cho frame gần nhất;
- `frameMs` / `fps`: trung bình khoảng cách RAF của tối đa 30 frame nhìn thấy — **không phải GPU time**; tab nền bị loại, frame stall khi tab hiển thị được giữ lại;
- `sceneCallUpperBound`: ước lượng theo group của mesh/line/points/sprite trong scene, không thay cho frame GPU;
- `cityChunks`: tổng số batch `InstancedMesh` mà city layer đã chia theo không gian, không phải số draw call hiện thời.

Để kiểm tra mà không cần DevTools, mở `/saigon?debug=1`: panel nổi hiện draw calls/frame interval,
tam giác, ước lượng scene, batch thành phố / số cây sau LOD, tuyến/nút đèn/crosswalk, xe thành phố,
NPC/walker/tụ tập, median và cạnh nối. Chỉ coi là đạt khi
đã có frame và cả `calls < 260`, `frameMs < 33,3`; frame interval là chỉ báo nhịp khung, không phải
GPU profiling. `sceneCallUpperBound` cũng chỉ là ước lượng. API console vẫn có tại
`window.__saigonEngine.getRenderStats()`. Kiểm tra trực quan median / lối nối / đai chuyển tiếp trên
preview chạy ở trình duyệt người dùng. Không chạy lại Chromium/SwiftShader screenshot trong sandbox:
GPU đã crash cả với `/testbus` thuần.

### 7.2 Đọc ý nghĩa phạm vi Bus 06
Connector F mở đường đồ thị hai chiều ở đầu nam: từ `LTT_S_SB`, theo lòng Lý Thái Tổ, vào mạng
phố sinh rồi có đường quay về `LTT_S_NB`. Test đã chạy một traffic agent qua cả nhánh bằng
`SaigonTrafficManager.step()` (có tín hiệu, đặt trước lựa chọn rẽ để tất định). **Bus 06 vẫn không
đi vào nhánh này**: `BusCircuit`/`BusRouteController` giữ nguyên circuit 11 cạnh, hai trạm và luật.
Đó là chủ ý để không đổi tuyến cố định; chỉ đổi phạm vi nếu có quyết định mới từ người dùng.

---

## 8. Câu chốt để không lạc

Người chơi sống ở phòng 6.07, nhà trọ 59, hẻm 462/14 Lý Thái Tổ. Bước ra hẻm là Sài Gòn 2026 thật:
Đại lộ 3/2, Hải Triều, Đại lộ Đông, Bến Bình Thạnh, Landmark 81 — do map dựng tay; phần còn lại do
thành phố sinh, cùng khổ đường, cùng cao độ, cùng vật liệu, cùng luật giao thông. Mục tiêu là không để
hai thế giới chồng lên nhau; screenshot người dùng đã phát hiện ít nhất một trường hợp nhà nằm lên lòng
đường, nên chỉ đóng việc này sau regression geometry **và** visual check mới trên preview.
