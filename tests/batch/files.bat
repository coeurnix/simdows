@echo off
md t & cd t
echo alpha> a.txt
echo beta> b.txt
echo gamma> c.dat
copy a.txt a2.txt
copy a.txt+b.txt ab.txt
type ab.txt
copy *.txt *.bak
dir /b
ren *.bak *.old
dir /b *.old
md sub
copy *.dat sub
move a2.txt sub
move sub\a2.txt a3.txt
dir /b /s | find /c "."
del *.old
dir /b /a-d /o-n
dir /b /ad
del nosuch.txt
echo e%errorlevel%
type nosuch.txt
echo e%errorlevel%
copy nosuch.txt x.txt
echo e%errorlevel%
ren nosuch.txt x.txt
echo e%errorlevel%
rd sub
echo e%errorlevel%
rd /s /q sub
if not exist sub echo removed
md sub
md sub
echo e%errorlevel%
cd nosuch
echo e%errorlevel%
cd sub & cd .. & cd
pushd sub & cd & popd & cd
attrib +r a.txt
del a.txt
attrib -r a.txt
del a.txt
if not exist a.txt echo deleted
xcopy /s /i /q . ..\t2
dir /b ..\t2
find "bet" b.txt
find /v /n "zz" b.txt
echo e%errorlevel%
type b.txt | find /i "BETA"
findstr /r "^b.t[a-z]" b.txt c.dat
findstr /n /c:"mm" *.dat
sort < ab.txt
sort /r ab.txt
cd ..
rd /s /q t t2
echo %~nx0 %~n0 %~x0
echo %~z0> nul
call :p "a b\c.tar.gz"
goto :eof
:p
echo %~n1 %~x1 %~nx1 "%~1"
