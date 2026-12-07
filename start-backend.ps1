param(
    [ValidateSet('h2','mysql')]
    [string]$Database = 'h2'
)

$backendDirectory = Join-Path $PSScriptRoot 'backend'
Push-Location -LiteralPath $backendDirectory
try {
    if ($Database -eq 'mysql') {
        mvn spring-boot:run '-Dspring-boot.run.profiles=mysql'
    } else {
        mvn spring-boot:run
    }
} finally {
    Pop-Location
}
