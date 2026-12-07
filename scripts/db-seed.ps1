$ErrorActionPreference = "Stop"
Push-Location "$PSScriptRoot\..\backend"
try {
    python -m db.seed
} finally {
    Pop-Location
}
