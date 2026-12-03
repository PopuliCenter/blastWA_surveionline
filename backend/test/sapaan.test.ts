import { describe, it, expect } from "vitest";
import { isiTemplatSapaan, kenaliSapaan, tanpaSalam, TEMPLAT_SAPAAN_BAWAAN } from "../src/lib/sapaan.js";
import { isSetuju } from "../src/lib/kosakata.js";
// @ts-expect-error modul JS frontend tanpa tipe
import { TEMPLAT_SAPAAN_BAWAAN as BAWAAN_LAYAR } from "../../src/pages/autoreply/templatSapaan.js";

const ISLAM = "Wa'alaikumsalam warahmatullahi wabarakatuh";

describe("kenaliSapaan — pesan yang hanya menyapa", () => {
  it.each([
    ["Assalamualaikum selamat siang", `${ISLAM}, selamat siang`],
    ["assalamu'alaikum wr. wb.", ISLAM],
    ["Assalamu’alaikum warahmatullahi wabarakatuh", ISLAM],
    ["Assalamualaikum warohmatullohi wabarokatuh", ISLAM],
    ["asalamualaikum kak", ISLAM],
    ["Assalamualikum", ISLAM],
    ["aslmkm", ISLAM],
    ["Assalammualaikum min", ISLAM],
    ["samlekum", ISLAM],
    ["ass wr wb", ISLAM],
    ["salam", "Wa'alaikumsalam"],
    ["Assalamu'alaikum wr. wb., selamat siang bapak ibu admin", `${ISLAM}, selamat siang`],
    ["Assalamu'alaikum warahmatullahi wabarakatuh, selamat pagi bapak dan ibu semua", `${ISLAM}, selamat pagi`],
    ["Assamualaikum", ISLAM],
    ["Assalamualaikun", ISLAM],
    ["As-salamu'alaikum", ISLAM],
    ["aslm wr wb", ISLAM],
    ["Assalamualaikum ww", ISLAM],
    ["Assalamu'alaikum wa rahmatullahi wa barakatuh", ISLAM],
    ["Assalamualaikum Assalamualaikum", ISLAM],
    ["السلام عليكم ورحمة الله وبركاته", ISLAM],
    ["السلام عليكم selamat pagi", `${ISLAM}, selamat pagi`],
    ["Good afternoon", "Selamat siang"],
    ["Assamlekum", ISLAM],
    ["assalamu aikum", ISLAM],
    ["selamat siang ya kak", "Selamat siang"],
    ["Halo kk", "Halo"],
    ["Selamat siang bpk/ibu", "Selamat siang"],
    ["Salam sejahtera bagi kita semua", "Salam sejahtera"],
    ["Om Swastiastu om", "Om swastiastu"],
    ["Salam sejahtera untuk kita semua", "Salam sejahtera"],
    ["Shalom, selamat pagi", "Shalom, selamat pagi"],
    ["Om Swastiastu", "Om swastiastu"],
    ["selamat pagi", "Selamat pagi"],
    ["Siang min", "Selamat siang"],
    ["sore kak 🙏", "Selamat sore"],
    ["slmt malam", "Selamat malam"],
    ["Halo", "Halo"],
    ["hallo", "Halo"],
    ["HELLOOO", "Halo"],
    ["haii kak", "Halo"],
    ["halo, selamat siang", "Halo, selamat siang"],
    ["halo apa kabar?", "Halo"],
    ["P", "Halo"],
    ["ping", "Halo"],
    ["permisi pak", "Halo"],
  ])("%s → %s", (teks, salam) => {
    expect(kenaliSapaan(teks)).toEqual({ salam, murni: true });
  });

  it.each([
    "",
    "👍",
    "halo kak, hadiahnya kapan?",
    "selamat ya",
    "selamat",
    "kak",
    "apa kabar hasil survei",
    "isi survei",
    "malam minggu",
    "ya",
    "terima kasih",
    "salam buat pak Prabowo",
    "as roma",
    "asam",
    "alamat",
    "islam",
    "malaikat",
    "aslinya",
    "asal mana kak",
    "salam mukim",
    "kuliah di semarang",
    "halo halo halo halo halo halo halo halo halo",
  ])("bukan sapaan saja: %s", (teks) => {
    expect(kenaliSapaan(teks)?.murni ?? false).toBe(false);
  });

  it("salam Islam di awal pesan berisi lain: salamnya dikenali, pesannya bukan sapaan saja", () => {
    expect(kenaliSapaan("Assalamualaikum, saya mau isi survei")).toEqual({ salam: ISLAM, murni: false });
    expect(kenaliSapaan("saya mau tanya, assalamualaikum")).toBeNull();
    expect(kenaliSapaan("halo saya mau isi survei")).toBeNull();
  });

  it("kosakata tambahan dari operator", () => {
    expect(kenaliSapaan("Tabik pun kak")).toBeNull();
    expect(kenaliSapaan("Tabik pun kak", ["tabik pun"])).toEqual({ salam: "Halo", murni: true });
    expect(kenaliSapaan("tabik pun, kapan hasilnya", ["tabik pun"])).toBeNull();
    expect(kenaliSapaan("halo", ["", "  "])).toEqual({ salam: "Halo", murni: true });
  });
});

describe("tanpaSalam", () => {
  it("menyisakan isi di luar salam; null bila tidak ada salamnya", () => {
    expect(tanpaSalam("Ya, selamat siang")).toBe("ya");
    expect(tanpaSalam("Assalamualaikum wr wb, saya mau ikut")).toBe("saya mau ikut");
    expect(tanpaSalam("selamat siang ya kak")).toBe("kak");
    expect(tanpaSalam("Halo, ya")).toBe("ya");
    expect(tanpaSalam("saya mau ikut")).toBeNull();
    expect(tanpaSalam("pagi kak, mau isi surveinya")).toBe("kak mau isi surveinya");
  });
  it.each(["Siap kak, malam saya isi", "malam aja ya kak", "Saya bisa malam", "boleh sore", "ya malam saya isi"])(
    "penundaan bukan persetujuan: %s",
    (t) => expect(isSetuju(t) || isSetuju(tanpaSalam(t) ?? "")).toBe(false),
  );
  it.each([
    "Salam kenal ya kak",
    "permisi ya kak",
    "Salam sehat ya pak",
    "Selamat pagi bu ya",
    "Selamat siang",
    "Halo",
  ])("salam berpartikel 'ya' bukan persetujuan: %s", (t) => expect(isSetuju(tanpaSalam(t) ?? "")).toBe(false));
  it.each(["Ya, selamat siang", "Siang, ya", "Halo, ya", "Selamat pagi bu, ya", "selamat siang mau kak"])(
    "persetujuan bersama salam: %s",
    (t) => expect(isSetuju(tanpaSalam(t) ?? "")).toBe(true),
  );
});

describe("isiTemplatSapaan", () => {
  it("teks bawaan di halaman Auto Reply sama dengan yang dikirim backend", () => {
    expect(BAWAAN_LAYAR).toEqual(TEMPLAT_SAPAAN_BAWAAN);
  });

  it("kosong → bawaan; khusus → dipakai utuh dengan isiannya", () => {
    expect(isiTemplatSapaan("adaSurvei", "", { salam: "Halo", judul: "Survei *A*", kata: "survey" })).toContain(
      "*Survei A*. Balas *YA* atau *survey*",
    );
    expect(
      isiTemplatSapaan("adaSurvei", "{salam}! {kata_pemicu} {judul} {lain}", {
        salam: "Halo",
        judul: "$& B",
        kata: "x",
      }),
    ).toBe("Halo! x $& B {lain}");
  });
});
