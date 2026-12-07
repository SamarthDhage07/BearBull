$ErrorActionPreference = "Stop"
Push-Location "$PSScriptRoot\.."
try {
    docker compose up -d mysql
} finally {
    Pop-Location
}
