$ErrorActionPreference = "Stop"
Push-Location "$PSScriptRoot\.."
try {
    docker compose down -v
    docker compose up -d mysql
} finally {
    Pop-Location
}
