param(
    [string] $InstallDirectory = (Join-Path $env:LOCALAPPDATA 'PddTaobaoListing\FolderHost'),
    [string[]] $KnownRoot = @()
)

$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot '..\manifest.json'
if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) {
    $manifest = Join-Path $PSScriptRoot '..\extension\manifest.json'
}
$extension = Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json
$publicKey = [Convert]::FromBase64String($extension.key)
$sha256 = [Security.Cryptography.SHA256]::Create()
try {
    $hex = [BitConverter]::ToString($sha256.ComputeHash($publicKey), 0, 16).Replace('-', '')
} finally {
    $sha256.Dispose()
}
$id = -join ($hex.ToCharArray() | ForEach-Object { [char](97 + [Convert]::ToInt32([string]$_, 16)) })

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The Windows .NET Framework C# compiler is unavailable.'
}
$directory = [IO.Directory]::CreateDirectory($InstallDirectory).FullName
$binary = Join-Path $directory 'FolderHost.exe'
$source = Join-Path $PSScriptRoot 'FolderHost.cs'
& $compiler /nologo /target:winexe /codepage:65001 "/out:$binary" /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll $source
if ($LASTEXITCODE -ne 0) { throw 'FolderHost compilation failed.' }

$utf8 = [Text.UTF8Encoding]::new($false)
$hostName = 'com.pddtaobaolisting.folder'
$hostManifest = Join-Path $directory ($hostName + '.json')
$description = @{
    name = $hostName
    description = 'Open the exported PDD Taobao product folder'
    path = $binary
    type = 'stdio'
    allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json
[IO.File]::WriteAllText($hostManifest, $description, $utf8)

if ($KnownRoot.Count -gt 0) {
    $roots = @($KnownRoot | Where-Object { Test-Path -LiteralPath $_ -PathType Container } |
        ForEach-Object { (Get-Item -LiteralPath $_).FullName } | Select-Object -Unique)
    [IO.File]::WriteAllLines((Join-Path $directory 'known-roots.txt'), [string[]]$roots, $utf8)
}

$registration = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey(
    "Software\Microsoft\Edge\NativeMessagingHosts\$hostName")
try {
    $registration.SetValue('', $hostManifest, [Microsoft.Win32.RegistryValueKind]::String)
    if ($registration.GetValue('') -ne $hostManifest) { throw 'Edge host registration did not persist.' }
} finally {
    $registration.Dispose()
}

Write-Output "Registered $hostName for Edge extension $id."
