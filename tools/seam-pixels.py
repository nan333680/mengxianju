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
hover_path = sys.argv[2] if len(sys.argv) > 2 else "tmp/seam-hover.png"
geom_path = sys.argv[3] if len(sys.argv) > 3 else "tmp/seam-geom.json"
lineoff_path = sys.argv[4] if len(sys.argv) > 4 else "tmp/seam-lineoff.png"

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

# ── 2b. 差分判据：把 --line 抽掉之后，缝上还剩什么 ─────────────
#
# 这一条替换掉了之前三版「按颜色猜线」的判据，三次都是被具体数字推翻的：
#   ① 距 --line ±6      → 1px 线在 DPR 1.5 下落在两列之间，没有纯色列，左缝整条漏检
#   ② 放宽到 ±20        → 混合比 50% 时混色 (31,34,45) 距 --line 正好 19，余量只有 1
#   ③ 改成沿「背景→线色」投影 → 深色主题里 bg2(#1a1c26) 恰好落在这条射线上
#                          （bg2-bg=(8,9,12) 与 line-bg=(26,29,38) 同向，比值 3.2:1），
#                          于是所有「两档背景之间的过渡灰」都被判成线。投影只换了形式。
#
# 根子上的问题是：这些判据都在【猜】线的颜色特征。而线有多个来源
# （.mxj-h::after、#mxj-pose 的 border-left……），每多一个来源就多一次漏检。
#
# 差分不猜任何东西：e2e 会把 --line 临时改成背景色再截一张 seam-lineoff.png。
# 所有引用 --line 的线会一起消失，所以两张图的差分就是「线的总和」。
# 判据：缝附近每一列的【最长连续差异行】必须 < 20。
#   · 竖线的差异是连续上千行 → 红
#   · 横分隔线的差异每处只有 1~2 行 → 不进连续段
#   · 完全不需要知道线是什么颜色，换主题、换 DPR 都不用改阈值
if not os.path.exists(lineoff_path):
    judge("P0 差分参照图存在（缺了就没法判，别静默跳过）", False, lineoff_path)
else:
    off = Image.open(lineoff_path).convert("RGB")
    if off.size != idle.size:
        judge("P0 差分参照图与 idle 同尺寸", False, "%s vs %s" % (off.size, idle.size))
    else:
        def col_run(center, who):
            c0 = int(round(center))
            best, bestx = 0, None
            for x in range(c0 - 6, c0 + 7):
                run = longest = 0
                for y in range(H):
                    if idle.getpixel((x, y)) != off.getpixel((x, y)):
                        run += 1
                        longest = max(longest, run)
                    else:
                        run = 0
                if longest > best:
                    best, bestx = longest, x
            judge("P0 %s：抽掉 --line 后，缝附近没有连续成条的差异（最长 < 20 行）" % who,
                  best < 20, "最大连续差异 %d 行（x=%s）" % (best, bestx))
        col_run(seamL, "左缝")
        col_run(seamR, "右缝")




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
