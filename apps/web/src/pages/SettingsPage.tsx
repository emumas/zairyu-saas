/**
 * テナント設定(テナント管理者)
 * - 退職後の保存期間: 過ぎたデータは毎日の処理で自動的に削除される(1-21)
 * - 監査ログの保存期間: 過ぎた記録は毎日の処理で削除される
 */
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { refreshJobMatching, useJobMatchingEnabled } from "../jobMatching";
import { Button, Card, fmtDateTime, Message } from "../ui";

type Settings = { retentionYears: number; auditRetentionYears: number };
type Employer = { name: string; address: string; phone: string; representativeName: string; noticesFrom: string };

/** 職種照合(テスト運用)を使うか */
function JobMatchingCard() {
  const enabled = useJobMatchingEnabled();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle() {
    setBusy(true);
    try {
      const r = await api.jobs.setEnabled.mutate({ enabled: !enabled });
      refreshJobMatching(r.enabled);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="職種照合(テスト運用)">
      <p className="sub">
        自社の職種を登録し、登録者の在留資格で働ける職種かの目安を出す、試験的な機能です。判定は目安で、最終的な判断は雇用主が行います。有効にすると、左のメニューに「職種(テスト)」、登録者の画面に「職種照合」が出ます。
      </p>
      <Message text={error} />
      <Button busy={busy} kind={enabled ? "secondary" : "primary"} onClick={() => void toggle()}>
        {enabled ? "無効にする" : "有効にする"}
      </Button>
      <span className="sub"> 今: {enabled ? "有効" : "無効"}</span>
    </Card>
  );
}

type StatusCodeRow = Awaited<ReturnType<typeof api.statusCodes.list.query>>[number];

/** 第2世代の在留資格コード → 名称(カードの登録で覚えたもの) */
function StatusCodesCard() {
  const [rows, setRows] = useState<StatusCodeRow[] | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.statusCodes.list.query().then(setRows, (e) => setError(messageOf(e)));
  useEffect(() => {
    void load();
  }, []);
  async function rename(code: string) {
    setBusy(code);
    try {
      const r = await api.statusCodes.rename.mutate({ code, name: edit[code] ?? "" });
      setMsg(`${code} の名称を直しました(カード ${r.updatedCards} 枚に反映)`);
      setError(null);
      setEdit((e) => {
        const { [code]: _, ...rest } = e;
        return rest;
      });
      await load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }
  async function remove(code: string) {
    if (!window.confirm(`${code} の対応を削除しますか?(登録済みのカードの名称は変わりません。次から同じコードのカードに名称が自動で入らなくなります)`)) return;
    setBusy(code);
    try {
      await api.statusCodes.remove.mutate({ code });
      setMsg(`${code} の対応を削除しました`);
      setError(null);
      await load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }
  return (
    <Card title="在留資格コードの名称(第2世代のカード)">
      <p className="sub">
        第2世代の在留カードの IC は、在留資格をコード(例: T630100000)で記録しています。カードの登録や記載事項の修正で券面の表記(例: 定住者)を入れると、コードと組で覚え、次から同じコードのカードに名称が自動で入ります。
        入管庁のコード表を使った正式な対応が入るまでのつなぎです。間違って覚えたときは、ここで直すか削除してください(名称を直すと、前の名称のままのカードも直ります)。
      </p>
      <Message text={error} />
      <Message text={msg} tone="ok" />
      {rows && rows.length === 0 && <p className="sub">まだありません。</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>コード</th>
              <th>名称</th>
              <th>カード</th>
              <th>最終更新</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td>
                  <code>{r.code}</code>
                </td>
                <td>
                  <input value={edit[r.code] ?? r.name} onChange={(e) => setEdit({ ...edit, [r.code]: e.target.value })} maxLength={50} />
                </td>
                <td>{r.cards} 枚</td>
                <td className="sub">
                  {fmtDateTime(r.updatedAt)}
                  {r.updatedByEmail ? ` ${r.updatedByEmail}` : ""}
                </td>
                <td>
                  <div className="row">
                    <Button busy={busy === r.code} disabled={(edit[r.code] ?? r.name).trim() === r.name || !(edit[r.code] ?? "").trim()} onClick={() => void rename(r.code)}>
                      名称を直す
                    </Button>
                    <Button kind="secondary" busy={busy === r.code} onClick={() => void remove(r.code)}>
                      削除
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** 外国人雇用状況の届出に書く事業主の情報 */
function EmployerCard() {
  const [f, setF] = useState<Employer | null>(null);
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.org.settings.employer.query().then(
      (e) => {
        setF({ name: e.name ?? "", address: e.address ?? "", phone: e.phone ?? "", representativeName: e.representativeName ?? "", noticesFrom: e.noticesFrom });
        setFrom(e.noticesFrom);
      },
      (e) => setError(messageOf(e)),
    );
  }, []);
  if (!f) return <Message text={error} />;
  const set = (k: keyof Employer) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save() {
    if (!f) return;
    setBusy(true);
    try {
      if (f.noticesFrom < from && !window.confirm(`${f.noticesFrom} 以後の入社・退職がすべて「届出」の一覧に出ます(提出済みのものは「提出済みにする」で記録してください)。変更しますか?`)) return;
      await api.org.settings.updateEmployer.mutate(f);
      setFrom(f.noticesFrom);
      setMsg("保存しました");
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="届出用の事業主の情報">
      <p className="sub">外国人雇用状況の届出に書く、事業主(法人)の情報です。{from} 以後の雇入れ・離職を「届出」画面で管理しています。</p>
      <label className="field">
        <span>法人の名称(空欄ならテナント名)</span>
        <input value={f.name} onChange={set("name")} maxLength={100} />
      </label>
      <label className="field">
        <span>主たる事務所の所在地</span>
        <input value={f.address} onChange={set("address")} maxLength={200} />
      </label>
      <label className="field">
        <span>主たる事務所の電話番号</span>
        <input value={f.phone} onChange={set("phone")} maxLength={20} />
      </label>
      <label className="field">
        <span>代表者の氏名</span>
        <input value={f.representativeName} onChange={set("representativeName")} maxLength={50} />
      </label>
      <label className="field">
        <span>届出の管理を始める日(この日以後の雇入れ・離職を「届出」の一覧に出します)</span>
        <input type="date" value={f.noticesFrom} onChange={set("noticesFrom")} />
      </label>
      <Message text={error} />
      <Message text={msg} tone="ok" />
      <Button busy={busy} onClick={() => void save()}>
        保存
      </Button>
    </Card>
  );
}

export function SettingsPage() {
  const [form, setForm] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [busy, setBusy] = useState<keyof Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api.org.settings.get.query().then(
      (s) => {
        const v = { retentionYears: s.retentionYears, auditRetentionYears: s.auditRetentionYears };
        setForm(v);
        setSaved(v);
      },
      (e) => setError(messageOf(e)),
    );
  }, []);

  async function save(key: keyof Settings, warning: string) {
    if (!form || !saved) return;
    if (form[key] < saved[key] && !window.confirm(warning)) return;
    setBusy(key);
    try {
      const r = await api.org.settings.update.mutate({ [key]: form[key] });
      setSaved(r);
      setForm((f) => (f ? { ...f, [key]: r[key] } : f));
      setMsg("保存しました");
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <h1>設定</h1>
      <Message text={error} />
      <Message text={msg} tone="ok" />
      {form && saved && (
        <>
          <Card title="退職後の保存期間">
            <p className="sub">
              退職(またはアーカイブ)した登録者のカード情報・画像・確認履歴は、退職日からこの期間を過ぎると自動的に削除されます(毎日深夜に処理)。
              削除したデータは元に戻せません。監査ログ(操作の記録。氏名などの値は含みません)は下の保存期間まで残ります。
            </p>
            <div className="row">
              <select value={form.retentionYears} onChange={(e) => setForm({ ...form, retentionYears: Number(e.target.value) })}>
                {[3, 4, 5].map((y) => (
                  <option key={y} value={y}>
                    {y} 年{y === 5 ? "(標準)" : ""}
                  </option>
                ))}
              </select>
              <Button
                onClick={() =>
                  void save(
                    "retentionYears",
                    `保存期間を ${form.retentionYears} 年に短くすると、退職から ${form.retentionYears} 年を過ぎた登録者のデータは次回の処理(毎日深夜)で削除され、元に戻せません。変更しますか?`,
                  )
                }
                busy={busy === "retentionYears"}
                disabled={form.retentionYears === saved.retentionYears}
              >
                保存
              </Button>
            </div>
          </Card>
          <EmployerCard />
          <StatusCodesCard />
          <JobMatchingCard />
          <Card title="監査ログの保存期間">
            <p className="sub">
              ログイン・登録者の変更・カード画像の閲覧・出力などの操作の記録(監査ログ)は、記録した日からこの期間を過ぎると自動的に削除されます(毎日深夜に処理)。
              削除したことは件数だけ新しい記録として残ります。退職後の保存期間(最長 5 年)より短くはできません。確認履歴(在留カードを確認した記録)は退職後の保存期間に従います。
            </p>
            <div className="row">
              <select value={form.auditRetentionYears} onChange={(e) => setForm({ ...form, auditRetentionYears: Number(e.target.value) })}>
                {[5, 6, 7, 8, 9, 10].map((y) => (
                  <option key={y} value={y}>
                    {y} 年{y === 7 ? "(標準)" : ""}
                  </option>
                ))}
              </select>
              <Button
                onClick={() =>
                  void save(
                    "auditRetentionYears",
                    `監査ログの保存期間を ${form.auditRetentionYears} 年に短くすると、${form.auditRetentionYears} 年より前の記録は次回の処理(毎日深夜)で削除され、元に戻せません。変更しますか?`,
                  )
                }
                busy={busy === "auditRetentionYears"}
                disabled={form.auditRetentionYears === saved.auditRetentionYears}
              >
                保存
              </Button>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
