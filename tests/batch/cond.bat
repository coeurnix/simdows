@echo off
cmd /c exit 2
if errorlevel 3 echo ge3
if errorlevel 2 echo ge2
if %errorlevel%==2 echo eq
nosuchcommand_zz 2>nul
echo %errorlevel%
call nosuch.bat 2>nul
echo %errorlevel%
cmd /c "echo quoted & echo args"
cmd /c echo a "b c" d
cmd /v:on /c "set Z=9& echo !Z!"
echo first | more
echo x> in.txt
set /p LINE=< in.txt
echo got %LINE%
(set /p A=& set /p B=) < in.txt
echo [%A%][%B%]
del in.txt
(echo l1& echo l2) | find "l2"
echo piped | (set /p Q=& cmd /c echo inner)
if "%1"=="one" echo arg1
if "%~2"=="two 2" echo arg2 %2
shift
echo %1 %~1 %*
setlocal & set K=in & endlocal & echo [%K%]
echo %cd:~-1%> nul
if exist nosuch\nul (echo y) else echo n
echo a > nul 2>&1
type nul > empty.txt
for %%f in (empty.txt) do echo size %%~zf
del empty.txt
cmd /c exit /b 4
echo %errorlevel%
(cmd /c exit 6) & call echo %%errorlevel%%
if not errorlevel 7 if errorlevel 6 echo six
goto nolabel
echo unreachable
