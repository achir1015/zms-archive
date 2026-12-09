"""本機網頁伺服器：程式畫面（和線上版同一份網頁）＋ JSON API。

只聽 127.0.0.1；每次開程式產生一組金鑰（KEY），API 要帶（網址 ?k= 或標頭 X-Key），
避免電腦上其他網頁偷連。登入後另有工作階段代號（X-Session）。
"""
import datetime
import json
import mimetypes
import os
import secrets
import shutil
import tempfile
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import APP_NAME, APP_VERSION, CREDIT, maintenance
from . import engine as E
from . import scanner as S
from .core import Base, BizError
from .jobs import MANAGER
from .seed import FUNCS, ROLES
from .settings import data_dir, program_dir, resource_dir

KEY = os.environ.get("ZC_KEY") or secrets.token_urlsafe(18)
STATE = {"db": None, "st": None, "ready": False, "error": "", "native": None, "shell": [], "sched": None}
SESSIONS = {}
SITE = os.path.join(resource_dir(), "site")
if not os.path.isdir(SITE):
    SITE = program_dir()
SITE_ALLOW = ("index.html", "manifest.webmanifest", "favicon.ico", "version.json", "css/", "js/", "vendor/", "icons/",
              "assets/")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/wasm", ".wasm")


class ApiError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def _sess(h, q):
    sid = h.headers.get("X-Session") or q.get("s", "")
    a = SESSIONS.get(sid)
    if not a or not a.user:
        raise ApiError("請先登入", 401)
    return a


def _need_ready():
    if not STATE["ready"]:
        raise ApiError(STATE["error"] or "資料庫啟動中，請稍候…", 503)


def _user_info(a):
    return dict(uid=a.uid, name=a.user["name"], role=a.user["role"], dept=a.user["dept"], is_admin=bool(a.user["is_admin"]),
                perms={f[0]: a.level(f[0]) for f in FUNCS})


def _new_session(a):
    sid = secrets.token_urlsafe(18)
    a.pwcache = {}
    SESSIONS[sid] = a
    st = STATE["st"]
    if st:
        st.last_user = a.uid
        st.save()
    return sid


# ==================================================================== 登入與帳號
def api_state(h, q, body):
    a = SESSIONS.get(h.headers.get("X-Session") or "")
    out = dict(ready=STATE["ready"], error=STATE["error"], app=APP_NAME, version=APP_VERSION, credit=CREDIT,
               native=bool(STATE["native"]), funcs=[dict(id=f[0], name=f[1], desc=f[2]) for f in FUNCS],
               roles=ROLES, last_user=STATE["st"].last_user if STATE["st"] else "")
    if STATE["ready"]:
        b = Base(STATE["db"])
        out["has_users"] = b.has_users()
        out["company"] = dict(name=b.company().get("name", ""))
        out["remember_user"] = _remember_read()[0]
    if a and a.user:
        out["user"] = _user_info(a)
    return out


def _remember_file():
    return os.path.join(data_dir(), "remember.json")


def _remember_read():
    try:
        with open(_remember_file(), encoding="utf-8") as f:
            o = json.load(f)
        return o.get("uid", ""), o.get("token", "")
    except Exception:
        return "", ""


def api_setup(h, q, body):
    _need_ready()
    Base(STATE["db"]).create_first_admin(body.get("uid"), body.get("name"), body.get("pw"))
    return api_login(h, q, body)


def api_login(h, q, body):
    _need_ready()
    a = Base(STATE["db"])
    a.login(body.get("uid"), body.get("pw"))
    if body.get("remember"):
        with open(_remember_file(), "w", encoding="utf-8") as f:
            json.dump(dict(uid=a.uid, token=a.remember_token()), f)
    return dict(session=_new_session(a), user=_user_info(a))


def api_login_auto(h, q, body):
    """「這台電腦記住我」：右鍵選單叫出程式時免再輸入密碼。"""
    _need_ready()
    uid, tok = _remember_read()
    if not uid:
        raise BizError("沒有記住的帳號")
    a = Base(STATE["db"])
    try:
        a.login_token(uid, tok)
    except BizError:
        try:
            os.remove(_remember_file())
        except OSError:
            pass
        raise
    return dict(session=_new_session(a), user=_user_info(a))


def api_logout(h, q, body):
    a = SESSIONS.pop(h.headers.get("X-Session") or "", None)
    if a:
        if body.get("forget"):
            a.forget_token()
            try:
                os.remove(_remember_file())
            except OSError:
                pass
        a.logout()
    return {}


def api_password(h, q, body):
    _sess(h, q).change_password(body.get("old"), body.get("new"))
    return {}


def api_users(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.users()
    for r in rows:
        r["last_login"] = r["last_login"].strftime("%Y-%m-%d %H:%M") if r["last_login"] else ""
    return rows


def api_user_save(h, q, body):
    _sess(h, q).save_user(body.get("uid"), body.get("name"), body.get("role", ""), body.get("is_admin"),
                          body.get("active", 1), body.get("perms") or {}, pw=body.get("pw") or None,
                          is_new=body.get("is_new"), dept=body.get("dept", ""))
    return {}


def api_user_delete(h, q, body):
    _sess(h, q).delete_user(body.get("uid"))
    return {}


def api_audit(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.audit(400)
    for r in rows:
        r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
    return rows


def api_company(h, q, body):
    a = _sess(h, q)
    if body:
        a.save_company(body.get("name"), body.get("out_dir"), body.get("options"))
        o = a.options()
        if o.get("sevenzip_path"):
            os.environ["ZC_7Z"] = o["sevenzip_path"]
        E.reset_tools()
    c = a.company()
    return dict(name=c.get("name", ""), out_dir=c.get("out_dir", ""), default_out=a.out_dir(), options=a.options())


def api_pref(h, q, body):
    return _sess(h, q).pref(body or None)


def api_stats(h, q, body):
    a = _sess(h, q)
    return dict(a.stats(), live=len([j for j in MANAGER.list(a.uid) if j["status"] in ("queued", "running")]))


# ==================================================================== 引擎、格式
def api_engines(h, q, body):
    from . import shell, special
    _sess(h, q)
    return dict(engine=E.engines(), scanner=S.status(), special=special.tools_status(), shell=shell.installed(),
                formats=[dict(id=k, name=v[0], ext=v[1], create=v[2] or (k == "rar" and bool(E.find_rar()["rar"]))
                              or (k == "wim" and bool(E.find_7z())), encrypt=v[3], desc=v[4])
                         for k, v in E.FORMATS.items()], levels=E.LEVELS)


# ==================================================================== 瀏覽壓縮包
def _pw_for(a, path, body):
    pw = body.get("password")
    if pw:
        a.pwcache[path] = pw
        return pw
    return a.pwcache.get(path)


def api_arc_info(h, q, body):
    a = _sess(h, q)
    a.need("ARC", 1)
    path = body.get("path") or ""
    pw = _pw_for(a, path, body)
    try:
        inf = E.info(path, pw, body.get("encoding") or "auto")
    except E.EngineError as e:
        raise BizError(str(e))
    if inf.get("need_password") and not pw and body.get("try_vault", True):
        hit = _vault_find(a, path)
        if hit:
            inf = E.info(path, hit[1], body.get("encoding") or "auto")
            inf["password_from"] = "密碼庫：%s" % (hit[2] or "（未命名）")
    elif inf.get("encrypted") and not pw and body.get("try_vault", True):
        hit = _vault_find(a, path)
        if hit:
            inf["password_from"] = "密碼庫：%s" % (hit[2] or "（未命名）")
    inf["password_set"] = bool(a.pwcache.get(path))
    a.log("arc_open", os.path.basename(path))
    return inf


def _vault_find(a, path):
    cands = a.pw_candidates()
    tried = []
    for pid, pw in cands:
        tried.append(pid)
        if E.check_password(path, pw):
            a.pw_used(tried, pid, os.path.basename(path))
            a.pwcache[path] = pw
            r = a.db.row("SELECT label FROM zc_password WHERE id=%s", (pid,))
            return pid, pw, r["label"] if r else ""
    a.pw_used(tried)
    return None


def api_arc_password(h, q, body):
    """瀏覽時輸入密碼：正確就記在這次登入（並依設定收錄到密碼庫）。"""
    a = _sess(h, q)
    path, pw = body.get("path") or "", body.get("password") or ""
    if not E.check_password(path, pw):
        raise BizError("密碼不正確")
    a.pwcache[path] = pw
    saved = False
    if a.options().get("auto_save_password", True) and a.can("PWD", 1):
        a.pw_save(None, pw, E.archive_stem(path), "自動收錄", False, False, "auto", os.path.basename(path))
        saved = True
    return dict(ok=True, saved=saved)


def api_arc_preview(h, q, body):
    from . import tools
    a = _sess(h, q)
    path = body.get("path") or ""
    try:
        return tools.preview(path, body.get("name"), a.pwcache.get(path), body.get("encoding") or "auto")
    except E.PasswordError as e:
        raise BizError(str(e))
    except E.EngineError as e:
        raise BizError(str(e))


def api_arc_copy(h, q, body):
    """提取所選檔案到暫存資料夾，放到 Windows 剪貼簿（檔案總管按 Ctrl+V 貼上）。"""
    from . import tools
    a = _sess(h, q)
    a.need("ARC", 1)
    path = body.get("path") or ""
    d, items = tools.temp_extract(path, body.get("members") or [], a.pwcache.get(path), body.get("encoding") or "auto")
    if a.options().get("scan_after_extract", True):
        res = S.scan([d], tuple(a.options().get("engines") or ()), phase="after_extract")
        a.scan_log("after_extract", path + "（複製到剪貼簿）", res)
        if res["status"] == "infected":
            shutil.rmtree(d, ignore_errors=True)
            raise BizError("選取的檔案裡發現病毒或木馬，已刪除暫存檔，沒有複製到剪貼簿")
    n = tools.copy_to_clipboard(items)
    a.log("arc_copy", os.path.basename(path), "%d 項" % n)
    return dict(count=n)


def api_arc_open(h, q, body):
    """用電腦預設程式開啟包內的一個檔案（先解到暫存資料夾並掃毒；程式檔不允許直接開啟）。"""
    from . import tools
    a = _sess(h, q)
    a.need("ARC", 1)
    path, name = body.get("path") or "", body.get("name") or ""
    if os.path.splitext(name)[1].lower() in S.EXEC_EXT:
        raise BizError("為了安全，程式和腳本（%s）不能直接從壓縮包開啟，請先解壓縮並掃毒" % os.path.splitext(name)[1])
    d, items = tools.temp_extract(path, [name], a.pwcache.get(path), body.get("encoding") or "auto")
    res = S.scan(items, tuple(a.options().get("engines") or ()), phase="after_extract")
    if res["status"] == "infected":
        shutil.rmtree(d, ignore_errors=True)
        a.scan_log("after_extract", path + "：" + name, res, action="deleted")
        raise BizError("這個檔案有病毒或木馬，已刪除暫存檔")
    if items and os.name == "nt":
        os.startfile(items[0])
    return dict(path=items[0] if items else "")


def api_zip_edit(h, q, body):
    a = _sess(h, q)
    a.need("ARC", 2)
    path = body.get("path") or ""
    add = body.get("add") or []
    if add and a.options().get("scan_before_compress", True):
        res = S.scan(add, tuple(a.options().get("engines") or ()), phase="before_compress")
        a.scan_log("before_compress", "ZIP 編輯加入：" + "；".join(add)[:400], res)
        if res["status"] == "infected":
            raise BizError("要加入的檔案裡發現病毒或木馬，已停止")
    try:
        r = E.zip_edit(path, a.pwcache.get(path), add, body.get("add_to") or "", body.get("delete"),
                       body.get("rename"), body.get("mkdir"), body.get("encoding") or "auto")
    except E.EngineError as e:
        raise BizError(str(e))
    a.log("zip_edit", os.path.basename(path), json.dumps({k: body.get(k) for k in ("add", "delete", "rename", "mkdir")},
                                                         ensure_ascii=False)[:900])
    return r


# ==================================================================== 任務
def api_job_submit(h, q, body):
    """送出一個或多個任務：{kind, spec} 或 {jobs:[{kind, spec}]}。"""
    a = _sess(h, q)
    items = body.get("jobs") or [dict(kind=body.get("kind"), spec=body.get("spec") or {})]
    ids = []
    for it in items:
        spec = dict(it.get("spec") or {})
        if it.get("kind") in ("extract", "convert", "test", "repair") and not spec.get("password"):
            cached = a.pwcache.get(spec.get("src", ""))
            if cached:
                spec["password"] = cached
        ids.append(MANAGER.submit(a, it.get("kind"), spec))
    return dict(ids=ids)


def api_jobs(h, q, body):
    a = _sess(h, q)
    return MANAGER.list(a.uid, all_users=a.can("SYS", 1) and q.get("all") == "1")


def api_job_cancel(h, q, body):
    _sess(h, q)
    MANAGER.cancel(body.get("id"))
    return {}


def api_job_retry(h, q, body):
    a = _sess(h, q)
    patch = body.get("patch") or {}
    return dict(id=MANAGER.retry(a, body.get("id"), patch))


def api_job_decide(h, q, body):
    a = _sess(h, q)
    return dict(note=MANAGER.decide(a, body.get("id"), body.get("action")))


def api_job_remove(h, q, body):
    a = _sess(h, q)
    for jid in body.get("ids") or [body.get("id")]:
        MANAGER.remove(jid)
    if body.get("finished"):
        MANAGER.clear_finished(a.uid)
    return {}


def api_job_history(h, q, body):
    a = _sess(h, q)
    p = dict(q, **(body or {}))
    return a.jobs(int(p.get("limit") or 200), p.get("kind") or "", p.get("status") or "")


# ==================================================================== 工具箱
def api_hash(h, q, body):
    from . import tools
    _sess(h, q)
    return tools.hash_paths(body.get("paths") or [], tuple(body.get("algos") or ("crc32", "md5", "sha256")))


def api_hash_save(h, q, body):
    from . import tools
    a = _sess(h, q)
    rows = body.get("rows") or []
    algo = body.get("algo") or "sha256"
    if not rows:
        raise BizError("沒有校驗結果")
    out = body.get("out") or os.path.join(os.path.dirname(rows[0]["path"]), "校驗碼.%s" % algo)
    tools.write_checksum_file(rows, algo, out)
    if STATE["native"]:
        STATE["native"].reveal(out)
    a.log("hash_save", out)
    return dict(path=out)


def api_hash_verify(h, q, body):
    from . import tools
    _sess(h, q)
    return tools.verify_checksum_file(body.get("path") or "")


def api_compare(h, q, body):
    from . import tools
    a = _sess(h, q)
    l, r = body.get("left") or "", body.get("right") or ""
    try:
        return tools.compare(l, r, body.get("pw_left") or a.pwcache.get(l), body.get("pw_right") or a.pwcache.get(r),
                             bool(body.get("strip_top")))
    except E.EngineError as e:
        raise BizError(str(e))


def api_search(h, q, body):
    from . import tools
    a = _sess(h, q)
    a.need("ARC", 1)
    pws = [p for _, p in a.pw_candidates(200)]
    try:
        return tools.search(body.get("roots") or [], body.get("pattern"), bool(body.get("content")),
                            body.get("recursive", True), pws)
    except E.EngineError as e:
        raise BizError(str(e))


# ==================================================================== 密碼庫
def api_pw_list(h, q, body):
    a = _sess(h, q)
    p = dict(q, **(body or {}))
    return dict(rows=a.pw_list(p.get("q") or "", p.get("category") or ""), categories=a.pw_categories(),
                can_shared=a.can("PWD", 2))


def api_pw_save(h, q, body):
    a = _sess(h, q)
    return dict(id=a.pw_save(body.get("id"), body.get("password"), body.get("label", ""), body.get("category") or "一般",
                             body.get("favorite"), body.get("shared")))


def api_pw_delete(h, q, body):
    return dict(n=_sess(h, q).pw_delete(body.get("ids") or []))


def api_pw_reveal(h, q, body):
    return dict(password=_sess(h, q).pw_reveal(body.get("id")))


def api_pw_fav(h, q, body):
    _sess(h, q).pw_favorite(body.get("id"), body.get("on"))
    return {}


def api_pw_generate(h, q, body):
    from . import vault
    _sess(h, q)
    pw = vault.generate(int(body.get("length") or 16), body.get("symbols", True))
    return dict(password=pw, strength=vault.strength(pw))


def api_pw_export(h, q, body):
    a = _sess(h, q)
    blob, n = a.pw_export(body.get("password") or "", body.get("ids"))
    path = os.path.join(a.out_dir(), "密碼庫備份-%s.zcpw" % datetime.datetime.now().strftime("%Y%m%d-%H%M"))
    with open(path, "w", encoding="utf-8") as f:
        f.write(blob)
    if STATE["native"]:
        STATE["native"].reveal(path)
    return dict(path=path, count=n)


def api_pw_import(h, q, body):
    a = _sess(h, q)
    p = body.get("path") or ""
    text = body.get("text")
    if not text:
        if not os.path.isfile(p):
            raise BizError("找不到匯出檔")
        with open(p, encoding="utf-8") as f:
            text = f.read()
    return a.pw_import(text, body.get("password") or "")


# ==================================================================== 防毒中心
def api_scan_status(h, q, body):
    a = _sess(h, q)
    o = a.options()
    return dict(S.status(), policy={k: o[k] for k in ("scan_before_compress", "scan_before_extract",
                                                      "scan_after_extract", "block_suspicious", "engines")},
                can_edit=a.can("SCAN", 2))


def api_scan_policy(h, q, body):
    return _sess(h, q).save_scan_policy(body or {})


def api_scan_logs(h, q, body):
    a = _sess(h, q)
    return a.scan_logs(int(q.get("limit") or body.get("limit") or 200), q.get("status") or body.get("status") or "")


def api_kicom_update(h, q, body):
    a = _sess(h, q)
    a.need("SCAN", 2)
    try:
        r = S.kicom_update()
    except Exception as e:
        raise BizError(str(e))
    a.log("kicom_update", "", json.dumps(r, ensure_ascii=False, default=str)[:300])
    return dict(r, db=S.kicom_db_info())


def api_quarantine(h, q, body):
    a = _sess(h, q)
    a.need("SCAN", 1)
    return S.quarantine_list()


def api_quarantine_act(h, q, body):
    a = _sess(h, q)
    a.need("SCAN", 2)
    qd = S.quarantine_dir()
    out = []
    for i in body.get("ids") or []:
        p = os.path.join(qd, os.path.basename(i))
        if not os.path.isfile(p):
            continue
        if body.get("action") == "restore":
            out.append(S.restore(p))
        else:
            os.remove(p)
            out.append(i)
    a.log("quarantine_" + (body.get("action") or "delete"), "", "%d 個" % len(out))
    return dict(done=out)


# ==================================================================== 特殊壓縮
def api_special_presets(h, q, body):
    from . import special
    _sess(h, q)
    return dict(presets=special.PRESETS, tools=special.tools_status())


def api_special_expand(h, q, body):
    from . import special
    _sess(h, q)
    files = special.expand(body.get("paths") or [])
    return [dict(path=f, kind=special.kind_of(f), size=os.path.getsize(f)) for f in files[:3000]]


def api_special_rows(h, q, body):
    a = _sess(h, q)
    return a.special_rows(q.get("batch") or body.get("batch") or "")


def api_special_batches(h, q, body):
    a = _sess(h, q)
    rows = a.special_batches()
    for r in rows:
        r["at"] = r["at"].strftime("%Y-%m-%d %H:%M") if r["at"] else ""
        for k in ("ok", "bad", "insz", "outsz"):
            r[k] = int(r[k] or 0)
    return rows


def api_special_retry(h, q, body):
    a = _sess(h, q)
    ids = [int(i) for i in body.get("ids") or []]
    if not ids:
        raise BizError("請選擇要重試的檔案")
    r = a.db.row("SELECT batch FROM zc_special WHERE id=%s AND uid=%s", (ids[0], a.uid))
    if not r:
        raise BizError("找不到這筆紀錄")
    spec = dict(batch=r["batch"], retry_ids=ids, dest=body.get("dest") or "", title="重試特殊壓縮 %d 個檔案" % len(ids))
    for k in ("image", "video", "pdf"):
        if body.get(k):
            spec[k] = body[k]
    return dict(id=MANAGER.submit(a, "special", spec))


# ==================================================================== 工作流程
def api_workflows(h, q, body):
    from . import workflows
    a = _sess(h, q)
    rows = a.workflows()
    for r in rows:
        r["running"] = bool(workflows.RUNNING.get(r["id"]))
    return dict(rows=rows, can_edit=a.can("FLOW", 2), step_names=workflows.STEP_NAMES)


def api_workflow_save(h, q, body):
    return dict(id=_sess(h, q).workflow_save(body.get("id"), body.get("name"), body.get("source"), body.get("steps") or [],
                                             body.get("trigger"), body.get("enabled", True)))


def api_workflow_delete(h, q, body):
    _sess(h, q).workflow_delete(body.get("id"))
    return {}


def api_workflow_run(h, q, body):
    from . import workflows
    a = _sess(h, q)
    a.need("FLOW", 1)
    wf = next((w for w in a.workflows() if w["id"] == int(body.get("id"))), None)
    if not wf:
        raise BizError("找不到這個工作流程")
    workflows.run_async(a, wf, "手動執行（%s）" % a.user["name"])
    return {}


def api_workflow_runs(h, q, body):
    a = _sess(h, q)
    a.need("FLOW", 1)
    return a.workflow_runs(int(q.get("id") or body.get("id")), 50)


# ==================================================================== 右鍵選單
def api_shell_status(h, q, body):
    from . import shell
    _sess(h, q)
    return dict(installed=shell.installed(), supported=os.name == "nt")


def api_shell_install(h, q, body):
    from . import shell
    a = _sess(h, q)
    a.need("SYS", 1)
    try:
        if body.get("on", True):
            shell.install()
        else:
            shell.uninstall()
    except Exception as e:
        raise BizError(str(e))
    a.log("shell_" + ("on" if body.get("on", True) else "off"))
    return dict(installed=shell.installed())


def api_shell_cmd(h, q, body):
    """另一個程式實例（右鍵選單叫的）把動作交給已開著的視窗。"""
    STATE["shell"].append(dict(action=body.get("action"), paths=body.get("paths") or [], t=time.time()))
    if STATE["native"]:
        try:
            STATE["native"].bring_front()
        except Exception:
            pass
    return {}


def api_shell_poll(h, q, body):
    """畫面每秒來拿右鍵動作：同一種動作 1.5 秒內的多個檔案合併成一批。"""
    now = time.time()
    pend = STATE["shell"]
    if not pend or now - max(x["t"] for x in pend) < 1.5:
        return []
    STATE["shell"] = []
    groups = {}
    for x in pend:
        g = groups.setdefault(x["action"], [])
        for p in x["paths"]:
            if p not in g:
                g.append(p)
    return [dict(action=k, paths=v) for k, v in groups.items()]


# ==================================================================== 檔案、電腦功能
def api_path_info(h, q, body):
    _sess(h, q)
    out = []
    for p in body.get("paths") or []:
        if os.path.isdir(p):
            out.append(dict(path=p, type="dir", name=os.path.basename(p.rstrip("\\/")) or p))
        elif os.path.isfile(p):
            out.append(dict(path=p, type="archive" if E.is_archive_name(p) else "file", name=os.path.basename(p),
                            size=os.path.getsize(p)))
    return out


def api_fs_list(h, q, body):
    """雙欄檔案瀏覽：列出資料夾內容（磁碟機清單 path 空白）。"""
    _sess(h, q)
    p = body.get("path") or ""
    if not p:
        if os.name == "nt":
            import string
            drives = ["%s:\\" % d for d in string.ascii_uppercase if os.path.exists("%s:\\" % d)]
            home = os.path.expanduser("~")
            fav = [dict(name="桌面", path=os.path.join(home, "Desktop"), type="dir"),
                   dict(name="文件", path=os.path.join(home, "Documents"), type="dir"),
                   dict(name="下載", path=os.path.join(home, "Downloads"), type="dir")]
            return dict(path="", parent="", items=[f for f in fav if os.path.isdir(f["path"])] +
                        [dict(name=d, path=d, type="drive") for d in drives])
        p = "/"
    if not os.path.isdir(p):
        raise BizError("找不到資料夾：%s" % p)
    items = []
    try:
        names = os.listdir(p)
    except PermissionError:
        raise BizError("沒有權限開啟這個資料夾")
    for n in names:
        fp = os.path.join(p, n)
        try:
            st = os.stat(fp)
        except OSError:
            continue
        isdir = os.path.isdir(fp)
        if n.startswith((".zc-", "$")) or n.lower() in ("desktop.ini", "thumbs.db"):
            continue
        items.append(dict(name=n, path=fp, type="dir" if isdir else ("archive" if E.is_archive_name(n) else "file"),
                          size=0 if isdir else st.st_size,
                          mtime=time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime))))
    items.sort(key=lambda x: (x["type"] != "dir", x["name"].lower()))
    parent = os.path.dirname(p.rstrip("\\/"))
    if parent == p or (os.name == "nt" and len(p.rstrip("\\")) <= 2):
        parent = ""
    return dict(path=p, parent=parent, items=items)


def _safe_name(name, default):
    name = os.path.basename(str(name or "").strip()) or default
    for ch in '<>:"/\\|?*':
        name = name.replace(ch, "_")
    return name[:120]


def api_save_file(h, q, body):
    a = _sess(h, q)
    name = _safe_name(body.get("name"), "匯出.csv")
    path = E.unique_path(os.path.join(a.out_dir(), name))
    if body.get("b64"):
        import base64
        with open(path, "wb") as f:
            f.write(base64.b64decode(body["b64"]))
    else:
        with open(path, "w", encoding="utf-8-sig" if name.lower().endswith(".csv") else "utf-8", newline="") as f:
            f.write(body.get("text") or "")
    a.log("save_file", os.path.basename(path))
    if body.get("reveal", True) and STATE["native"]:
        STATE["native"].reveal(path)
    return dict(path=path)


def api_native(h, q, body):
    what = body.get("what")
    if what not in ("open_url", "fullscreen"):
        _sess(h, q)
    nat = STATE["native"]
    if not nat:
        raise BizError("這個功能只有電腦版才有")
    if what == "pick_file":
        return nat.pick_files(body.get("kind") or "any", bool(body.get("multiple", True)))
    if what == "pick_folder":
        return nat.pick_folder(body.get("start") or "")
    if what == "save_dialog":
        return nat.save_dialog(body.get("name") or "", body.get("start") or "")
    if what == "reveal":
        return nat.reveal(body.get("path") or "")
    if what == "open_path":
        p = body.get("path") or ""
        if os.path.isdir(p) and os.name == "nt":
            os.startfile(p)
            return True
        return nat.reveal(p)
    if what == "open_url":
        return nat.open_url(body.get("url") or "")
    if what == "fullscreen":
        return nat.set_fullscreen(bool(body.get("on")))
    raise BizError("沒有這個功能")


# ==================================================================== 系統
def api_update_check(h, q, body):
    import urllib.error
    try:
        info = maintenance.check_update()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return dict(latest=True, info=None, current=APP_VERSION,
                        note="目前還沒有發佈到網路上的新版本，您使用的就是最新版。")
        raise ApiError("無法連到更新伺服器：%s" % e)
    except Exception as e:
        raise ApiError("無法連到更新伺服器：%s" % e)
    return dict(latest=info is None, info=info, current=APP_VERSION)


def api_update_install(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    info = maintenance.check_update()
    if not info or not info.get("name"):
        raise ApiError("找不到可以自動安裝的新版本，請到發佈頁下載")
    path = maintenance.download(info["url"])
    MANAGER.stop_all()
    maintenance.launch_installer(path)
    threading.Timer(1.5, lambda: STATE.get("quit") and STATE["quit"]()).start()
    return dict(ok=True)


def api_backup(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    folder = body.get("folder") or a.out_dir()
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
    path = os.path.join(folder, "壓縮管理備份-%s.sql.gz" % stamp)
    maintenance.backup(STATE["st"], path)
    a.log("backup", "", path)
    if STATE["native"]:
        STATE["native"].reveal(path)
    return dict(paths=[path])


def api_restore(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    p = body.get("path") or ""
    if not os.path.isfile(p):
        raise BizError("找不到備份檔")
    maintenance.restore(STATE["st"], p)
    a.log("restore", STATE["st"].database, p)
    return dict(target="壓縮管理資料庫")


def api_shortcut(h, q, body):
    try:
        maintenance.create_desktop_shortcut()
    except RuntimeError as e:
        raise BizError(str(e))
    return {}


def api_demo_make(h, q, body):
    from . import demo
    a = _sess(h, q)
    a.need("SYS")
    r = demo.make(a)
    if STATE["native"]:
        STATE["native"].reveal(r["root"])
    return r


def api_demo_clear(h, q, body):
    from . import demo
    a = _sess(h, q)
    a.need("SYS")
    return demo.clear(a)


def api_demo_eicar(h, q, body):
    from . import demo
    a = _sess(h, q)
    a.need("SCAN", 1)
    p = demo.eicar(a)
    return dict(path=p, exists=os.path.isfile(p))


ROUTES = {n[4:]: f for n, f in globals().items() if n.startswith("api_") and callable(f)}
GET_OK = {"state", "users", "audit", "company", "pref", "stats", "engines", "jobs", "job_history", "pw_list",
          "scan_status", "scan_logs", "quarantine", "special_presets", "special_rows", "special_batches", "workflows",
          "workflow_runs", "shell_status", "shell_poll", "update_check"}
NO_LOG = {"shell_cmd"}       # 用金鑰就能呼叫（另一個程式實例）


# ==================================================================== HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ZMSArchive"

    def log_message(self, *a):
        pass

    def _q(self):
        u = urllib.parse.urlsplit(self.path)
        return u.path, {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}

    def _send(self, code, data, ctype="application/json; charset=utf-8"):
        if not isinstance(data, (bytes, bytearray)):
            data = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def _key_ok(self, q):
        return (self.headers.get("X-Key") or q.get("k")) == KEY

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path, q = self._q()
        if path.startswith("/api/"):
            return self._api(path[5:], q, None)
        return self._static(path)

    def do_POST(self):
        path, q = self._q()
        if not path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        return self._api(path[5:], q, raw, post=True)

    def _api(self, name, q, raw, post=False):
        if not self._key_ok(q):
            return self._send(403, {"ok": False, "error": "金鑰不正確"})
        f = ROUTES.get(name)
        if not f or (not post and name not in GET_OK):
            return self._send(404, {"ok": False, "error": "沒有這個功能：" + name})
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
            res = f(self, q, body)
            if STATE["db"]:
                STATE["db"].close()
            return self._send(200, {"ok": True, "data": res})
        except ApiError as e:
            return self._send(e.code, {"ok": False, "error": str(e)})
        except (BizError, E.EngineError) as e:
            return self._send(400, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"ok": False, "error": "程式錯誤：%s" % e})

    def _static(self, path):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        if not (rel in SITE_ALLOW or any(rel.startswith(p) for p in SITE_ALLOW if p.endswith("/"))):
            return self._send(404, b"not found", "text/plain")
        fp = os.path.normpath(os.path.join(SITE, rel))
        if not fp.startswith(os.path.normpath(SITE)) or not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(fp, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


DESKTOP_PORT = 47891     # 固定連接埠：網址不變，視窗內的設定（教學看過、上次的壓縮格式）才會保留


def serve(port=0):
    if port is None:
        try:
            srv = Server(("127.0.0.1", DESKTOP_PORT), Handler)
        except OSError:
            srv = Server(("127.0.0.1", 0), Handler)       # 被別的程式佔走 → 隨機
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv
    srv = Server(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def start_database(st=None):
    """啟動內建資料庫並建表、啟動任務佇列與工作流程排程器（在背景執行緒呼叫）。"""
    from .database import DB
    from .dbserver import LocalDatabaseServer
    from .settings import Settings
    try:
        S._kicom_env()
        st = st or Settings.load()
        STATE["st"] = st
        if st.mode == "embedded":
            srv = LocalDatabaseServer(st)
            STATE["dbserver"] = srv
            srv.start()
            st.save()
        db = DB(st)
        db.prepare()
        db.close()
        o = Base(db).options()
        if o.get("sevenzip_path"):
            os.environ["ZC_7Z"] = o["sevenzip_path"]
        MANAGER.start(int(o.get("workers") or 2))
        from .workflows import Scheduler
        from .database import DB as _DB
        sch = Scheduler(_DB(st))
        sch.start()
        STATE["sched"] = sch
        STATE["db"], STATE["ready"] = db, True
        _cleanup_temp()
    except Exception as e:
        traceback.print_exc()
        STATE["error"] = "資料庫啟動失敗：%s" % e


def _cleanup_temp():
    """清掉上次留下的暫存資料夾（複製到剪貼簿、預覽開啟用的）——超過一天的才刪。"""
    t = tempfile.gettempdir()
    try:
        for n in os.listdir(t):
            if n.startswith(("zc-clip-", "zc-conv-", "zc-7z-", "zc-bt-", "zc-kc-", "zc-span-")):
                p = os.path.join(t, n)
                if time.time() - os.path.getmtime(p) > 86400:
                    shutil.rmtree(p, ignore_errors=True) if os.path.isdir(p) else os.remove(p)
    except Exception:
        pass


def stop_database():
    MANAGER.stop_all()
    if STATE.get("sched"):
        STATE["sched"].stop.set()
    srv = STATE.get("dbserver")
    if srv:
        srv.stop()
