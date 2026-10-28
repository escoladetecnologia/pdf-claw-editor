@echo off
title PDF Claw Editor (Rust)
color 0b
echo ========================================================
echo   Iniciando PDF Claw Editor (Rust)...
echo ========================================================

set "PATH=C:\w64devkit\bin;%PATH%"
cd /d "%~dp0"

if exist "target\debug\pdf-claw-editor.exe" (
    echo Executavel encontrado! Abrindo aplicativo...
    start "" "target\debug\pdf-claw-editor.exe"
) else (
    echo Compilando e executando...
    cargo run
)
