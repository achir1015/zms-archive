"""特殊壓縮：批次縮小圖片、影片、PDF。

* 圖片（Pillow）：限制最長邊、品質、轉 JPG／WebP／保持原格式、移除拍攝資訊（EXIF／GPS）。
* 影片（FFmpeg，imageio-ffmpeg 附帶，免安裝）：H.264＋AAC MP4，限制高度、畫質（CRF）。
* PDF（pikepdf）：把內嵌圖片重新壓縮成 JPEG、縮小解析度、壓縮物件串流、移除中繼資料。
每個檔案一筆紀錄（zc_special）；失敗的檔案可以看原因、換輸出資料夾後單獨重試。壓完反而變大就保留原檔（skipped）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import time
import uuid

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".heic", ".heif")
VIDEO_EXT = (".mp4", ".mov", ".avi", ".mkv", ".wmv", ".flv", ".m4v", ".webm", ".3gp", ".mpg", ".mpeg", ".ts")
PDF_EXT = (".pdf",)

PRESETS = {
    "image": {"高品質": dict(max_side=3840, quality=88), "標準": dict(max_side=2560, quality=80),
              "網路分享": dict(max_side=1600, quality=72), "最小": dict(max_side=1080, quality=60)},
    "video": {"高品質": dict(height=1080, crf=23), "標準": dict(height=720, crf=26),
              "網路分享": dict(height=720, crf=29), "最小": dict(height=480, crf=32)},
    "pdf": {"高品質": dict(dpi=200, quality=85), "標準": dict(dpi=150, quality=75),
            "網路分享": dict(dpi=120, quality=65), "最小": dict(dpi=96, quality=50)},
}


def kind_of(path):
    low = path.lower()
    if low.endswith(IMAGE_EXT):
        return "image"
    if low.endswith(VIDEO_EXT):
        return "video"
    if low.endswith(PDF_EXT):
        return "pdf"
    return ""


def expand(paths, kinds=("image", "video", "pdf")):
    out = []
    for p in paths:
        if os.path.isdir(p):
            for root, _, files in os.walk(p):
                for f in sorted(files):
                    fp = os.path.join(root, f)
                    if kind_of(fp) in kinds:
                        out.append(fp)
        elif os.path.isfile(p) and kind_of(p) in kinds:
            out.append(p)
    return out


def out_path(src, dest_dir, kind, opts):
    base = os.path.splitext(os.path.basename(src))[0]
    ext = os.path.splitext(src)[1].lower()
    if kind == "image":
        fmt = opts.get("format", "keep")
        ext = {"jpg": ".jpg", "webp": ".webp", "png": ".png"}.get(fmt, ext)
        if ext in (".bmp", ".tif", ".tiff", ".heic", ".heif"):
            ext = ".jpg"
    elif kind == "video":
        ext = ".mp4"
    d = dest_dir or os.path.join(os.path.dirname(src), "壓縮後")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, base + (opts.get("suffix") or "") + ext)
    if os.path.abspath(p) == os.path.abspath(src):
        p = os.path.join(d, base + "_壓縮" + ext)
    if os.path.exists(p) and not opts.get("overwrite"):
        k = 2
        while os.path.exists(os.path.join(d, "%s (%d)%s" % (base + (opts.get("suffix") or ""), k, ext))):
            k += 1
        p = os.path.join(d, "%s (%d)%s" % (base + (opts.get("suffix") or ""), k, ext))
    return p


# ====================================================================== 圖片
def compress_image(src, dst, opts, progress=None):
    from PIL import Image, ImageOps
    try:
        import pillow_heif  # noqa: F401  （有裝才支援 HEIC）
        pillow_heif.register_heif_opener()
    except Exception:
        pass
    try:
        im = Image.open(src)
    except Exception as e:
        raise RuntimeError("無法開啟圖片（格式不支援或檔案損壞）：%s" % e)
    with im:
        im = ImageOps.exif_transpose(im)              # 依拍攝方向轉正
        ms = int(opts.get("max_side") or 0)
        if ms and max(im.size) > ms:
            im.thumbnail((ms, ms), Image.LANCZOS)
        ext = os.path.splitext(dst)[1].lower()
        q = int(opts.get("quality") or 80)
        kw = {}
        if ext in (".jpg", ".jpeg"):
            if im.mode in ("RGBA", "LA", "P"):
                bg = Image.new("RGB", im.size, (255, 255, 255))
                im2 = im.convert("RGBA")
                bg.paste(im2, mask=im2.split()[-1])
                im = bg
            elif im.mode != "RGB":
                im = im.convert("RGB")
            kw = dict(quality=q, optimize=True, progressive=True)
            if not opts.get("strip_meta", True) and "exif" in im.info:
                kw["exif"] = im.info["exif"]
            im.save(dst, "JPEG", **kw)
        elif ext == ".webp":
            im.save(dst, "WEBP", quality=q, method=5)
        elif ext == ".png":
            if opts.get("png_palette") and im.mode in ("RGB", "RGBA"):
                im = im.quantize(256, method=Image.FASTOCTREE)
            im.save(dst, "PNG", optimize=True)
        elif ext == ".gif":
            im.save(dst, "GIF", optimize=True)
        else:
            im.save(dst)


# ====================================================================== 影片
def ffmpeg_exe():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return shutil.which("ffmpeg") or ""


def _duration(exe, src):
    r = subprocess.run([exe, "-hide_banner", "-i", src], capture_output=True, creationflags=NO_WINDOW)
    m = re.search(rb"Duration: (\d+):(\d+):(\d+\.?\d*)", r.stderr or b"")
    if not m:
        return 0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def compress_video(src, dst, opts, progress=None, cancel=None):
    exe = ffmpeg_exe()
    if not exe:
        raise RuntimeError("找不到 FFmpeg")
    dur = _duration(exe, src)
    h = int(opts.get("height") or 720)
    crf = int(opts.get("crf") or 26)
    vf = "scale=-2:'min(%d,ih)'" % h
    cmd = [exe, "-hide_banner", "-y", "-i", src, "-vf", vf, "-c:v", "libx264", "-preset", opts.get("preset", "medium"),
           "-crf", str(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    if opts.get("mute"):
        cmd += ["-an"]
    else:
        cmd += ["-c:a", "aac", "-b:a", "%dk" % int(opts.get("audio_kbps") or 128)]
    cmd += ["-progress", "pipe:1", "-nostats", dst]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW)
    err = []
    import threading

    def rd():
        for line in p.stderr:
            err.append(line.decode("utf-8", "replace"))
            del err[:-30]
    threading.Thread(target=rd, daemon=True).start()
    for line in p.stdout:
        if cancel is not None and cancel.is_set():
            p.kill()
            p.wait()
            try:
                os.remove(dst)
            except OSError:
                pass
            from .engine import Cancelled
            raise Cancelled("已取消")
        m = re.match(rb"out_time_ms=(\d+)", line)
        if m and dur and progress:
            progress(min(1.0, int(m.group(1)) / 1e6 / dur))
    p.wait()
    if p.returncode != 0:
        msg = "".join(err[-6:]).strip()
        if "Invalid data" in msg or "moov atom not found" in msg:
            msg = "影片檔損壞或不是影片"
        raise RuntimeError("FFmpeg 轉檔失敗：%s" % msg[-400:])


# ====================================================================== PDF
def compress_pdf(src, dst, opts, progress=None):
    import pikepdf
    from PIL import Image
    dpi = int(opts.get("dpi") or 150)
    q = int(opts.get("quality") or 75)
    try:
        pdf = pikepdf.open(src)
    except pikepdf.PasswordError:
        raise RuntimeError("PDF 有開啟密碼，無法壓縮")
    except Exception as e:
        raise RuntimeError("無法開啟 PDF（可能已損壞）：%s" % e)
    with pdf:
        n = len(pdf.pages)
        done = set()
        for i, page in enumerate(pdf.pages):
            if progress:
                progress(i / max(1, n))
            try:
                box = page.mediabox
                pw_in = float(box[2] - box[0]) / 72.0
                ph_in = float(box[3] - box[1]) / 72.0
            except Exception:
                pw_in, ph_in = 8.5, 11
            for name, raw in list(page.images.items()):
                if raw.objgen in done:
                    continue
                done.add(raw.objgen)
                try:
                    pimg = pikepdf.PdfImage(raw)
                    if pimg.bits_per_component < 8 or raw.get("/SMask") is not None or raw.get("/Mask") is not None:
                        continue
                    im = pimg.as_pil_image()
                    maxw, maxh = int(pw_in * dpi), int(ph_in * dpi)
                    if im.width > maxw or im.height > maxh:
                        im.thumbnail((max(64, maxw), max(64, maxh)), Image.LANCZOS)
                    if im.mode not in ("RGB", "L"):
                        im = im.convert("RGB")
                    buf = io.BytesIO()
                    im.save(buf, "JPEG", quality=q, optimize=True)
                    data = buf.getvalue()
                    if len(data) >= len(raw.read_raw_bytes()):
                        continue
                    raw.write(data, filter=pikepdf.Name("/DCTDecode"))
                    raw.Width, raw.Height = im.width, im.height
                    raw.ColorSpace = pikepdf.Name("/DeviceGray" if im.mode == "L" else "/DeviceRGB")
                    raw.BitsPerComponent = 8
                    for k in ("/DecodeParms", "/Decode"):
                        if k in raw:
                            del raw[k]
                except Exception:
                    continue                      # 特殊色彩空間的圖片保持原樣
        if opts.get("strip_meta", True):
            try:
                with pdf.open_metadata() as meta:
                    meta.clear()
            except Exception:
                pass
            if "/Info" in pdf.trailer:
                del pdf.trailer["/Info"]
        pdf.remove_unreferenced_resources()
        pdf.save(dst, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate,
                 recompress_flate=True)


FUNCS = {"image": compress_image, "video": compress_video, "pdf": compress_pdf}


# ====================================================================== 批次（在任務佇列裡執行）
def run_batch(ctx, spec):
    """spec：files=[…]、dest（空白＝來源旁的「壓縮後」資料夾）、image/video/pdf 各自設定、batch（重試時沿用）、
    retry_ids（只重試這幾筆）。"""
    b = ctx.b
    batch = spec.get("batch") or uuid.uuid4().hex[:12]
    spec["batch"] = batch
    rows = []
    if spec.get("retry_ids"):
        for rid in spec["retry_ids"]:
            r = b.db.row("SELECT * FROM zc_special WHERE id=%s AND uid=%s", (rid, b.uid))
            if r:
                opts = json.loads(r["options"] or "{}")
                opts.update(spec.get(r["kind"]) or {})
                dst = out_path(r["src"], spec.get("dest") or os.path.dirname(r["dest"] or "") or "", r["kind"], opts)
                b.db.exec("UPDATE zc_special SET status='queued', message='', dest=%s, options=%s WHERE id=%s",
                          (dst, json.dumps(opts, ensure_ascii=False), rid))
                rows.append(dict(id=rid, src=r["src"], dest=dst, kind=r["kind"], opts=opts))
    else:
        files = expand(spec.get("files") or [], tuple(k for k in ("image", "video", "pdf") if spec.get("use_" + k, True)))
        if not files:
            from .core import BizError
            raise BizError("沒有可以處理的圖片、影片或 PDF")
        for f in files:
            k = kind_of(f)
            opts = dict(spec.get(k) or {})
            dst = out_path(f, spec.get("dest") or "", k, opts)
            rid = b.db.exec("INSERT INTO zc_special (batch, uid, kind, src, dest, options, in_size, demo) VALUES "
                            "(%s, %s, %s, %s, %s, %s, %s, %s)", (batch, b.uid, k, f, dst,
                                                                json.dumps(opts, ensure_ascii=False),
                                                                os.path.getsize(f), int(bool(spec.get("demo")))))
            rows.append(dict(id=rid, src=f, dest=dst, kind=k, opts=opts))
    ok = bad = skipped = 0
    saved = 0
    for i, r in enumerate(rows):
        if ctx.cancel.is_set():
            b.db.exec("UPDATE zc_special SET status='failed', message='已取消' WHERE batch=%s AND status='queued'",
                      (batch,))
            break
        ctx.progress(i, len(rows), os.path.basename(r["src"]))
        b.db.exec("UPDATE zc_special SET status='running' WHERE id=%s", (r["id"],))
        t0 = time.time()
        tmp = r["dest"] + ".zc-part" + os.path.splitext(r["dest"])[1]
        try:
            os.makedirs(os.path.dirname(r["dest"]), exist_ok=True)
            fn = FUNCS[r["kind"]]
            sub = lambda f, i=i: ctx.progress(i + f, len(rows), os.path.basename(r["src"]))  # noqa: E731
            if r["kind"] == "video":
                fn(r["src"], tmp, r["opts"], sub, ctx.cancel)
            else:
                fn(r["src"], tmp, r["opts"], sub)
            insz, outsz = os.path.getsize(r["src"]), os.path.getsize(tmp)
            if outsz >= insz and not r["opts"].get("keep_larger"):
                os.remove(tmp)
                shutil.copy2(r["src"], r["dest"]) if r["opts"].get("copy_if_larger") else None
                b.db.exec("UPDATE zc_special SET status='skipped', message=%s, out_size=%s WHERE id=%s",
                          ("壓縮後反而比較大（%s → %s），保留原檔不輸出" % (_kb(insz), _kb(outsz)), insz, r["id"]))
                skipped += 1
                continue
            os.replace(tmp, r["dest"])
            saved += insz - outsz
            b.db.exec("UPDATE zc_special SET status='done', message=%s, out_size=%s WHERE id=%s",
                      ("縮小 %d%%（%.1f 秒）" % (round((insz - outsz) * 100 / max(1, insz)), time.time() - t0), outsz,
                       r["id"]))
            ok += 1
        except Exception as e:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass
            if e.__class__.__name__ == "Cancelled":
                b.db.exec("UPDATE zc_special SET status='failed', message='已取消' WHERE id=%s", (r["id"],))
                raise
            msg = str(e)
            if isinstance(e, PermissionError):
                msg = "沒有權限寫入輸出資料夾，請換一個輸出資料夾後重試"
            elif isinstance(e, OSError) and getattr(e, "errno", 0) == 28:
                msg = "磁碟空間不足，請換一個輸出資料夾後重試"
            b.db.exec("UPDATE zc_special SET status='failed', message=%s WHERE id=%s", (msg[:1000], r["id"]))
            bad += 1
    result = dict(batch=batch, ok=ok, failed=bad, skipped=skipped, saved=saved, total=len(rows))
    msg = "完成 %d 個、失敗 %d 個、略過 %d 個，共省下 %s" % (ok, bad, skipped, _kb(saved))
    return msg, result


def _kb(n):
    n = float(n or 0)
    if n >= 1024 * 1024:
        return "%.1f MB" % (n / 1048576)
    return "%.0f KB" % (n / 1024)


def tools_status():
    try:
        import pikepdf  # noqa: F401
        pdf = True
    except Exception:
        pdf = False
    return dict(ffmpeg=bool(ffmpeg_exe()), pdf=pdf, image=True)
