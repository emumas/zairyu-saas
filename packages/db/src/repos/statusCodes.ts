/**
 * 第2世代・特定の在留資格コード(IC)→ 名称の対応(テナントごとに学習)。
 * 入管庁のコード表データが入るまでのつなぎ。個人情報は含まない
 */
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "../client.js";
import { residenceCards, statusCodeNames, users } from "../schema.js";

export async function getStatusCodeName(tx: Tx, code: string): Promise<string | null> {
  const [r] = await tx.select({ name: statusCodeNames.name }).from(statusCodeNames).where(eq(statusCodeNames.code, code));
  return r?.name ?? null;
}

/** 覚えた対応の一覧(そのコードのカードの枚数つき) */
export async function listStatusCodeNames(tx: Tx) {
  return tx
    .select({
      code: statusCodeNames.code,
      name: statusCodeNames.name,
      updatedAt: statusCodeNames.updatedAt,
      updatedByEmail: users.email,
      cards: sql<number>`(select count(*)::int from ${residenceCards} rc where rc.tenant_id = ${statusCodeNames.tenantId} and rc.status_code = ${statusCodeNames.code} and rc.is_current)`,
    })
    .from(statusCodeNames)
    .leftJoin(users, eq(users.id, statusCodeNames.updatedBy))
    .orderBy(asc(statusCodeNames.code));
}

/**
 * コードと名称の組み合わせを覚える(同じコードは新しい名称で上書き)。
 * あわせて、在留資格がコードのままのカードに名称を入れる。
 * 戻り値: changed は対応が新しく入った・変わったか、filled は名称を入れたカードの枚数
 */
export async function learnStatusCodeName(tx: Tx, code: string, name: string, userId: string | null): Promise<{ changed: boolean; filled: number }> {
  const before = await getStatusCodeName(tx, code);
  if (before !== name) {
    await tx
      .insert(statusCodeNames)
      .values({ code, name, updatedBy: userId })
      .onConflictDoUpdate({ target: [statusCodeNames.tenantId, statusCodeNames.code], set: { name, updatedBy: userId, updatedAt: new Date() } });
  }
  const filled = await tx
    .update(residenceCards)
    .set({ statusOfResidence: name, statusCode: code, updatedAt: new Date() })
    .where(and(eq(residenceCards.statusOfResidence, code), or(isNull(residenceCards.statusCode), eq(residenceCards.statusCode, code))))
    .returning({ id: residenceCards.id });
  return { changed: before !== name, filled: filled.length };
}

/**
 * 覚えた名称を直す。そのコードのカードで、前の名称のままのものも新しい名称にする
 * (利用者が個別に直したカードは変えない)
 */
export async function renameStatusCode(tx: Tx, code: string, name: string, userId: string): Promise<{ found: boolean; updated: number }> {
  const before = await getStatusCodeName(tx, code);
  if (before === null) return { found: false, updated: 0 };
  await tx.update(statusCodeNames).set({ name, updatedBy: userId, updatedAt: new Date() }).where(eq(statusCodeNames.code, code));
  const r = await tx
    .update(residenceCards)
    .set({ statusOfResidence: name, updatedAt: new Date() })
    .where(and(eq(residenceCards.statusCode, code), eq(residenceCards.statusOfResidence, before)))
    .returning({ id: residenceCards.id });
  return { found: true, updated: r.length };
}

export async function deleteStatusCodeName(tx: Tx, code: string): Promise<boolean> {
  const r = await tx.delete(statusCodeNames).where(eq(statusCodeNames.code, code)).returning({ code: statusCodeNames.code });
  return r.length > 0;
}
