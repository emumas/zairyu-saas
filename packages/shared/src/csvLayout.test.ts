import { describe, expect, it } from "vitest";
import { csvLayoutInput, csvTable, defaultCsvColumns, effectiveCsvColumns } from "./csvLayout.js";
import { splitPrefecture } from "./postal.js";

describe("CSV の項目の並び", () => {
  it("標準の並びは追加用の項目を含まない", () => {
    expect(defaultCsvColumns("declaration_basics").map((c) => c.key)).toEqual(["employeeCode", "name", "nameKana", "birthDate", "postalCode", "address", "siteName"]);
  });
  it("保存した並びの、今は無い項目と重複を除く。空なら標準", () => {
    expect(effectiveCsvColumns("declaration_basics", [{ key: "name", label: "従業員名" }, { key: "gone", label: "x" }, { key: "name", label: "y" }, { key: "employeeCode", label: "社員番号" }])).toEqual([
      { key: "name", label: "従業員名" },
      { key: "employeeCode", label: "社員番号" },
    ]);
    expect(effectiveCsvColumns("audit_logs", [{ key: "gone", label: "x" }])).toEqual(defaultCsvColumns("audit_logs"));
  });
  it("並びに合わせて表にする(無い値は空)", () => {
    expect(csvTable([{ key: "b", label: "B" }, { key: "a", label: "A" }], [{ a: "1", b: "2" }, { a: "3" }])).toEqual([["B", "A"], ["2", "1"], ["", "3"]]);
  });
  it("入力の検証: この出力に無い項目・重複・空は不可", () => {
    expect(csvLayoutInput.safeParse({ exportKey: "notices", name: "給与ソフト用", columns: [{ key: "dueDate", label: "期限" }] }).success).toBe(true);
    expect(csvLayoutInput.safeParse({ exportKey: "notices", name: "x", columns: [{ key: "address", label: "住所" }] }).success).toBe(false);
    expect(csvLayoutInput.safeParse({ exportKey: "notices", name: "x", columns: [{ key: "dueDate", label: "a" }, { key: "dueDate", label: "b" }] }).success).toBe(false);
    expect(csvLayoutInput.safeParse({ exportKey: "notices", name: "x", columns: [] }).success).toBe(false);
  });
  it("住所を都道府県で分ける", () => {
    expect(splitPrefecture("愛知県名古屋市中区新栄1-1")).toMatchObject({ pref: "愛知県", rest: "名古屋市中区新栄1-1" });
    expect(splitPrefecture("名古屋市中区").pref).toBeNull();
  });
});
