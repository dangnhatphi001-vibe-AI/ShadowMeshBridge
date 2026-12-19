$ErrorActionPreference = "Stop"
$Repo = "https://github.com/dangnhatphi001-vibe-AI/ShadowMeshBridge.git"
$Dest = if ($env:SHADOWMESHBRIDGE_HOME) { $env:SHADOWMESHBRIDGE_HOME } else { Join-Path $HOME "Tools\ShadowMeshBridge" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js 24+ is required: https://nodejs.org" }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Git is required: https://git-scm.com" }
if (Test-Path (Join-Path $Dest ".git")) {
  git -C $Dest pull --ff-only
} else {
  New-Item -ItemType Directory -Force -Path (Split-Path $Dest) | Out-Null
  git clone --depth 1 $Repo $Dest
}
node (Join-Path $Dest "scripts\shadow.mjs") install --all
node (Join-Path $Dest "scripts\shadow.mjs") doctor --all
Write-Host "ShadowMeshBridge installed in $Dest"
