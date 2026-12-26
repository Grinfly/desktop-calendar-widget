@echo off
setlocal
cd /d "%~dp0.."
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT exit /b 1
call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
set "CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER=%VCToolsInstallDir%bin\Hostx64\x64\link.exe"
set "RUSTFLAGS=-C debuginfo=0"
if not defined TAURI_SIGNING_PRIVATE_KEY (
  echo Set TAURI_SIGNING_PRIVATE_KEY before building a release.
  exit /b 1
)
call npm.cmd run tauri build -- --ci || exit /b 1
set "TAURI_SIGNING_PRIVATE_KEY="
set "TAURI_SIGNING_PRIVATE_KEY_PASSWORD="
node scripts\release-manifest.mjs || exit /b 1
cd src-tauri
cargo run --locked --release --example verify_release
exit /b %ERRORLEVEL%
