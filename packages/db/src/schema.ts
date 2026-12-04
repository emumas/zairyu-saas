/**
 * DB スキーマ(DESIGN.md 7章)。
 *
 * - テナントに属するテーブルはすべて tenant_id を持ち、既定値はセッション変数 app.tenant_id。
 *   アプリはテナント ID を INSERT に書かない(クライアント入力から受け取らない。CLAUDE.md ルール1)
 * - RLS ポリシー・ロール・権限・追記専用トリガーは migrations/0001_security.sql(手書き)で定義する
 * - 金額は整数(円)
 * - カード番号は暗号文(bytea)と検索用 HMAC(bytea)のみ保持し、平文は持たない(ルール2)
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** テナント ID 列。既定値をセッション変数から取り、アプリが値を渡さなくてよいようにする */
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .default(sql`(nullif(current_setting('app.tenant_id', true), ''))::uuid`)
    .references(() => tenants.id);

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------- 列挙型

export const tenantStatus = pgEnum("tenant_status", ["trial", "active", "past_due", "suspended"]);
export const userRole = pgEnum("user_role", ["tenant_admin", "site_admin", "viewer"]);
export const userStatus = pgEnum("user_status", ["invited", "active", "suspended"]);
export const personStatus = pgEnum("person_status", ["active", "retired", "archived"]);
export const cardFormat = pgEnum("card_format", ["legacy", "gen2", "tokutei"]);
export const cardKind = pgEnum("card_kind", ["residence", "special_permanent"]);
export const cardImageKind = pgEnum("card_image_kind", ["front", "back", "ic_face", "ic_front", "ic_name", "ic_address"]);
export const verificationMethod = pgEnum("verification_method", ["ic_signature", "ocr", "visual", "revocation_check"]);
/** unverifiable: 年少者カード等で署名がなく IC 署名検証ができない(DESIGN.md 7章に追加) */
export const verificationResult = pgEnum("verification_result", ["ok", "mismatch", "failed", "revoked", "unverifiable"]);
export const alertType = pgEnum("alert_type", [
  "expiry_90",
  "expiry_60",
  "expiry_30",
  "expired",
  "recheck_revocation",
  "hours_limit",
  /** 署名検証に失敗(偽造の疑い)。登録時に即時通知 */
  "needs_review",
  /** 外国人雇用状況の届出の期限が近い・過ぎた(未提出) */
  "notice_due",
]);
export const notificationChannel = pgEnum("notification_channel", ["push", "email"]);
export const notificationStatus = pgEnum("notification_status", ["pending", "sent", "failed"]);
export const billingMode = pgEnum("billing_mode", ["per_unit", "tiered"]);
export const billingPeriodStatus = pgEnum("billing_period_status", ["open", "finalized", "reported", "paid", "failed"]);

// ---------------------------------------------------------------- 契約・プラン(運営者が管理)

export const plans = pgTable("plans", {
  id: id(),
  name: text("name").notNull(),
  /** 月額基本料(円) */
  baseFee: integer("base_fee").notNull().default(0),
  billingMode: billingMode("billing_mode").notNull(),
  /** per_unit の単価(円) */
  unitPrice: integer("unit_price"),
  /** tiered の人数帯: [{ upTo: number | null, unitPrice: number }] */
  tiersJson: jsonb("tiers_json"),
  createdAt: createdAt(),
}, (t) => [
  check("plans_amounts_ck", sql`${t.baseFee} >= 0 and coalesce(${t.unitPrice}, 0) >= 0`),
  check(
    "plans_mode_ck",
    sql`(${t.billingMode} = 'per_unit' and ${t.unitPrice} is not null) or (${t.billingMode} = 'tiered' and ${t.tiersJson} is not null)`,
  ),
]);

export const tenants = pgTable("tenants", {
  id: id(),
  name: text("name").notNull(),
  status: tenantStatus("status").notNull().default("trial"),
  stripeCustomerId: text("stripe_customer_id"),
  planId: uuid("plan_id").references(() => plans.id),
  /** 退職後の保存期間(年)。3〜5、標準 5 */
  retentionYears: integer("retention_years").notNull().default(5),
  /** 届出に書く事業主の情報(法人の名称・主たる事務所の所在地と電話番号・代表者の氏名) */
  employerName: text("employer_name"),
  employerAddress: text("employer_address"),
  employerPhone: text("employer_phone"),
  representativeName: text("representative_name"),
  /** 職種照合(テスト運用)を使うか */
  jobMatchingEnabled: boolean("job_matching_enabled").notNull().default(false),
  /** 外国人雇用状況の届出を管理する対象の始まり(この日より前の雇入れ・離職は一覧に出さない) */
  noticesFrom: date("notices_from").notNull().default(sql`current_date`),
  /** 監査ログの保存期間(年)。5〜10、標準 7(退職後の保存期間より短くならない) */
  auditRetentionYears: integer("audit_retention_years").notNull().default(7),
  /** 支払い失敗の日時(未払い時の制御。1-18) */
  pastDueSince: timestamp("past_due_since", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("tenants_retention_years_ck", sql`${t.retentionYears} between 3 and 5`),
  check("tenants_audit_retention_years_ck", sql`${t.auditRetentionYears} between 5 and 10`),
]);

export const tenantPriceOverrides = pgTable("tenant_price_overrides", {
  id: id(),
  tenantId: tenantId().unique(),
  planId: uuid("plan_id").references(() => plans.id),
  baseFee: integer("base_fee"),
  unitPrice: integer("unit_price"),
  tiersJson: jsonb("tiers_json"),
  createdAt: createdAt(),
});

/** 運営者(テナントに属さない)。登録者の個人情報は見ない */
export const platformOperators = pgTable("platform_operators", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  totpSecretEnc: bytea("totp_secret_enc"),
  /** 最後に受け付けた TOTP のタイムステップ(同じコードの再利用を防ぐ) */
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** 運営者の操作の記録(追記専用。テナントに属さない操作: プランの変更など) */
export const platformAuditLogs = pgTable(
  "platform_audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    operatorId: uuid("operator_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    /** 変更した項目名など */
    detail: jsonb("detail"),
    ip: inet("ip"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("platform_audit_logs_at_idx").on(t.at)],
);

export const tenantKeyPurpose = pgEnum("tenant_key_purpose", ["data", "hmac"]);

/**
 * テナント別の鍵(エンベロープ暗号化)。鍵そのものは Key Vault の KEK で包んだ状態でだけ保存する。
 * data: カード番号・画像の暗号化(ローテーション可。古い版も復号用に残す)
 * hmac: カード番号の検索列(変えると検索列の作り直しが必要なため原則固定)
 */
export const tenantKeys = pgTable(
  "tenant_keys",
  {
    tenantId: tenantId(),
    purpose: tenantKeyPurpose("purpose").notNull(),
    version: integer("version").notNull(),
    /** 包んだ鍵(KEK の識別子とあわせて unwrap する) */
    wrappedKey: bytea("wrapped_key").notNull(),
    /** KEK の識別子(Key Vault の鍵 ID、ローカルなら local:<版>) */
    kekId: text("kek_id").notNull(),
    /** 新しい暗号化に使う版か(purpose ごとに 1 つ) */
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.purpose, t.version] }),
    uniqueIndex("tenant_keys_active_uq")
      .on(t.tenantId, t.purpose)
      .where(sql`${t.active}`),
  ],
);

// ---------------------------------------------------------------- 組織

export const sites = pgTable(
  "sites",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    /** 届出に書く事業所の正式名称・所在地・電話番号・雇用保険適用事業所番号(外国人雇用状況の届出) */
    officialName: text("official_name"),
    address: text("address"),
    phone: text("phone"),
    insuranceOfficeNumber: text("insurance_office_number"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("sites_tenant_idx").on(t.tenantId)],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    tenantId: tenantId(),
    /** ログイン ID。全テナントで一意(小文字で保存) */
    email: text("email").notNull(),
    passwordHash: text("password_hash"),
    role: userRole("role").notNull(),
    status: userStatus("status").notNull().default("invited"),
    totpSecretEnc: bytea("totp_secret_enc"),
    totpEnabled: boolean("totp_enabled").notNull().default(false),
    /** 最後に受け付けた TOTP のタイムステップ(同じコードの再利用を防ぐ) */
    totpLastStep: bigint("totp_last_step", { mode: "number" }),
    /** 連続したログイン失敗の回数とロック解除時刻 */
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`), index("users_tenant_idx").on(t.tenantId)],
);

export const userSites = pgTable(
  "user_sites",
  {
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.siteId] })],
);

/**
 * ユーザーの招待(1-15)。トークンは "<テナントID>.<乱数>" で、DB には SHA-256 だけを保存する
 */
export const userInvitations = pgTable(
  "user_invitations",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: bytea("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("user_invitations_hash_uq").on(t.tokenHash)],
);

/**
 * パスワード再設定のリンク(トークンは SHA-256 だけを保存。1 時間・1 回限り。新しく発行すると前のものは使えなくなる)
 */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: bytea("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** 管理者が発行した場合はそのユーザー(本人の申請なら null) */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("password_resets_hash_uq").on(t.tokenHash), index("password_resets_user_idx").on(t.tenantId, t.userId)],
);

/**
 * リフレッシュトークン(ハッシュのみ保存)。ローテーションし、同じ family で使用済みのものが
 * 再利用されたら盗用とみなして family ごと失効させる
 */
export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** SHA-256(トークン) */
    tokenHash: bytea("token_hash").notNull(),
    familyId: uuid("family_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    deviceName: text("device_name"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("refresh_tokens_hash_uq").on(t.tokenHash), index("refresh_tokens_family_idx").on(t.familyId)],
);

// ---------------------------------------------------------------- 登録者とカード

export const persons = pgTable(
  "persons",
  {
    id: id(),
    tenantId: tenantId(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id),
    employeeCode: text("employee_code").notNull(),
    name: text("name").notNull(),
    /** 氏名の読み(カタカナ。検索にも使う) */
    nameKana: text("name_kana"),
    /** 電話番号(カードには無いので手入力。閲覧者には見せない) */
    phone: text("phone"),
    nationality: text("nationality"),
    birthDate: date("birth_date"),
    /** 入社日(今の在籍期間の始まり。再入社で更新し、以前の期間は person_employments に残す) */
    hiredAt: date("hired_at"),
    /** 雇用保険の被保険者か(外国人雇用状況の届出の書式と期限が変わる。未設定は null) */
    employmentInsured: boolean("employment_insured"),
    /** 職種照合(テスト運用): 割り当てた自社の職種 */
    jobCategoryId: uuid("job_category_id"),
    /** 職種照合(テスト運用): 指定書に記載された特定技能の分野 */
    sswField: text("ssw_field"),
    /** 課金対象の判定に使う(active のみ数える) */
    status: personStatus("status").notNull().default("active"),
    retiredAt: date("retired_at"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("persons_employee_code_uq").on(t.tenantId, t.employeeCode),
    index("persons_tenant_site_status_idx").on(t.tenantId, t.siteId, t.status),
  ],
);

export const residenceCards = pgTable(
  "residence_cards",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    cardFormat: cardFormat("card_format").notNull(),
    cardKind: cardKind("card_kind").notNull().default("residence"),
    /** カード番号の暗号文(テナント別鍵) */
    cardNumberEnc: bytea("card_number_enc").notNull(),
    /** カード番号の検索用 HMAC */
    cardNumberHmac: bytea("card_number_hmac").notNull(),
    /** カード記載の生年月日・性別(M / F)・国籍・地域(第2世代は IC の値、旧様式は券面の読み取り・入力) */
    birthDate: date("birth_date"),
    sex: text("sex"),
    nationality: text("nationality"),
    /** 住居地(テナントの鍵で暗号化。検索しない) */
    addressEnc: bytea("address_enc"),
    /** 住居地の郵便番号(7 桁。住所から自動で引くか手入力) */
    postalCode: text("postal_code"),
    /** 住居地の出どころ: ic_back(IC の裏面追記)/ back_photo / front_photo / manual */
    addressSource: text("address_source"),
    /** 裏面に住居地が記載された日(IC の裏面追記の日付) */
    addressWrittenAt: date("address_written_at"),
    statusOfResidence: text("status_of_residence"),
    /** 第2世代・特定: IC の在留資格コード(英数字 10 桁)。名称は status_of_residence に入れる */
    statusCode: text("status_code"),
    periodOfStay: text("period_of_stay"),
    permissionType: text("permission_type"),
    permittedAt: date("permitted_at"),
    /** 在留期間の満了日(期限区分・アラートの基準) */
    expiryDate: date("expiry_date"),
    /** カード自体の有効期限 */
    cardValidUntil: date("card_valid_until"),
    /** 就労制限 1:なし 2:在留資格に基づく就労のみ 4:指定書による就労のみ 9:就労不可 */
    workRestriction: text("work_restriction"),
    /** 資格外活動許可(第2世代: 0/1/2、旧様式: 記載内容テキスト) */
    outsideActivity: text("outside_activity"),
    outsideActivityUntil: date("outside_activity_until"),
    /** 在留期間更新等許可申請中(特例期間の追跡) */
    pendingApplication: boolean("pending_application").notNull().default(false),
    pendingApplicationSince: date("pending_application_since"),
    /** IC の署名検証に成功したか */
    icVerified: boolean("ic_verified").notNull().default(false),
    /** 偽造の疑い等で要確認 */
    needsReview: boolean("needs_review").notNull().default(false),
    /** カード交付日(交付当日の失効照会は翌日再照会) */
    issuedAt: date("issued_at"),
    isCurrent: boolean("is_current").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("residence_cards_current_uq")
      .on(t.personId)
      .where(sql`${t.isCurrent}`),
    index("residence_cards_hmac_idx").on(t.tenantId, t.cardNumberHmac),
    index("residence_cards_expiry_idx")
      .on(t.tenantId, t.expiryDate)
      .where(sql`${t.isCurrent}`),
  ],
);

export const cardImages = pgTable(
  "card_images",
  {
    id: id(),
    tenantId: tenantId(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => residenceCards.id),
    kind: cardImageKind("kind").notNull(),
    /** Blob 上のキー(実体はテナント別鍵で暗号化) */
    blobKey: text("blob_key").notNull(),
    contentType: text("content_type").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("card_images_card_idx").on(t.cardId)],
);

/** 確認履歴(追記専用) */
export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    tenantId: tenantId(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => residenceCards.id),
    method: verificationMethod("method").notNull(),
    result: verificationResult("result").notNull(),
    diffJson: jsonb("diff_json"),
    note: text("note"),
    performedBy: uuid("performed_by")
      .notNull()
      .references(() => users.id),
    deviceId: text("device_id"),
    performedAt: timestamp("performed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("verifications_card_idx").on(t.cardId, t.performedAt)],
);

export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    cardId: uuid("card_id").references(() => residenceCards.id),
    type: alertType("type").notNull(),
    dueDate: date("due_date").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sendAttempts: integer("send_attempts").notNull().default(0),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // 日次ジョブを何度実行しても同じアラートを重複して作らない
    uniqueIndex("alerts_dedupe_uq").on(t.personId, t.type, t.dueDate),
    index("alerts_open_idx")
      .on(t.tenantId, t.dueDate)
      .where(sql`${t.acknowledgedAt} is null`),
  ],
);

/** 端末のプッシュ通知トークン(Expo Push) */
export const userDevices = pgTable(
  "user_devices",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    expoPushToken: text("expo_push_token").notNull(),
    createdAt: createdAt(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_devices_token_uq").on(t.expoPushToken)],
);

/**
 * 通知の送信待ち(アウトボックス)。アラートを作った処理と同じトランザクションで積み、送信ジョブが再送つきで送る。
 * payload には件数などだけを入れ、氏名・カード番号は入れない(ロック画面やメールに出るため)
 */
export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channel: notificationChannel("channel").notNull(),
    /** { title, body, kind } */
    payload: jsonb("payload").notNull(),
    status: notificationStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** 失敗の理由(送信先の応答コード等。個人情報は入れない) */
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [index("notification_outbox_due_idx").on(t.status, t.nextAttemptAt)],
);

/**
 * 在籍期間の履歴(退職のたびに 1 行)。再入社のときに、前回どんな理由で辞めたかを確認するために使う。
 * 退職理由のメモは個人の事情を含みうるので、閲覧者には見せない
 */
export const personEmployments = pgTable(
  "person_employments",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    hiredAt: date("hired_at"),
    retiredAt: date("retired_at").notNull(),
    /** self / company / contract_end / visa / transfer / other */
    reasonCode: text("reason_code").notNull(),
    reasonNote: text("reason_note"),
    siteId: uuid("site_id").references(() => sites.id),
    recordedBy: uuid("recorded_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("person_employments_person_idx").on(t.tenantId, t.personId)],
);

/** フェーズ2(週就労時間) */
export const workHours = pgTable(
  "work_hours",
  {
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    weekStart: date("week_start").notNull(),
    /** 分単位(浮動小数点を避ける) */
    minutes: integer("minutes").notNull(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.weekStart] }), check("work_hours_minutes_ck", sql`${t.minutes} >= 0`)],
);

/**
 * 日ごとの労働時間(勤怠 CSV から取り込む。週28時間の確認に使う)。
 * 週28時間は「どの曜日から起算しても」なので、日単位で持って任意の連続 7 日で合計する
 */
export const workDays = pgTable(
  "work_days",
  {
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    workDate: date("work_date").notNull(),
    /** 分単位(浮動小数点を避ける) */
    minutes: integer("minutes").notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.workDate] }),
    index("work_days_tenant_date_idx").on(t.tenantId, t.workDate),
    check("work_days_minutes_ck", sql`${t.minutes} between 0 and 1440`),
  ],
);

/** 学則で定める長期休業期間(留学生は 1 日 8 時間まで働ける。週28時間の確認から外す) */
export const studyBreaks = pgTable(
  "study_breaks",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("study_breaks_person_idx").on(t.tenantId, t.personId), check("study_breaks_range_ck", sql`${t.fromDate} <= ${t.toDate}`)],
);

// ---------------------------------------------------------------- 課金

export const dailyCounts = pgTable(
  "daily_counts",
  {
    tenantId: tenantId(),
    date: date("date").notNull(),
    activeCount: integer("active_count").notNull(),
    recordedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.date] })],
);

export const billingPeriods = pgTable(
  "billing_periods",
  {
    id: id(),
    tenantId: tenantId(),
    /** YYYY-MM */
    period: text("period").notNull(),
    peakCount: integer("peak_count").notNull(),
    /** 請求額(円・税抜) */
    amount: integer("amount").notNull(),
    stripeInvoiceId: text("stripe_invoice_id"),
    status: billingPeriodStatus("status").notNull().default("open"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("billing_periods_uq").on(t.tenantId, t.period),
    check("billing_periods_period_ck", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("billing_periods_amounts_ck", sql`${t.peakCount} >= 0 and ${t.amount} >= 0`),
  ],
);

// ---------------------------------------------------------------- 監査

/** 監査ログ(追記専用)。カード画像の閲覧も記録する */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: tenantId(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    /** 補足(変更した項目名など)。値(個人情報)は入れない */
    detail: jsonb("detail"),
    ip: inet("ip"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_tenant_at_idx").on(t.tenantId, t.at)],
);

// ---------------------------------------------------------------- 参照データ(テナントに属さない)

/**
 * 郵便番号データ(日本郵便の KEN_ALL)。住所から郵便番号を引くための参照データで、個人情報は含まない。
 * 全テナント共通なので tenant_id を持たない(アプリは参照のみ。投入は管理ユーザーのスクリプト)
 */
export const postalCodes = pgTable(
  "postal_codes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    code: text("code").notNull(),
    pref: text("pref").notNull(),
    city: text("city").notNull(),
    /** 表示用の町域名(かっこ書きを除く。「以下に掲載がない場合」は空) */
    town: text("town").notNull(),
    /** 照合用(空白を除き、ヶ をケに、全角数字を半角に) */
    townKey: text("town_key").notNull(),
  },
  (t) => [index("postal_codes_pref_city_idx").on(t.pref, t.city), index("postal_codes_code_idx").on(t.code)],
);

/**
 * 外国人雇用状況の届出の提出記録(雇入れ・離職ごと)。届出が必要な出来事は登録者の入社日・在籍期間の履歴から求め、
 * ここには「提出した/不要とした」の記録だけを置く(記録が無ければ未提出)
 */
export const employmentNotices = pgTable(
  "employment_notices",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    /** hire / separation */
    kind: text("kind").notNull(),
    eventDate: date("event_date").notNull(),
    /** submitted / not_required */
    status: text("status").notNull(),
    submittedOn: date("submitted_on"),
    /** hellowork_internet / e_gov / window / mail / other */
    method: text("method"),
    receiptNo: text("receipt_no"),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("employment_notices_event_uq").on(t.personId, t.kind, t.eventDate),
    index("employment_notices_tenant_idx").on(t.tenantId),
    check("employment_notices_kind_ck", sql`${t.kind} in ('hire', 'separation')`),
    check("employment_notices_status_ck", sql`${t.status} in ('submitted', 'not_required')`),
  ],
);

/** 職種照合(テスト運用): テナントが登録する自社の職種 */
export const jobCategories = pgTable(
  "job_categories",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    /** 単純作業(ライン作業・清掃・梱包・接客レジなど)を含む */
    simpleWork: boolean("simple_work").notNull().default(false),
    /** 風俗営業等に当たる */
    adultEntertainment: boolean("adult_entertainment").notNull().default(false),
    /** 特定技能の分野 */
    sswField: text("ssw_field"),
    note: text("note"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("job_categories_tenant_idx").on(t.tenantId)],
);

/** 職種照合(テスト運用): 確認の記録(追加だけ。誰が・いつ・何を確かめたか) */
export const jobChecks = pgTable(
  "job_checks",
  {
    id: id(),
    tenantId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id),
    jobCategoryId: uuid("job_category_id")
      .notNull()
      .references(() => jobCategories.id),
    /** 確認した時点の在留資格(後で見返すため) */
    statusOfResidence: text("status_of_residence"),
    /** ok: 問題なしと確認 / concern: 懸念あり */
    result: text("result").notNull(),
    items: jsonb("items").notNull(),
    note: text("note"),
    checkedBy: uuid("checked_by")
      .notNull()
      .references(() => users.id),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_checks_person_idx").on(t.tenantId, t.personId, t.checkedAt), check("job_checks_result_ck", sql`${t.result} in ('ok', 'concern')`)],
);

/**
 * 第2世代・特定の在留資格コード(IC)→ 名称の対応(テナントごとに学習)。
 * 登録時・記載事項の修正で券面の表記を入れたときに覚え、同じコードのカードの下書きに使う。
 * 入管庁のコード表データが入るまでのつなぎ
 */
export const statusCodeNames = pgTable(
  "status_code_names",
  {
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.code] })],
);

/** CSV 出力の項目の並び(会社ごとに名前を付けて保存。個人情報は含まない) */
export const csvLayouts = pgTable(
  "csv_layouts",
  {
    id: id(),
    tenantId: tenantId(),
    /** 出力の種類(@zairyu/shared の CSV_EXPORTS のキー) */
    exportKey: text("export_key").notNull(),
    name: text("name").notNull(),
    /** [{ key, label }] の並び */
    columns: jsonb("columns").$type<{ key: string; label: string }[]>().notNull(),
    updatedBy: uuid("updated_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("csv_layouts_name_uq").on(t.tenantId, t.exportKey, t.name)],
);
