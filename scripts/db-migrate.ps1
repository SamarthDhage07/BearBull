$ErrorActionPreference = "Stop"
Push-Location "$PSScriptRoot\..\backend"
try {
    python -m db.migrate --create-db
} finally {
    Pop-Location
}
