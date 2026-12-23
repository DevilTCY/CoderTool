# 用法（参数可放在命令末尾，也可写成 -build / -build-install）:
#   build-desktop-windows.ps1                 先编译 coderTool.exe，再生成安装程序
#   build-desktop-windows.ps1 build           只编译 coderTool.exe
#   build-desktop-windows.ps1 build-install   只根据已有 exe 生成安装程序
param(
  [Parameter(Position = 0)]
  [string]$Action,
  [switch]$build,
  [Alias('build-install')]
  [switch]$BuildInstall
)
$ErrorActionPreference = 'Stop'

$selected = New-Object System.Collections.Generic.List[string]
if ($build) { $selected.Add('build') }
if ($BuildInstall) { $selected.Add('build-install') }
if ($Action) {
  if ($Action -ne 'build' -and $Action -ne 'build-install') {
    throw "未知参数 $Action。可用参数：build、build-install；不填则先编译再生成安装程序。"
  }
  if (($selected.Count -gt 0) -and ($selected -notcontains $Action)) {
    throw 'build 和 build-install 只能选一个；都不填则先编译再生成安装程序。'
  }
  if ($selected -notcontains $Action) { $selected.Add($Action) }
}
if ($selected.Count -gt 1) {
  throw 'build 和 build-install 只能选一个；都不填则先编译再生成安装程序。'
}
$mode = ''
if ($selected.Count -eq 1) { $mode = $selected[0] }
$compile = ($mode -eq '' -or $mode -eq 'build')
$package = ($mode -eq '' -or $mode -eq 'build-install')

# Reuse project-local tools only after checking their pinned version and checksum.
$GoVersion = '1.23.11'
$GoUrl = 'https://go.dev/dl/go1.23.11.windows-amd64.zip'
$GoSha256 = '1dbcf0b4183066550964b22890fe119b0b867b51f12c1eea4445c71494d98cbb'
$GoRootHints = @('D:\Go_1.23.9\go1.23.9')
$GitVersion = '2.56.0.windows.4'
$GitUrl = 'https://github.com/git-for-windows/git/releases/download/v2.56.0.windows.4/MinGit-2.56.0.4-64-bit.zip'
$GitSha256 = 'e3bf78351fe777fba47ddee5950082f8a98bb0f02604fdc7ba3ee2cb68ffa877'
$NodeVersion = '24.11.1'
$NodeUrl = 'https://nodejs.org/dist/v24.11.1/node-v24.11.1-win-x64.zip'
$NodeSha256 = '5355ae6d7c49eddcfde7d34ac3486820600a831bf81dc3bdca5c8db6a9bb0e76'
$NsisVersion = '3.11'
$NsisUrl = 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.11/nsis-3.11.zip'
$NsisSha256 = 'c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1'

if ($env:WSL_DISTRO_NAME -or -not $env:SystemRoot) {
  throw '请在 Windows 上运行此脚本，不要在 WSL 里运行。'
}
$root = Split-Path -Parent $PSScriptRoot
$toolchainRoot = Join-Path $root 'build\toolchain\windows'
$sdkRoot = Join-Path $toolchainRoot 'sdk'
$downloadRoot = Join-Path $toolchainRoot 'downloads'

function Test-SamePath([string]$left, [string]$right) {
  if (-not $left -or -not $right) {
    return $false
  }
  $a = $left.TrimEnd('\')
  $b = $right.TrimEnd('\')
  return $a.Equals($b, [StringComparison]::OrdinalIgnoreCase)
}

function Test-SdkStamp([string]$name, [string]$expected) {
  $file = Join-Path $toolchainRoot $name
  if (-not (Test-Path $file)) {
    return $false
  }
  $current = (Get-Content -Path $file -Raw).Trim()
  return $current.Equals($expected.Trim(), [StringComparison]::OrdinalIgnoreCase)
}

function Set-SdkStamp([string]$name, [string]$value) {
  New-Item -ItemType Directory -Force -Path $toolchainRoot | Out-Null
  Set-Content -Path (Join-Path $toolchainRoot $name) -Value $value.Trim() -Encoding ASCII
}

function Test-ProjectToolCurrent([string]$exe, [string]$stampName, [string]$stampValue, [string]$versionToken, [scriptblock]$readVersion) {
  if (-not (Test-Path $exe)) {
    return $false
  }
  if (Test-SdkStamp $stampName $stampValue) {
    return $true
  }
  $stampFile = Join-Path $toolchainRoot $stampName
  if (Test-Path $stampFile) {
    return $false
  }
  $versionText = & $readVersion
  if ("$versionText" -match [regex]::Escape($versionToken)) {
    Set-SdkStamp $stampName $stampValue
    return $true
  }
  return $false
}

function Save-VerifiedFile([string]$url, [string]$dest, [string]$sha256) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (-not (Test-Path $curl)) {
    throw "缺少 $curl，无法下载 $url"
  }
  if (Test-Path $dest) {
    $existing = (Get-FileHash -Algorithm SHA256 -Path $dest).Hash
    if ($existing.Equals($sha256, [StringComparison]::OrdinalIgnoreCase)) {
      return
    }
    Remove-Item -Force $dest
  }
  Write-Host "下载 $url"
  & $curl -L --fail --retry 3 --retry-delay 2 -o $dest $url
  if ($LASTEXITCODE -ne 0) {
    throw "下载失败: $url"
  }
  $hash = (Get-FileHash -Algorithm SHA256 -Path $dest).Hash
  if (-not $hash.Equals($sha256, [StringComparison]::OrdinalIgnoreCase)) {
    Remove-Item -Force $dest
    throw "校验失败: $dest"
  }
}

function Remove-Tree([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) {
    return
  }
  $full = [System.IO.Path]::GetFullPath($path)
  $empty = Join-Path $env:TEMP ("logstool-empty-" + [guid]::NewGuid().ToString('n'))
  New-Item -ItemType Directory -Force -Path $empty | Out-Null
  $robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
  & $robocopy $empty $full /MIR /R:0 /W:0 /NFL /NDL /NJH /NJS /NP *> $null
  $code = $LASTEXITCODE
  Remove-Item -LiteralPath $empty -Recurse -Force -ErrorAction SilentlyContinue
  if ($code -ge 8) {
    throw "无法删除 $full，robocopy 退出码 $code"
  }
  if (Test-Path -LiteralPath $full) {
    cmd.exe /d /c "rmdir /s /q `"$full`""
  }
  if (Test-Path -LiteralPath $full) {
    throw "无法删除 $full。目录里有超过 Windows 路径长度限制的文件。"
  }
}

function Expand-ZipInto([string]$zip, [string]$dest) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tar)) {
    throw "缺少 $tar，无法解压 $zip"
  }
  Write-Host "解压 $zip"
  & $tar -xf $zip -C $dest
  if ($LASTEXITCODE -ne 0) {
    throw "解压失败: $zip，退出码 $LASTEXITCODE"
  }
}

function Expand-Zip([string]$zip, [string]$dest) {
  if (Test-Path -LiteralPath $dest) {
    Remove-Tree $dest
  }
  Expand-ZipInto $zip $dest
}

function Ensure-Git {
  $gitRoot = Join-Path $sdkRoot 'git'
  $gitExe = Join-Path $gitRoot 'cmd\git.exe'
  $existing = Get-Command git.exe -ErrorAction SilentlyContinue
  if ($existing -and -not (Test-SamePath $existing.Source $gitExe)) {
    return $existing.Source
  }
  if (-not (Test-ProjectToolCurrent $gitExe 'git-sha256.txt' "$GitVersion|$GitSha256" $GitVersion { & $gitExe --version }.GetNewClosure())) {
    if (Test-Path $gitExe) {
      Write-Host "项目内 Git 不是 $GitVersion，重新下载。"
    }
    $zip = Join-Path $downloadRoot 'MinGit.zip'
    Save-VerifiedFile $GitUrl $zip $GitSha256
    Expand-Zip $zip $gitRoot
    Set-SdkStamp 'git-sha256.txt' "$GitVersion|$GitSha256"
  }
  if (-not (Test-Path $gitExe)) {
    throw "解压后找不到 $gitExe"
  }
  return $gitExe
}

function Test-Go123([string]$exe) {
  if (-not $exe -or -not (Test-Path $exe)) {
    return $false
  }
  $versionText = & $exe version 2>&1 | Out-String
  return $versionText -match 'go1\.23\.'
}

function Ensure-Go {
  $goRoot = Join-Path $sdkRoot 'go'
  $goExe = Join-Path $goRoot 'bin\go.exe'
  $candidates = @()
  if ($env:LOGSTOOL_GO) {
    $candidates += $env:LOGSTOOL_GO
  }
  $onPath = Get-Command go.exe -ErrorAction SilentlyContinue
  if ($onPath) {
    $candidates += $onPath.Source
  }
  if ($env:GOROOT) {
    $candidates += (Join-Path $env:GOROOT 'bin\go.exe')
  }
  foreach ($hint in $GoRootHints) {
    if ($hint) {
      $candidates += (Join-Path $hint 'bin\go.exe')
    }
  }
  $seen = @{}
  foreach ($candidate in $candidates) {
    if (-not $candidate -or (Test-SamePath $candidate $goExe)) {
      continue
    }
    $key = $candidate.Trim().ToLowerInvariant()
    if ($seen.ContainsKey($key)) {
      continue
    }
    $seen[$key] = $true
    if (Test-Go123 $candidate) {
      Write-Host "使用本机 Go: $candidate"
      return $candidate
    }
    if (Test-Path $candidate) {
      $versionText = (& $candidate version 2>&1 | Out-String).Trim()
      Write-Host "跳过 $candidate（$versionText），需要 Go 1.23.x。"
    }
  }
  if (-not (Test-ProjectToolCurrent $goExe 'go-version.txt' "$GoVersion|$GoSha256" "go$GoVersion" { & $goExe version }.GetNewClosure())) {
    if (Test-Path $goExe) {
      Write-Host "项目内 Go 不是 $GoVersion，重新下载。"
    }
    $zip = Join-Path $downloadRoot 'go.zip'
    Save-VerifiedFile $GoUrl $zip $GoSha256
    Expand-Zip $zip (Join-Path $sdkRoot 'go-extract')
    $extracted = Join-Path $sdkRoot 'go-extract\go'
    if (Test-Path -LiteralPath $goRoot) {
      Remove-Tree $goRoot
    }
    Move-Item $extracted $goRoot
    $goExtract = Join-Path $sdkRoot 'go-extract'
    if (Test-Path -LiteralPath $goExtract) {
      Remove-Tree $goExtract
    }
    Set-SdkStamp 'go-version.txt' "$GoVersion|$GoSha256"
  }
  if (-not (Test-Path $goExe)) {
    throw "解压后找不到 $goExe"
  }
  return $goExe
}

function Ensure-Node {
  $nodeRoot = Join-Path $sdkRoot 'node'
  $nodeExe = Join-Path $nodeRoot 'node.exe'
  $existing = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($existing -and -not (Test-SamePath $existing.Source $nodeExe)) {
    $version = (& $existing.Source --version 2>&1 | Out-String).Trim()
    $npm = Join-Path (Split-Path -Parent $existing.Source) 'npm.cmd'
    if ($version -match '^v24\.' -and (Test-Path $npm)) {
      Write-Host "使用本机 Node: $($existing.Source) ($version)"
      return $existing.Source
    }
    Write-Host "跳过 $($existing.Source)（$version 或缺少 npm），需要 Node 24。"
  }
  if (-not (Test-ProjectToolCurrent $nodeExe 'node-version.txt' "$NodeVersion|$NodeSha256" "v$NodeVersion" { & $nodeExe --version }.GetNewClosure()) -or -not (Test-Path (Join-Path $nodeRoot 'npm.cmd'))) {
    $zip = Join-Path $downloadRoot 'node.zip'
    Save-VerifiedFile $NodeUrl $zip $NodeSha256
    $extract = Join-Path $sdkRoot 'node-extract'
    Expand-Zip $zip $extract
    if (Test-Path -LiteralPath $nodeRoot) { Remove-Tree $nodeRoot }
    Move-Item (Join-Path $extract "node-v$NodeVersion-win-x64") $nodeRoot
    Remove-Tree $extract
    Set-SdkStamp 'node-version.txt' "$NodeVersion|$NodeSha256"
  }
  if (-not (Test-Path $nodeExe) -or -not (Test-Path (Join-Path $nodeRoot 'npm.cmd'))) {
    throw "解压后找不到 Node 或 npm: $nodeRoot"
  }
  return $nodeExe
}

function Get-WailsProjectInfo([string]$desktopDir) {
  $json = Get-Content -Raw -LiteralPath (Join-Path $desktopDir 'wails.json') | ConvertFrom-Json
  $name = [string]$json.name
  if (-not $name) { $name = 'coderTool' }
  $company = [string]$json.info.companyName
  if (-not $company) { $company = $name }
  $product = [string]$json.info.productName
  if (-not $product) { $product = $name }
  $version = [string]$json.info.productVersion
  if (-not $version) { $version = '1.0.0' }
  $copyright = [string]$json.info.copyright
  if (-not $copyright) { $copyright = 'Copyright.........' }
  $output = [string]$json.outputfilename
  if (-not $output) { $output = $name }
  if ($output.ToLowerInvariant().EndsWith('.exe')) {
    $output = $output.Substring(0, $output.Length - 4)
  }
  return @{
    Name = $name
    CompanyName = $company
    ProductName = $product
    ProductVersion = $version
    Copyright = $copyright
    OutputName = $output
  }
}

function Convert-WailsNshTemplate([string]$template, $info) {
  $text = [regex]::Replace($template, '(?s)\{\{range \.Info\.FileAssociations\}\}.*?\{\{end\}\}', '')
  $text = [regex]::Replace($text, '(?s)\{\{range \.Info\.Protocols\}\}.*?\{\{end\}\}', '')
  $text = $text.Replace('{{.Name}}', $info.Name)
  $text = $text.Replace('{{.Info.CompanyName}}', $info.CompanyName)
  $text = $text.Replace('{{.Info.ProductName}}', $info.ProductName)
  $text = $text.Replace('{{.Info.ProductVersion}}', $info.ProductVersion)
  $text = $text.Replace('{{.Info.Copyright}}', $info.Copyright)
  if ($text.Contains('{{')) {
    throw 'NSIS 模板仍有未替换字段，安装程序未生成。'
  }
  return $text
}

function Ensure-Nsis {
  $nsisRoot = Join-Path $sdkRoot 'nsis'
  $makensis = Join-Path $nsisRoot 'makensis.exe'
  $stamp = "$NsisVersion|$NsisSha256"
  if (Test-ProjectToolCurrent $makensis 'nsis-version.txt' $stamp "v$NsisVersion" { & $makensis /VERSION }.GetNewClosure()) {
    Write-Host "使用项目内 NSIS: $makensis"
    return $makensis
  }
  if (Test-Path -LiteralPath $makensis) {
    Write-Host "项目内 NSIS 不是 $NsisVersion，重新下载到项目工具链。"
  } else {
    Write-Host "项目工具链中没有 NSIS，下载到 $nsisRoot。"
  }
  $zip = Join-Path $downloadRoot 'nsis-3.11.zip'
  Save-VerifiedFile $NsisUrl $zip $NsisSha256
  $extract = Join-Path $sdkRoot 'nsis-extract'
  Expand-Zip $zip $extract
  $extracted = Join-Path $extract "nsis-$NsisVersion"
  if (-not (Test-Path -LiteralPath (Join-Path $extracted 'makensis.exe'))) {
    throw "解压后找不到 $extracted\makensis.exe"
  }
  if (Test-Path -LiteralPath $nsisRoot) { Remove-Tree $nsisRoot }
  Move-Item -LiteralPath $extracted -Destination $nsisRoot
  if (Test-Path -LiteralPath $extract) { Remove-Tree $extract }
  Set-SdkStamp 'nsis-version.txt' $stamp
  if (-not (Test-Path -LiteralPath $makensis)) {
    throw "解压后找不到 $makensis"
  }
  Write-Host "使用项目内 NSIS: $makensis"
  return $makensis
}

function New-CoderToolInstaller([string]$goExe, [string]$root) {
  $desktopDir = Join-Path $root 'desktop'
  $info = Get-WailsProjectInfo $desktopDir
  $exe = Join-Path $desktopDir ("build\bin\" + $info.OutputName + '.exe')
  if (-not (Test-Path -LiteralPath $exe)) {
    throw "缺少 $exe。build-install 只打包已有程序，请先执行 build。"
  }
  $cache = (& $goExe env GOMODCACHE).Trim()
  $moduleDir = Join-Path $cache 'github.com\wailsapp\wails\v2@v2.10.2'
  $assetDir = Join-Path $moduleDir 'pkg\buildassets\build\windows\installer'
  $nsiSource = Join-Path $assetDir 'project.nsi'
  $nshSource = Join-Path $assetDir 'wails_tools.nsh'
  $webviewSource = Join-Path $moduleDir 'internal\webview2runtime\MicrosoftEdgeWebview2Setup.exe'
  foreach ($required in @($nsiSource, $nshSource, $webviewSource)) {
    if (-not (Test-Path -LiteralPath $required)) {
      throw "找不到 Wails 安装包模板 $required"
    }
  }
  $installerDir = Join-Path $desktopDir 'build\windows\installer'
  $tmpDir = Join-Path $installerDir 'tmp'
  New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
  $projectFile = Join-Path $installerDir 'project.nsi'
  if (-not (Test-Path -LiteralPath $projectFile)) {
    Copy-Item -LiteralPath $nsiSource -Destination $projectFile
  }
  $toolsText = Convert-WailsNshTemplate (Get-Content -Raw -LiteralPath $nshSource) $info
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText((Join-Path $installerDir 'wails_tools.nsh'), $toolsText, $utf8)
  Copy-Item -LiteralPath $webviewSource -Destination (Join-Path $tmpDir 'MicrosoftEdgeWebview2Setup.exe') -Force
  $makensis = Ensure-Nsis
  $binaryArg = '-DARG_WAILS_AMD64_BINARY=..\..\bin\' + $info.OutputName + '.exe'
  Push-Location $installerDir
  try {
    $nsisOutput = & $makensis $binaryArg 'project.nsi' 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
      Write-Host $nsisOutput
      throw "安装程序构建失败，退出码 $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
  $installer = Join-Path $desktopDir ("build\bin\" + $info.Name + '-amd64-installer.exe')
  if (-not (Test-Path -LiteralPath $installer)) {
    throw "makensis 已结束，但未生成 $installer"
  }
  return $installer
}

$previousPath = $env:PATH
$previousGoRoot = $env:GOROOT
$previousGoToolchain = $env:GOTOOLCHAIN
$previousGoBin = $env:GOBIN
try {
  if ($mode -eq 'build') {
    Write-Host 'coderTool Windows 构建：只编译 coderTool.exe。'
  } elseif ($mode -eq 'build-install') {
    Write-Host 'coderTool Windows 构建：只生成安装程序，不重新编译。'
  } else {
    Write-Host 'coderTool Windows 构建：先编译 coderTool.exe，再生成安装程序。'
  }
  Write-Host '优先使用本机 Go、Git、Node，缺失时校验后下载到项目内。'
  if ($package) {
    Write-Host 'NSIS 只使用项目内工具链；没有则下载到项目内，不安装到系统目录。'
  }
  $gitExe = Ensure-Git
  if ($previousGoRoot) { $GoRootHints += $previousGoRoot }
  $env:GOROOT = $null
  $env:GOTOOLCHAIN = 'local'
  $goExe = Ensure-Go
  $toolDirs = @((Split-Path -Parent $gitExe), (Split-Path -Parent $goExe))
  if ($compile) {
    $nodeExe = Ensure-Node
    $toolDirs += (Split-Path -Parent $nodeExe)
  }
  $env:PATH = (($toolDirs -join ';') + ';' + $env:PATH)
  $env:GOROOT = Split-Path -Parent (Split-Path -Parent $goExe)
  $env:GOTOOLCHAIN = 'local'
  $env:GOBIN = Join-Path $root 'desktop\build\tools'
  New-Item -ItemType Directory -Force -Path $env:GOBIN | Out-Null
  Push-Location (Join-Path $root 'desktop')
  try {
    & $goExe install github.com/wailsapp/wails/v2/cmd/wails@v2.10.2
    if ($LASTEXITCODE -ne 0) { throw "Wails 工具安装失败，退出码 $LASTEXITCODE" }
    $wails = Join-Path $env:GOBIN 'wails.exe'
    $iconSource = Join-Path $root 'CoderTool-DevFlow.ico'
    $iconDest = Join-Path $root 'desktop\build\windows\icon.ico'
    if (-not (Test-Path -LiteralPath $iconSource)) { throw "缺少应用图标 $iconSource" }
    Copy-Item -LiteralPath $iconSource -Destination $iconDest -Force
    if ($compile) {
      # Wails only checks package.json and the presence of node_modules, so it can
      # reuse incomplete dependencies or miss package-lock.json changes. Clear its
      # generated stamp to ensure the configured npm ci runs before every build.
      $frontendStamp = Join-Path $root 'desktop\frontend\package.json.md5'
      if (Test-Path -LiteralPath $frontendStamp) {
        Remove-Item -LiteralPath $frontendStamp -Force
      }
      & $wails build -platform windows/amd64 -webview2 embed
      if ($LASTEXITCODE -ne 0) { throw "桌面构建失败，退出码 $LASTEXITCODE" }
      $built = Get-WailsProjectInfo (Join-Path $root 'desktop')
      Write-Host ("程序: " + (Join-Path $root ("desktop\build\bin\" + $built.OutputName + '.exe')))
    }
    if ($package) {
      $installer = New-CoderToolInstaller $goExe $root
      Write-Host "安装程序: $installer"
    }
    Write-Host "产物目录: $root\desktop\build\bin"
    Write-Host '业务 YAML 和 logcollector.* 保留在现有目录，用 LOGSTOOL_EXEC_DIR 指向它；不要覆盖 SSH 密钥。'
    Write-Host "项目内工具链保留在 $toolchainRoot。"
  } finally { Pop-Location }
} finally {
  $env:PATH = $previousPath
  $env:GOROOT = $previousGoRoot
  $env:GOTOOLCHAIN = $previousGoToolchain
  $env:GOBIN = $previousGoBin
}
