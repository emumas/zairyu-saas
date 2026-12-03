-- 在留資格コード → 名称の対応(テナントごと。0001_security.sql と同じ方針)
ALTER TABLE status_code_names ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE status_code_names FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON status_code_names FOR ALL TO zairyu_app
  USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
-- 個人情報ではない設定値なので、管理者が直す・消すことができる(変更は監査ログに残す)
GRANT SELECT, INSERT, UPDATE, DELETE ON status_code_names TO zairyu_app;
