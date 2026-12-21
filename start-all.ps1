# Windows 一键启动。默认保留现有数据，-NoBrowser 可跳过打开网页。
param(
    [switch]$Demo,[switch]$Reset,[switch]$NoBrowser,
    [ValidateSet('h2','mysql')][string]$Database = $(if (Test-Path (Join-Path $env:LOCALAPPDATA 'ElderlyHomeCare/mysql.xml')) { 'mysql' } else { 'h2' }),
    [ValidateSet('AUTO','SPRING','SUMMER','AUTUMN','WINTER')][string]$Season = 'AUTO'
)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$run=Join-Path $root '.run'
$frontend=Join-Path $root 'frontend'
if($Reset){throw '请注册新家庭获取空白户型。重置操作已停用，避免删除本地数据。'}
if($Demo){Write-Host '首次启动会自动创建张阿姨家。本次不会重写现有户型。'}
foreach($cmd in 'java','node','npm.cmd'){Get-Command $cmd -ErrorAction Stop | Out-Null}
$ver=[version](& node -p 'process.versions.node')
if(!(($ver.Major -eq 20 -and $ver.Minor -ge 19) -or $ver -ge [version]'22.12.0')){throw '请安装 Node.js 20.19+（20.x）或 22.12 以上版本'}
New-Item -Path $run -ItemType Directory -Force | Out-Null
function Test-CareEndpoint($url) {
    try {
        $res=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 3
        if($url.EndsWith('/health')){return (($res.Content | ConvertFrom-Json).status -eq 'UP')}
        if($url.EndsWith('/state')){return ($null -ne ($res.Content | ConvertFrom-Json).devices)}
        return $res.StatusCode -eq 200
    }catch{return $false}
}
function Start-CareComponent($name,$folder,$exe,$arguments,$url,$timeout){
    if(Test-CareEndpoint $url){Write-Host "$name 已在运行，沿用原进程和配置";return}
    $process=Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $folder -WindowStyle Hidden -PassThru -RedirectStandardOutput "$run/$name.log" -RedirectStandardError "$run/$name.err.log"
    $owned.Add($process)
    $end=(Get-Date).AddSeconds($timeout)
    do{
        Start-Sleep 1
        if($process.HasExited){break}
        if(Test-CareEndpoint $url){Write-Host "$name 已就绪";return}
    }while((Get-Date) -lt $end)
    throw "$name 未就绪，请检查 $run/$name.log 和 $run/$name.err.log"
}
if(!(Test-Path "$frontend/node_modules/vite/bin/vite.js") -or !(Test-Path "$frontend/node_modules/@react-three/drei")){
    Push-Location $frontend
    try { & npm.cmd ci --no-audit --no-fund; if($LASTEXITCODE){throw '前端依赖安装失败'} } finally {Pop-Location}
}
$env:VITE_USE_MOCK='false'
$owned=New-Object 'System.Collections.Generic.List[System.Diagnostics.Process]'
try {
Start-CareComponent backend $root powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+$root+'\start-backend.ps1"'),'-Database',$Database) 'http://127.0.0.1:8080/api/health' 300
Start-CareComponent simulator "$root/simulator" node.exe @('src/index.mjs',"--season=$Season") 'http://127.0.0.1:5180/state' 60
Start-CareComponent frontend $frontend node.exe @('node_modules/vite/bin/vite.js','--strictPort') 'http://localhost:5173/api/health' 60
if(!(Test-CareEndpoint 'http://localhost:5173/')){throw '前端页面不可用'}
Write-Host '系统 http://localhost:5173   模拟器 http://127.0.0.1:5180'
if(!$NoBrowser){Start-Process 'http://localhost:5173'}

    if ($owned.Count) {
        Write-Host '按 Ctrl+C 停止本次启动的服务。'
        while ($true) {
            Start-Sleep -Seconds 1
            foreach ($component in $owned) {
                if ($component.HasExited) { throw '服务已退出，请检查 .run 日志' }
            }
        }
    }
} finally {
    for ($i=$owned.Count-1; $i -ge 0; $i--) {
        $component=$owned[$i]
        if (!$component.HasExited) {
            Start-Process -FilePath taskkill.exe -ArgumentList @('/PID',$component.Id,'/T','/F') -WindowStyle Hidden -Wait -ErrorAction Continue
        }
    }
}
