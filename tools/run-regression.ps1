<#
  跑全部 e2e 套件，串行。

  ⚠️ 必须在 pwsh 7+ 下跑：pwsh -NoProfile -File tools\run-regression.ps1
     本文件（当前）【没有 BOM】，通篇是中文注释。Windows PowerShell 5.1 会按 ANSI（GBK）
     去解码这些字节，把注释里的引号和括号吃掉，然后在第 57 行附近报
     「Unexpected token '$('  in expression or statement」—— 一套都跑不起来，
     而且报错行号和真实内容对不上，很容易以为是文件坏了。
     （pwsh 7 按 UTF-8 读，带不带 BOM 都能跑，所以别为了迁就 5.1 去补 ——
      补了也只过「能解析」这一关，npx 那个坑（见 build-apk.ps1）照样卡住。）

  ⚠️ 必须串行：每套自己起一个 http server 并驱动一个 Chrome 实例，
     并发跑会互相抢 Chrome，报 "Navigating frame was detached" /
     "LifecycleWatcher terminated"，结果是随机的假失败。

  用法：
    pwsh -NoProfile -File tools/run-regression.ps1
    pwsh -NoProfile -File tools/run-regression.ps1 -Only "e2e-mem*.mjs"
    pwsh -NoProfile -File tools/run-regression.ps1 -Smoke   # R64：只跑 tools/smoke-suites.txt 那份名单

  结果同时写进 _regress.log（每套一行 + 末尾汇总 + DONE 结尾）。
  -Smoke 写 _regress-smoke.log，不覆盖全量 _regress.log；名单缺套 / 拼错 / 重复会在开跑前报错退出。
#>
param([string]$Only = "", [switch]$Smoke)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$log  = Join-Path $root '_regress.log'

# 残留的 Chrome 会占着调试端口，让下一套连不上
# 依赖真实模型的套件从这里取 Key。没有这个文件时它们会拿占位符跑，预期失败 ——
# 那些套件测的是端到端真实链路，没法脱离真 Key（见 CHANGELOG「测试环境的连带修改」）。
$keyFile = Join-Path $root '_archive\apikey.txt'
if (Test-Path $keyFile) {
  $env:DSH_API_KEY = (Get-Content $keyFile -Raw).Trim()
  Write-Host "已载入 DSH_API_KEY：依赖真实模型的套件会真调 API（会计费）"
} else {
  Write-Host "未找到 _archive\apikey.txt —— 依赖真实模型的套件会失败，属预期" -ForegroundColor Yellow
}

taskkill /F /IM chrome.exe 2>$null | Out-Null
Start-Sleep -Milliseconds 800

$files = Get-ChildItem -Path (Join-Path $root 'e2e') -Filter 'e2e-*.mjs' -File |
         Where-Object { $_.Name -ne 'e2e-helper.mjs' -and $_.Name -ne 'e2e-src.mjs' } | Sort-Object Name
if ($Smoke) {
  # R64：smoke 名单是【唯一来源】— tools\smoke-suites.txt。缺套 / 拼错 / 重复都开跑前停。
  $smokeFile = Join-Path $root 'tools\smoke-suites.txt'
  if (-not (Test-Path $smokeFile)) { Write-Host "找不到 smoke 名单：$smokeFile" -ForegroundColor Red; exit 2 }
  $smokeAll = @()
  foreach ($rawLine in Get-Content $smokeFile -Encoding UTF8) {
    $nm = ($rawLine -split '#', 2)[0].Trim()
    if ($nm) { $smokeAll += $nm }
  }
  $dupes = @($smokeAll | Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object Name)
  if ($dupes.Count) { Write-Host "smoke 名单有重复的套件：$($dupes -join ', ')" -ForegroundColor Red; exit 2 }
  $byName = @{}
  foreach ($f in $files) { $byName[$f.BaseName] = $f }
  $unknown = @($smokeAll | Where-Object { -not $byName.ContainsKey($_) })
  if ($unknown.Count) { Write-Host "smoke 名单里有不存在的套件（拼错 / 改名？）：$($unknown -join ', ')" -ForegroundColor Red; exit 2 }
  $files = @($smokeAll | ForEach-Object { $byName[$_] })
  $log = Join-Path $root '_regress-smoke.log'
  Write-Host "smoke 名单：$($files.Count) 套（tools\smoke-suites.txt）→ $log"
}
if ($Only) { $files = $files | Where-Object { $_.Name -like $Only } }
if ($Smoke -and $files.Count -eq 0) { Write-Host 'smoke 名单 + -Only 筛完是 0 套' -ForegroundColor Red; exit 2 }

Set-Content -Path $log -Value "" -Encoding UTF8
$pass = 0; $fail = 0; $fails = @()
$sw = [Diagnostics.Stopwatch]::StartNew()

foreach ($f in $files) {
  $t0 = [Diagnostics.Stopwatch]::StartNew()
  # ⚠️ 不要写成 `& node x 2>&1 | Out-String`。
  # PowerShell 5.1 会把原生命令的 stderr 逐行包成 ErrorRecord 再格式化，
  # 实测把整套回归从「几十分钟」拖成「六小时」——套件本身只要 15~30 秒。
  # 交给 cmd 做文件重定向，PowerShell 完全不碰这些字节。
  $tmpOut = Join-Path $root '_e2e_out.tmp'
  Push-Location $root
  cmd /c "node `"$($f.FullName)`" > `"$tmpOut`" 2>&1"
  $code = $LASTEXITCODE
  Pop-Location
  $out = if (Test-Path $tmpOut) { Get-Content $tmpOut -Raw -Encoding UTF8 } else { '' }
  Remove-Item $tmpOut -Force -ErrorAction SilentlyContinue
  $t0.Stop()

  # 三种汇总格式都要认（各套件是不同时期写的，没统一过）
  # 三种汇总格式，各套件是不同时期写的，没统一过：
  #   pass=8 fail=0        /  通过 23 项，失败 0 项  /  通过 31 / 失败 0
  # ⚠️ 第三种一直没被认出来（e2e-appearance 就是它），日志里显示成"(无汇总)"——
  #    判定本身没错（靠 exit code 兜底），但"通过 N 项"这个数字丢了。
  # 第四、第五种是 0.5.8.3 补的：以前只认前三种，于是 channel(54 项) / writer(31 项) /
  # viewmode(39 条) 三套一直被记成「无汇总」—— 通过数不进总数，更糟的是【真断言失败
  # 被当成崩溃、白重试一次】，违反下面「断言失败绝不重试」那条。
  # tools/ci-check.mjs 第 6 项会扫全仓库，保证新套件不敢再发明第六种。
  $m = [regex]::Match($out, 'pass=(\d+)\s+fail=(\d+)')
  if (-not $m.Success) { $m = [regex]::Match($out, '通过\s+(\d+)\s*项[^0-9]*失败\s+(\d+)') }
  if (-not $m.Success) { $m = [regex]::Match($out, '通过\s+(\d+)\s*/\s*失败\s+(\d+)') }
  if (-not $m.Success) { $m = [regex]::Match($out, '(\d+)\s*项?\s*通过\s*[/／]\s*(\d+)\s*项?\s*失败') }
  if (-not $m.Success) { $m = [regex]::Match($out, '通过\s+(\d+)\s*项\s*[/／]\s*失败\s+(\d+)\s*项?') }
  if ($m.Success) {
    $p = [int]$m.Groups[1].Value; $fl = [int]$m.Groups[2].Value
    if ($fl -eq 0) { $verdict = 'PASS' } else { $verdict = 'FAIL' }
    $note = "通过 $p 项，失败 $fl 项"
    $pass += $p; $fail += $fl
    if ($fl -gt 0) { $fails += "$($f.Name)  pass=$p fail=$fl" }
    # ⚠️ 汇总说 0 失败、进程退出码却非 0（browser.close() 抛错 / 进程被杀）也算失败。
    #    ci.yml 的判据是「退出码非 0 或 汇总 fail>0」，两边必须一致 ——
    #    否则同一次运行会出现「CI 红、本地绿」，那是最难查的一类差异。
    if ($fl -eq 0 -and $code -ne 0) {
      $verdict = 'FAIL'
      $note += "，但退出码 $code"
      $fail++
      $fails += "$($f.Name)  汇总 fail=0 但退出码 $code"
    }
  } else {
    # 实况型（只打印过程给你看，没有断言）：没崩就算过
    if ($code -ne 0) { $verdict = 'FAIL' } else { $verdict = 'PASS' }
    $note = '(无汇总)'
    if ($code -ne 0) { $fails += "$($f.Name)  退出码 $code"; $fail++ }
  }

  # 崩溃重试（v0.4.1 加）：套件【没有汇总行且退出码非 0】= 它是在 puppeteer 层崩的
  #   （detached Frame / LifecycleWatcher disposed 那一类），整轮跑时会偶发 ——
  #   仓库注释里早就写了"结果是随机的假失败"。这种重试一次是有意义的；
  #   【断言失败绝不重试】—— 那才是真信号。崩溃那次的输出存到 tmp/failed/，不隐瞒。
  $retried = $false
  if ($verdict -eq 'FAIL' -and -not $m.Success) {
    $retried = $true
    cmd /c "node `"$($f.FullName)`" > `"$tmpOut`" 2>&1"
    $code2 = $LASTEXITCODE
    $out2 = if (Test-Path $tmpOut) { Get-Content $tmpOut -Raw -Encoding UTF8 } else { '' }
    Remove-Item $tmpOut -Force -ErrorAction SilentlyContinue
    $m2 = [regex]::Match($out2, 'pass=(\d+)\s+fail=(\d+)')
    if (-not $m2.Success) { $m2 = [regex]::Match($out2, '通过\s+(\d+)\s*项[^0-9]*失败\s+(\d+)') }
    if (-not $m2.Success) { $m2 = [regex]::Match($out2, '通过\s+(\d+)\s*/\s*失败\s+(\d+)') }
    if ($m2.Success) {
      $p2 = [int]$m2.Groups[1].Value; $fl2 = [int]$m2.Groups[2].Value
      if ($fl2 -eq 0) {
        $verdict = 'PASS'; $note = '（崩过一次，重试通过）'
        $pass += $p2
        # 重试通过 = 那次崩溃不该再算进失败数、也不该留在失败清单里（v0.4.3 修：否则汇总虚报一项）
        $fail--; $fails = @($fails | Where-Object { $_ -notlike "$($f.Name)*" })
      } else {
        $note = '通过 ' + $p2 + ' 项，失败 ' + $fl2 + ' 项（含重试）'
        $pass += $p2; $fail += $fl2; $fails += ($f.Name + '  pass=' + $p2 + ' fail=' + $fl2)
      }
    } elseif ($code2 -eq 0) {
      $verdict = 'PASS'; $note = '（崩过一次，重试通过）(无汇总)'
      $fail--; $fails = @($fails | Where-Object { $_ -notlike "$($f.Name)*" })
    } else {
      $note = '（崩 + 重试仍崩，退出码 ' + $code2 + '）'
    }
  }

  # 失败的套件把完整输出留下来（v0.4.1 加）—— 整轮里某套红了，事后能直接看到原因
  if ($verdict -eq 'FAIL') {
    $dir = Join-Path $root 'tmp\failed'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    $saveAs = Join-Path $dir ($f.Name -replace '\.mjs$', '.log')
    Set-Content -Path $saveAs -Value $out -Encoding UTF8
  }
  $line = "{0,-4} {1,-26} {2}   [{3:N1}s]" -f $verdict, $f.Name, $note, $t0.Elapsed.TotalSeconds
  Add-Content -Path $log -Value $line -Encoding UTF8
  Write-Host $line
}

$mins = [math]::Round($sw.Elapsed.TotalMinutes, 1)
$summary = "汇总: 通过 $pass / 失败 $fail / 共 $($files.Count) 套 / 耗时 $mins 分钟"
Add-Content -Path $log -Value $summary -Encoding UTF8
if ($fails.Count) {
  Add-Content -Path $log -Value "---- 失败清单 ----" -Encoding UTF8
  $fails | ForEach-Object { Add-Content -Path $log -Value "  $_" -Encoding UTF8 }
}
Add-Content -Path $log -Value 'DONE' -Encoding UTF8
Write-Host $summary
