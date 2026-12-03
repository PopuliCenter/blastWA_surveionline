import { describe, it, expect } from "vitest";
import { galatNama, susunStory } from "../src/lib/pemicuStory.js";
import { cocokkanPemicuSaluran } from "../src/lib/pemicu.js";

describe("susunStory", () => {
  it("menyusun kalimat dan label menurut tempat pasang dan nama", () => {
    expect(susunStory("wa", "  Budi   Santoso ")).toEqual({
      kata: "Ikut survei dari Story WA Budi Santoso",
      label: "Story WA Budi Santoso",
    });
    expect(susunStory("ig", "")).toEqual({ kata: "Ikut survei dari Story IG", label: "Story IG" });
  });
});

describe("galatNama", () => {
  it("menerima nama biasa dan nama kosong", () => {
    for (const n of ["", "  ", "Budi", "Tim Jawa Barat", "RT 05"]) expect(galatNama(n)).toBeNull();
  });
  it("menolak nama yang membuat pesannya tak dikenali", () => {
    expect(galatNama("Budi dari Tim Barat")).toMatch(/paling banyak 3 kata/);
    expect(galatNama("x".repeat(31))).toMatch(/30 huruf/);
    for (const n of ["Budi?", "Bu-di", "Budi 🙏", "a\nb!"]) expect(galatNama(n)).toMatch(/huruf, angka, dan spasi/);
  });
});

// Kalimat story di antara kata pemicu umum milik survei lain yang lebih lama.
describe("kalimat story mengenali pemasangnya", () => {
  const lama = { id: "lama", triggerKeywords: ["survei", "ikut survei"] };
  const story = {
    id: "story",
    triggerKeywords: [
      "survei",
      susunStory("wa", "").kata,
      ...["Budi", "Budi Santoso"].map((n) => susunStory("wa", n).kata),
    ],
  };
  const cocok = (teks: string) => {
    const c = cocokkanPemicuSaluran(teks, [lama, story], "whatsapp");
    return c && "kata" in c ? [c.survey.id, c.kata] : c;
  };
  it("pesan bawaan apa adanya", () => {
    for (const n of ["", "Budi", "Budi Santoso"]) {
      const { kata } = susunStory("wa", n);
      expect(cocok(kata)).toEqual(["story", kata]);
    }
  });
  it("pesan yang ditambahi atau diubah ejaan besarnya oleh responden", () => {
    const { kata } = susunStory("wa", "Budi Santoso");
    expect(cocok(`${kata.toLowerCase()} 🙏`)).toEqual(["story", kata]);
    expect(cocok(`Halo, ${kata}.`)).toEqual(["story", kata]);
    expect(cocok(`${susunStory("wa", "").kata} ya`)).toEqual(["story", susunStory("wa", "").kata]);
  });
});
