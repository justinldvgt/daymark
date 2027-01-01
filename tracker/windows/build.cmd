@echo off
rem Builds dist\Daymark.exe with the C# compiler that is part of Windows.
rem "build.cmd server" builds the background helper, "build.cmd check" runs the checks.
setlocal
cd /d "%~dp0"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo The .NET Framework 4 compiler is missing. It is part of Windows 10 and 11.
  exit /b 1
)
if not exist dist mkdir dist
set "OPTIONS=/nologo /optimize+ /warnaserror+ /codepage:65001 /r:System.dll,System.Core.dll,System.Security.dll,System.Web.Extensions.dll"
if /i "%~1"=="check" (
  "%CSC%" %OPTIONS% /target:exe /out:dist\Check.exe Core.cs Check.cs || exit /b 1
  dist\Check.exe
  exit /b
)
if /i "%~1"=="server" (
  "%CSC%" %OPTIONS% /target:winexe /out:dist\DaymarkServer.exe Core.cs Server.cs || exit /b 1
  exit /b 0
)
"%CSC%" %OPTIONS% /target:winexe /out:dist\Daymark.exe /r:System.Drawing.dll,System.Windows.Forms.dll Core.cs Tray.cs
if errorlevel 1 (
  echo.
  echo The build failed. If Daymark is running, quit it first and try again.
  exit /b 1
)
echo Built %CD%\dist\Daymark.exe
