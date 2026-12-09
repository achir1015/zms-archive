"""背景任務：解壓縮、壓縮、轉換、測試、修復取回、掃毒、特殊壓縮。

每個任務：排隊 → 執行（即時進度）→ 完成／失敗／需要處理（需要密碼、掃毒擋下、解壓後發現病毒）。
需要處理的任務由畫面讓使用者選擇（輸入密碼重試、刪除、隔離、保留、強制處理）。
同一套執行函式也給工作流程使用（run_extract、run_compress…）。
"""
import json
import os
import queue
import shutil
import threading
import time
import traceback

from . import engine as E
from . import scanner as S
from .core import Base, BizError

KIND_NAMES = {"extract": "解壓縮", "compress": "壓縮", "convert": "格式轉換", "test": "檢查完整性",
              "repair": "修復取回", "scan": "病毒掃描", "special": "特殊壓縮"}


class NeedAction(Exception):
    """任務停下來等使用者決定（status：need_password、blocked、infected）。"""

    def __init__(self, status, message, result=None):
        super().__init__(message)
        self.status, self.message, self.result = status, message, result or {}


class Ctx:
    """執行環境：使用者（權限、密碼庫、紀錄）、取消、進度。"""

    def __init__(self, base, cancel=None, progress=None, job_id=0):
        self.b = base
        self.cancel = cancel or threading.Event()
        self.progress = progress or (lambda *a: None)
        self.job_id = job_id
        self.opts = base.options()


def clone_base(b):
    n = Base(b.db)
    n.user, n.perms = b.user, dict(b.perms)
    return n


# ====================================================================== 共用：掃毒、密碼
def _policy(ctx, spec, key):
    """掃毒開關：公司政策預設；防毒中心維護等級的人可以在單一任務關掉。"""
    v = spec.get(key)
    if v is None or (not v and not ctx.b.can("SCAN", 2)):
        return bool(ctx.opts.get(key, True))
    return bool(v)


def _scan(ctx, paths, phase, target, entries=None):
    ctx.progress(0, 0, "病毒掃描中（%s）…" % {"before_compress": "壓縮前", "before_extract": "解壓縮前",
                                              "after_extract": "解壓縮後"}.get(phase, "手動"))
    res = S.scan(paths, tuple(ctx.opts.get("engines") or ("defender", "kicom", "builtin")), entries, phase)
    res["log_id"] = ctx.b.scan_log(phase, target, res, ctx.job_id)
    return res


def _blocked(ctx, res):
    if res["status"] == "infected":
        return True
    return res["status"] == "suspicious" and bool(ctx.opts.get("block_suspicious"))


def resolve_password(ctx, path, given=None, try_vault=True):
    """回傳 (密碼或 None, 來源說明, vault_id)。加密但都試不出來 → NeedAction need_password。"""
    if not E.needs_password(path):
        return None, "", None
    if given:
        if E.check_password(path, given):
            return given, "輸入的密碼", None
        raise NeedAction("need_password", "密碼不正確，請重新輸入", dict(need="password", wrong=True))
    if try_vault and ctx.opts.get("try_vault", True):
        cands = ctx.b.pw_candidates()
        tried = []
        for i, (pid, pw) in enumerate(cands):
            if ctx.cancel.is_set():
                raise E.Cancelled("已取消")
            ctx.progress(i, len(cands), "試密碼庫的密碼（%d／%d）…" % (i + 1, len(cands)))
            tried.append(pid)
            if E.check_password(path, pw):
                ctx.b.pw_used(tried, pid, os.path.basename(path))
                return pw, "密碼庫", pid
        ctx.b.pw_used(tried)
    raise NeedAction("need_password", "這個壓縮檔有密碼，密碼庫裡的密碼都不對，請輸入密碼",
                     dict(need="password", tried=len(ctx.b.pw_candidates()) if try_vault else 0))


def _save_success_pw(ctx, path, pw, source):
    if pw and source == "輸入的密碼" and ctx.opts.get("auto_save_password", True) and ctx.b.can("PWD", 1):
        try:
            pid = ctx.b.pw_save(None, pw, E.archive_stem(path), "自動收錄", False, False, "auto",
                                os.path.basename(path))
            ctx.b.pw_used([pid], pid, os.path.basename(path))
            return True
        except Exception:
            traceback.print_exc()
    return False


def _av_locked(e):
    """Windows：檔案被防毒即時保護擋下（ERROR_VIRUS_INFECTED 225／ERROR_VIRUS_DELETED 226）。"""
    if getattr(e, "winerror", None) in (225, 226):
        return True
    # Python 開檔時把病毒攔截轉成 errno 22（Invalid argument）且沒有 winerror：檔案明明存在卻打不開
    fn = getattr(e, "filename", None)
    return os.name == "nt" and getattr(e, "errno", None) == 22 and bool(fn) and os.path.isfile(str(fn))


def _os_msg(e):
    w = getattr(e, "winerror", None)
    name = os.path.basename(str(getattr(e, "filename", "") or ""))
    if isinstance(e, PermissionError) or w in (5, 32, 33):
        return "沒有權限或檔案正在被其他程式使用：%s（請關閉開著這個檔案的程式，或換一個輸出資料夾）" % name
    if isinstance(e, FileNotFoundError):
        return "找不到檔案或資料夾：%s" % name
    if w == 112 or getattr(e, "errno", None) == 28:
        return "磁碟空間不足，請換一個輸出位置或清出空間"
    return "檔案系統錯誤：%s" % e


def _tops(out, files):
    """解壓出來的最上層項目（掃毒只要掃這幾個資料夾／檔案）。"""
    tops = set()
    for f in files:
        rel = os.path.relpath(f, out)
        tops.add(os.path.join(out, rel.split(os.sep)[0]))
    return sorted(tops)


# ====================================================================== 解壓縮
def plan_extract_dest(path, mode="smart", dest="", entries=None):
    """smart：包內只有一個最上層資料夾就直接解在旁邊，否則建同名資料夾；folder：一律同名資料夾；
    here：解在壓縮檔旁邊；custom：指定資料夾（可加「同名子資料夾」）。"""
    parent = os.path.dirname(os.path.abspath(path))
    stem = E.archive_stem(path)
    if mode == "custom" and dest:
        return dest
    if mode == "custom_sub" and dest:
        return E.unique_path(os.path.join(dest, stem))
    if mode == "here":
        return parent
    if mode == "smart" and entries is not None:
        tops = {e["name"].replace("\\", "/").strip("/").split("/")[0] for e in entries if e["name"].strip("/")}
        if len(tops) == 1:
            t = next(iter(tops))
            if not os.path.exists(os.path.join(parent, E.safe_rel(t) or "_")):
                return parent
    return E.unique_path(os.path.join(parent, stem))


def run_extract(ctx, spec):
    path = spec["src"]
    if not os.path.isfile(path):
        raise BizError("找不到壓縮檔：%s" % path)
    ctx.progress(0, 0, "讀取壓縮檔…")
    pw, pw_src, _ = resolve_password(ctx, path, spec.get("password"), spec.get("try_vault", True))
    inf = E.info(path, pw, spec.get("encoding", "auto"))
    if inf.get("need_password"):
        raise NeedAction("need_password", inf.get("error") or "需要密碼", dict(need="password"))
    entries = inf["entries"]
    result = dict(fmt=inf.get("fmt_name"), files_in=inf.get("files"), password_from=pw_src)
    parts = E.volume_parts(path)[1]
    if _policy(ctx, spec, "scan_before_extract") and not spec.get("force"):
        res = _scan(ctx, parts, "before_extract", path, entries)
        result["scan_before"] = res
        if _blocked(ctx, res):
            raise NeedAction("blocked", "解壓縮前發現%s，已停止解壓縮" % ("病毒或木馬" if res["status"] == "infected" else "可疑檔案"),
                             result)
        if inf.get("encrypted"):
            result["scan_note"] = "加密的壓縮檔無法事先檢查內容，解壓縮後會再檢查一次"
    out = plan_extract_dest(path, spec.get("mode", "smart"), spec.get("dest", ""), entries)
    result["dest"] = out

    def prog(d, t, n):
        ctx.progress(d, t, n)
    try:
        res = E.extract(path, out, pw, spec.get("members"), spec.get("overwrite", "rename"), prog, ctx.cancel,
                        spec.get("encoding", "auto"))
    except E.PasswordError as e:
        raise NeedAction("need_password", str(e), dict(need="password", wrong=True))
    result.update(files=res["files"], errors=res["errors"], count=len(res["files"]))
    result["saved_password"] = _save_success_pw(ctx, path, pw, pw_src)
    if res["files"] and _policy(ctx, spec, "scan_after_extract"):
        scan_paths = [out] if out != os.path.dirname(os.path.abspath(path)) else _tops(out, res["files"])
        sres = _scan(ctx, scan_paths, "after_extract", out)
        result["scan_after"] = sres
        result["infected_files"] = S.infected_files(sres)
        if sres["status"] == "infected" or (sres["status"] == "suspicious" and ctx.opts.get("block_suspicious")):
            raise NeedAction("infected", "解壓縮後發現%s，要刪除嗎？" % ("病毒或木馬" if sres["status"] == "infected" else "可疑檔案"),
                             result)
    if spec.get("delete_source") and not res["errors"]:
        for p in parts:
            E._rm(p)
        result["deleted_source"] = True
    msg = "完成：解出 %d 個檔案" % len(res["files"])
    if res["errors"]:
        msg += "，%d 個失敗" % len(res["errors"])
    if pw_src == "密碼庫":
        msg += "（密碼庫自動找到密碼）"
    return msg, result


# ====================================================================== 壓縮
def run_compress(ctx, spec):
    sources = [s for s in spec["sources"] if s]
    if not sources:
        raise BizError("請選擇要壓縮的檔案或資料夾")
    fmt = spec.get("fmt", "zip")
    out = spec.get("out") or E.default_out_name(sources, fmt)
    if not out.lower().endswith(E.FORMATS[fmt][1]):
        out += E.FORMATS[fmt][1]
    if not spec.get("overwrite"):
        out = E.unique_path(out)
    result = dict(out=out, fmt=E.FORMATS[fmt][0])
    if _policy(ctx, spec, "scan_before_compress") and not spec.get("force"):
        res = _scan(ctx, sources, "before_compress", "；".join(sources)[:400])
        result["scan_before"] = res
        if _blocked(ctx, res):
            raise NeedAction("blocked", "壓縮前發現%s，已停止壓縮" % ("病毒或木馬" if res["status"] == "infected" else "可疑檔案"),
                             result)
    pw = spec.get("password") or ""
    if spec.get("gen_password") and not pw:
        from . import vault
        pw = vault.generate(int(spec.get("gen_length") or 16))
        result["generated_password"] = pw

    def prog(d, t, n):
        ctx.progress(d, t, n)
    r = E.create(sources, out, fmt, int(spec.get("level", 5)), pw or None, bool(spec.get("encrypt_names")),
                 float(spec.get("volume_mb") or 0), prog, ctx.cancel, bool(spec.get("zip_crypto")),
                 bool(spec.get("delete_sources")))
    result.update(files=r["files"], size=r["size"])
    if pw and (spec.get("save_password", True)) and ctx.b.can("PWD", 1):
        try:
            ctx.b.pw_save(None, pw, spec.get("pw_label") or os.path.basename(out), spec.get("pw_category") or "一般",
                          False, False, "gen" if result.get("generated_password") else "manual", os.path.basename(out))
            result["saved_password"] = True
        except Exception:
            traceback.print_exc()
    if spec.get("test_after", True):
        ctx.progress(0, 0, "檢查壓縮檔是否完整…")
        bad = E.test(r["files"][0], pw or None)
        result["test"] = bad
        if bad:
            raise BizError("壓縮完成但檢查發現問題：%s" % bad[0]["error"])
    src_size = sum(os.path.getsize(p) for p, a in E.collect(sources) if not a.endswith("/")) if not spec.get(
        "delete_sources") else 0
    result["src_size"] = src_size
    msg = "完成：%s（%s）" % (os.path.basename(r["files"][0]), _fmt_size(r["size"]))
    if len(r["files"]) > 1:
        msg += "，共 %d 個分卷" % len(r["files"])
    if src_size:
        msg += "，壓縮率 %d%%" % round(r["size"] * 100 / max(1, src_size))
    return msg, result


# ====================================================================== 轉換、測試、修復、掃毒
def run_convert(ctx, spec):
    src = spec["src"]
    fmt = spec.get("fmt", "7z")
    out = spec.get("out") or os.path.join(spec.get("dest") or os.path.dirname(os.path.abspath(src)),
                                          E.archive_stem(src) + E.FORMATS[fmt][1])
    out = E.unique_path(out)
    pw, pw_src, _ = resolve_password(ctx, src, spec.get("password"), spec.get("try_vault", True))
    result = dict(out=out, password_from=pw_src)
    if _policy(ctx, spec, "scan_before_extract") and not spec.get("force"):
        res = _scan(ctx, E.volume_parts(src)[1], "before_extract", src)
        result["scan_before"] = res
        if _blocked(ctx, res):
            raise NeedAction("blocked", "轉換前發現病毒或可疑檔案，已停止", result)
    hold = {}

    def keep(tmp):                            # 解開後、重新壓縮前再掃一次（加密包事先掃不到內容）
        if _policy(ctx, spec, "scan_after_extract") and not spec.get("force"):
            r2 = _scan(ctx, [tmp], "after_extract", src)
            hold["scan"] = r2
            if _blocked(ctx, r2):
                raise NeedAction("blocked", "轉換時發現病毒或可疑檔案，已停止（暫存檔已刪除）", dict(result, scan_after=r2))
    new_pw = spec.get("new_password")
    if spec.get("keep_password") and pw and not new_pw:
        new_pw = pw
    try:
        r = E.convert(src, out, fmt, pw, new_pw or None, int(spec.get("level", 5)), bool(spec.get("encrypt_names")),
                      float(spec.get("volume_mb") or 0), lambda d, t, n: ctx.progress(d, t, n), ctx.cancel, keep)
    except E.PasswordError as e:
        raise NeedAction("need_password", str(e), dict(need="password", wrong=True))
    result.update(files=r["files"], size=r["size"], scan_after=hold.get("scan"))
    _save_success_pw(ctx, src, pw, pw_src)
    if spec.get("delete_source"):
        for p in E.volume_parts(src)[1]:
            E._rm(p)
        result["deleted_source"] = True
    return "完成：轉換成 %s（%s）" % (os.path.basename(r["files"][0]), _fmt_size(r["size"])), result


def run_test(ctx, spec):
    src = spec["src"]
    pw, pw_src, _ = resolve_password(ctx, src, spec.get("password"), spec.get("try_vault", True))
    try:
        bad = E.test(src, pw, lambda d, t, n: ctx.progress(d, t, n), ctx.cancel)
    except E.PasswordError as e:
        raise NeedAction("need_password", str(e), dict(need="password", wrong=True))
    except E.EngineError as e:
        return "檢查結果：壓縮檔損壞（%s）" % e, dict(ok=False, bad=[dict(name="（整包）", error=str(e))], damaged=True)
    _save_success_pw(ctx, src, pw, pw_src)
    if bad:
        return "檢查結果：%d 個檔案損壞，可以用「修復取回」救回其他完整的檔案" % len(bad), dict(ok=False, bad=bad, damaged=True)
    return "檢查結果：全部完整，沒有錯誤", dict(ok=True, bad=[])


def run_repair(ctx, spec):
    src = spec["src"]
    out = spec.get("dest") or E.unique_path(os.path.join(os.path.dirname(os.path.abspath(src)),
                                                         E.archive_stem(src) + "_取回"))
    pw = spec.get("password")
    try:
        r = E.salvage(src, out, pw, lambda d, t, n: ctx.progress(d, t, n), ctx.cancel)
    except E.PasswordError as e:
        raise NeedAction("need_password", str(e), dict(need="password"))
    result = dict(dest=out, files=r["files"], errors=r["errors"])
    if r["files"] and _policy(ctx, spec, "scan_after_extract"):
        sres = _scan(ctx, [out], "after_extract", out)
        result["scan_after"] = sres
        result["infected_files"] = S.infected_files(sres)
        if sres["status"] == "infected":
            raise NeedAction("infected", "取回的檔案裡發現病毒或木馬，要刪除嗎？", result)
    if not r["files"]:
        try:
            os.rmdir(out)
        except OSError:
            pass
    return "取回 %d 個完整檔案%s" % (len(r["files"]), "，%d 個無法取回" % len(r["errors"]) if r["errors"] else ""), result


def run_scan(ctx, spec):
    paths = spec["paths"]
    res = _scan(ctx, paths, "manual", "；".join(paths)[:400])
    result = dict(scan=res, infected_files=S.infected_files(res))
    if res["status"] == "infected":
        raise NeedAction("infected", "發現 %d 個病毒或木馬，要刪除嗎？" % len(res["threats"]), result)
    names = {"clean": "沒有發現病毒", "suspicious": "沒有病毒，但有 %d 個可疑項目" % len(res["warnings"]),
             "error": "無法檢查（沒有可用的防毒引擎）"}
    return "掃描 %d 個檔案：%s" % (res["files"], names.get(res["status"], res["status"])), result


def run_special(ctx, spec):
    from . import special
    return special.run_batch(ctx, spec)


RUNNERS = {"extract": run_extract, "compress": run_compress, "convert": run_convert, "test": run_test,
           "repair": run_repair, "scan": run_scan, "special": run_special}


def _fmt_size(n):
    n = float(n or 0)
    for u in ("B", "KB", "MB", "GB"):
        if n < 1024 or u == "GB":
            return ("%d %s" % (n, u)) if u == "B" else ("%.1f %s" % (n, u))
        n /= 1024


def title_of(kind, spec):
    if kind == "compress":
        s = spec.get("sources") or []
        return "壓縮 %s%s" % (os.path.basename((s[0] if s else "").rstrip("\\/")), " 等 %d 項" % len(s) if len(s) > 1 else "")
    if kind == "scan":
        p = spec.get("paths") or []
        return "掃描 %s%s" % (os.path.basename((p[0] if p else "").rstrip("\\/")), " 等 %d 項" % len(p) if len(p) > 1 else "")
    if kind == "special":
        return "特殊壓縮 %d 個檔案" % len(spec.get("files") or [])
    return "%s %s" % (KIND_NAMES.get(kind, kind), os.path.basename(spec.get("src", "")))


# ====================================================================== 任務管理（佇列＋工作執行緒）
class JobManager:
    def __init__(self):
        self.q = queue.Queue()
        self.live = {}            # id → 狀態
        self.lock = threading.Lock()
        self.workers = []
        self.n = 0

    def start(self, n=2):
        while len(self.workers) < max(1, min(6, n)):
            t = threading.Thread(target=self._worker, daemon=True)
            t.start()
            self.workers.append(t)

    def submit(self, base, kind, spec, workflow_run=0):
        if kind not in RUNNERS:
            raise BizError("沒有這種任務：%s" % kind)
        need = {"special": ("SPEC", 1), "scan": ("SCAN", 1)}.get(kind, ("ARC", 1))
        base.need(*need)
        title = spec.get("title") or title_of(kind, spec)
        dest = spec.get("dest") or spec.get("out") or ""
        jid = base.job_insert(kind, title, spec.get("sources") or spec.get("paths") or [spec.get("src", "")], dest,
                              _safe_spec(spec), workflow_run, int(bool(spec.get("demo"))))
        st = dict(id=jid, kind=kind, kind_name=KIND_NAMES.get(kind, kind), title=title, status="queued", done=0,
                  total=0, current="", message="排隊中", result={}, spec=spec, uid=base.uid,
                  created=time.strftime("%H:%M:%S"), cancel=threading.Event(), base=clone_base(base))
        with self.lock:
            self.live[jid] = st
        self.q.put(jid)
        return jid

    def _worker(self):
        while True:
            jid = self.q.get()
            st = self.live.get(jid)
            if not st or st["status"] == "cancelled":
                continue
            self._run(st)

    def _run(self, st):
        b = st["base"]
        st["status"], st["message"], st["started"] = "running", "執行中…", time.time()
        b.job_update(st["id"], status="running", started_at="NOW()")

        def prog(d, t, n):
            st["done"], st["total"], st["current"] = d, t, n
        ctx = Ctx(b, st["cancel"], prog, st["id"])
        try:
            msg, result = RUNNERS[st["kind"]](ctx, st["spec"])
            st["status"], st["message"], st["result"] = "done", msg, result
        except NeedAction as e:
            st["status"], st["message"], st["result"] = e.status, e.message, e.result
        except E.Cancelled:
            st["status"], st["message"] = "cancelled", "已取消"
        except (BizError, E.EngineError) as e:
            st["status"], st["message"] = "failed", str(e)
        except OSError as e:
            if _av_locked(e):
                # Windows 即時防護把檔案鎖住（winerror 225／errno 22）：當成防毒擋下，而不是程式錯誤
                st["status"] = "blocked"
                st["message"] = "Windows 防毒的即時保護已擋下這個檔案（裡面有病毒或木馬），沒有處理"
                st["result"] = dict(av_locked=True, path=getattr(e, "filename", "") or "")
                try:
                    b.scan_log("before_extract" if st["kind"] in ("extract", "convert", "test", "repair") else "manual",
                               str(getattr(e, "filename", "") or st["title"]),
                               dict(status="infected", threats=[dict(name="Windows 即時保護攔截", file=str(getattr(e, "filename", "")),
                                                                     engine="defender")], warnings=[], results=[]),
                               action="blocked")
                except Exception:
                    pass
            else:
                st["status"], st["message"] = "failed", _os_msg(e)
        except Exception as e:
            traceback.print_exc()
            st["status"], st["message"] = "failed", "程式錯誤：%s" % e
        finally:
            b.db.close()
        st["seconds"] = round(time.time() - st["started"], 1)
        try:
            b.job_update(st["id"], status=st["status"], message=st["message"][:2000], result=st["result"],
                         ended_at="NOW()")
            b.log("job_" + st["status"], st["title"][:200], st["message"][:500])
        except Exception:
            traceback.print_exc()
        finally:
            b.db.close()

    def list(self, uid=None, all_users=False):
        out = []
        with self.lock:
            items = list(self.live.values())
        for st in items:
            if not all_users and uid and st["uid"] != uid:
                continue
            out.append(self.public(st))
        return sorted(out, key=lambda x: -x["id"])

    @staticmethod
    def public(st):
        return dict(id=st["id"], kind=st["kind"], kind_name=st["kind_name"], title=st["title"], status=st["status"],
                    done=st["done"], total=st["total"], current=st["current"], message=st["message"],
                    result=st["result"], created=st["created"], seconds=st.get("seconds"),
                    spec=_safe_spec(st["spec"]))

    def get(self, jid):
        st = self.live.get(int(jid))
        if not st:
            raise BizError("這個任務已經不在執行清單（請到「任務紀錄」查看）")
        return st

    def cancel(self, jid):
        st = self.get(jid)
        st["cancel"].set()
        if st["status"] == "queued":
            st["status"], st["message"] = "cancelled", "已取消"
            st["base"].job_update(st["id"], status="cancelled", message="已取消", ended_at="NOW()")

    def retry(self, base, jid, patch=None):
        """重新執行（例如輸入密碼後、或強制處理）：沿用原設定，加上 patch。"""
        st = self.get(jid)
        spec = dict(st["spec"])
        spec.update(patch or {})
        if spec.get("force"):
            base.need("ARC", 2)
        st.update(status="queued", message="排隊中", done=0, total=0, current="", result={}, spec=spec,
                  cancel=threading.Event(), base=clone_base(base))
        base.job_update(st["id"], status="queued", options=json.dumps(_safe_spec(spec), ensure_ascii=False))
        self.q.put(st["id"])
        return st["id"]

    def decide(self, base, jid, action):
        """解壓後發現病毒：delete 刪除受感染檔案、delete_all 刪除整個解壓縮資料夾、quarantine 隔離、keep 保留。"""
        st = self.get(jid)
        if st["status"] not in ("infected", "blocked"):
            raise BizError("這個任務不需要處理")
        res = st["result"]
        files = res.get("infected_files") or []
        log_id = ((res.get("scan_after") or res.get("scan") or res.get("scan_before")) or {}).get("log_id")
        note = ""
        if action == "delete":
            n = S.remove(files)
            note = "已刪除 %d 個受感染的檔案" % n
        elif action == "delete_all":
            d = res.get("dest")
            if d and os.path.isdir(d) and d != os.path.dirname(os.path.abspath(st["spec"].get("src", ""))):
                shutil.rmtree(d, ignore_errors=True)
                note = "已刪除整個解壓縮資料夾"
            else:
                n = S.remove(res.get("files") or [])
                note = "已刪除這次解壓縮出來的 %d 個檔案" % n
        elif action == "delete_source":
            src = st["spec"].get("src")
            n = S.remove(E.volume_parts(src)[1] if src else [])
            note = "已刪除有問題的壓縮檔（%d 個檔案）" % n
        elif action == "quarantine":
            n = 0
            for f in files:
                try:
                    S.quarantine(f)
                    n += 1
                except Exception:
                    traceback.print_exc()
            note = "已把 %d 個檔案移到隔離區" % n
        elif action == "keep":
            if not base.can("SCAN", 2) and st["status"] == "infected":
                raise BizError("保留受感染的檔案需要「防毒中心」維護權限")
            note = "使用者選擇保留檔案"
        else:
            raise BizError("沒有這個選項")
        if log_id:
            base.scan_action(log_id, {"delete": "deleted", "delete_all": "deleted", "delete_source": "deleted",
                                      "quarantine": "quarantined", "keep": "kept"}[action])
        st["message"] = st["message"].split("（")[0] + "（" + note + "）"
        st["status"] = "done"
        res["action_note"] = note
        base.job_update(st["id"], status="done", message=st["message"][:2000], result=res)
        base.log("virus_action", st["title"][:200], note)
        return note

    def remove(self, jid):
        with self.lock:
            st = self.live.get(int(jid))
            if st and st["status"] not in ("queued", "running"):
                del self.live[int(jid)]

    def clear_finished(self, uid):
        with self.lock:
            for k in [k for k, v in self.live.items() if v["uid"] == uid and v["status"] in ("done", "failed",
                                                                                             "cancelled")]:
                del self.live[k]

    def stop_all(self):
        for st in list(self.live.values()):
            st["cancel"].set()


def _safe_spec(spec):
    """存進資料庫／傳給畫面的設定：不放密碼明碼。"""
    out = {}
    for k, v in (spec or {}).items():
        if k in ("password", "new_password"):
            out[k] = "••••" if v else ""
        else:
            out[k] = v
    return out


MANAGER = JobManager()
