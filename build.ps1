# 不带参数：先编译，再生成安装程序。build 只编译，build-install 只打包已有 exe。
param(
  [Parameter(Position = 0)]
  [string]$Action,
  [switch]$build,
  [Alias('build-install')]
  [switch]$BuildInstall
)
$forward = @()
if ($Action) { $forward += $Action }
if ($build) { $forward += '-build' }
if ($BuildInstall) { $forward += '-build-install' }
& (Join-Path $PSScriptRoot 'scripts\build-desktop-windows.ps1') @forward
