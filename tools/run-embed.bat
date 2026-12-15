@echo off
setlocal
cd /d "%~dp0.."
if not exist "data" mkdir "data"
set "PYTHON=%WHALE_PYTHON%"
if not defined PYTHON (
  py -3.12 -c "import tokenizers,numpy,onnxruntime" >nul 2>&1
  if not errorlevel 1 set "PYTHON=py -3.12"
)
if not defined PYTHON (
  py -3 -c "import tokenizers,numpy,onnxruntime" >nul 2>&1
  if not errorlevel 1 set "PYTHON=py -3"
)
if not defined PYTHON (
  where py >nul 2>&1 && (set "PYTHON=py -3") || (set "PYTHON=python")
)
%PYTHON% examples\embed_server.py 8790 >> "data\embed-stdout.log" 2>&1
