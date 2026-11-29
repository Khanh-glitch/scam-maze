import { useEffect, useRef, useState } from "react";
import { generateCity } from "./cityGen";
import { addCityLayer, resolveCityChunkMeters } from "./cityLayer";
import { addCityCrosswalkVisuals, extendTrafficGraph, spawnCityVehicles } from "./cityTraffic";
import { addCityPedestrianPopulation, type CityPedestrianPopulation } from "./cityPedestrians";
import type * as THREE from "three";
import { OpenWorldEngine } from "../testbus/openworld/world/OpenWorldEngine";
import { loadStreetFurniture } from "../khupho/world/streetFurniture";
import { buildCoreWorld } from "./coreWorld";
import { coreWorldBuildingFootprints } from "./coreWorldFootprints";
import { createCoreWorldAttachment, type CoreWorldAttachment } from "./coreWorldAttachment";
import { buildIntersectionSignals } from "../testbus/openworld/world/signalBuilder";
import { CURB_HEIGHT } from "../testbus/openworld/simulation/boarding";

/** Counts one draw per geometry group as a conservative, pre-render scene estimate. */
function estimateSceneDrawCalls(scene: OpenWorldEngine["scene"]): number {
  let calls = 0;
  scene.traverseVisible((object) => {
    const drawable = object as unknown as {
      isMesh?: boolean;
      isLine?: boolean;
      isPoints?: boolean;
      isSprite?: boolean;
      visible?: boolean;
      geometry?: { groups?: Array<{ materialIndex: number }> };
      material?: unknown | unknown[];
    };
    if (
      !(drawable.isMesh || drawable.isLine || drawable.isPoints || drawable.isSprite) ||
      drawable.visible === false
    ) return;
    const groups = drawable.geometry?.groups ?? [];
    const materials = drawable.material;
    if (Array.isArray(materials) && groups.length) {
      calls += groups.filter((group) => Boolean(materials[group.materialIndex])).length;
    } else {
      calls += Math.max(1, groups.length);
    }
  });
  return calls;
}

type RenderStats = { calls: number; triangles: number; sceneCallUpperBound: number; frameMs: number; fps: number };
type SaigonDiagnostics = Partial<{
  trees: number;
  cityChunks: number;
  corridors: number;
  signalizedIntersections: number;
  cityMedianSegments: number;
  cityMedianLengthM: number;
  cityRoadEdges: number;
  bus06ConnectorEdges: number;
  cityCrosswalks: number;
  cityPedestrians: number;
  cityVehicles: number;
  cityWalkers: number;
  cityGathering: number;
}> & { getRenderStats?: () => RenderStats };
type PreviewDebugStats = RenderStats & {
  trees: number;
  cityChunks: number;
  corridors: number;
  signalizedIntersections: number;
  cityMedianSegments: number;
  cityMedianLengthM: number;
  cityRoadEdges: number;
  bus06ConnectorEdges: number;
  cityCrosswalks: number;
  cityPedestrians: number;
  cityVehicles: number;
  cityWalkers: number;
  cityGathering: number;
};

/**
 * `/saigon` — SÀI GÒN 2026, chạy trên **chính runtime của map chuẩn**.
 *
 * Đây không phải một engine thứ hai "làm cho giống" `/testbus`: trang này dựng đúng
 * `OpenWorldEngine` mà `/testbus` đang chạy — cùng renderer, cùng `AtmosphereSystem` (PMREM ba chế
 * độ ngày/hoàng hôn/đêm, sương, mưa, sấm), cùng ánh sáng, cùng bộ giao thông `SaigonTrafficManager`
 * (đèn QCVN 41:2024, ACC/IDM+, sublane, va chạm OBB, người qua đường, còi), cùng nhà trọ 59 với
 * phòng 6.07, cùng bến xe buýt 06, cùng NPC và âm thanh.
 *
 * Thành phố thủ tục (`cityGen` + `cityMesh` + mặt đường/mặt đứng thật) được **cấy** vào scene đó
 * bằng `addCityLayer` — cùng một hàm `/saigon` bản cũ dùng, nên hình học thành phố không thể lệch
 * giữa hai nơi. Nó chỉ thêm hình, không thay đèn, không thay trời, không thay vật liệu của engine.
 *
 * Người chơi bắt đầu trong phòng 6.07 như thường lệ và bước ra là đứng giữa thành phố.
 */
export function SaigonEnginePage({ onBackToMenu }: { onBackToMenu?: () => void }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState("Đang dựng Sài Gòn…");
  const [error, setError] = useState<string | null>(null);
  const [debugPanelEnabled, setDebugPanelEnabled] = useState(false);
  const [debugStats, setDebugStats] = useState<PreviewDebugStats | null>(null);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let engine: OpenWorldEngine | null = null;
    let coreAttachment: CoreWorldAttachment | null = null;
    let cityPopulation: CityPedestrianPopulation | null = null;
    let cityCrosswalks: THREE.Group | null = null;
    let frameId = 0;
    let diagnosticsTimer: number | null = null;
    let measuredFrameMs = 0;
    const frameIntervals: number[] = [];
    let cancelled = false;
    const qs = new URLSearchParams(window.location.search);
    const debugEnabled = qs.get("debug") === "1";
    setDebugPanelEnabled(debugEnabled);

    void (async () => {
      try {
        // Đồ vỉa hè thật phải có **trước** khi dựng: `choLon.ts` chọn prop lúc construct.
        await loadStreetFurniture().catch((err) => console.error("[saigon] đồ vỉa hè lỗi", err));
        if (cancelled) return;

        setStatus("Đang dựng phố Lý Thái Tổ và nhà trọ 59…");
        engine = new OpenWorldEngine(el, undefined);
        coreAttachment = createCoreWorldAttachment(engine.outdoorRoot);
        if (cancelled) {
          engine.dispose();
          return;
        }

        // Một khung hình trước khi dựng thành phố, để khung nhìn đầu tiên có ngay map chuẩn.
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        if (cancelled) return;
        setStatus("Đang cấy thành phố vào runtime…");

        // Cùng cách map chuẩn tự hạ chi tiết trên renderer phần mềm; `?hq=1` ép bản đầy đủ.
        let software = false;
        try {
          const gl = engine.renderer.getContext();
          const ext = gl.getExtension("WEBGL_debug_renderer_info");
          const info = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
          software = qs.get("hq") !== "1" && /swiftshader|llvmpipe|software|mesa offscreen/i.test(info);
        } catch {
          software = false;
        }

        const t0 = performance.now();
        // The nine walkable bounds do not include every hand-built solid. Feed actual engine
        // colliders into generation as well as road rendering so no procedural building is placed
        // over an existing district façade, street solid, or the boarding house.
        const mapSolidRects = [
          ...engine.boardingHouse.solidsGround,
          ...engine.boardingHouse.solidsUpper,
          ...engine.street.solids,
          ...engine.districts.solids,
        ]
          .filter((solid) => solid.x1 - solid.x0 >= 3.5 && solid.z1 - solid.z0 >= 3.5)
          .map(({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 }));
        const city = generateCity(undefined, { realWorld: true, protectedSolidRects: mapSolidRects });
        const coreEnabled = Boolean(city.core.streetId && qs.get("core") !== "0");
        // Share map colliders with road rendering too, plus the attached core houses from their
        // canonical lot plan. CityGen separately reserves the full core footprint for its anchor pass.
        const protectedSolidRects = [
          ...mapSolidRects,
          ...(coreEnabled ? coreWorldBuildingFootprints(city.core.x, city.core.z) : []),
        ];
        const cityEnabled = qs.get("city") !== "0";
        const layer = cityEnabled
          ? addCityLayer(engine.scene, city, {
              software,
              chunkMeters: resolveCityChunkMeters(qs.has("chunk") ? Number(qs.get("chunk")) : undefined),
              parent: engine.outdoorRoot,
              protectedSolidRects,
            })
          : {
              medianSolids: [],
              poleSolids: [],
              medianSegments: 0,
              medianLengthM: 0,
              chunks: 0,
              trees: 0,
              wind: null,
              update() {},
            };
        layer.update(engine.camera.position.x, engine.camera.position.z);
        // Vòng chân trời giả của map chuẩn (11 cụm tháp tối + tấm nền 880 m) thay cho thành phố ở
        // phía xa khi map đứng một mình ở `/testbus`. Ở đây thành phố thật đã có, để nguyên thì mười
        // một khối đen mọc giữa phố (đúng lỗi đã thấy trong ảnh kiểm tra của `/saigon` bản cũ).
        if (cityEnabled) {
          engine.scene.getObjectByName("hcmc-skyline-horizon")?.removeFromParent();
          // MỞ KHOÁ BIÊN GIỚI: map chuẩn chỉ cho đi trong 9 vùng dựng tay, bước ra là bị đẩy lại.
          // Nhà và dải phân cách cao đều thành vật cản trong cùng collision pass của engine.
          engine.cityBounds = { x0: city.frame.x0, x1: city.frame.x1, z0: city.frame.z0, z1: city.frame.z1 };
          const buildingSolids = city.buildings
            .filter((b) => !b.walkable)
            .map((b) => ({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 }));
          engine.citySolids = [
            ...buildingSolids,
            ...mapSolidRects,
            ...(coreEnabled ? protectedSolidRects.slice(mapSolidRects.length) : []),
            ...layer.medianSolids,
            ...layer.poleSolids,
          ];
        }
        const cityBuildingSolidCount = cityEnabled ? city.buildings.filter((b) => !b.walkable).length : 0;
        engine.renderer.shadowMap.needsUpdate = true;
        const buildMs = Math.round(performance.now() - t0);

        // Cắm lại khu phố đang chơi được của game vào đúng khoảng đất `city.core` đã chừa sẵn.
        // `onWorldReady` cho phần nhà/đường hiện ra sớm; người, xe và props hoàn thiện sau đó.
        if (coreEnabled) {
          const coreBuildStarted = performance.now();
          const attachment = coreAttachment;
          void buildCoreWorld(city.core.x, city.core.z, {
            onWorldReady: (root) => {
              attachment?.attachRoot(root);
              if (!cancelled && engine) engine.renderer.shadowMap.needsUpdate = true;
            },
            humans: qs.get("humans") === "1",
            baothu: qs.get("baothu") === "1",
            nolife: qs.get("nolife") === "1",
          })
            .then((world) => {
              if (cancelled || !attachment) {
                world.dispose();
                return;
              }
              attachment.attachWorld(world);
              if (engine) engine.renderer.shadowMap.needsUpdate = true;
              console.info(
                "[saigon] khu phố gốc dựng trong",
                Math.round(performance.now() - coreBuildStarted),
                "ms ·",
                world.houses.length,
                "nhà ·",
                world.loaded.props,
                "props",
              );
            })
            .catch((err) => {
              if (cancelled) return;
              console.error("[saigon] khu phố gốc không dựng được", err);
              setError(err instanceof Error ? err.message : String(err));
            });
        }

        // Giao thông thành phố đi vào **cùng** bộ mô phỏng của engine: cùng đèn, cùng luật, cùng
        // hàng đợi ACC/IDM+ — không phải một vòng lặp xe thứ hai.
        const extension = cityEnabled
          ? extendTrafficGraph(engine.traffic.graph, city, { near: { x: 0, z: -60 } })
          : {
              corridors: 0,
              corridorStreetIds: [],
              edgeIds: [],
              intersectionIds: [],
              signalizedIntersectionIds: [],
              crosswalkIds: [],
              bus06Connector: null,
            };
        const registeredCitySignals = engine.traffic.registerCityIntersections(extension.intersectionIds);
        if (registeredCitySignals !== extension.signalizedIntersectionIds.length) {
          console.warn("[saigon] một số nút đèn thành phố không đăng ký được", registeredCitySignals, extension.signalizedIntersectionIds.length);
        }
        const citySignalSolids: Array<{ x0: number; x1: number; z0: number; z1: number }> = [];
        const citySignals = extension.signalizedIntersectionIds.length
          ? buildIntersectionSignals({
              graph: engine.traffic.graph,
              trafficMgr: engine.traffic,
              intersectionIds: extension.signalizedIntersectionIds,
              streamer: engine.streamer,
              solids: citySignalSolids,
              curbHeight: CURB_HEIGHT,
              parent: engine.outdoorRoot,
            })
          : null;
        engine.citySolids.push(...citySignalSolids);
        engine.traffic.setStaticObstacles(engine.citySolids.map((solid, index) => ({
          id: `saigon-city-solid:${index}`,
          x0: solid.x0,
          x1: solid.x1,
          z0: solid.z0,
          z1: solid.z1,
        })));
        if (extension.crosswalkIds.length) {
          cityCrosswalks = addCityCrosswalkVisuals(engine.outdoorRoot, engine.traffic.graph, extension.crosswalkIds);
        }
        if (cityEnabled) {
          cityPopulation = addCityPedestrianPopulation(engine.traffic, city, extension, engine.outdoorRoot, {
            software,
            humanPresence: engine.humanPresence,
          });
        }
        if (citySignals || cityCrosswalks) engine.renderer.shadowMap.needsUpdate = true;
        if (qs.get("veh") !== "0") {
          void spawnCityVehicles(engine.traffic, extension, engine.outdoorRoot, {
            perEdge: 2,
            maxVehicles: software ? 160 : 260,
            isCancelled: () => cancelled,
          }).catch((err) => console.error("[saigon] xe thành phố lỗi", err));
        }

        (window as unknown as { __saigonEngine?: unknown }).__saigonEngine = {
          buildMs,
          software,
          trees: layer.trees,
          cityChunks: layer.chunks ?? 0,
          corridors: extension.corridors,
          signalizedIntersections: citySignals?.groups.size ?? 0,
          citySolids: engine.citySolids.length,
          cityBuildingSolids: cityBuildingSolidCount,
          cityMedianSegments: layer.medianSegments,
          cityMedianLengthM: layer.medianLengthM,
          citySignalPoles: citySignalSolids.length,
          cityRoadEdges: extension.edgeIds.length,
          cityCrosswalks: extension.crosswalkIds.length,
          cityPedestrians: cityPopulation?.count ?? 0,
          get cityVehicles() {
            return engine?.traffic.vehicles.filter((vehicle) => vehicle.id.startsWith("CITY_VEH_")).length ?? 0;
          },
          cityWalkers: cityPopulation?.walkingCount ?? 0,
          cityGathering: cityPopulation?.gatheringCount ?? 0,
          bus06ConnectorEdges: extension.bus06Connector?.edgeIds.length ?? 0,
          bus06ConnectorStreet: extension.bus06Connector?.streetId ?? null,
          getRenderStats: () => ({
            calls: engine?.renderer.info.render.calls ?? 0,
            triangles: engine?.renderer.info.render.triangles ?? 0,
            sceneCallUpperBound: engine ? estimateSceneDrawCalls(engine.scene) : 0,
            frameMs: measuredFrameMs,
            fps: measuredFrameMs > 0 ? 1000 / measuredFrameMs : 0,
          }),
          scene: engine.scene,
          engine,
        };
        if (debugEnabled) {
          const captureStats = () => {
            const diagnostics = (window as unknown as { __saigonEngine?: SaigonDiagnostics }).__saigonEngine;
            const renderStats = diagnostics?.getRenderStats?.();
            if (!diagnostics || !renderStats) return;
            setDebugStats({
              ...renderStats,
              trees: diagnostics.trees ?? 0,
              cityChunks: diagnostics.cityChunks ?? 0,
              corridors: diagnostics.corridors ?? 0,
              signalizedIntersections: diagnostics.signalizedIntersections ?? 0,
              cityMedianSegments: diagnostics.cityMedianSegments ?? 0,
              cityMedianLengthM: diagnostics.cityMedianLengthM ?? 0,
              cityRoadEdges: diagnostics.cityRoadEdges ?? 0,
              cityCrosswalks: diagnostics.cityCrosswalks ?? 0,
              cityPedestrians: diagnostics.cityPedestrians ?? 0,
              cityVehicles: diagnostics.cityVehicles ?? 0,
              cityWalkers: diagnostics.cityWalkers ?? 0,
              cityGathering: diagnostics.cityGathering ?? 0,
              bus06ConnectorEdges: diagnostics.bus06ConnectorEdges ?? 0,
            });
          };
          captureStats();
          diagnosticsTimer = window.setInterval(captureStats, 1_000);
        }
        setStatus("");
        console.info(
          "[saigon] thành phố cấy vào engine trong",
          buildMs,
          "ms ·",
          extension.corridors,
          "tuyến ·",
          cityBuildingSolidCount,
          "nhà có collider ·",
          layer.medianSegments,
          "đoạn median ·",
          citySignals?.groups.size ?? 0,
          "ngã tư có đèn ·",
          extension.edgeIds.length,
          "cạnh đường · kết nối Bus 06",
          extension.bus06Connector?.edgeIds.join(",") ?? "không có",
          "· biên",
          JSON.stringify(engine.cityBounds),
          "· cờ phần mềm",
          software,
        );
        // Không tạo vòng render thứ hai: OpenWorldEngine tiếp tục vẽ scene; vòng nhẹ này chỉ cập
        // nhật đời sống của khu phố gốc và uniform gió của cây trong chính scene ấy.
        const wind = layer.wind;
        if (wind || coreEnabled || cityEnabled || debugEnabled) {
          let previousTime = performance.now();
          let elapsedSeconds = 0;
          const tick = (now: number) => {
            if (cancelled) return;
            const frameDelta = Math.max(0, now - previousTime);
            // Ignore suspended background tabs, but retain long visible stalls so the budget can fail honestly.
            if (frameDelta > 0 && !document.hidden) {
              frameIntervals.push(frameDelta);
              if (frameIntervals.length > 30) frameIntervals.shift();
              measuredFrameMs = frameIntervals.reduce((sum, value) => sum + value, 0) / frameIntervals.length;
            }
            const dt = Math.min(0.05, frameDelta / 1000);
            previousTime = now;
            elapsedSeconds += dt;
            coreAttachment?.update(dt, elapsedSeconds);
            if (engine) {
              layer.update(engine.camera.position.x, engine.camera.position.z);
              cityPopulation?.update(dt, engine.camera.position.x, engine.camera.position.z);
            }
            if (wind?.uTime) wind.uTime.value = now / 1000;
            frameId = requestAnimationFrame(tick);
          };
          frameId = requestAnimationFrame(tick);
        }
        if (qs.get("t")) {
          const [x, z] = qs.get("t")!.split(",").map(Number);
          if (Number.isFinite(x) && Number.isFinite(z)) engine.feet.set(x, Number(qs.get("ty") ?? 0) || 0, z);
          if (qs.has("yaw")) engine.yaw = Number(qs.get("yaw")) || 0;
          if (qs.has("pitch")) engine.pitch = Number(qs.get("pitch")) || 0;
        }
      } catch (err) {
        console.error("[saigon] engine không dựng được", err);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      if (frameId) cancelAnimationFrame(frameId);
      if (diagnosticsTimer !== null) window.clearInterval(diagnosticsTimer);
      cityPopulation?.dispose();
      cityCrosswalks?.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material) => material.dispose());
      });
      cityCrosswalks?.removeFromParent();
      coreAttachment?.dispose();
      const debugWindow = window as unknown as { __saigonEngine?: { engine?: OpenWorldEngine } };
      if (debugWindow.__saigonEngine?.engine === engine) delete debugWindow.__saigonEngine;
      engine?.dispose();
    };
  }, []);

  return (
    <div className="fixed inset-0 bg-black">
      <div ref={mountRef} className="absolute inset-0" />
      {status && (
        <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
          <div className="rounded-full bg-black/70 px-4 py-2 text-sm text-white/90">{status}</div>
        </div>
      )}
      {debugPanelEnabled && (
        <aside
          aria-live="polite"
          aria-label="Chỉ số kiểm tra thành phố"
          className="pointer-events-none absolute bottom-4 left-4 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-white/15 bg-slate-950/90 p-4 font-mono text-xs text-white shadow-2xl backdrop-blur"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="font-semibold tracking-wide text-white/90">KIỂM TRA RENDER</span>
            <span
              className={`rounded px-2 py-1 font-bold ${
                debugStats && debugStats.calls > 0 && debugStats.calls < 260 && debugStats.frameMs > 0 && debugStats.frameMs < 33.3
                  ? "bg-emerald-400/15 text-emerald-300"
                  : debugStats && (debugStats.calls >= 260 || debugStats.frameMs >= 33.3)
                    ? "bg-red-400/15 text-red-300"
                    : "bg-amber-400/15 text-amber-200"
              }`}
            >
              {!debugStats || debugStats.calls === 0 || debugStats.frameMs === 0
                ? "ĐANG CHỜ FRAME"
                : debugStats.calls < 260 && debugStats.frameMs < 33.3
                  ? "ĐẠT"
                  : "VƯỢT NGÂN SÁCH"}
            </span>
          </div>
          {debugStats ? (
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
              <dt className="text-white/60">Draw calls / 260</dt>
              <dd className="text-right font-semibold">{debugStats.calls}</dd>
              <dt className="text-white/60">Nhịp khung / 33,3 ms</dt>
              <dd className="text-right">{debugStats.frameMs.toFixed(1)} ms · {debugStats.fps.toFixed(0)} FPS</dd>
              <dt className="text-white/60">Tam giác</dt>
              <dd className="text-right">{debugStats.triangles.toLocaleString("vi-VN")}</dd>
              <dt className="text-white/60">Ước lượng scene</dt>
              <dd className="text-right">{debugStats.sceneCallUpperBound.toLocaleString("vi-VN")}</dd>
              <dt className="text-white/60">Batch city mesh / cây LOD</dt>
              <dd className="text-right">{debugStats.cityChunks} / {debugStats.trees}</dd>
              <dt className="text-white/60">Tuyến / nút đèn</dt>
              <dd className="text-right">{debugStats.corridors} / {debugStats.signalizedIntersections}</dd>
              <dt className="text-white/60">Cạnh đường / vạch</dt>
              <dd className="text-right">{debugStats.cityRoadEdges} / {debugStats.cityCrosswalks}</dd>
              <dt className="text-white/60">Xe thành phố</dt>
              <dd className="text-right">{debugStats.cityVehicles}</dd>
              <dt className="text-white/60">NPC phố / đi bộ / tụ tập</dt>
              <dd className="text-right">{debugStats.cityPedestrians} / {debugStats.cityWalkers} / {debugStats.cityGathering}</dd>
              <dt className="text-white/60">Median</dt>
              <dd className="text-right">{debugStats.cityMedianSegments} · {debugStats.cityMedianLengthM.toFixed(1)} m</dd>
              <dt className="text-white/60">Cạnh nối Bus 06</dt>
              <dd className="text-right">{debugStats.bus06ConnectorEdges}</dd>
            </dl>
          ) : (
            <p className="text-white/70">Đang chờ engine khởi tạo…</p>
          )}
          <p className="mt-3 border-t border-white/10 pt-2 text-[10px] leading-relaxed text-white/45">
            Nhịp khung là khoảng RAF gần nhất (không phải thời gian GPU); ước lượng scene không thay số đo GPU.
          </p>
        </aside>
      )}
      {error && (
        <div className="absolute inset-x-0 bottom-6 flex justify-center">
          <div className="max-w-xl rounded-lg bg-red-950/80 px-4 py-3 text-sm text-red-100">
            Runtime không dựng được: {error}
          </div>
        </div>
      )}
      {onBackToMenu && (
        <button
          type="button"
          onClick={onBackToMenu}
          className="absolute right-4 top-4 rounded bg-black/60 px-3 py-1.5 text-xs text-white/80 hover:bg-black/80"
        >
          Menu
        </button>
      )}
    </div>
  );
}
