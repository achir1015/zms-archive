"""權限功能、角色範本、公司預設值。"""

# 權限功能：(代號, 名稱, 說明)；等級 0 無、1 使用、2 維護
FUNCS = [
    ("ARC", "壓縮與解壓縮", "等級 1 可以壓縮、解壓縮、瀏覽壓縮包、格式轉換、檢查與修復；等級 2 另可在掃毒擋下時強制處理、編輯 ZIP 內容"),
    ("FLOW", "工作流程", "等級 1 可以手動執行工作流程、看執行結果；等級 2 可以建立、修改、刪除與設定自動觸發"),
    ("SPEC", "特殊壓縮", "等級 1 以上可以批次壓縮圖片、影片、PDF"),
    ("SCAN", "防毒中心", "等級 1 可以手動掃描；等級 2 可以處理隔離區、更新病毒碼、設定全公司掃毒政策"),
    ("PWD", "密碼庫", "等級 1 管理自己的密碼；等級 2 可以管理全公司共用密碼"),
    ("SYS", "系統管理", "使用者與權限、公司設定、右鍵選單、虛擬範例、備份還原、版本更新、操作紀錄"),
]
FUNC_NAMES = {f[0]: f[1] for f in FUNCS}
LEVEL_NAMES = {0: "無", 1: "使用", 2: "維護"}


def _r(**kw):
    return {f[0]: kw.get(f[0], 0) for f in FUNCS}


ROLES = {
    "系統管理員": {f[0]: 2 for f in FUNCS},
    "主管": _r(ARC=2, FLOW=2, SPEC=2, SCAN=2, PWD=2),
    "一般使用者": _r(ARC=1, FLOW=1, SPEC=1, SCAN=1, PWD=1),
    "訪客": _r(ARC=1, SCAN=1),
}

# 全公司預設設定（存在 sys_company.options）
DEFAULT_OPTIONS = {
    "scan_before_compress": True,      # 壓縮前先掃毒，沒有問題才壓縮
    "scan_before_extract": True,       # 解壓縮前先掃毒
    "scan_after_extract": True,        # 解壓縮後再掃一次，有問題詢問是否刪除
    "block_suspicious": False,         # 可疑（偽裝副檔名等）也擋下
    "engines": ["defender", "kicom", "builtin"],
    "auto_save_password": True,        # 解壓縮成功的密碼自動收錄到密碼庫
    "try_vault": True,                 # 加密包自動試密碼庫裡的密碼
    "sevenzip_path": "",               # 自訂 7-Zip 路徑（空白＝自動尋找）
    "workers": 2,                      # 同時執行的任務數
}


def seed_all(db, first=False):
    """每次開啟都會補上缺的參考資料（INSERT IGNORE，不覆蓋使用者修改過的內容）。"""
    import json
    db.exec("INSERT IGNORE INTO sys_company (id, name, options) VALUES (1, '', %s)",
            (json.dumps(DEFAULT_OPTIONS, ensure_ascii=False),))
