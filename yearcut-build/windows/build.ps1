$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$env:PYTHONUTF8 = '1'
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw "Command failed: $LASTEXITCODE" } }
python -m pip install 'pyinstaller==6.16.0' 'imageio-ffmpeg==0.6.0' .
Check-Exit
$ffmpeg = python -c "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"
python -m PyInstaller --noconfirm --onedir --name YearCutEngine --paths . --add-data 'yearcut/static;yearcut/static' --add-binary "$ffmpeg;imageio_ffmpeg/binaries" --collect-submodules pillow_heif macos/engine.py
Check-Exit
$out = "$PWD/dist/YearCut"
New-Item -ItemType Directory -Force -Path $out | Out-Null
if (Test-Path "$out/Engine") { throw 'Please build in a clean dist/YearCut directory.' }
Move-Item dist/YearCutEngine "$out/Engine"
Copy-Item LICENSE "$out/LICENSE.txt"
nuget install Microsoft.Web.WebView2 -Version 1.0.2903.40 -OutputDirectory build -ExcludeVersion -Source https://api.nuget.org/v3/index.json -NonInteractive
Check-Exit
$sdk = "$PWD/build/Microsoft.Web.WebView2"
Copy-Item "$sdk/lib/net462/Microsoft.Web.WebView2.Core.dll","$sdk/lib/net462/Microsoft.Web.WebView2.WinForms.dll","$sdk/runtimes/win-x64/native/WebView2Loader.dll" $out
Get-ChildItem $sdk -File | Where-Object Name -Match 'LICENSE|NOTICE|REDIST' | Copy-Item -Destination $out
$csc = "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
$flags = @('/nologo','/target:winexe','/platform:x64','/codepage:65001','/win32icon:windows\YearCut.ico','/win32manifest:windows\app.manifest','/r:System.Web.Extensions.dll',"/r:$out\Microsoft.Web.WebView2.Core.dll","/r:$out\Microsoft.Web.WebView2.WinForms.dll")
& $csc @flags "/out:$out\YearCut.exe" windows\YearCut.cs
Check-Exit
& $csc @flags '/define:SMOKE' "/out:$out\Smoke.exe" windows\YearCut.cs
Check-Exit
python macos/check_engine.py "$out/Engine/YearCutEngine.exe"
Check-Exit
$env:YEARCUT_HOME = Join-Path $env:TEMP ("YearCut-" + [guid]::NewGuid())
$test = Start-Process "$out/Smoke.exe" -WorkingDirectory $out -PassThru
if (!$test.WaitForExit(140000)) { $test.Kill(); throw 'Window timed out' }
if (Test-Path "$out/failure.txt") { throw (Get-Content "$out/failure.txt" -Raw) }
if ($test.ExitCode -ne 0 -or !(Test-Path "$out/passed.txt")) { throw 'Window test failed' }
$video = Get-ChildItem $env:YEARCUT_HOME -Recurse -Filter '*.mp4' | Select-Object -First 1
$decoder = Get-ChildItem "$out/Engine" -Recurse -Filter 'ffmpeg-*.exe' | Select-Object -First 1
& $decoder.FullName -v error -i $video.FullName -f null -
Check-Exit
Remove-Item "$out/Smoke.exe","$out/passed.txt"
Set-Location dist
7z a -tzip YearCut-Windows-0.2.0-x64.zip YearCut
Check-Exit
Get-FileHash YearCut-Windows-0.2.0-x64.zip
