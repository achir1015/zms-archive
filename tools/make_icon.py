"""產生程式圖示（網址列小圖示、建立捷徑、安裝檔、手機主畫面都用這一組）：

* icons/icon-512.png、icon-192.png、maskable-512.png、apple-touch-icon.png、favicon-32.png
* favicon.ico（網頁）、packaging/icon.ico（Windows 執行檔與捷徑，含 16～256）

資料助秘系列的深藍到紫色圓角方塊；中間是一個有拉鍊的壓縮檔、左右向內的壓縮箭頭，
右下角綠色防毒盾牌徽章，上方小字「壓縮與解壓縮」，左下角「資料助秘」標籤。字型 tools/fonts/NotoSansTC-VF.ttf（思源黑體，OFL）。
用法：python tools/make_icon.py
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def font(size, weight="Black"):
    for p in (os.path.join(HERE, "tools", "fonts", "NotoSansTC-VF.ttf"), r"C:\Windows\Fonts\msjhbd.ttc"):
        try:
            f = ImageFont.truetype(p, size)
            try:
                f.set_variation_by_name(weight)
            except Exception:
                pass
            return f
        except Exception:
            continue
    return ImageFont.load_default()


def keycap(img, x, y, w, ch, size, top=(255, 255, 255), side=(150, 165, 190), ink=(22, 70, 140)):
    """立體鍵帽：底部側面（厚度）＋頂面漸層＋文字。"""
    depth = int(w * 0.13)
    r = int(w * 0.2)
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([x + 10, y + depth + 24, x + w + 10, y + w + depth + 24], radius=r, fill=(0, 0, 0, 130))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(18)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x, y + depth, x + w, y + w + depth], radius=r, fill=side + (255,))
    face = Image.new("RGBA", (w, w))
    fd = ImageDraw.Draw(face)
    for yy in range(w):
        fd.line([(0, yy), (w, yy)], fill=lerp(top, lerp(top, (205, 214, 228), 0.9), yy / w) + (255,))
    m = Image.new("L", (w, w), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, w - 1], radius=r, fill=255)
    img.paste(face, (x, y), m)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x + 6, y + 6, x + w - 6, y + w * 0.45], radius=r - 6, outline=(255, 255, 255, 120), width=4)
    d.text((x + w / 2, y + w / 2 + 4), ch, font=font(size), fill=ink + (255,), anchor="mm")


def draw(size_px=S, maskable=False, tag=True):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp((27, 63, 139), (109, 75, 216), y / S) + (255,))
    mask = Image.new("L", (S, S), 0)
    if maskable:
        ImageDraw.Draw(mask).rectangle([0, 0, S, S], fill=255)
    else:
        ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=220, fill=255)
    img.paste(grad, (0, 0), mask)
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).ellipse([-200, -560, S + 200, 380], fill=(255, 255, 255, 30))
    img = Image.alpha_composite(img, Image.composite(gloss, Image.new("RGBA", (S, S)), mask))
    k = 0.8 if maskable else 1.0

    def T(v):
        return int(S / 2 + (v - S / 2) * k)
    # 壓縮檔：白色文件＋中間拉鍊，左右兩個向內箭頭（壓縮）
    x0, y0, w, hh = T(300), T(170), int(420 * k), int(560 * k)
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([x0 + 12, y0 + 30, x0 + w + 12, y0 + hh + 30], radius=int(50 * k), fill=(0, 0, 0, 140))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(22)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x0, y0, x0 + w, y0 + hh], radius=int(50 * k), fill=(255, 255, 255, 255))
    fold = int(110 * k)
    d.polygon([(x0 + w - fold, y0), (x0 + w, y0 + fold), (x0 + w - fold, y0 + fold)], fill=(203, 213, 225, 255))
    zx = x0 + w // 2
    d.rectangle([zx - int(30 * k), y0, zx + int(30 * k), y0 + int(330 * k)], fill=(51, 65, 85, 255))
    for i in range(8):
        yy = y0 + int((14 + i * 40) * k)
        off = int(18 * k) if i % 2 else -int(18 * k)
        d.rectangle([zx + off - int(22 * k), yy, zx + off + int(22 * k), yy + int(22 * k)], fill=(245, 180, 40, 255))
    # 拉鍊頭
    d.rounded_rectangle([zx - int(48 * k), y0 + int(330 * k), zx + int(48 * k), y0 + int(440 * k)], radius=int(22 * k), fill=(245, 180, 40, 255))
    d.rounded_rectangle([zx - int(18 * k), y0 + int(360 * k), zx + int(18 * k), y0 + int(415 * k)], radius=int(10 * k), fill=(124, 45, 18, 255))
    d.text((zx, y0 + int(500 * k)), "ZIP", font=font(int(80 * k)), fill=(27, 63, 139, 255), anchor="mm")
    for side in (-1, 1):
        ax = T(512) + side * int(330 * k)
        ay = T(450)
        tip = ax - side * int(80 * k)
        d.polygon([(tip, ay), (ax, ay - int(70 * k)), (ax, ay - int(28 * k)), (ax + side * int(70 * k), ay - int(28 * k)),
                   (ax + side * int(70 * k), ay + int(28 * k)), (ax, ay + int(28 * k)), (ax, ay + int(70 * k))], fill=(255, 255, 255, 235))
    # 防毒盾牌徽章
    cx, cy, r = T(760), T(700), int(135 * k)
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([cx - r + 8, cy - r + 18, cx + r + 8, cy + r + 18], fill=(0, 0, 0, 120))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(16)))
    d = ImageDraw.Draw(img)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(22, 163, 74, 255), outline=(255, 255, 255, 255), width=int(14 * k))
    sw, st_ = int(70 * k), int(80 * k)
    d.polygon([(cx, cy - st_), (cx + sw, cy - st_ + int(25 * k)), (cx + sw, cy + int(10 * k)), (cx, cy + st_), (cx - sw, cy + int(10 * k)), (cx - sw, cy - st_ + int(25 * k))], fill=(255, 255, 255, 255))
    d.line([(cx - int(30 * k), cy), (cx - int(5 * k), cy + int(25 * k)), (cx + int(35 * k), cy - int(25 * k))], fill=(22, 163, 74, 255), width=int(16 * k))
    if not maskable:
        d.text((S / 2, 105), "壓縮與解壓縮", font=font(68, "Bold"), fill=(255, 255, 255, 235), anchor="mm")
    if tag:
        d.rounded_rectangle([T(90), T(836), T(460), T(944)], radius=int(40 * k), fill=(255, 255, 255, 240))
        d.text((T(275), T(890)), "資料助秘", font=font(int(82 * k)), fill=(22, 70, 140, 255), anchor="mm")
    return img.resize((size_px, size_px), Image.LANCZOS)


def main():
    icons = os.path.join(HERE, "icons")
    os.makedirs(icons, exist_ok=True)
    os.makedirs(os.path.join(HERE, "packaging"), exist_ok=True)
    big = draw(1024)
    big.resize((512, 512), Image.LANCZOS).save(os.path.join(icons, "icon-512.png"))
    big.resize((192, 192), Image.LANCZOS).save(os.path.join(icons, "icon-192.png"))
    draw(512, maskable=True).save(os.path.join(icons, "maskable-512.png"))
    a = Image.new("RGBA", (180, 180), (22, 70, 140, 255))
    a.alpha_composite(big.resize((180, 180), Image.LANCZOS))
    a.convert("RGB").save(os.path.join(icons, "apple-touch-icon.png"))
    small = draw(1024, tag=False)                 # 小尺寸不放「資料助秘」字（太小看不清）
    small.resize((32, 32), Image.LANCZOS).save(os.path.join(icons, "favicon-32.png"))
    ico_big = [big.resize((s, s), Image.LANCZOS) for s in (256, 128, 64, 48)]
    ico_small = [small.resize((s, s), Image.LANCZOS) for s in (32, 24, 16)]
    ico_big[0].save(os.path.join(HERE, "packaging", "icon.ico"), sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)],
                    append_images=ico_big[1:] + ico_small)
    small.resize((48, 48), Image.LANCZOS).save(os.path.join(HERE, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
    # 手機 App：iOS 圖示不可透明（底色填滿）、Android 各密度、iPhone 線上安裝頁
    def opaque(n):
        bg = Image.new("RGBA", (n, n), (22, 70, 140, 255))
        bg.alpha_composite(big.resize((n, n), Image.LANCZOS))
        return bg.convert("RGB")
    ios_set = os.path.join(HERE, "apps", "ios", "ZMSArchive", "Assets.xcassets", "AppIcon.appiconset")
    if os.path.isdir(ios_set):
        opaque(1024).save(os.path.join(ios_set, "icon-1024.png"))
    for d, n in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
        out = os.path.join(HERE, "apps", "android", "res", "mipmap-" + d)
        if os.path.isdir(out):
            big.resize((n, n), Image.LANCZOS).save(os.path.join(out, "ic_launcher.png"))
    page = os.path.join(HERE, "ios")
    os.makedirs(page, exist_ok=True)
    for n in (57, 180, 512):
        opaque(n).save(os.path.join(page, "icon-%d.png" % n))
    print("完成")


if __name__ == "__main__":
    main()
