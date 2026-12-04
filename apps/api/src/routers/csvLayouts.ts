/**
 * CSV 出力の項目の並び(会社ごとに名前を付けて保存)。
 * 一覧は出力できる人が使う。保存・削除はテナント管理者(監査ログに残す。値は名前と項目のキーだけ)
 */
import { csvLayoutNameTaken, deleteCsvLayout, insertCsvLayout, listCsvLayouts, updateCsvLayout } from "@zairyu/db";
import { CSV_EXPORT_KEYS, csvLayoutInput, effectiveCsvColumns, type CsvExportKey } from "@zairyu/shared";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { permissionProcedure, router } from "../trpc.js";

const exportKey = z.enum(CSV_EXPORT_KEYS as [CsvExportKey, ...CsvExportKey[]]);
const columnOutput = z.object({ key: z.string(), label: z.string() });
const nameTaken = () => new TRPCError({ code: "CONFLICT", message: "同じ名前の並びがあります。別の名前にしてください" });

export const csvLayoutsRouter = router({
  list: permissionProcedure("persons.read")
    .input(z.object({ exportKey }))
    .output(z.array(z.object({ id: z.string(), name: z.string(), columns: z.array(columnOutput), updatedAt: z.date(), updatedByEmail: z.string().nullable() })))
    .query(({ ctx, input }) =>
      ctx.tenantTx(async (tx) =>
        // 今は無い項目は除いて返す
        (await listCsvLayouts(tx, input.exportKey)).map((l) => ({ ...l, columns: effectiveCsvColumns(input.exportKey, l.columns) })),
      ),
    ),

  /** 新しく保存する(id なし)か、上書きする(id あり) */
  save: permissionProcedure("tenant.settings")
    .input(csvLayoutInput.and(z.object({ id: z.uuid().optional() })))
    .output(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.tenantTx(async (tx) => {
        if (await csvLayoutNameTaken(tx, input.exportKey, input.name, input.id)) throw nameTaken();
        const columns = input.columns.map(({ key, label }) => ({ key, label }));
        let id = input.id;
        if (id) {
          if (!(await updateCsvLayout(tx, id, input.exportKey, { name: input.name, columns, updatedBy: ctx.actor.userId }))) throw new TRPCError({ code: "NOT_FOUND", message: "対象が見つかりません" });
        } else {
          id = await insertCsvLayout(tx, { exportKey: input.exportKey, name: input.name, columns, updatedBy: ctx.actor.userId });
        }
        await ctx.audit(tx, { action: input.id ? "csv_layout.update" : "csv_layout.create", targetType: "csv_layout", targetId: id, detail: { exportKey: input.exportKey, name: input.name, columns: columns.map((c) => c.key) } });
        return { id };
      }),
    ),

  remove: permissionProcedure("tenant.settings")
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ ok: z.literal(true) }))
    .mutation(({ ctx, input }) =>
      ctx.tenantTx(async (tx) => {
        const r = await deleteCsvLayout(tx, input.id);
        if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "対象が見つかりません" });
        await ctx.audit(tx, { action: "csv_layout.delete", targetType: "csv_layout", targetId: input.id, detail: r });
        return { ok: true as const };
      }),
    ),
});
