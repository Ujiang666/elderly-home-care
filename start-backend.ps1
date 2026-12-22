param(
    [ValidateSet('h2','mysql')]
    [string]$Database = $(if (Test-Path (Join-Path $env:LOCALAPPDATA 'ElderlyHomeCare/mysql.xml')) { 'mysql' } else { 'h2' })
)

$ErrorActionPreference='Stop'
$localConfig=Join-Path $env:LOCALAPPDATA 'ElderlyHomeCare/mysql.xml'
$localMySql = $Database -eq 'mysql' -and (Test-Path $localConfig) -and !$env:DB_URL
if ($localMySql) {
    $saved=Import-Clixml -LiteralPath $localConfig
    $env:DB_URL="jdbc:mysql://127.0.0.1:3306/$($saved.Database)?useUnicode=true&characterEncoding=utf8&serverTimezone=Asia/Shanghai&sslMode=REQUIRED"
    $env:DB_USER=$saved.User
    $env:DB_PASSWORD=[System.Net.NetworkCredential]::new('', $saved.Secret).Password
}
$mvn = if (Get-Command mvn -ErrorAction SilentlyContinue) { 'mvn' } else { '.\mvnw.cmd' }
$backendDirectory = Join-Path $PSScriptRoot 'backend'
Push-Location -LiteralPath $backendDirectory
try {
    if ($Database -eq 'mysql') {
        & $mvn spring-boot:run '-Dspring-boot.run.profiles=mysql'
    } else {
        & $mvn spring-boot:run
    }
} finally {
    if ($localMySql) { Remove-Item Env:DB_URL,Env:DB_USER,Env:DB_PASSWORD -ErrorAction SilentlyContinue }
    Pop-Location
}
