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

# 线的颜色：从 geom 里读（e2e 落盘的 --line）。读不到才退回深色主题的 #2c3040。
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

# ⚠️ 这里本来有一条 P1：「两侧同色、中间异色」就算竖线。**已废弃**，原因见下。
#
# 它在种子数据上只报 1 行（假阳性），在【真实库】上却报了 89 行 / 最长连续 70 行 ——
# 而同一张图里 P1b 只报 1 行。两者矛盾，说明红的是 P1 不是图。
#
# 问题在窗口宽度：P1 取 seam±3 共 6 个像素。内容区里这个窗口经常横跨「左栏背景 → 内容边界」，
# 于是「中间几像素异色」其实是【内容】，而左右两端恰好都是背景色 —— 长得和竖线一模一样。
# 修订2 说得对：在内容区，「两侧各 3 列颜色相等」这个判据根本不成立。
#
# 所以现在只留 P1b（缝上是不是第三种颜色）。它在旧图上照样会红（见 R14 11.4 的反证表），
# 但不会把内容边界误判成线。

# ── 2b. 更强的问法：缝那一列有没有「夹在中间的第三种颜色」 ─────────
# 上面那条 lone_line 有个覆盖漏洞：两侧本来就不同色的行会被跳过，
# 而那条线在内容区恰恰经常落在这种行上。修订2 在复验 33 时给了一个更好的问法：
#   不判「两侧相等」，判「缝上那一列的颜色既不是左边的、也不是右边的」。
# 对 32 版右缝：左 (71,72,91) 内容、缝 (44,48,64) 线、右 (18,19,26) 背景 ——
# 缝上是独立的第三种色阶，正是那条线。33 版同一行缝上 (18,19,26) = 右边，合规。
# 仍要配「连续 ≥20 行」，否则内容纹理（图片渐变）会大量假阳性。
def line_like(C, A, B, min_t=0.15, max_t=1.4, max_res=8):
    """C 是否落在「某个相邻背景 → 线色」这条射线上。

    不用绝对色差，所以与像素混合比例无关（DPR 变了也不用改阈值）；
    背景取左右两侧各试一次，哪边成立都算 —— 缝两侧本来就是两种底色。
    """
    for bg in (A, B):
        d = [LINE[i] - bg[i] for i in range(3)]
        dd = sum(x * x for x in d)
        if dd < 100:            # 背景本身就跟线色差不多，方向不可靠，跳过
            continue
        v = [C[i] - bg[i] for i in range(3)]
        t = sum(v[i] * d[i] for i in range(3)) / dd
        if t < min_t or t > max_t:
            continue
        if max(abs(v[i] - t * d[i]) for i in range(3)) <= max_res:
            return True
    return False


def third_color(center, who):
    c0 = int(round(center))
    bad = []
    for y in range(H):
        A = idle.getpixel((c0 - 4, y)); C = idle.getpixel((c0, y)); B = idle.getpixel((c0 + 4, y))
        if C == A or C == B:
            continue
        if max(abs(C[i] - A[i]) for i in range(3)) <= 4: continue
        if max(abs(C[i] - B[i]) for i in range(3)) <= 4: continue
        # ⚠️ 还必须【落在「背景 → 线色」这条射线上】。只判「既不像左也不像右」对过渡像素
        #    天然成立 —— 任何渐变/抗锯齿边缘都会产生中间色。修订2 拿三张一条线都没有的图
        #    试过，不加这一条会假阳性 762 / 837 / 1614 行。
        #
        # 这一条我改过两版，两版都是被具体数字推翻的：
        #   ① 先按他建议「距 --line ±6」→ 左缝整条漏检（反证从 1292 行掉到 0 行）。
        #      原因：1px 线在 DPR 1.5 下落在两列之间，ab3-a 左缝实测 (38,41,55)/(24,25,35)，
        #      没有一列是纯 (44,48,64)。漏检比假阳性糟得多，所以放宽。
        #   ② 再放宽到 ±20 → 他又指出余量只有 1：混合比 50% 时混色 (31,34,45) 距 --line 正好 19。
        #      这个担忧是对的，而且它会在【换 DPR】时真的发生（亚像素落点变了）。
        #   现在改成投影：判 C 能不能写成 bg + t·(line−bg)，t 落在 (0.15, 1.4)、残差 ≤8。
        #   与混合比例无关，浅色主题也适用 —— 因为它只用"两端"定义方向，不用绝对色差。
        if not line_like(C, A, B): continue
        bad.append(y)
    longest, cur = 0, 0
    bs = set(bad)
    for y in range(H):
        cur = cur + 1 if y in bs else 0
        longest = max(longest, cur)
    judge("P1b %s：缝上没有「落在 背景→线色 射线上的第三种颜色」（连续段 < 20 行）" % who,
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
