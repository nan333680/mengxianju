# seam-pixels.py —— 栏缝的屏幕像素判定（R14 / B 方案）
#
# 为什么要有这个：`desktop/tools/e2e-seam.mjs` 里那 30 多条全是 getComputedStyle 读数，
# 它们能证明"opacity 是 0"，但证明不了"屏幕上真的没有那条线"。
# ⚠️ 更惨的一次教训：0.0.10-32 交付时**右缝还亮着一条线**（来自 #mxj-pose 的 border-left，
#    不是 ::after）。那条判据只读了 #mxj-h-left，右缝从头到尾没被验过 —— 全绿等于没测。
#    所以这个脚本对【两条缝】分别判定，坐标从 e2e 落盘的 tmp/seam-geom.json 读。
#
# 用法：python tools/seam-pixels.py [idle.png] [hover.png] [geom.json]
#   默认读 tmp/seam-idle.png / tmp/seam-hover-left.png / tmp/seam-geom.json
#   需要 Pillow，不进 CI（这台机器上 DSH 自带的 python 够用）。
import sys, json, os
from PIL import Image

idle_path = sys.argv[1] if len(sys.argv) > 1 else "tmp/seam-idle.png"
hover_path = sys.argv[2] if len(sys.argv) > 2 else "tmp/seam-hover-left.png"
geom_path = sys.argv[3] if len(sys.argv) > 3 else "tmp/seam-geom.json"

idle = Image.open(idle_path).convert("RGB")
hover = Image.open(hover_path).convert("RGB")
W, H = idle.size
if hover.size != idle.size:
    print("FAIL 两张图尺寸不同：%s vs %s" % (idle.size, hover.size)); sys.exit(1)

geom = json.load(open(geom_path, encoding="utf-8"))
dpr = float(geom.get("dpr") or 1.5)
seamL = float(geom["seamL"]) * dpr
seamR = float(geom["seamR"]) * dpr
print("画布 %dx%d  dpr=%.2f  左缝 x=%.1f  右缝 x=%.1f" % (W, H, dpr, seamL, seamR))

fails = []
def judge(name, ok, extra=""):
    print(("  OK   " if ok else "  FAIL ") + name + (("  -> " + extra) if extra else ""))
    if not ok: fails.append(name)

# 孤立竖线 = 同一行里「左右两侧同色、中间那几像素异色」。
# 这是那条 1px 线的特征；两侧本来就不同色的行是结构交界（中栏顶栏带 vs 左栏背景），跳过。
def lone_line(center, who):
    lo, hi = int(round(center)) - 3, int(round(center)) + 3
    bad = []
    for y in range(H):
        cl = idle.getpixel((lo, y)); cr = idle.getpixel((hi, y))
        if cl != cr:
            continue
        if any(idle.getpixel((x, y)) != cl for x in range(lo + 1, hi)):
            bad.append(y)
    # ⚠️ 只看"有没有违规行"会假阳性：一条【横向】分隔线的端头正好落在缝附近时，
    #    那一两行的中间像素是线的端色，两侧却是背景 —— 长得跟竖线一模一样。
    #    真正的那条线是贯穿全高的，所以判的是【最长连续违规行段】≥ 20 行。
    #    （反证：改之前的 tmp/ab3-a.png 是 143/1293 行违规，连续段远大于 20。）
    longest = 0
    cur = 0
    for y in range(H):
        if y in set(bad):
            cur += 1; longest = max(longest, cur)
        else:
            cur = 0
    judge("P1 %s：平时没有贯穿的孤立竖线（最长连续违规段 < 20 行）" % who,
          longest < 20, "违规 %d 行，最长连续段 %d 行" % (len(bad), longest))

lone_line(seamL, "左缝")
lone_line(seamR, "右缝")

# ── 2b. 更强的问法：缝那一列有没有「夹在中间的第三种颜色」 ─────────
# 上面那条 lone_line 有个覆盖漏洞：两侧本来就不同色的行会被跳过，
# 而那条线在内容区恰恰经常落在这种行上。修订2 在复验 33 时给了一个更好的问法：
#   不判「两侧相等」，判「缝上那一列的颜色既不是左边的、也不是右边的」。
# 对 32 版右缝：左 (71,72,91) 内容、缝 (44,48,64) 线、右 (18,19,26) 背景 ——
# 缝上是独立的第三种色阶，正是那条线。33 版同一行缝上 (18,19,26) = 右边，合规。
# 仍要配「连续 ≥20 行」，否则内容纹理（图片渐变）会大量假阳性。
def third_color(center, who):
    c0 = int(round(center))
    bad = []
    for y in range(H):
        A = idle.getpixel((c0 - 4, y)); C = idle.getpixel((c0, y)); B = idle.getpixel((c0 + 4, y))
        if C == A or C == B:
            continue
        if max(abs(C[i] - A[i]) for i in range(3)) <= 4: continue
        if max(abs(C[i] - B[i]) for i in range(3)) <= 4: continue
        bad.append(y)
    longest, cur = 0, 0
    bs = set(bad)
    for y in range(H):
        cur = cur + 1 if y in bs else 0
        longest = max(longest, cur)
    judge("P1b %s：缝上那一列不是「第三种颜色」（连续段 < 20 行）" % who,
          longest < 20, "疑似 %d 行，最长连续段 %d 行" % (len(bad), longest))

third_color(seamL, "左缝")
third_color(seamR, "右缝")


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
    judge("P2 左缝的差异行全部 ≥ 36 CSS px（紫条和线不戳进标题带）",
          min(diff_rows) >= 36 * dpr, "最小差异行 %d，标题带高 %d" % (min(diff_rows), int(36 * dpr)))
else:
    judge("P2 左缝两张图有差异（否则 P1/P3 都在验一张没变化的图）", False, "差异行 0")

print()
print(("%d failed" % len(fails)) if fails else "all passed")
sys.exit(1 if fails else 0)
