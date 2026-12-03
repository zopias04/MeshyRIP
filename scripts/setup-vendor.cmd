@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1

set "decoder=https://www.meshy.ai/pt-BR/resource/decrypt"
set "stage=%TEMP%\meshyrip-decoder-%RANDOM%-%RANDOM%"
mkdir "%stage%" || goto :no_stage

for %%F in (mesh_loader.js mesh_loader.wasm) do (
    echo Downloading %%F
    curl.exe --proto =https --fail --silent --show-error --output "%stage%\%%F" "%decoder%/%%F"
    if errorlevel 1 goto :failed
    if not exist "%stage%\%%F" goto :failed
    for %%S in ("%stage%\%%F") do if %%~zS LSS 8 goto :failed
)

for %%B in (chrome firefox) do (
    if not exist "extensions\%%B\vendor" mkdir "extensions\%%B\vendor"
    if errorlevel 1 goto :failed
    for %%F in (mesh_loader.js mesh_loader.wasm) do (
        copy /b /y "%stage%\%%F" "extensions\%%B\vendor\%%F" >nul
        if errorlevel 1 goto :failed
    )
)

echo Decoder files are ready for Chrome and Firefox.
set "status=0"
goto :cleanup

:failed
>&2 echo Decoder setup failed. Use the manual download instructions in README.md.
set "status=1"

:cleanup
if exist "%stage%\mesh_loader.js" del /q "%stage%\mesh_loader.js"
if exist "%stage%\mesh_loader.wasm" del /q "%stage%\mesh_loader.wasm"
rmdir "%stage%"
popd
exit /b %status%

:no_stage
>&2 echo Could not create a temporary decoder folder.
popd
exit /b 1
