-- CSV 出力の項目の並び(テナントごと。0001_security.sql と同じ方針)
ALTER TABLE csv_layouts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE csv_layouts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON csv_layouts FOR ALL TO zairyu_app
  USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
-- 個人情報ではない設定値なので、管理者が直す・消すことができる(変更は監査ログに残す)
GRANT SELECT, INSERT, UPDATE, DELETE ON csv_layouts TO zairyu_app;
