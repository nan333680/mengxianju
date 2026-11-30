#!/usr/bin/env node
/**
 * version.mjs —— 梦弦居桌面端的版本号转换
 *
 * 手写四段的「显示号」（0.5.8.12），自动转成 electron-builder /
 * electron-updater 能吃的 semver（0.5.9-12）。
 *
 * 用法：
 *   node version.mjs 0.5.8.12           # 只打印，不改文件
 *   node version.mjs 0.5.8.12 --write   # 同时写进 package.json 的 version
 *   node version.mjs --show             # 从 package.json 反推显示号
 *
 * 规则：
 *   三段 0.5.9    → 0.5.9        正式版，原样
 *   四段 0.5.8.12 → 0.5.9-12     第三段 +1，第四段挪到 - 后面
 *
 * 为什么不能直接写四段：electron-builder 的 channel getter 会调
 * semver.prerelease(version)，非法 semver 直接抛 TypeError。
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PKG = join(here, 'package.json')

/** 显示号 → semver */
export function toSemver(display) {
  const s = String(display).trim().replace(/^v/i, '')
  const parts = s.split('.')
  if (parts.length < 3 || parts.length > 4) {
    throw new Error('版本号必须是三段或四段：' + display)
  }
  if (parts.some(p => !/^\d+$/.test(p))) {
    throw new Error('每一段都只能是数字：' + display)
  }
  if (parts.length === 3) return parts.join('.')
  const [major, minor, patch, seq] = parts
  return major + '.' + minor + '.' + (Number(patch) + 1) + '-' + seq
}

/** semver → 显示号（反推，只给 --show） */
export function toDisplay(version) {
  const s = String(version).trim().replace(/^v/i, '')
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/.exec(s)
  if (!m) throw new Error('看不懂这个 version：' + version)
  const major = m[1], minor = m[2], patch = m[3], seq = m[4]
  if (seq === undefined) return major + '.' + minor + '.' + patch
  const back = Number(patch) - 1
  if (back < 0) throw new Error('预发布号推不出显示号：' + version)
  return major + '.' + minor + '.' + back + '.' + seq
}

function readPkg() {
  if (!existsSync(PKG)) throw new Error('这个目录没有 package.json：' + PKG)
  return JSON.parse(readFileSync(PKG, 'utf8'))
}

// ---------- CLI ----------
const argv = process.argv.slice(2)
if (argv.length === 0) {
  console.log('用法: node version.mjs <显示号> [--write]')
  console.log('      node version.mjs --show')
  process.exit(0)
}
try {
  if (argv.includes('--show')) {
    const pkg = readPkg()
    console.log('version ', pkg.version)
    console.log('display ', toDisplay(pkg.version))
    process.exit(0)
  }
  const input = argv.find(a => !a.startsWith('--'))
  if (!input) throw new Error('缺少显示号')
  const version = toSemver(input)
  console.log('display ', input)
  console.log('version ', version)
  console.log('file    ', '梦弦居-' + input)
  if (argv.includes('--write')) {
    const pkg = readPkg()
    pkg.version = version
    writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n')
    console.log('written ', PKG)
  }
} catch (e) {
  console.error('错误：' + e.message)
  process.exit(1)
}
