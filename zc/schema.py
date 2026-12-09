"""資料表定義（唯一來源）：建表 SQL 與欄位中文說明。

資料庫 zms_archive：使用者、權限、操作紀錄、密碼庫、任務紀錄、工作流程與執行紀錄、病毒掃描紀錄、特殊壓縮紀錄、個人偏好。
"""

# (表名, 中文名稱, [(欄位, SQL 型別與屬性, 中文說明)], 其他限制)
TABLES = [
    ("sys_meta", "系統參數", [
        ("k", "VARCHAR(40) NOT NULL PRIMARY KEY", "參數代號"),
        ("v", "TEXT", "參數值")], []),
    ("sys_company", "公司設定（單一公司）", [
        ("id", "INT NOT NULL PRIMARY KEY", "固定 1"),
        ("name", "VARCHAR(120) NOT NULL DEFAULT ''", "公司名稱"),
        ("out_dir", "VARCHAR(400) NOT NULL DEFAULT ''", "預設輸出資料夾（空白＝和來源同一個資料夾）"),
        ("options", "TEXT", "全公司設定（JSON：掃毒政策、引擎路徑…）")], []),
    ("sys_user", "使用者", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("name", "VARCHAR(60) NOT NULL", "姓名"),
        ("pw_hash", "VARCHAR(200) NOT NULL", "密碼雜湊（PBKDF2）"),
        ("role", "VARCHAR(30) NOT NULL DEFAULT ''", "角色範本"),
        ("dept", "VARCHAR(30) NOT NULL DEFAULT ''", "部門"),
        ("is_admin", "TINYINT NOT NULL DEFAULT 0", "系統管理員"),
        ("active", "TINYINT NOT NULL DEFAULT 1", "啟用"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例帳號（可一鍵清除）"),
        ("remember", "VARCHAR(80) NOT NULL DEFAULT ''", "「這台電腦記住我」的權杖雜湊"),
        ("last_login", "DATETIME NULL", "最近登入"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")], []),
    ("sys_user_perm", "使用者權限", [
        ("uid", "VARCHAR(30) NOT NULL", "帳號"),
        ("func", "VARCHAR(10) NOT NULL", "功能代號"),
        ("lvl", "TINYINT NOT NULL DEFAULT 0", "等級 0 無、1 使用、2 維護")], ["PRIMARY KEY (uid, func)"]),
    ("sys_audit_log", "操作紀錄", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "時間"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "使用者"),
        ("action", "VARCHAR(30) NOT NULL", "動作"),
        ("target", "VARCHAR(200) NOT NULL DEFAULT ''", "對象"),
        ("detail", "TEXT", "內容")], ["KEY ix_at (at)"]),
    ("zc_password", "密碼庫（常用密碼、成功密碼自動收錄）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("owner", "VARCHAR(30) NOT NULL DEFAULT ''", "擁有者帳號（空白＝全公司共用）"),
        ("secret", "TEXT NOT NULL", "密碼（加密保存）"),
        ("fp", "VARCHAR(64) NOT NULL DEFAULT ''", "密碼指紋（找重複用，不可還原）"),
        ("label", "VARCHAR(120) NOT NULL DEFAULT ''", "名稱／備註"),
        ("category", "VARCHAR(40) NOT NULL DEFAULT '一般'", "分類"),
        ("favorite", "TINYINT NOT NULL DEFAULT 0", "收藏（優先嘗試）"),
        ("source", "VARCHAR(12) NOT NULL DEFAULT 'manual'", "manual 手動新增、auto 解壓縮成功自動收錄、gen 壓縮時產生、import 匯入"),
        ("archive", "VARCHAR(300) NOT NULL DEFAULT ''", "最近用在哪個壓縮檔"),
        ("use_count", "INT NOT NULL DEFAULT 0", "嘗試次數"),
        ("hit_count", "INT NOT NULL DEFAULT 0", "成功次數"),
        ("last_used", "DATETIME NULL", "最近使用"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_owner (owner)", "UNIQUE KEY ux_fp (owner, fp)"]),
    ("zc_job", "任務紀錄（解壓縮、壓縮、轉換、測試、修復、掃毒）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "執行者"),
        ("kind", "VARCHAR(12) NOT NULL", "extract 解壓縮、compress 壓縮、convert 轉換、test 測試、repair 修復取回、scan 掃毒"),
        ("title", "VARCHAR(300) NOT NULL DEFAULT ''", "名稱"),
        ("src", "MEDIUMTEXT", "來源（JSON 清單）"),
        ("dest", "VARCHAR(500) NOT NULL DEFAULT ''", "輸出位置"),
        ("options", "TEXT", "設定（JSON）"),
        ("status", "VARCHAR(20) NOT NULL DEFAULT 'queued'", "queued 排隊、running 執行中、done 完成、failed 失敗、cancelled 已取消、blocked 掃毒擋下、infected 解壓後發現病毒"),
        ("message", "TEXT", "結果說明"),
        ("result", "MEDIUMTEXT", "結果細節（JSON：產生的檔案、錯誤、掃毒結果）"),
        ("workflow_run", "BIGINT NOT NULL DEFAULT 0", "由哪一次工作流程執行產生"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立"),
        ("started_at", "DATETIME NULL", "開始"),
        ("ended_at", "DATETIME NULL", "結束"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_uid (uid, id)"]),
    ("zc_workflow", "工作流程（篩選→解壓縮→壓縮→轉換…，依目錄變更或時間觸發）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "建立者"),
        ("name", "VARCHAR(120) NOT NULL", "名稱"),
        ("source", "VARCHAR(500) NOT NULL DEFAULT ''", "來源資料夾"),
        ("steps", "MEDIUMTEXT", "步驟（JSON）"),
        ("trig", "TEXT", "觸發條件（JSON：manual 手動、watch 目錄變更、schedule 定時）"),
        ("enabled", "TINYINT NOT NULL DEFAULT 1", "啟用"),
        ("snapshot", "MEDIUMTEXT", "目錄變更比對用的檔案清單（JSON）"),
        ("last_run", "DATETIME NULL", "最近執行"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], []),
    ("zc_workflow_run", "工作流程執行紀錄（逐步結果）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("workflow_id", "BIGINT NOT NULL", "工作流程"),
        ("reason", "VARCHAR(120) NOT NULL DEFAULT ''", "觸發原因"),
        ("status", "VARCHAR(12) NOT NULL DEFAULT 'running'", "running、done、failed、partial 部分失敗"),
        ("log", "MEDIUMTEXT", "每一步的結果（JSON）"),
        ("started_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "開始"),
        ("ended_at", "DATETIME NULL", "結束"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_wf (workflow_id, id)"]),
    ("zc_scan_log", "病毒掃描紀錄", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "時間"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "使用者"),
        ("phase", "VARCHAR(20) NOT NULL DEFAULT 'manual'", "before_compress 壓縮前、before_extract 解壓縮前、after_extract 解壓縮後、manual 手動"),
        ("target", "VARCHAR(500) NOT NULL DEFAULT ''", "掃描對象"),
        ("status", "VARCHAR(12) NOT NULL", "clean 乾淨、suspicious 可疑、infected 發現病毒、error 無法檢查"),
        ("threats", "INT NOT NULL DEFAULT 0", "威脅數"),
        ("detail", "MEDIUMTEXT", "各引擎結果（JSON）"),
        ("action", "VARCHAR(20) NOT NULL DEFAULT ''", "處理方式：deleted 刪除、quarantined 隔離、kept 保留、blocked 擋下"),
        ("job_id", "BIGINT NOT NULL DEFAULT 0", "所屬任務"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_at (at)"]),
    ("zc_special", "特殊壓縮（圖片、影片、PDF）逐檔紀錄", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("batch", "VARCHAR(40) NOT NULL", "批次代號"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "使用者"),
        ("kind", "VARCHAR(8) NOT NULL", "image 圖片、video 影片、pdf PDF"),
        ("src", "VARCHAR(500) NOT NULL", "來源檔"),
        ("dest", "VARCHAR(500) NOT NULL DEFAULT ''", "輸出檔"),
        ("options", "TEXT", "設定（JSON）"),
        ("status", "VARCHAR(10) NOT NULL DEFAULT 'queued'", "queued、running、done、failed、skipped（壓縮後反而變大）"),
        ("message", "TEXT", "失敗原因或說明"),
        ("in_size", "BIGINT NOT NULL DEFAULT 0", "原始大小"),
        ("out_size", "BIGINT NOT NULL DEFAULT 0", "壓縮後大小"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP", "時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")], ["KEY ix_batch (batch)"]),
    ("zc_pref", "個人偏好（預設格式、解壓縮方式、教學是否看過等）", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("data", "TEXT", "設定（JSON）")], []),
]


def ddl():
    out = []
    for name, title, cols, extra in TABLES:
        body = ["  `%s` %s COMMENT '%s'" % (c, t, d.replace("'", "''")) for c, t, d in cols]
        body += ["  " + x for x in extra]
        out.append("CREATE TABLE IF NOT EXISTS `%s` (\n%s\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 "
                   "COLLATE=utf8mb4_bin COMMENT='%s'" % (name, ",\n".join(body), title.replace("'", "''")))
    return out
