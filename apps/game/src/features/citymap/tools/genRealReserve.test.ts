/**
 * SINH BẢNG CHỪA ĐẤT TỪ HÌNH HỌC MAP THẬT.
 *
 * Chạy: `npx vitest run src/features/citymap/tools/genRealReserve.test.ts`
 * Rồi chép khối `RESERVE_*` trong `/tmp/realReserve.json` vào `realWorldFootprint.ts`.
 *
 * Chỉ chạy lại khi **hình học dựng tay đổi** — thêm nhà, sửa phố, đổi map. `realClearance.test.ts`
 * là cửa canh: nếu ai sửa hình học mà quên sinh lại, cửa canh đỏ.
 */
import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { installCanvasShim } from "./canvasShim";
import { buildRealWorldForAudit } from "./realTopView";
import { extractRealFootprints, encodeReserveRuns } from "../realOverlap";

installCanvasShim();

it("sinh lưới chừa đất từ hình học map thật", () => {
  const footprints = extractRealFootprints(buildRealWorldForAudit().scene, { cellM: 2 });
  const enc = encodeReserveRuns(footprints, 2);
  writeFileSync("/tmp/realReserve.json", JSON.stringify(enc, null, 2));
  console.log(
    "RESERVE",
    JSON.stringify({ footprints: footprints.length, cells: enc.cells, runs: enc.runs.split(" ").length, grid: `${enc.w}×${enc.h}`, origin: [enc.x0, enc.z0] }),
  );
}, 180_000);
