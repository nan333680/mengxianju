# seam-pixels.py —— 栏缝的屏幕像素判定（0.0.10-34 / R17 判据 1）
#
# 为什么要有这个：desktop/tools/e2e-seam.mjs 里那些断言全是 getComputedStyle 读数，
# 能证明"背景色算出来是 6% fg"，证明不了"屏幕上真的有那一列像素"。
# 0.0.10-32 就是这么漏的：右缝还亮着 #mxj-pose 的 border-left，判据只读了 #mxj-h-left。
#
# ⚠️ 0.0.10-34 换了判据方向，这是第三版：
#   · 第一版（B 方案时期）：抽掉 --line，两图差分必须【没有】连续成条的差异。
#     它证明的是"平时没有线"—— 而 B 方案本身在 docs/R17 被判为修过头（用户报的是线太显眼，
#     不是不该有边界）。判据跟着规格走，规格改了它就该改，不能留着当护身符。
#   · 第二版（本文）：「缝上有一列比两侧底色亮 ≥ 3」+ 负样本必须红。
#     每次判定都带一张【把线铺成透明】的参照图，同一个函数跑两遍，
#     一遍绿一遍红 —— 这才叫"这条判据能失败"。
#
# 用法：python tools/seam-pixels.py [idle.png] [hover.png] [geom.json] [lineoff.png]
import sys, json, os
from PIL import Image

idle_path = sys.argv[1] if len(sys.argv) > 1 else "tmp/seam-idle.png"
hover_path = sys.argv[2] if len(sys.argv) > 2 else "tmp/seam-hover.png"
geom_path = sys.argv[3] if len(sys.argv) > 3 else "tmp/seam-geom.json"
lineoff_path = sys.argv[4] if len(sys.argv) > 4 else "tmp/seam-lineoff.png"

idle = Image.open(idle_path).convert("RGB")
hover = Image.open(hover_path).convert("RGB")
W, H = idle.size
if hover.size != idle.size:
    print("FAIL 两张图尺寸不同：%s vs %s" % (idle.size, hover.size)); sys.exit(1)

geom = json.load(open(geom_path, encoding="utf-8"))

def _hex2rgb(h):
    h = (h or "").strip().lstrip("#")
    if len(h) == 3: h = "".join(c * 2 for c in h)
    if len(h) != 6: return None
    try: return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError: return None

LINE = _hex2rgb(geom.get("line")) or (44, 48, 64)
print("线的颜色 --line = %s -> %s" % (geom.get("line") or "(缺，用默认)", LINE))
dpr = float(geom.get("dpr") or 1.5)
seamL = float(geom["seamL"]) * dpr
seamR = float(geom["seamR"]) * dpr
print("画布 %dx%d  dpr=%.2f  左缝 x=%.1f  右缝 x=%.1f" % (W, H, dpr, seamL, seamR))

fails = []
def judge(name, ok, extra=""):
    print(("  OK   " if ok else "  FAIL ") + name + (("  -> " + extra) if extra else ""))
    if not ok: fails.append(name)

# 只取竖线真正存在的那段 y：标题带（36 CSS px）以上不算，底部按钮区也不算。
Y0 = int(round(36 * dpr)) + int(round(20 * dpr))
Y1 = H - int(round(40 * dpr))

def col_med(img, x, y0=Y0, y1=Y1, step=3):
    """整列的 RGB 中位数。用中位数不用均值：这一列要穿过气泡、图片、文字，
    均值会被任意一个亮点拖跑，中位数取的是"这条竖线上最常见的颜色"。"""
    px = [img.getpixel((x, y)) for y in range(y0, y1, step)]
    if not px: return None
    return tuple(sorted(p[i] for p in px)[len(px) // 2] for i in range(3))

def maxdiff(a, b):
    return max(abs(a[i] - b[i]) for i in range(3))

def boundary_delta(img, center, half_css=3, ref_lo=18, ref_hi=25):
    """缝中心 ±half_css 内的列，与两侧 ref_lo..ref_hi CSS px 处的底色比，
    返回最大的单通道差。这就是"边界看不看得见"的量化。"""
    c = int(round(center))
    refs = []
    for dx in range(ref_lo, ref_hi + 1):
        for s in (-1, 1):
            x = c + s * int(round(dx * dpr))
            if 0 <= x < W:
                cm = col_med(img, x)
                if cm: refs.append(cm)
    if not refs: return None, None, None, None
    ref = tuple(sorted(r[i] for r in refs)[len(refs) // 2] for i in range(3))
    best, bestx, bestc = 0, c, None
    for x in range(max(0, c - half_css), min(W, c + half_css + 1)):
        cm = col_med(img, x)
        if not cm: continue
        d = maxdiff(cm, ref)
        if d > best: best, bestx, bestc = d, x, cm
    return best, bestx, ref, bestc

# ── P0 边界存在（34 版的新规格）──────────────────────────────
# 要求两件事同时成立：
#   下界 3  —— 边界看得见（R17 判据 1 的阈值）
#   上界    —— 明显淡于 --line，否则又回到"线太显眼"那个原始问题
lineDelta = None
for who, center in (("左缝", seamL), ("右缝", seamR)):
    d, x, ref, cm = boundary_delta(idle, center)
    if d is None:
        judge("P0 %s：取样失败" % who, False); continue
    if lineDelta is None:
        lineDelta = maxdiff(LINE, ref)
        print("  参考：--line 相对底色的最大通道差 = %d；底色 %s" % (lineDelta, ref))
    judge("P0 %s：平时就有一条能测到的边界（最大通道差 ≥ 3）" % who, d >= 3,
          "实测 %d（x=%d，线色 %s）" % (d, x, cm))
    judge("P0 %s：这条边界明显淡于 --line（不回到原来那种显眼度）" % who,
          lineDelta is None or d * 2 <= lineDelta + 2,
          "实测 %d，--line 是 %d" % (d, lineDelta))

# ── P0 反例：同一条判据在"把线铺成透明"的图上必须红 ─────────
# 没有这一条，P0 就只是一个"看起来对"的数字。
if not os.path.exists(lineoff_path):
    judge("P0 反例图存在（缺了就没法证明判据能失败）", False, lineoff_path)
else:
    off = Image.open(lineoff_path).convert("RGB")
    if off.size != idle.size:
        judge("P0 反例图与 idle 同尺寸", False, "%s vs %s" % (off.size, idle.size))
    else:
        for who, center in (("左缝", seamL), ("右缝", seamR)):
            d2, x2, _, _ = boundary_delta(off, center)
            judge("P0 反例 %s：线铺成透明后同一条判据必须红（< 3）" % who, d2 is not None and d2 < 3,
                  "实测 %d（x=%s）" % (d2, x2) if d2 is not None else "取样失败")

# ── P4 两条缝一样 ──────────────────────────────────────────
dL, _, _, _ = boundary_delta(idle, seamL)
dR, _, _, _ = boundary_delta(idle, seamR)
if dL is not None and dR is not None:
    judge("P4 左右两缝的边界强度相同（不是一明一暗，32 版就是这个错）", abs(dL - dR) <= 2,
          "左 %d / 右 %d" % (dL, dR))

# ── P5 hover 之后边界更强 ───────────────────────────────────
dH, _, _, _ = boundary_delta(hover, seamL)
if dH is not None and dL is not None:
    judge("P5 hover 后左缝的边界更强（线换成 --line）", dH > dL, "idle %d -> hover %d" % (dL, dH))

# 紫条：在 hover 图里找"与 idle 不同"的连续列段，宽度必须 ≈ 9 CSS px。
PROBE_Y = int(H / 2)
runs, cur = [], []
for x in range(W):
    if hover.getpixel((x, PROBE_Y)) != idle.getpixel((x, PROBE_Y)):
        cur.append(x)
    elif cur:
        runs.append(cur); cur = []
if cur: runs.append(cur)
cands = [r for r in runs if 5 <= len(r) <= 40]
if cands:
    band = min(cands, key=lambda r: abs((r[0] + r[-1]) / 2.0 - seamL))
    bw = band[-1] - band[0] + 1
    judge("P3 左缝紫条物理宽 = 9 CSS px × DPR（含抗锯齿容差 ±2）",
          abs(bw - 9 * dpr) <= 2, "实测 %d，期望 %.1f" % (bw, 9 * dpr))
else:
    judge("P3 左缝紫条找得到（找不到说明 hover 没生效，后面的结论都不可信）", False,
          "5..40px 的差异段：%s" % ([(r[0], r[-1]) for r in runs[:6]],))

# hover 才出现的东西不许进 36px 标题带
lo, hi = int(round(seamL)) - 4, int(round(seamL)) + 4
diff_rows = [y for y in range(H)
             if any(idle.getpixel((x, y)) != hover.getpixel((x, y)) for x in range(lo, hi + 1))]
if diff_rows:
    judge("P2 左缝 hover 新出现的像素全部 ≥ 36 CSS px（紫条不戳进标题带）",
          min(diff_rows) >= 36 * dpr, "最小差异行 %d，标题带高 %d" % (min(diff_rows), int(36 * dpr)))
else:
    judge("P2 左缝两张图有差异（否则 P3 在验一张没变化的图）", False, "差异行 0")

print()
print(("%d failed" % len(fails)) if fails else "all passed")
sys.exit(1 if fails else 0)
