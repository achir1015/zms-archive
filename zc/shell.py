"""Windows 檔案總管右鍵選單（只寫目前使用者 HKCU，不需要系統管理員權限）。

* 壓縮檔（.zip .7z .rar …）：「資料助秘：解壓縮」→ 用壓縮管理開啟、智慧解壓縮、解壓縮到這裡、解壓縮到…、檢查完整性、病毒掃描
* 所有檔案與資料夾：「資料助秘：壓縮與掃毒」→ 加入壓縮檔…、壓縮成 ZIP、壓縮成 7Z、病毒掃描、計算校驗碼
Windows 11 的新右鍵選單要「顯示其他選項」（或 Shift＋右鍵）才看得到傳統選單項目；這是 Windows 對未封裝程式的限制。
選多個檔案時，檔案總管會每個檔案各叫一次程式；程式會把 1.5 秒內的呼叫合併成同一個工作。
"""
import os
import sys

from . import APP_ID

ROOT = r"Software\Classes"
ARCHIVE_EXTS = [".zip", ".zipx", ".7z", ".rar", ".tar", ".tgz", ".gz", ".bz2", ".tbz2", ".xz", ".txz", ".zst", ".tzst",
                ".lz4", ".wim", ".cab", ".iso", ".arj", ".lzh", ".alz", ".egg", ".001", ".xar", ".cpio", ".z01"]
EXTRACT_ITEMS = [
    ("01open", "用壓縮管理開啟（瀏覽內容）", "open"),
    ("02smart", "智慧解壓縮（自動建立資料夾）", "extract_smart"),
    ("03here", "解壓縮到這裡", "extract_here"),
    ("04to", "解壓縮到…（選擇資料夾）", "extract_to"),
    ("05test", "檢查完整性", "test"),
    ("06conv", "轉換格式…", "convert"),
    ("07scan", "病毒掃描", "scan"),
]
ADD_ITEMS = [
    ("01add", "加入壓縮檔…（選格式、密碼）", "add"),
    ("02zip", "壓縮成 ZIP", "add_zip"),
    ("03sevenz", "壓縮成 7Z", "add_7z"),
    ("04scan", "病毒掃描", "scan"),
    ("05hash", "計算校驗碼（SHA-256）", "hash"),
]
KEY_EXTRACT = "ZMSArchive.Extract"
KEY_ADD = "ZMSArchive.Add"


def command_base():
    """安裝版：程式本身；開發時：pythonw main.py。"""
    if getattr(sys, "frozen", False):
        return '"%s"' % sys.executable, sys.executable
    exe = sys.executable
    w = os.path.join(os.path.dirname(exe), "pythonw.exe")
    main = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "main.py")
    icon = os.path.join(os.path.dirname(main), "packaging", "icon.ico")
    return '"%s" "%s"' % (w if os.path.isfile(w) else exe, main), icon


def _set(winreg, path, values):
    k = winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, path, 0, winreg.KEY_WRITE)
    for name, val in values.items():
        winreg.SetValueEx(k, name, 0, winreg.REG_SZ, val)
    winreg.CloseKey(k)


def _delete_tree(winreg, path):
    try:
        k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, path, 0, winreg.KEY_ALL_ACCESS)
    except OSError:
        return
    while True:
        try:
            sub = winreg.EnumKey(k, 0)
        except OSError:
            break
        _delete_tree(winreg, path + "\\" + sub)
    winreg.CloseKey(k)
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, path)
    except OSError:
        pass


def install():
    if os.name != "nt":
        raise RuntimeError("右鍵選單目前只支援 Windows（macOS 版會改用「快速動作」）")
    import winreg
    cmd, icon = command_base()
    # 子選單本體（放在共用位置，各副檔名用 ExtendedSubCommandsKey 指過來）
    for key, items in ((KEY_EXTRACT, EXTRACT_ITEMS), (KEY_ADD, ADD_ITEMS)):
        _delete_tree(winreg, ROOT + "\\" + key)
        for sub, label, action in items:
            base = r"%s\%s\shell\%s" % (ROOT, key, sub)
            _set(winreg, base, {"MUIVerb": label, "Icon": icon})
            _set(winreg, base + r"\command", {"": '%s --shell %s "%%1"' % (cmd, action)})
    for ext in ARCHIVE_EXTS:
        p = r"%s\SystemFileAssociations\%s\shell\%s" % (ROOT, ext, APP_ID)
        _set(winreg, p, {"MUIVerb": "資料助秘：解壓縮", "Icon": icon, "ExtendedSubCommandsKey": KEY_EXTRACT})
    for base in (r"%s\*\shell\%s" % (ROOT, APP_ID + "Add"), r"%s\Directory\shell\%s" % (ROOT, APP_ID + "Add")):
        _set(winreg, base, {"MUIVerb": "資料助秘：壓縮與掃毒", "Icon": icon, "ExtendedSubCommandsKey": KEY_ADD})
    _notify()
    return True


def uninstall():
    if os.name != "nt":
        return False
    import winreg
    for ext in ARCHIVE_EXTS:
        _delete_tree(winreg, r"%s\SystemFileAssociations\%s\shell\%s" % (ROOT, ext, APP_ID))
    _delete_tree(winreg, r"%s\*\shell\%s" % (ROOT, APP_ID + "Add"))
    _delete_tree(winreg, r"%s\Directory\shell\%s" % (ROOT, APP_ID + "Add"))
    _delete_tree(winreg, ROOT + "\\" + KEY_EXTRACT)
    _delete_tree(winreg, ROOT + "\\" + KEY_ADD)
    _notify()
    return True


def installed():
    if os.name != "nt":
        return False
    import winreg
    try:
        k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"%s\SystemFileAssociations\.zip\shell\%s" % (ROOT, APP_ID))
        winreg.CloseKey(k)
        k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"%s\%s\shell\02smart\command" % (ROOT, KEY_EXTRACT))
        val = winreg.QueryValue(k, "")
        winreg.CloseKey(k)
        return command_base()[0] in val
    except OSError:
        return False


def _notify():
    try:
        import ctypes
        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)     # SHCNE_ASSOCCHANGED
    except Exception:
        pass
