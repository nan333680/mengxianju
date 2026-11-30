// launch.mjs —— 绕开 ELECTRON_RUN_AS_NODE
//
// DSH 会话会给子进程设 ELECTRON_RUN_AS_NODE=1，让 electron.exe 以纯 Node 模式启动，
// 不加载任何 Electron API。这里只清子进程的环境，不动系统设置。
//
// 注意：必须 delete 掉这个键。赋空字符串不算 —— Electron 判断的是变量「存在与否」。

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const here = dirname(fileURLToPath(import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electron, [here, ...process.argv.slice(2)], {
  stdio: ['ignore', 'ignore', 'pipe'],
  env
})

// Chromium 会往 stderr 打 CSP 警告，转出去方便排查，但吞掉 EPIPE
child.stderr.on('data', (b) => {
  try { process.stderr.write(b) } catch {}
})
child.on('exit', (code) => process.exit(code ?? 0))
child.on('error', (e) => {
  console.error('启动 electron 失败：' + e.message)
  process.exit(1)
})
