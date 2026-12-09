"""資料助秘壓縮與解壓縮管理 — 電腦版程式進入點。

桌面版：python main.py（開一個視窗；關閉視窗時資料庫、任務、排程一起停止）
網頁測試：python main.py --web 8780（只開本機伺服器，用瀏覽器開 http://127.0.0.1:8780/?k=dev）
右鍵選單：ZMSArchive.exe --shell extract_smart "檔案"（已開著就交給原本的視窗，沒開就開新視窗並執行）
註冊／移除右鍵選單：--register-shell、--unregister-shell（安裝程式會呼叫）
線上版不需要這個檔案：專案根目錄的 index.html 直接放在 GitHub Pages 就能用。
"""
import json
import os
import sys
import threading

if not os.environ.get("SSL_CERT_FILE"):
    try:
        import certifi
        os.environ["SSL_CERT_FILE"] = certifi.where()
    except Exception:
        pass


def _log_to_file():
    """打包版沒有主控台：錯誤寫到資料夾裡的 app.log。"""
    if getattr(sys, "frozen", False):
        from zc.settings import data_dir
        f = open(os.path.join(data_dir(), "app.log"), "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = f


FILE_TYPES = {
    "archive": ("壓縮檔 (*.zip;*.zipx;*.7z;*.rar;*.tar;*.gz;*.tgz;*.bz2;*.xz;*.zst;*.lz4;*.wim;*.cab;*.iso;*.arj;*.lzh;"
                "*.alz;*.egg;*.001;*.exe)", "所有檔案 (*.*)"),
    "any": ("所有檔案 (*.*)",),
    "media": ("圖片、影片、PDF (*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.tif;*.tiff;*.gif;*.heic;*.mp4;*.mov;*.avi;*.mkv;*.wmv;"
              "*.m4v;*.webm;*.pdf)", "所有檔案 (*.*)"),
    "zcpw": ("密碼庫匯出檔 (*.zcpw)", "所有檔案 (*.*)"),
    "checksum": ("校驗清單 (*.sha256;*.sha1;*.md5;*.sfv;*.txt)", "所有檔案 (*.*)"),
    "backup": ("資料庫備份 (*.sql.gz;*.sql)", "所有檔案 (*.*)"),
}


class NativeApi:
    """電腦功能（選檔、選資料夾、在檔案總管顯示、開網頁、全螢幕）。由伺服器呼叫，不直接給網頁。"""

    def __init__(self):
        self._window = None

    def pick_files(self, kind="any", multiple=True):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=multiple,
                                            file_types=FILE_TYPES.get(kind, FILE_TYPES["any"]))
        return list(r or [])

    def pick_folder(self, start=""):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=start or "")
        return r[0] if r else ""

    def save_dialog(self, name="", start=""):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.SAVE, directory=start or "", save_filename=name or "")
        if isinstance(r, (list, tuple)):
            r = r[0] if r else ""
        return r or ""

    def reveal(self, path):
        import subprocess
        if os.name == "nt":
            if os.path.isfile(path):
                subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
            elif os.path.isdir(path):
                os.startfile(path)
        elif os.path.exists(path):
            subprocess.Popen(["open", "-R", path])
        return True

    def open_url(self, url):
        import webbrowser
        if str(url).startswith(("https://", "http://")):
            webbrowser.open(url)
        return True

    def set_fullscreen(self, on):
        w = self._window
        if bool(getattr(w, "fullscreen", False)) != bool(on):
            w.toggle_fullscreen()
        return True

    def bring_front(self):
        w = self._window
        if os.name == "nt" and _win_restore():
            return
        try:
            w.restore()
        except Exception:
            pass
        try:
            w.show()
            w.on_top = True
            w.on_top = False
        except Exception:
            pass


def _parse_shell(argv):
    if "--shell" not in argv:
        return None
    i = argv.index("--shell")
    action = argv[i + 1] if len(argv) > i + 1 else "open"
    paths = [p for p in argv[i + 2:] if not p.startswith("--")]
    return dict(action=action, paths=paths)


def _win_restore():
    """Windows：把本程式的主視窗從最小化還原並拉到最前面（pywebview 的 restore 在背景執行緒呼叫會失效）。"""
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32
        pid = os.getpid()
        found = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def cb(hwnd, _):
            p = wintypes.DWORD()
            u.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
            if p.value == pid and u.IsWindowVisible(hwnd) and u.GetWindowTextLengthW(hwnd) > 0 and not u.GetWindow(hwnd, 4):
                found.append(hwnd)
            return True
        u.EnumWindows(cb, 0)
        for hwnd in found:
            u.ShowWindow(hwnd, 9 if u.IsIconic(hwnd) else 5)     # SW_RESTORE／SW_SHOW
            u.SetForegroundWindow(hwnd)
        return bool(found)
    except Exception:
        return False


def _forward_to_running(cmd):
    """右鍵選單：程式已經開著 → 交給那個視窗處理。成功回傳 True。"""
    import urllib.request
    from zc.settings import data_dir
    try:
        if os.name == "nt":
            import ctypes
            ctypes.windll.user32.AllowSetForegroundWindow(-1)   # ASFW_ANY：讓開著的視窗可以跳到最前面
        with open(os.path.join(data_dir(), "instance.json"), encoding="utf-8") as f:
            inst = json.load(f)
        req = urllib.request.Request("http://127.0.0.1:%d/api/shell_cmd?k=%s" % (inst["port"], inst["key"]),
                                     data=json.dumps(cmd).encode("utf-8"), method="POST",
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status == 200
    except Exception:
        return False


def run_web(port):
    os.environ.setdefault("ZC_KEY", "dev")
    from zc import server
    server.KEY = os.environ["ZC_KEY"]
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(port)
    print("http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY), flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.stop_database()


def run_desktop(shell_cmd=None):
    from zc import APP_NAME, single
    from zc.settings import data_dir
    if not single.acquire(wait=2.0 if shell_cmd else 10.0):
        if shell_cmd and _forward_to_running(shell_cmd):
            single.activate_existing()
            sys.exit(0)
        if shell_cmd and single.acquire(wait=10.0):   # 舊視窗正在關閉
            pass
        else:
            single.activate_existing()
            sys.exit(0)
    _log_to_file()
    if os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ZMS.Archive")
        except Exception:
            pass
    import webview
    from zc import server
    if shell_cmd:
        import time
        server.STATE["shell"].append(dict(shell_cmd, t=time.time()))
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(None)
    port = srv.server_address[1]
    with open(os.path.join(data_dir(), "instance.json"), "w", encoding="utf-8") as f:
        json.dump(dict(port=port, key=server.KEY, pid=os.getpid()), f)
    url = "http://127.0.0.1:%d/?k=%s" % (port, server.KEY)
    api = NativeApi()
    win = webview.create_window(APP_NAME, url, width=1400, height=880, min_size=(1000, 640),
                                background_color="#f8fafc", text_select=True, maximized=True)
    api._window = win
    server.STATE["native"] = api
    server.STATE["quit"] = lambda: win.destroy()

    def on_drop(e):
        """把檔案總管的檔案拖進視窗：取得完整路徑交給畫面。"""
        files = (e.get("dataTransfer") or {}).get("files") or []
        paths = [f.get("pywebviewFullPath") for f in files if f.get("pywebviewFullPath")]
        if paths:
            win.evaluate_js("window.App && App.onDrop(%s)" % json.dumps(paths, ensure_ascii=False))

    def on_loaded():
        try:
            from webview.dom import DOMEventHandler
            win.dom.document.events.dragover += DOMEventHandler(lambda e: None, True, True)
            win.dom.document.events.drop += DOMEventHandler(on_drop, True, True)
        except Exception:
            import traceback
            traceback.print_exc()

    def on_closed():
        try:
            os.remove(os.path.join(data_dir(), "instance.json"))
        except OSError:
            pass
        srv.shutdown()
        server.stop_database()

    win.events.loaded += on_loaded
    win.events.closed += on_closed
    webview.start(gui="edgechromium" if os.name == "nt" else None, private_mode=False,
                  storage_path=os.path.join(data_dir(), "webview"), debug=bool(os.environ.get("ZC_DEBUG")))
    server.stop_database()
    os._exit(0)


if __name__ == "__main__":
    if "--register-shell" in sys.argv or "--unregister-shell" in sys.argv:
        from zc import shell
        try:
            shell.install() if "--register-shell" in sys.argv else shell.uninstall()
        except Exception:
            pass
        sys.exit(0)
    if "--web" in sys.argv:
        i = sys.argv.index("--web")
        run_web(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 else 8780)
    else:
        run_desktop(_parse_shell(sys.argv))
