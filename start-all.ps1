# 一键启动：后端 + 设备模拟器 + 前端（Windows PowerShell 5.1 / PowerShell 7 均可）
# 用法（在仓库根目录）：
#   ./start-all.ps1                 启动全部（H2 数据库）
#   ./start-all.ps1 -Demo           启动后写入演示数据（主卧/客厅家具与 13 台设备布放）
#   ./start-all.ps1 -Reset          先清空 H2 数据库（空白环境）再启动
#   ./start-all.ps1 -Reset -Demo    回到干净的演示起点
#   ./start-all.ps1 -Database mysql 使用 MySQL（需先设置 DB_URL / DB_USER / DB_PASSWORD）
#   ./start-all.ps1 -Season WINTER  固定模拟器季节
# 若提示“禁止运行脚本”，先执行：Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
param(
    [switch]$Demo,
    [switch]$Reset,
    [ValidateSet('h2','mysql')][string]$Database = 'h2',
    [ValidateSet('AUTO','SPRING','SUMMER','AUTUMN','WINTER')][string]$Season = 'AUTO'
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$simulator = Join-Path $root 'simulator'

function Need($cmd, $hint) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Write-Host "缺少 $cmd：$hint" -ForegroundColor Red; exit 1 }
}
Need 'java' '请安装 JDK 21 并加入 PATH'
Need 'node' '请安装 Node.js 18 以上（推荐 20/22 LTS）'
Need 'npm' '随 Node.js 一起安装'

# 没装 Maven 时使用后端自带的 Maven Wrapper（首次会自动下载 Maven）
$mvn = if (Get-Command 'mvn' -ErrorAction SilentlyContinue) { 'mvn' } else { '.\mvnw.cmd' }

function Test-Backend {
    try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8080/api/health' -TimeoutSec 2; return $r.status -eq 'UP' } catch { return $false }
}

if (Test-Backend) {
    Write-Host '8080 端口上已经有后端在运行，跳过启动后端。' -ForegroundColor Yellow
    if ($Reset) { Write-Host '注意：后端正在运行，-Reset 没有生效。请先关闭后端窗口再执行。' -ForegroundColor Red }
} else {
    if ($Reset) {
        $data = Join-Path $backend 'data'
        if (Test-Path $data) { Remove-Item -Recurse -Force $data; Write-Host '已清空 H2 数据库（backend/data）' -ForegroundColor Yellow }
    }
    $profileArg = if ($Database -eq 'mysql') { " '-Dspring-boot.run.profiles=mysql'" } else { '' }
    Write-Host "启动后端（$Database）…新窗口中首次启动需下载依赖，约 1～3 分钟"
    Start-Process powershell -WorkingDirectory $backend -ArgumentList '-NoExit', '-Command', "`$Host.UI.RawUI.WindowTitle='后端 8080'; $mvn spring-boot:run$profileArg"
    $deadline = (Get-Date).AddMinutes(5)
    while (-not (Test-Backend)) {
        if ((Get-Date) -gt $deadline) { Write-Host '后端 5 分钟内没有就绪，请查看后端窗口的报错。' -ForegroundColor Red; exit 1 }
        Start-Sleep -Seconds 3; Write-Host -NoNewline '.'
    }
    Write-Host ''
}
Write-Host '后端已就绪：http://127.0.0.1:8080/api/health' -ForegroundColor Green

if ($Demo) {
    Write-Host '写入演示数据…'
    node (Join-Path $simulator 'scripts/seed-demo.mjs')
}

Write-Host '启动设备模拟器（控制台 http://127.0.0.1:5180）'
Start-Process powershell -WorkingDirectory $simulator -ArgumentList '-NoExit', '-Command', "`$Host.UI.RawUI.WindowTitle='设备模拟器'; node src/index.mjs --season=$Season"

$envFile = Join-Path $frontend '.env'
if (-not (Test-Path $envFile)) {
    Set-Content -Path $envFile -Value 'VITE_USE_MOCK=false' -Encoding ASCII
    Write-Host '已创建 frontend/.env（VITE_USE_MOCK=false，连接真实后端）'
}
# 路线 B 新增了 3D 依赖（three / @react-three/fiber / drei / zustand / lucide-react）：以前装过 node_modules 也要补装
if (-not (Test-Path (Join-Path $frontend 'node_modules/three')) -or -not (Test-Path (Join-Path $frontend 'node_modules/@react-three/drei'))) {
    Write-Host '安装 / 补装前端依赖（npm install，含 3D 库，约 300 MB，首次需几分钟）…'
    Push-Location $frontend; try { npm install } finally { Pop-Location }
}
Write-Host '启动前端（http://localhost:5173）'
Start-Process powershell -WorkingDirectory $frontend -ArgumentList '-NoExit', '-Command', "`$Host.UI.RawUI.WindowTitle='前端 5173'; npm run dev"
Start-Sleep -Seconds 4
Start-Process 'http://localhost:5173'
Write-Host ''
Write-Host '全部已启动。账号：子女 child / child-demo，老人 elder / elder-demo' -ForegroundColor Green
Write-Host '关闭：直接关掉三个新开的窗口。'
