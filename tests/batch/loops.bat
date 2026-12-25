@echo off
md d1\d2 2>nul
echo one,two;three four> d1\a.txt
echo ; comment>> d1\a.txt
echo k = v w>> d1\a.txt
echo.>> d1\a.txt
echo last>> d1\a.txt
echo b> d1\b.log
echo c> d1\d2\c.txt
for /f %%i in (d1\a.txt) do echo [%%i]
for /f "tokens=1,2* delims=,; " %%i in (d1\a.txt) do echo [%%i][%%j][%%k]
for /f "tokens=2 delims==" %%i in (d1\a.txt) do echo [%%i]
for /f "skip=2 delims=" %%i in (d1\a.txt) do echo [%%i]
for /f "tokens=1-3" %%a in ("x y z w") do echo %%c%%b%%a
for /f "usebackq tokens=*" %%a in ("d1\a.txt") do echo ub %%a
for /f "delims=" %%a in ('dir /b d1 ^| find "."') do echo cmd %%a
for /f "eol=k tokens=1" %%a in (d1\a.txt) do echo %%a
for %%f in (d1\*.*) do echo %%f %%~nf %%~xf %%~nxf
for /d %%f in (d1\*) do echo dir %%f
for /r d1 %%f in (*.txt) do echo %%~nxf
for /l %%i in (5,-2,0) do echo %%i
for %%a in (1 2 3) do for %%b in (x y) do echo %%a%%b
for %%i in (a,b;c "d e") do echo %%i %%~i
for /l %%i in (1,1,9) do (
  if %%i==4 goto out
  echo %%i
)
:out
echo out
set N=0
:again
set /a N+=1
if %N% lss 4 goto again
echo %N%
call :rec 3
goto :eof
:rec
echo rec %1
set /a R=%1-1
if %R% gtr 0 call :rec %R%
echo back %1
goto :eof
