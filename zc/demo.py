"""虛擬測試用範例（學習與測試用）：一鍵建立／一鍵清除。

建立在「文件\\資料助秘壓縮管理\\虛擬範例」：
  原始資料\\          文件、表格、照片、子資料夾（拿來練習壓縮）
  壓縮檔\\            ZIP、ZIPX、7Z、TAR.GZ、TAR.XZ、TAR.ZST、GZ … 各一個
  密碼包\\            AES ZIP（密碼 demo1234）、加密檔名的 7Z（密碼 Secret#2026）、密碼庫找不到的包（密碼 zms-hidden-77）
  分卷\\              7Z 分卷 .001～ 、ZIP 分卷
  舊包\\              Big5 檔名的舊 ZIP（沒有 UTF-8 標記，一般工具會亂碼）
  損壞包\\            中段資料毀損的 ZIP（練習「檢查完整性」與「修復取回」）
  特殊壓縮\\          大張照片、掃描版 PDF、短影片（練習「特殊壓縮」）
  收件匣\\            範例工作流程監看的資料夾：丟壓縮檔進來就自動解壓縮→掃毒→壓成 7Z 放到「整理後」
密碼庫加入範例密碼（分類「範例」），另建三個範例帳號：demo_mgr（主管）、demo_user（一般使用者）、demo_guest（訪客），密碼 demo123。
"""
import json
import os
import random
import shutil
import subprocess
import zipfile

from . import engine as E

DEMO_PW = "demo123"
DEMO_USERS = [("demo_mgr", "範例主管 王小明", "主管", "管理部"), ("demo_user", "範例員工 林小華", "一般使用者", "業務部"),
              ("demo_guest", "範例訪客 陳先生", "訪客", "")]
VAULT = [("demo1234", "範例 AES ZIP", True), ("Secret#2026", "範例加密 7Z", False), ("123456", "常見密碼（範例）", False),
         ("qwerty", "常見密碼（範例）", False), ("abc2026", "舊專案（範例）", False)]


def demo_root(base):
    return os.path.join(base.out_dir(), "虛擬範例")


def _w(p, text):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(text)


def _make_sources(root):
    src = os.path.join(root, "原始資料", "專案資料")
    _w(os.path.join(src, "會議紀錄.txt"), "\n".join("第 %d 次會議：討論壓縮檔管理流程、密碼庫與病毒掃描政策。" % i
                                                    for i in range(1, 300)))
    _w(os.path.join(src, "報價單.csv"), "品名,數量,單價,小計\n" + "\n".join(
        "商品%03d,%d,%d,%d" % (i, i % 7 + 1, 100 + i * 3, (i % 7 + 1) * (100 + i * 3)) for i in range(1, 400)))
    _w(os.path.join(src, "說明", "README.md"), "# 範例專案\n\n這是資料助秘壓縮與解壓縮管理的虛擬範例資料。\n" * 30)
    _w(os.path.join(src, "說明", "設定.json"), json.dumps({"公司": "範例股份有限公司", "版本": 1, "項目": list(range(200))},
                                                       ensure_ascii=False, indent=2))
    try:
        from PIL import Image, ImageDraw
        for i, (c1, c2) in enumerate([((22, 70, 140), (20, 150, 130)), ((240, 160, 40), (200, 60, 80))]):
            im = Image.new("RGB", (1200, 800), c1)
            d = ImageDraw.Draw(im)
            for k in range(0, 800, 8):
                d.line([(0, k), (1200, k)], fill=tuple(int(c1[j] + (c2[j] - c1[j]) * k / 800) for j in range(3)))
            d.ellipse([400, 200, 800, 600], outline=(255, 255, 255), width=12)
            os.makedirs(os.path.join(src, "照片"), exist_ok=True)
            im.save(os.path.join(src, "照片", "範例照片%d.jpg" % (i + 1)), quality=90)
    except Exception:
        pass
    return src


def _legacy_zip(path, files):
    """做一個 Big5 檔名、沒有 UTF-8 標記的舊 ZIP（模擬十幾年前 WinZip 在中文 Windows 做的包）。"""
    orig = zipfile.ZipInfo._encodeFilenameFlags

    def big5(self):
        return self.filename.encode("cp950"), self.flag_bits & ~0x800
    zipfile.ZipInfo._encodeFilenameFlags = big5
    try:
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            for name, data in files:
                z.writestr(name, data)
    finally:
        zipfile.ZipInfo._encodeFilenameFlags = orig


def _special(root):
    d = os.path.join(root, "特殊壓縮")
    os.makedirs(d, exist_ok=True)
    try:
        from PIL import Image, ImageDraw, ImageFilter
        rnd = random.Random(7)
        pages = []
        for i in range(3):
            im = Image.new("RGB", (4000, 3000), (rnd.randint(0, 255), rnd.randint(0, 255), rnd.randint(0, 255)))
            dr = ImageDraw.Draw(im)
            for _ in range(160):
                x, y = rnd.randint(0, 4000), rnd.randint(0, 3000)
                r = rnd.randint(40, 400)
                dr.ellipse([x - r, y - r, x + r, y + r], fill=(rnd.randint(0, 255), rnd.randint(0, 255), rnd.randint(0, 255)))
            im = im.filter(ImageFilter.GaussianBlur(3))
            im.save(os.path.join(d, "高解析照片%d.jpg" % (i + 1)), quality=97)
            im.save(os.path.join(d, "截圖%d.png" % (i + 1))) if i == 0 else None
            pages.append(im.resize((2480, 3508)).convert("RGB"))
        pages[0].save(os.path.join(d, "掃描文件.pdf"), save_all=True, append_images=pages[1:], resolution=300, quality=95)
    except Exception:
        pass
    try:
        from .special import ffmpeg_exe
        exe = ffmpeg_exe()
        if exe:
            subprocess.run([exe, "-hide_banner", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30",
                            "-f", "lavfi", "-i", "sine=frequency=440", "-t", "6", "-c:v", "libx264", "-crf", "12",
                            "-pix_fmt", "yuv420p", "-c:a", "aac", os.path.join(d, "範例影片.mp4")],
                           capture_output=True, timeout=180, creationflags=0x08000000 if os.name == "nt" else 0)
    except Exception:
        pass


def make(base, server_jobs=None):
    """建立全部範例。回傳 dict(root, files, users, passwords, workflow)。"""
    from . import passwords as P
    from .seed import ROLES
    root = demo_root(base)
    if os.path.isdir(root):
        shutil.rmtree(root, ignore_errors=True)
    os.makedirs(root)
    src = _make_sources(root)
    arc = os.path.join(root, "壓縮檔")
    for fmt in ("zip", "zipx", "7z", "tgz", "txz", "tzst"):
        E.create([src], os.path.join(arc, "專案資料" + E.FORMATS[fmt][1]), fmt, 5)
    E.create([os.path.join(src, "會議紀錄.txt")], os.path.join(arc, "會議紀錄.txt.gz"), "gz", 6)
    pwd = os.path.join(root, "密碼包")
    E.create([src], os.path.join(pwd, "AES加密_密碼在密碼庫.zip"), "zip", 5, "demo1234")
    E.create([src], os.path.join(pwd, "加密檔名_密碼在密碼庫.7z"), "7z", 5, "Secret#2026", encrypt_names=True)
    E.create([src], os.path.join(pwd, "密碼庫找不到_請輸入zms-hidden-77.zip"), "zip", 5, "zms-hidden-77")
    vol = os.path.join(root, "分卷")
    big = os.path.join(root, "原始資料", "大型檔案")
    os.makedirs(big, exist_ok=True)
    with open(os.path.join(big, "隨機資料.bin"), "wb") as f:
        f.write(random.Random(3).randbytes(1600 * 1024))
    E.create([big], os.path.join(vol, "大型檔案.7z"), "7z", 1, volume_mb=0.5)
    E.create([big], os.path.join(vol, "大型檔案.zip"), "zip", 1, volume_mb=0.5)
    old = os.path.join(root, "舊包")
    os.makedirs(old, exist_ok=True)
    _legacy_zip(os.path.join(old, "2009年舊資料_Big5檔名.zip"),
                [("客戶名單/台北客戶.txt", "台北市信義區 範例客戶".encode("cp950")),
                 ("客戶名單/高雄客戶.txt", "高雄市前鎮區 範例客戶".encode("cp950")), ("財務報表.txt", "九十八年度".encode("cp950"))])
    bad = os.path.join(root, "損壞包")
    os.makedirs(bad, exist_ok=True)
    good = os.path.join(bad, "_tmp.zip")
    E.create([src], good, "zip", 6)
    data = bytearray(open(good, "rb").read())
    with zipfile.ZipFile(good) as z:                  # 把第二個檔案的資料中段弄壞，結尾目錄也截掉
        infos = [i for i in z.infolist() if not i.is_dir()]
        t = infos[1]
        start = t.header_offset + 30 + len(t.filename.encode("utf-8")) + 10
        for k in range(start, min(start + 40, len(data))):
            data[k] ^= 0x5A
    cut = data[:len(data) - 60]
    open(os.path.join(bad, "中段損壞又少了結尾.zip"), "wb").write(bytes(cut))
    os.remove(good)
    _special(root)
    for d in ("收件匣", "整理後"):
        os.makedirs(os.path.join(root, d), exist_ok=True)
    _w(os.path.join(root, "收件匣", "使用說明.txt"),
       "把壓縮檔（例如「壓縮檔」資料夾裡的 專案資料.zip）複製到這個資料夾，\n"
       "範例工作流程「收件匣自動整理」大約 30 秒內會自動：解壓縮 → 病毒掃描 → 重新壓成 7Z 放到「整理後」。\n")
    # 範例密碼
    for pw, label, fav in VAULT:
        pid = base.pw_save(None, pw, label, "範例", fav, False, "manual")
        base.db.exec("UPDATE zc_password SET demo=1 WHERE id=%s", (pid,))
    # 範例帳號
    users = []
    for uid, name, role, dept in DEMO_USERS:
        if not base.db.value("SELECT 1 FROM sys_user WHERE uid=%s", (uid,)):
            base.db.exec("INSERT INTO sys_user (uid, name, pw_hash, role, dept, demo) VALUES (%s, %s, %s, %s, %s, 1)",
                         (uid, name, P.make(DEMO_PW), role, dept))
            base._write_perms(uid, ROLES[role])
        users.append(uid)
    # 範例工作流程
    steps = [dict(type="filter", include="*.zip;*.7z;*.rar;*.tar.gz;*.tgz;*.gz;*.zst;*.xz;*.001", archives_only=True),
             dict(type="extract", mode="custom_sub", dest=os.path.join(root, "整理後", "解開")),
             dict(type="scan"),
             dict(type="compress", fmt="7z", level=7, dest=os.path.join(root, "整理後"))]
    base.db.exec("DELETE FROM zc_workflow WHERE demo=1")
    wid = base.db.exec("INSERT INTO zc_workflow (uid, name, source, steps, trig, enabled, demo) VALUES "
                       "(%s, %s, %s, %s, %s, 1, 1)",
                       (base.uid, "收件匣自動整理（範例）", os.path.join(root, "收件匣"), json.dumps(steps, ensure_ascii=False),
                        json.dumps(dict(type="watch", interval=20), ensure_ascii=False)))
    steps2 = [dict(type="filter", include="*.zip", archives_only=True), dict(type="test"),
              dict(type="convert", fmt="7z", dest=os.path.join(root, "整理後", "轉換"))]
    base.db.exec("INSERT INTO zc_workflow (uid, name, source, steps, trig, enabled, demo) VALUES "
                 "(%s, %s, %s, %s, %s, 1, 1)",
                 (base.uid, "ZIP 全部檢查後轉成 7Z（範例，手動執行）", arc, json.dumps(steps2, ensure_ascii=False),
                  json.dumps(dict(type="manual"), ensure_ascii=False)))
    base.log("demo_make", root)
    n = sum(len(f) for _, _, f in os.walk(root))
    return dict(root=root, files=n, users=users, passwords=len(VAULT), workflow=wid, demo_pw=DEMO_PW)


def eicar(base):
    """防毒測試檔（EICAR，國際通用、無害的測試字串）：Windows 安全性會立刻跳出警告並隔離，這是正常的。"""
    from .scanner import EICAR
    d = os.path.join(demo_root(base), "防毒測試")
    os.makedirs(d, exist_ok=True)
    z = os.path.join(d, "防毒測試檔_EICAR.zip")
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("eicar.com", EICAR)
    return z


def clear(base):
    root = demo_root(base)
    if os.path.isdir(root):
        shutil.rmtree(root, ignore_errors=True)
    for t in ("zc_password", "zc_job", "zc_workflow_run", "zc_scan_log", "zc_special"):
        base.db.exec("DELETE FROM %s WHERE demo=1" % t)
    for r in base.db.rows("SELECT id FROM zc_workflow WHERE demo=1"):
        base.db.exec("DELETE FROM zc_workflow_run WHERE workflow_id=%s", (r["id"],))
    base.db.exec("DELETE FROM zc_workflow WHERE demo=1")
    users = [r["uid"] for r in base.db.rows("SELECT uid FROM sys_user WHERE demo=1")]
    for u in users:
        base.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (u,))
        base.db.exec("DELETE FROM zc_pref WHERE uid=%s", (u,))
        base.db.exec("DELETE FROM sys_user WHERE uid=%s", (u,))
    base.log("demo_clear", root)
    return dict(users=len(users))
