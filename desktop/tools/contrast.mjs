// contrast.mjs —— 按 WCAG 算正文区域的九宫格对比度（判据 BG1）
//
// 用法：
//   node tools/contrast.mjs <shot.png> <x> <y> <w> <h> [scale]
//   x/y/w/h 是 CSS 像素的 rect（getBoundingClientRect 的返回值），
//   scale 是「截图宽 / innerWidth」（150% 缩放屏上是 1.5），不给就按 1.5 算。
//
// 采样法（来自 1.10 轮施工单，不是我自己定的）：
//   把 rect 切成 3×3 九宫格，每格分别取
//     文字色 = 该格最亮 5% 像素的平均 RGB
//     背景色 = 该格像素的中位数 RGB
//   九格各自的对比度都算出来，取最差的那格。
// ⚠️ 为什么不用整块中位数：整块会把脸/眼睛的局部高光平均掉，
//    掩盖的正好是要判的那个极值。能掩盖极值的采样方式不能用来判极值。

import fs from 'node:fs'
import { PNG } from 'pngjs'

const [shot, xs, ys, ws, hs, scales] = process.argv.slice(2)
if (!shot) {
  console.error('用法: node tools/contrast.mjs <shot.png> <x> <y> <w> <h> [scale]')
  process.exit(1)
}
const scale = Number(scales || 1.5)
const png = PNG.sync.read(fs.readFileSync(shot))
const { width: PW, height: PH, data } = png

const px = (x, y) => {
  const i = (y * PW + x) * 4
  return [data[i], data[i + 1], data[i + 2]]
}

// WCAG 相对亮度
const rel = (r, g, b) => {
  const f = (c) => {
    c /= 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const cr = (a, b) => {
  const l1 = rel(...a), l2 = rel(...b)
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

const x0 = Math.round(Number(xs) * scale)
const y0 = Math.round(Number(ys) * scale)
const w = Math.round(Number(ws) * scale)
const h = Math.round(Number(hs) * scale)
if (x0 < 0 || y0 < 0 || x0 + w > PW || y0 + h > PH) {
  console.error('rect 越界: rect=' + [x0, y0, w, h].join(',') + ' png=' + PW + 'x' + PH)
  process.exit(2)
}

const cells = []
for (let gy = 0; gy < 3; gy++) {
  for (let gx = 0; gx < 3; gx++) {
    const cx = x0 + Math.round((gx * w) / 3)
    const cy = y0 + Math.round((gy * h) / 3)
    const cw = Math.round(w / 3)
    const ch = Math.round(h / 3)
    const arr = []
    for (let y = cy; y < cy + ch; y++) {
      for (let x = cx; x < cx + cw; x++) {
        const c = px(x, y)
        arr.push({ c, l: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] })
      }
    }
    arr.sort((a, b) => a.l - b.l)
    const n = arr.length
    // 文字：最亮 5% 的平均
    const from = Math.floor(n * 0.95)
    const top = arr.slice(from)
    const tAvg = top.reduce((s, e) => s + e.c[0], 0) / top.length
    const tAvgG = top.reduce((s, e) => s + e.c[1], 0) / top.length
    const tAvgB = top.reduce((s, e) => s + e.c[2], 0) / top.length
    // 背景：中位数
    const med = arr[Math.floor(n / 2)].c
    const tRGB = [Math.round(tAvg), Math.round(tAvgG), Math.round(tAvgB)]
    cells.push({
      cell: gx + ',' + gy,
      text: tRGB,
      bg: med,
      // BG2 用的就是这个 textLum：同一位置「有描边」和「无描边」两次采样的比值
      // 必须 ≤ 0.10 —— 它测的是描边渗进文字本体多少，不是可读性。
      textLum: Number(rel(...tRGB).toFixed(4)),
      ratio: Number(cr(tRGB, med).toFixed(2)),
    })
  }
}
const worst = cells.reduce((m, c) => (c.ratio < m.ratio ? c : m), cells[0])
console.log(JSON.stringify({ rectPx: [x0, y0, w, h], png: [PW, PH], scale, cells, worst }, null, 2))
