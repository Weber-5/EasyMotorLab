param([Parameter(Mandatory=$true)][string]$FemmExe,
      [ValidateSet('strip','rotor','rotor-fine')][string]$Case = 'strip')
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $FemmExe).Path
if ([IO.Path]::GetFileName($exe) -ne 'femm.exe') { throw 'Expected a FEMM 4.2 executable' }
if (Get-Process -Name femm -ErrorAction SilentlyContinue) { throw 'Close other FEMM sessions first to keep this benchmark isolated.' }
$base = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$dir = Join-Path $base ('.local/femm/' + [guid]::NewGuid().ToString('N'))
if ($dir -notmatch '^[a-zA-Z]:[\\a-zA-Z0-9_./-]+$') { throw 'Use an ASCII checkout path without spaces for this optional FEMM 4.2 adapter.' }
[void][IO.Directory]::CreateDirectory($dir)
$lua = Join-Path $dir 'run.lua'
$init = 'EML_DIR="' + ($dir.Replace('\','/')) + '/"'
if ($Case -like 'rotor*') {
    $caseFile=Join-Path $dir 'rotor.lua'
    $flags = @()
    if ($Case -eq 'rotor-fine') { $flags += '--fine' }
    python -B (Join-Path $PSScriptRoot 'femm_rotor.py') $caseFile @flags
    if ($LASTEXITCODE -ne 0) {throw 'Could not create the reference input'}
} else {
    $caseFile=Join-Path $PSScriptRoot 'femm_strip.lua'
}
$source = Get-Content -LiteralPath $caseFile -Raw -Encoding UTF8
[IO.File]::WriteAllText($lua, $init + [Environment]::NewLine + $source, [Text.Encoding]::ASCII)
$instance = Start-Process -FilePath $exe -ArgumentList @("-lua-script=$lua",'-windowhide') -WorkingDirectory $dir -PassThru -WindowStyle Hidden
if (-not $instance.WaitForExit(120000)) {
    # This handle belongs to the isolated test application, never to a user session.
    if (-not $instance.HasExited) { $instance.Kill() }
    throw "Isolated FEMM run timed out. See $dir"
}
$result = Join-Path $dir ($Case.Replace('-fine','') + '.csv')
if ($instance.ExitCode -ne 0 -or !(Test-Path -LiteralPath $result)) { throw "Missing FEMM result. See $dir" }
Write-Output $result
