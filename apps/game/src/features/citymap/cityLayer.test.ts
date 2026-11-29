import { describe, expect, it } from "vitest";
import { CITY_CHUNK_METERS, resolveCityChunkMeters, resolveCityTreeLod } from "./cityLayer";

describe("city mesh spatial chunk budget", () => {
  it("defaults to spatial 320 m cells and treats the old chunk=1 flag safely", () => {
    expect(CITY_CHUNK_METERS).toBe(320);
    expect(resolveCityChunkMeters()).toBe(320);
    expect(resolveCityChunkMeters(1)).toBe(320);
  });

  it("allows explicit larger/smaller cells and a no-chunk diagnostic mode", () => {
    expect(resolveCityChunkMeters(192)).toBe(192);
    expect(resolveCityChunkMeters(512)).toBe(512);
    expect(resolveCityChunkMeters(0)).toBe(0);
    expect(resolveCityChunkMeters(Number.NaN)).toBe(320);
  });

  it("keeps the Lý Thái Tổ broadleaf tree form on software renderers with cheaper density and shadows", () => {
    expect(resolveCityTreeLod(false)).toEqual({ stride: 1, leafCards: 20, castTrunkShadow: true });
    expect(resolveCityTreeLod(true)).toEqual({ stride: 2, leafCards: 12, castTrunkShadow: false });
  });
});
