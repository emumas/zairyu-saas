/** CSV 出力の項目の並び(会社ごとに名前を付けて保存) */
import { and, asc, eq, ne } from "drizzle-orm";
import type { Tx } from "../client.js";
import { csvLayouts, users } from "../schema.js";

export async function listCsvLayouts(tx: Tx, exportKey: string) {
  return tx
    .select({ id: csvLayouts.id, name: csvLayouts.name, columns: csvLayouts.columns, updatedAt: csvLayouts.updatedAt, updatedByEmail: users.email })
    .from(csvLayouts)
    .leftJoin(users, eq(users.id, csvLayouts.updatedBy))
    .where(eq(csvLayouts.exportKey, exportKey))
    .orderBy(asc(csvLayouts.name));
}

/** 同じ出力に同じ名前の並びがあるか(exceptId は自分自身) */
export async function csvLayoutNameTaken(tx: Tx, exportKey: string, name: string, exceptId?: string): Promise<boolean> {
  const [r] = await tx
    .select({ id: csvLayouts.id })
    .from(csvLayouts)
    .where(and(eq(csvLayouts.exportKey, exportKey), eq(csvLayouts.name, name), ...(exceptId ? [ne(csvLayouts.id, exceptId)] : [])));
  return !!r;
}

export async function insertCsvLayout(tx: Tx, v: { exportKey: string; name: string; columns: { key: string; label: string }[]; updatedBy: string }): Promise<string> {
  const [r] = await tx.insert(csvLayouts).values(v).returning({ id: csvLayouts.id });
  return r!.id;
}

/** 名前・並びを変える(出力の種類は変えない)。見つからなければ false */
export async function updateCsvLayout(tx: Tx, id: string, exportKey: string, v: { name: string; columns: { key: string; label: string }[]; updatedBy: string }): Promise<boolean> {
  const r = await tx
    .update(csvLayouts)
    .set({ ...v, updatedAt: new Date() })
    .where(and(eq(csvLayouts.id, id), eq(csvLayouts.exportKey, exportKey)))
    .returning({ id: csvLayouts.id });
  return r.length > 0;
}

export async function deleteCsvLayout(tx: Tx, id: string): Promise<{ exportKey: string; name: string } | null> {
  const [r] = await tx.delete(csvLayouts).where(eq(csvLayouts.id, id)).returning({ exportKey: csvLayouts.exportKey, name: csvLayouts.name });
  return r ?? null;
}
