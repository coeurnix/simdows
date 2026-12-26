@echo off
title Compiler, database and batch file
echo.
echo  1. TinyCC compiles mandel.c, and the program runs:
echo.
C:\tcc\tcc.exe mandel.c -o mandel.exe
if errorlevel 1 goto end
mandel.exe
echo.
echo  2. SQLite answers a question:
echo.
C:\sqlite-tools-win32-x86-3110100\sqlite3.exe < planets.sql
echo.
echo  3. The batch file counts what it has:
echo.
for %%f in (*.*) do echo     %%f  %%~zf bytes
:end
echo.
echo  Your turn. Try:  notepad mandel.c  or    C:\tcc\tcc.exe -run mandel.c
echo.
