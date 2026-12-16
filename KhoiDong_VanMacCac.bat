@echo off
title Van Mac Cac - Khoi Dong Tu Dong

REM Giu cua so CMD luon mo khi nhan dup tu File Explorer
if "%~1"=="__KEPT__" goto :MAIN
set "CMDLINE_SAFE=%cmdcmdline:"=%"
if not "%CMDLINE_SAFE%"=="%CMDLINE_SAFE:/c=%" (
  cmd /k call "%~f0" __KEPT__
  exit /b
)

:MAIN
cd /d "%~dp0"
echo.
echo ============================================================
echo   VAN MAC CAC - KIEM TRA HE THONG VA KHOI DONG WEBSITE
echo ============================================================
echo Thu muc du an: "%CD%"
echo.

:: ------------------------------------------------------------
:: [BUOC 1/4] Kiem tra Node.js (>= v18) va tu dong tai neu thieu
:: ------------------------------------------------------------
echo [1/4] Dang kiem tra Node.js...
where node >nul 2>&1
if %errorlevel%==0 goto :CHECK_NODE_VERSION

if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%AppData%\npm;%PATH%"
if exist "%LocalAppData%\Programs\nodejs\node.exe" set "PATH=%LocalAppData%\Programs\nodejs;%AppData%\npm;%PATH%"
where node >nul 2>&1
if %errorlevel%==0 goto :CHECK_NODE_VERSION

echo   - Khong tim thay Node.js tren may. Dang tien hanh tai va cai dat...
goto :INSTALL_NODE

:CHECK_NODE_VERSION
set "NODE_VER="
for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VER=%%v"
node -e "const m=Number((process.versions.node||'0').split('.')[0]); process.exit(m>=18?0:1);" >nul 2>&1
if not %errorlevel%==0 goto :NODE_OUTDATED
echo   [OK] Da co Node.js %NODE_VER% - Bo qua buoc tai.
goto :CHECK_NPM

:NODE_OUTDATED
echo   [CANH BAO] Phien ban Node.js hien tai (%NODE_VER%) thap hon v18. Dang cap nhat Node.js LTS...

:INSTALL_NODE
where winget >nul 2>&1
if not %errorlevel%==0 goto :INSTALL_NODE_PS
echo   - Dang cai dat Node.js LTS qua winget...
winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%AppData%\npm;%PATH%"
if exist "%LocalAppData%\Programs\nodejs\node.exe" set "PATH=%LocalAppData%\Programs\nodejs;%AppData%\npm;%PATH%"
where node >nul 2>&1
if %errorlevel%==0 goto :NODE_READY

:INSTALL_NODE_PS
echo   - Dang tai bo cai Node.js LTS chinh thuc tu nodejs.org...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $idx = Invoke-RestMethod 'https://nodejs.org/dist/index.json' -TimeoutSec 20; $lts = $idx | Where-Object { $_.lts -ne $false } | Select-Object -First 1; $ver = $lts.version; $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' }; $url = 'https://nodejs.org/dist/' + $ver + '/node-' + $ver + '-' + $arch + '.msi'; Write-Host ('   Dang tai: ' + $url); $out = Join-Path $env:TEMP 'nodejs-lts.msi'; Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing; exit 0 } catch { Write-Host $_; exit 1 }"
if not %errorlevel%==0 goto :NODE_DOWNLOAD_FAIL

echo   - Dang chay trinh cai dat Node.js (vui long cho)...
msiexec /i "%TEMP%\nodejs-lts.msi" /passive /norestart
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%AppData%\npm;%PATH%"
if exist "%LocalAppData%\Programs\nodejs\node.exe" set "PATH=%LocalAppData%\Programs\nodejs;%AppData%\npm;%PATH%"
where node >nul 2>&1
if %errorlevel%==0 goto :NODE_READY

echo   [LOI] Cai dat Node.js chua nhan trong PATH hien tai. Hay dong cua so nay va mo lai file .bat.
goto :FAIL

:NODE_DOWNLOAD_FAIL
echo   [LOI] Khong the tu dong tai Node.js. Vui long kiem tra mang hoac tai tai https://nodejs.org/
goto :FAIL

:NODE_READY
set "NODE_VER="
for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VER=%%v"
echo   [OK] Node.js %NODE_VER% da san sang.

:: ------------------------------------------------------------
:: [BUOC 2/4] Kiem tra npm va file cau hinh .env
:: ------------------------------------------------------------
:CHECK_NPM
echo.
echo [2/4] Dang kiem tra npm va cau hinh .env...
call npm -v >nul 2>&1
if not %errorlevel%==0 goto :NPM_MISSING
set "NPM_VER="
for /f "delims=" %%n in ('call npm -v 2^>nul') do set "NPM_VER=%%n"
echo   [OK] Da co npm v%NPM_VER% - Bo qua.
goto :CHECK_ENV

:NPM_MISSING
echo   [LOI] Khong tim thay lenh npm. Vui long cai dat lai Node.js LTS.
goto :FAIL

:CHECK_ENV
if exist ".env" (
  echo   [OK] Da co file .env - Bo qua.
  goto :CHECK_DEPS
)
if exist ".env.example" (
  copy /y ".env.example" ".env" >nul
  echo   [TAO MOI] Da tao file .env tu .env.example.
  goto :CHECK_DEPS
)
echo   [THONG TIN] Khong co .env.example - Co the nhap API key truc tiep trong website.

:: ------------------------------------------------------------
:: [BUOC 3/4] Kiem tra thu vien node_modules
:: ------------------------------------------------------------
:CHECK_DEPS
echo.
echo [3/4] Dang kiem tra thu vien node_modules...
if exist "package.json" goto :CHECK_NODE_MODULES
echo   [LOI] Khong tim thay package.json trong thu muc "%CD%".
goto :FAIL

:CHECK_NODE_MODULES
set "NEED_INSTALL=0"
if not exist "node_modules\express\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\vite\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\tsx\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\react\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\jszip\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\@google\genai\package.json" set "NEED_INSTALL=1"
if not exist "node_modules\lucide-react\package.json" set "NEED_INSTALL=1"

if "%NEED_INSTALL%"=="0" (
  echo   [OK] Tat ca thu vien can thiet da co san - Bo qua buoc tai.
  goto :START_SERVER
)

echo   - Dang thieu goi thu vien. Tien hanh npm install...
call npm install --no-audit --no-fund
if %errorlevel%==0 goto :DEPS_INSTALLED

echo   [THONG TIN] Thu cai dat lai voi che do tuong thich (--legacy-peer-deps)...
call npm install --legacy-peer-deps --no-audit --no-fund
if not %errorlevel%==0 goto :NPM_INSTALL_FAIL

:DEPS_INSTALLED
echo   [OK] Da cai dat day du thu vien.
goto :START_SERVER

:NPM_INSTALL_FAIL
echo   [LOI] Qua trinh npm install that bai. Vui long kiem tra ket noi mang hoac log loi o tren.
goto :FAIL

:: ------------------------------------------------------------
:: [BUOC 4/4] Kiem tra cong 3000 va khoi dong website
:: ------------------------------------------------------------
:START_SERVER
echo.
echo [4/4] Dang chuan bi khoi dong website tai http://localhost:3000 ...

node -e "const q=require('http').get('http://127.0.0.1:3000/api/health',r=>{r.resume();process.exit(r.statusCode===200?0:1);});q.on('error',()=>process.exit(1));q.setTimeout(1500,()=>{q.destroy();process.exit(1);});" >nul 2>&1
if not %errorlevel%==0 goto :LAUNCH_APP

echo   [THONG TIN] Website da dang chay san tren cong 3000!
echo   Dang mo tab trinh duyet mac dinh toi http://localhost:3000 ...
start "" "http://localhost:3000"
goto :END_OK

:LAUNCH_APP
echo   - Trinh duyet mac dinh se tu dong mo tab moi ngay khi may chu san sang.
echo   - Nhan Ctrl + C neu ban muon dung may chu.
echo.

start "" /b node -e "const h=require('http'),c=require('child_process');let n=0;const t=setInterval(()=>{if(++n>240)return clearInterval(t);const q=h.get('http://127.0.0.1:3000/api/health',r=>{r.resume();if(r.statusCode===200){clearInterval(t);console.log('  [OK] Website da san sang! Dang mo trinh duyet mac dinh...');c.spawn('cmd',['/c','start','','http://localhost:3000'],{detached:true,stdio:'ignore'}).unref();}});q.on('error',()=>{});q.setTimeout(1500,()=>q.destroy());},500);"

call npm run dev
set "EXIT_CODE=%errorlevel%"
if not "%EXIT_CODE%"=="0" goto :SERVER_CRASH

:END_OK
echo.
echo ============================================================
echo   Hoan tat. Nhan phim bat ky de tiep tuc hoac dong cua so.
echo ============================================================
pause
exit /b 0

:SERVER_CRASH
echo.
echo   [LOI] May chu bi dung dot ngot (ma loi %EXIT_CODE%).
echo   Goi y: Kiem tra xem cong 3000 co dang bi chuong trinh khac chiem dung hay khong.

:FAIL
echo.
echo ============================================================
echo   KHOI DONG CHUA THANH CONG - Vui long xem thong bao loi o tren.
echo ============================================================
pause
exit /b 1
