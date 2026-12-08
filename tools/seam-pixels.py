# seam-pixels.py —— 栏缝的屏幕像素判定（R14 / B 方案）
#
# 为什么要有这个：e2e-seam.mjs 里那 25 条全是 getComputedStyle 读数，
# 它们能证明"opacity 是 0"，但不能证明"屏幕上真的没有那条线"。
# 1px 的东西恰恰是 computed 读数骗人的重灾区（采样步长、抗锯齿、半像素都会藏住它）。
# 所以这一条必须看像素。
#
# 用法：python tools/seam-pixels.py [idle.png] [hover.png]
#   默认读 tmp/seam-idle.png 和 tmp/seam-hover.png（由 desktop/tools/e2e-seam.mjs 产出）
#   需要 Pillow。这台机器上 DSH 自带的 python 就够，不进 CI。
import sys, collections
from PIL import Image

idle_path = sys.argv[1] if len(sys.argv) > 1 else "tmp/seam-idle.png"
hover_path = sys.argv[2] if len(sys.argv) > 2 else "tmp/seam-hover.png"

idle = Image.open(idle_path).convert("RGB")
hover = Image.open(hover_path).convert("RGB")
W, H = idle.size
if hover.size != idle.size:
    print("FAIL 两张图尺寸不同：%s vs %s" % (idle.size, hover.size)); sys.exit(1)

scale = W / 1400.0            # --size=1400x900，DPR 1.5 => 2100x1353
PROBE_Y = 600                 # 物理像素，落在内容区中部

fails = []
def judge(name, ok, extra=""):
    print(("  OK   " if ok else "  FAIL ") + name + (("  -> " + extra) if extra else ""))
    if not ok: fails.append(name)

# ── 1. 在 hover 图上找到紫条 ───────────────────────────────
# 紫条是"与两侧背景都不同"的一段连续列；宽度必须 ≈ 9 CSS px。
base = idle.getpixel((0, PROBE_Y))
runs = []
cur = []
for x in range(W):
    ph = hover.getpixel((x, PROBE_Y))
    pi = idle.getpixel((x, PROBE_Y))
    if ph != pi:
        cur.append(x)
    elif cur:
        runs.append(cur); cur = []
if cur: runs.append(cur)

# 只关心"从背景色出发的孤立细段"，宽度 5~40 物理像素
cands = [r for r in runs if 5 <= len(r) <= 40]
if not cands:
    print("FAIL 在 hover 图上找不到紫条（差异段：%s）" % ([(r[0], r[-1]) for r in runs[:6]],)); sys.exit(1)
band = cands[0]
bw = band[-1] - band[0] + 1
center = (band[0] + band[-1]) / 2.0
print("紫条物理列 %d..%d（宽 %d，中心 %.1f）" % (band[0], band[-1], bw, center))

judge("P3 紫条物理宽 = 9 CSS px × DPR（含抗锯齿容差 ±2）",
      abs(bw - 9 * scale) <= 2, "实测 %d，期望 %.1f" % (bw, 9 * scale))

# ── 2. 冷启动时那条"孤立 1px 线"必须不存在 ────────────────
#
# ⚠️ 第一版这条写的是"紫条那 ±4px 全高只有 1 种颜色"，直接红了 —— 但红得没道理：
#    这一带里天然有【横向】的分隔线、卡片边框、中栏顶栏带的色阶穿过，
#    全区域当然不止一种颜色。判据写错了对象。
#
# 真正要判的是【孤立竖线】：某一行的左右两侧同色、中间那 1px 却异色。
# 这才是那条线的特征（A 版里 x=351 是 (44,48,64)，两侧是 (18,19,26)）。
# 两侧本来就不同色的行（中栏顶栏带 vs 左栏背景）是结构交界，跳过 —— 那是该有的分界。
lo = int(center - 3)
hi = int(center + 3)
bad = []
for y in range(H):
    cl = idle.getpixel((lo, y)); cr = idle.getpixel((hi, y))
    if cl != cr:
        continue                      # 结构交界，跳过
    mid = [idle.getpixel((x, y)) for x in range(lo + 1, hi)]
    if any(c != cl for c in mid):
        bad.append((y, cl, mid))
judge("P1 冷启动：不存在「两侧同色、中间异色」的孤立竖线",
      len(bad) == 0, "违规 %d 行，例：%s" % (len(bad), bad[:2]))

# ── 3. hover 才出现的东西不许进 36px 标题带 ───────────────
diff_rows = [y for y in range(H)
             if any(idle.getpixel((x, y)) != hover.getpixel((x, y))
                    for x in range(lo, hi + 1))]
if diff_rows:
    judge("P2 两张图的差异行全部 ≥ 36 CSS px（紫条和线不戳进标题带）",
          min(diff_rows) >= 36 * scale,
          "最小差异行 %d，36px 带宽 %d" % (min(diff_rows), int(36 * scale)))
else:
    judge("P2 两张图在缝附近完全一致（说明 hover 根本没生效，这条不可信）", False, "差异行 0")

print()
print("1 failed" if len(fails) == 1 else ("%d failed" % len(fails)) if fails else "all passed")
sys.exit(1 if fails else 0)
