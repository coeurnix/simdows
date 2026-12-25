@echo off
set S=Hello World
echo %S:~0,5%^|%S:~-5%^|%S:~2,-3%^|%S:~6%^|%S:~20%^|
echo %S:World=There% %S:o=0% %S:*lo=X% [%S:l=%]
set "Q=a b" & echo [%Q%]
set Q=
echo [%Q%] [%Q:~0,2%]
set /a X=7*(3+2)-1
echo %X%
set /a "Y=X<<2|1, Z=~X"
echo %Y% %Z%
set /a X+=5
set /a X*=2,W=X%%7
echo %X% %W%
set /a N=0x1F+010+-3
echo %N%
set /a U=undefinedvar+2
echo %U%
set /a D=-17/5,M=-17%%5
echo %D% %M%
set /a L=!0+!5
echo %L%
setlocal enabledelayedexpansion
set C=0
for %%a in (x y z) do (
  set /a C+=1
  set V=%%a
  echo !C! !V! %C%
)
set T=abc
set I=1
echo !T:~%I%,1! !T:b=_!
echo bang^^!
endlocal
echo [%C%]
set foo_1=1
set foo_2=two
set foo_
set nosuchvar_x
echo %errorlevel%
set /a 1/0
echo %errorlevel%
if defined foo_1 echo defined
if not defined nosuch echo undefined
set foo_1=
if not defined foo_1 echo gone
set "P=x;y"
echo %P%
set A=1& set B=2
echo %A%%B%
set SP=  two  
echo [%SP%]
