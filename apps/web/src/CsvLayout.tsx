/**
 * CSV 出力の項目の並び。出力ボタンの横に「並び」の選択と「項目の設定」を出す。
 * 並びは会社ごとに名前を付けて保存する(保存・削除はテナント管理者)。どの並びを選んだかはこのブラウザに覚える
 */
import { CSV_EXPORTS, defaultCsvColumns, type CsvExportKey, type CsvLayoutColumn } from "@zairyu/shared";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, messageOf } from "./api";
import { useSession } from "./session";
import { Button, Message } from "./ui";

type Layout = Awaited<ReturnType<typeof api.csvLayouts.list.query>>[number];
type DraftRow = { key: string; label: string; defLabel: string; on: boolean };

const storeKey = (k: CsvExportKey) => `csvLayout:${k}`;
const remembered = (k: CsvExportKey) => {
  try {
    return localStorage.getItem(storeKey(k)) ?? "";
  } catch {
    return "";
  }
};
const remember = (k: CsvExportKey, id: string) => {
  try {
    localStorage.setItem(storeKey(k), id);
  } catch {
    // 覚えられなくても出力はできる
  }
};

/** 並び(出す項目と順番)から編集用の行を作る。出さない項目は後ろに並べる */
function draftOf(k: CsvExportKey, columns: readonly CsvLayoutColumn[]): DraftRow[] {
  const defs = CSV_EXPORTS[k].columns as readonly { key: string; label: string }[];
  const label = (key: string) => defs.find((d) => d.key === key)?.label ?? key;
  const on = columns.map((c) => ({ key: c.key, label: c.label, defLabel: label(c.key), on: true }));
  const off = defs.filter((d) => !columns.some((c) => c.key === d.key)).map((d) => ({ key: d.key, label: d.label, defLabel: d.label, on: false }));
  return [...on, ...off];
}

/** 出力に使う並びと、選択・設定の部品 */
export function useCsvLayout(exportKey: CsvExportKey): { columns: CsvLayoutColumn[]; control: ReactNode } {
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [selected, setSelected] = useState(() => remembered(exportKey));
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.csvLayouts.list.query({ exportKey }).then(setLayouts, (e: unknown) => setError(messageOf(e)));
  }, [exportKey]);
  useEffect(() => load(), [load]);
  const current = layouts.find((l) => l.id === selected) ?? null;
  const columns = current ? current.columns : defaultCsvColumns(exportKey);
  const select = (id: string) => {
    setSelected(id);
    remember(exportKey, id);
  };
  return {
    columns,
    control: (
      <CsvLayoutControl exportKey={exportKey} layouts={layouts} current={current} columns={columns} onSelect={select} onChanged={load} error={error} />
    ),
  };
}

function CsvLayoutControl({
  exportKey,
  layouts,
  current,
  columns,
  onSelect,
  onChanged,
  error: loadError,
}: {
  exportKey: CsvExportKey;
  layouts: Layout[];
  current: Layout | null;
  columns: CsvLayoutColumn[];
  onSelect: (id: string) => void;
  onChanged: () => void;
  error: string | null;
}) {
  const session = useSession();
  const canEdit = session.can("tenant.settings");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DraftRow[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  function openEditor() {
    setDraft(draftOf(exportKey, columns));
    setName(current?.name ?? "");
    setError(null);
    setMsg(null);
    setOpen(true);
  }
  const move = (i: number, d: -1 | 1) =>
    setDraft((rows) => {
      const j = i + d;
      if (j < 0 || j >= rows.length) return rows;
      const next = [...rows];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const patch = (i: number, p: Partial<DraftRow>) => setDraft((rows) => rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const picked = draft.filter((r) => r.on).map((r) => ({ key: r.key, label: r.label.trim() || r.defLabel }));

  async function save(asNew: boolean) {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const { id } = await api.csvLayouts.save.mutate({ ...(!asNew && current ? { id: current.id } : {}), exportKey, name: name.trim(), columns: picked });
      onChanged();
      onSelect(id);
      setMsg(`「${name.trim()}」を保存しました。`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current || !window.confirm(`並び「${current.name}」を削除しますか?(この会社の全員の選択肢から消えます)`)) return;
    setBusy(true);
    try {
      await api.csvLayouts.remove.mutate({ id: current.id });
      onSelect("");
      onChanged();
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="csv-layout">
      <div className="row wrap">
        <label className="sub">
          項目の並び{" "}
          <select value={current?.id ?? ""} onChange={(e) => onSelect(e.target.value)}>
            <option value="">標準</option>
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {canEdit && !open && (
          <Button kind="secondary" onClick={openEditor}>
            項目の設定
          </Button>
        )}
      </div>
      <p className="sub">出力する項目: {columns.map((c) => c.label).join(" / ")}</p>
      <Message text={loadError} />
      {open && (
        <div className="csv-layout-editor">
          <p className="sub">
            出す項目にチェックを入れ、↑↓ で順番を変えます。見出しは変えられます(空欄なら標準の見出し)。名前を付けて保存すると、この会社の全員が選べます。
          </p>
          <table>
            <thead>
              <tr>
                <th>出す</th>
                <th>項目</th>
                <th>見出し</th>
                <th>順番</th>
              </tr>
            </thead>
            <tbody>
              {draft.map((r, i) => (
                <tr key={r.key} className={r.on ? "" : "muted"}>
                  <td>
                    <input type="checkbox" checked={r.on} onChange={(e) => patch(i, { on: e.target.checked })} aria-label={`${r.defLabel}を出す`} />
                  </td>
                  <td>{r.defLabel}</td>
                  <td>
                    <input value={r.label} onChange={(e) => patch(i, { label: e.target.value })} maxLength={50} disabled={!r.on} placeholder={r.defLabel} />
                  </td>
                  <td>
                    <div className="row">
                      <Button kind="secondary" disabled={i === 0} onClick={() => move(i, -1)} aria-label="上へ">
                        ↑
                      </Button>
                      <Button kind="secondary" disabled={i === draft.length - 1} onClick={() => move(i, 1)} aria-label="下へ">
                        ↓
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="sub">見出しの並び: {picked.length ? picked.map((c) => c.label).join(" / ") : "(出す項目がありません)"}</p>
          <label className="field">
            <span>並びの名前(例: 給与ソフト用)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} />
          </label>
          <Message text={error} />
          <Message text={msg} tone="ok" />
          <div className="row wrap">
            {current && (
              <Button busy={busy} disabled={!name.trim() || picked.length === 0} onClick={() => void save(false)}>
                「{current.name}」を上書き保存
              </Button>
            )}
            <Button kind={current ? "secondary" : "primary"} busy={busy} disabled={!name.trim() || picked.length === 0 || (!!current && name.trim() === current.name)} onClick={() => void save(true)}>
              新しい並びとして保存
            </Button>
            <Button kind="secondary" onClick={() => setDraft(draftOf(exportKey, defaultCsvColumns(exportKey)))}>
              標準の並びに戻す
            </Button>
            {current && (
              <Button kind="danger" busy={busy} onClick={() => void remove()}>
                この並びを削除
              </Button>
            )}
            <Button kind="secondary" onClick={() => setOpen(false)}>
              閉じる
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
