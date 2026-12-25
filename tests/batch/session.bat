@echo off
>t1.bat echo @echo off
>>t1.bat echo echo inside
>in.txt echo t1.bat
>>in.txt echo echo after
>>in.txt echo exit
cmd /k prompt X< in.txt
echo.
echo end
del t1.bat in.txt
