/**
 * 第2世代・特定の在留資格コード(IC)→ 名称の対応(テナントごとに学習)。
 * カードの登録・記載事項の修正で券面の表記を入れたときに覚える。ここでは一覧・名称の修正・削除だけを行う
 */
import { deleteStatusCodeName, listStatusCodeNames, renameStatusCode } from "@zairyu/db";
import { isStatusCode } from "@zairyu/shared";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { permissionProcedure, router } from "../trpc.js";

const codeInput = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => isStatusCode(c), "在留資格コードの形式が正しくありません");
const nameInput = z.string().trim().min(1, "名称を入力してください").max(50);

export const statusCodesRouter = router({
  list: permissionProcedure("tenant.settings")
    .output(z.array(z.object({ code: z.string(), name: z.string(), updatedAt: z.date(), updatedByEmail: z.string().nullable(), cards: z.number() })))
    .query(({ ctx }) => ctx.tenantTx((tx) => listStatusCodeNames(tx))),

  /** 名称を直す(前の名称のままのカードも新しい名称にする) */
  rename: permissionProcedure("tenant.settings")
    .input(z.object({ code: codeInput, name: nameInput }))
    .output(z.object({ updatedCards: z.number() }))
    .mutation(({ ctx, input }) =>
      ctx.tenantTx(async (tx) => {
        if (isStatusCode(input.name)) throw new TRPCError({ code: "BAD_REQUEST", message: "名称には券面の表記(例: 定住者)を入力してください" });
        const r = await renameStatusCode(tx, input.code, input.name, ctx.actor.userId);
        if (!r.found) throw new TRPCError({ code: "NOT_FOUND", message: "対象が見つかりません" });
        await ctx.audit(tx, { action: "status_code.rename", targetType: "tenant", targetId: ctx.actor.tenantId, detail: { code: input.code, name: input.name, updatedCards: r.updated } });
        return { updatedCards: r.updated };
      }),
    ),

  /** 覚えた対応を消す(登録済みのカードの名称は変えない。次から下書きに使わない) */
  remove: permissionProcedure("tenant.settings")
    .input(z.object({ code: codeInput }))
    .output(z.object({ ok: z.literal(true) }))
    .mutation(({ ctx, input }) =>
      ctx.tenantTx(async (tx) => {
        if (!(await deleteStatusCodeName(tx, input.code))) throw new TRPCError({ code: "NOT_FOUND", message: "対象が見つかりません" });
        await ctx.audit(tx, { action: "status_code.remove", targetType: "tenant", targetId: ctx.actor.tenantId, detail: { code: input.code } });
        return { ok: true as const };
      }),
    ),
});
