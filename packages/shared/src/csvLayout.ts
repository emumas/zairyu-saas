/**
 * CSV 出力の項目の並び(会社ごとに名前を付けて保存できる)。
 * 出せる項目は出力ごとに決まっていて(CSV_EXPORTS)、並び・見出し・出す/出さないだけを変えられる。
 * 保存した並びに、あとで無くなった項目があっても無視する
 */
import { z } from "zod";

export interface CsvColumnDef {
  key: string;
  label: string;
  /** 標準の並びには入れない(項目の設定で追加できる) */
  optional?: boolean;
}

export const CSV_EXPORTS = {
  verifications: {
    label: "確認履歴",
    columns: [
      { key: "performedAt", label: "確認日時" },
      { key: "employeeCode", label: "社員番号" },
      { key: "personName", label: "氏名" },
      { key: "siteName", label: "拠点" },
      { key: "cardFormat", label: "カード様式" },
      { key: "method", label: "確認方法" },
      { key: "result", label: "結果" },
      { key: "performedBy", label: "確認者" },
      { key: "note", label: "メモ" },
    ],
  },
  audit_logs: {
    label: "監査ログ",
    columns: [
      { key: "at", label: "日時" },
      { key: "actor", label: "実施者" },
      { key: "action", label: "操作" },
      { key: "targetType", label: "対象の種類" },
      { key: "targetId", label: "対象 ID" },
      { key: "detail", label: "詳細" },
      { key: "ip", label: "IP アドレス" },
    ],
  },
  declaration_basics: {
    label: "申告書の入力用データ",
    columns: [
      { key: "employeeCode", label: "社員番号" },
      { key: "name", label: "氏名" },
      { key: "nameKana", label: "フリガナ" },
      { key: "birthDate", label: "生年月日" },
      { key: "postalCode", label: "郵便番号" },
      { key: "address", label: "住所" },
      { key: "siteName", label: "拠点" },
      { key: "postalCodeDigits", label: "郵便番号(ハイフンなし)", optional: true },
      { key: "prefecture", label: "都道府県", optional: true },
      { key: "addressAfterPrefecture", label: "住所(都道府県より後)", optional: true },
    ],
  },
  notices: {
    label: "届出の一覧",
    columns: [
      { key: "dueDate", label: "提出期限" },
      { key: "employeeCode", label: "社員番号" },
      { key: "name", label: "氏名" },
      { key: "siteName", label: "拠点" },
      { key: "kind", label: "種類" },
      { key: "eventDate", label: "日付" },
      { key: "form", label: "書式" },
      { key: "status", label: "状態" },
      { key: "submittedOn", label: "提出日" },
      { key: "method", label: "提出の方法" },
      { key: "receiptNo", label: "受付番号" },
      { key: "missing", label: "空欄の項目" },
    ],
  },
} as const satisfies Record<string, { label: string; columns: readonly CsvColumnDef[] }>;

export type CsvExportKey = keyof typeof CSV_EXPORTS;
export const CSV_EXPORT_KEYS = Object.keys(CSV_EXPORTS) as CsvExportKey[];

export interface CsvLayoutColumn {
  key: string;
  label: string;
}

const defsOf = (k: CsvExportKey): readonly CsvColumnDef[] => CSV_EXPORTS[k].columns;

/** 標準の並び */
export function defaultCsvColumns(k: CsvExportKey): CsvLayoutColumn[] {
  return defsOf(k)
    .filter((c) => !c.optional)
    .map(({ key, label }) => ({ key, label }));
}

/** 保存した並びから、今は無い項目・重複を除く(空になったら標準の並び) */
export function effectiveCsvColumns(k: CsvExportKey, columns: readonly CsvLayoutColumn[] | null | undefined): CsvLayoutColumn[] {
  if (!columns) return defaultCsvColumns(k);
  const keys = new Set(defsOf(k).map((c) => c.key));
  const seen = new Set<string>();
  const out = columns.filter((c) => keys.has(c.key) && !seen.has(c.key) && seen.add(c.key));
  return out.length ? out.map(({ key, label }) => ({ key, label })) : defaultCsvColumns(k);
}

/** 見出しと行(セルは項目のキーで渡す)を、並びに合わせて表にする */
export function csvTable(columns: readonly CsvLayoutColumn[], rows: readonly Record<string, string | null | undefined>[]): string[][] {
  return [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => r[c.key] ?? ""))];
}

export const csvLayoutInput = z
  .object({
    exportKey: z.enum(CSV_EXPORT_KEYS as [CsvExportKey, ...CsvExportKey[]]),
    name: z.string().trim().min(1, "名前を入力してください").max(30, "名前は 30 文字以内にしてください"),
    columns: z
      .array(z.object({ key: z.string().max(50), label: z.string().trim().min(1, "見出しを入力してください").max(50, "見出しは 50 文字以内にしてください") }))
      .min(1, "出す項目を 1 つ以上選んでください")
      .max(50),
  })
  .superRefine((v, ctx) => {
    const keys = new Set(defsOf(v.exportKey).map((c) => c.key));
    const seen = new Set<string>();
    for (const c of v.columns) {
      if (!keys.has(c.key)) ctx.addIssue({ code: "custom", message: "この出力に無い項目があります", path: ["columns"] });
      else if (seen.has(c.key)) ctx.addIssue({ code: "custom", message: "同じ項目が 2 回あります", path: ["columns"] });
      seen.add(c.key);
    }
  });
export type CsvLayoutInput = z.infer<typeof csvLayoutInput>;
