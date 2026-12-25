@echo off
setlocal
if 1==2 (echo a) & echo b
if 1==1 (echo a) & echo b
if 1==2 echo a & echo b
if 1==2 (echo a) else (echo c) & echo d
if 1==1 (echo a) else (echo c) & echo d
if "x y"=="x y" (echo quoted) else echo no
if /i ABC==abc echo ci
if not 5 lss 10 (echo no) else if 3 geq 3 (echo nested) else echo z
if 010 equ 8 echo octal
if a lss b echo strings
echo a^&b ^| c "q ^& r" ^^
echo one&echo two&&echo three||echo four
cmd /c exit 3 || echo failed
cmd /c exit 0 && echo ok
(echo in
echo block) > out.txt
type out.txt
echo appended>>out.txt
type out.txt
echo.
echo;semi
echo/slash
echo   lead
echo trail & rem comment
@echo at
(
  echo multi
  if exist out.txt (
    echo exists
  ) else (
    echo missing
  )
)
echo 1>two.txt
type two.txt
echo x2>three.txt
type three.txt
echo err 1>&2 2>nul
del out.txt two.txt three.txt
if exist out.txt echo still
echo a,b;c=d
echo %%path
echo "unclosed & x
echo done^
 joined
call :sub 1 "two words" 3
echo after %errorlevel%
goto end
:sub
echo sub %0 %1 %2 %~2 %3 [%4] %*
shift
echo shifted %1 %2
shift /1
echo %0 %1 [%2]
exit /b 5
:end
echo end
