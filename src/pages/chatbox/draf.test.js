import { describe, it, expect, beforeEach } from "vitest";
import { bacaDraf, kosongkanDraf, tulisDraf } from "./draf";

describe("draf chat", () => {
  beforeEach(kosongkanDraf);

  it("tersimpan per percakapan dan per jenis", () => {
    tulisDraf("pesan", "a", "untuk A");
    tulisDraf("catatan", "a", "catatan A");
    expect(bacaDraf("pesan", "a")).toBe("untuk A");
    expect(bacaDraf("catatan", "a")).toBe("catatan A");
    expect(bacaDraf("pesan", "b")).toBe("");
  });

  it("hilang saat dikosongkan", () => {
    tulisDraf("pesan", "a", "x");
    tulisDraf("pesan", "a", "");
    expect(bacaDraf("pesan", "a")).toBe("");
    tulisDraf("pesan", "b", "y");
    kosongkanDraf();
    expect(bacaDraf("pesan", "b")).toBe("");
  });
});
