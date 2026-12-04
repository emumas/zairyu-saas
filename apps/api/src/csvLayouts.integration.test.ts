/** CSV 出力の項目の並び(会社ごとに保存)の結合テスト。TEST_DATABASE_URL が無ければスキップ */
import { TRPCError } from "@trpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type AppCaller, type Harness } from "./testHarness.js";

const url = process.env.TEST_DATABASE_URL;
const codeOf = async (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e instanceof TRPCError ? e.code : String(e)));

describe.skipIf(!url)("CSV の項目の並び", () => {
  let h: Harness;
  let admin: AppCaller;
  let siteAdmin: AppCaller;
  let otherAdmin: AppCaller;
  beforeAll(async () => {
    h = await createHarness("api_csv_layouts");
    const tenant = await h.createTenant("A社");
    const site = await h.createSite(tenant, "東京");
    admin = await h.callerAs(tenant, await h.createUser(tenant, "admin@example.com", "tenant_admin"));
    siteAdmin = await h.callerAs(tenant, await h.createUser(tenant, "site@example.com", "site_admin", [site]));
    const other = await h.createTenant("B社");
    otherAdmin = await h.callerAs(other, await h.createUser(other, "b@example.com", "tenant_admin"));
  });
  afterAll(async () => h?.end());

  it("名前を付けて保存・上書き・削除。同じ名前は不可。ほかの会社からは見えない", async () => {
    const cols = [
      { key: "name", label: "従業員名" },
      { key: "employeeCode", label: "社員番号" },
      { key: "prefecture", label: "都道府県" },
    ];
    const { id } = await admin.csvLayouts.save({ exportKey: "declaration_basics", name: "給与ソフト用", columns: cols });
    expect(await siteAdmin.csvLayouts.list({ exportKey: "declaration_basics" })).toEqual([expect.objectContaining({ id, name: "給与ソフト用", columns: cols })]);
    expect(await admin.csvLayouts.list({ exportKey: "notices" })).toEqual([]);
    expect(await otherAdmin.csvLayouts.list({ exportKey: "declaration_basics" })).toEqual([]);

    // 拠点管理者は保存できない。ほかの出力の項目・同じ名前は不可
    expect(await codeOf(siteAdmin.csvLayouts.save({ exportKey: "declaration_basics", name: "x", columns: cols }))).toBe("FORBIDDEN");
    expect(await codeOf(admin.csvLayouts.save({ exportKey: "notices", name: "x", columns: cols }))).toBe("BAD_REQUEST");
    expect(await codeOf(admin.csvLayouts.save({ exportKey: "declaration_basics", name: "給与ソフト用", columns: cols }))).toBe("CONFLICT");

    await admin.csvLayouts.save({ id, exportKey: "declaration_basics", name: "給与ソフト用(新)", columns: cols.slice(0, 2) });
    expect((await admin.csvLayouts.list({ exportKey: "declaration_basics" }))[0]).toMatchObject({ name: "給与ソフト用(新)", columns: cols.slice(0, 2) });
    expect(await codeOf(otherAdmin.csvLayouts.remove({ id }))).toBe("NOT_FOUND");
    await admin.csvLayouts.remove({ id });
    expect(await admin.csvLayouts.list({ exportKey: "declaration_basics" })).toEqual([]);
  });
});
