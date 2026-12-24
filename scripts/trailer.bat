@echo off

setlocal DisableDelayedExpansion
:: CONFIG (ASCII) — valores por defeito; sobrescreve via ambiente (.env ou UI reprocessar).
if not defined vel set "vel=1.5"
if not defined pts set "pts=0.6667"
if not defined H_TRAILER set "H_TRAILER=720"
set "SKIP_PAUSE=1"
:: Encoder de video: 0=libx264 (CPU), 1=h264_nvenc (NVIDIA), auto=tenta NVENC e cai para libx264.
if not defined USE_NVENC set "USE_NVENC=auto"
:: Preset NVENC (so se NVENC ficar escolhido). p4=equilibrado; p7=mais rapido (qualidade/tamanho um pouco piores).
if not defined TRAILER_NVENC_PRESET set "TRAILER_NVENC_PRESET=p4"
:: Pasta temporaria (segmentos + lista concat).
:: Ordem de precedencia TRAILER_TEMP:
::   1) JA definido no ambiente (.env herdado pelo processo CMD)
::   2) VIDEO_BAT_TEMP\\trailer (VIDEO_BAT_TEMP no .env opcional - ver .env.example)
::   3) <raiz do repo>\\data\\bat-work\\trailer (raiz = pasta pai de scripts\\)
:: Falha criar pasta -> %%TEMP%%\vp-trailer-* (aleatorio).
::
:: Log (append): uma linha por ficheiro = caminho absoluto do video em processamento.
for %%_ in ("%~dp0..") do set "VP_REPO_ROOT=%%~f_"
if not "%VIDEO_BAT_TEMP%"=="" if "%TRAILER_TEMP%"=="" set "TRAILER_TEMP=%VIDEO_BAT_TEMP%\trailer"
if "%TRAILER_TEMP%"=="" set "TRAILER_TEMP=%VP_REPO_ROOT%\data\bat-work\trailer"
if not exist "%TRAILER_TEMP%" mkdir "%TRAILER_TEMP%" 2>nul
if not exist "%TRAILER_TEMP%" (
  set "TRAILER_TEMP=%TEMP%\vp-trailer-%RANDOM%%RANDOM%%RANDOM%%RANDOM%"
)
:: PROCESSAMENTO PADRAO (unico; Admin/sync chama trailer.bat sem argumentos): 1.5x, saida ~1:30.
::   10 cortes de 12 s espalhados pelo filme + ultimos 15 s = 135 s de origem / 1.5 = 90 s
::   acima de 2 h: um corte a cada TRAILER_LONG_STEP_SEC, mas nunca passa de TRAILER_MAX_OUT_SEC de saida
::   video mais curto que o trailer: usa o video inteiro (sem repetir cenas)
::   video ja shrinkado (tag vp_shrink_speed): velocidade descontada e cortes encolhidos -> continua ~1:30
:: Ajuste fino via .env: TRAILER_PCT_SEG, TRAILER_PCT_STEP, TRAILER_LONG_MIN_SEC, TRAILER_LONG_STEP_SEC, TRAILER_TAIL_SEC
:: TRAILER_MODE no .env e ignorado (valores minuto* nao mudam o algoritmo).
if not defined TRAILER_PCT_SEG set "TRAILER_PCT_SEG=12"
if not defined TRAILER_PCT_STEP set "TRAILER_PCT_STEP=10"
if not defined TRAILER_LONG_MIN_SEC set "TRAILER_LONG_MIN_SEC=7200"
if not defined TRAILER_LONG_STEP_SEC set "TRAILER_LONG_STEP_SEC=900"
if not defined TRAILER_TAIL_SEC set "TRAILER_TAIL_SEC=15"
:: Modos legado: argumento CLI ou TRAILER_COLLECT=legado (UI).
:: Duracao do corte e intervalo entre inicios: TRAILER_LEGACY_SEG / TRAILER_LEGACY_STEP.
if not defined TRAILER_MAX_OUT_SEC set "TRAILER_MAX_OUT_SEC=90"
if not defined TRAILER_COLLECT set "TRAILER_COLLECT=padrao"
if /I "%~1"=="legado" set "TRAILER_COLLECT=legado"
if /I "%~1"=="--legado" set "TRAILER_COLLECT=legado"
if /I "%~1"=="minuto10" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=10"
)
if /I "%~1"=="--minuto10" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=10"
)
if /I "%~1"=="minuto15" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=15"
)
if /I "%~1"=="--minuto15" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=15"
)
if /I "%~1"=="minuto20" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=20"
)
if /I "%~1"=="--minuto20" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=20"
)
if /I "%TRAILER_COLLECT%"=="minuto10" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=10"
)
if /I "%TRAILER_COLLECT%"=="minuto15" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=15"
)
if /I "%TRAILER_COLLECT%"=="minuto20" (
  set "TRAILER_COLLECT=legado"
  if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=20"
)
if not defined TRAILER_LEGACY_SEG set "TRAILER_LEGACY_SEG=15"
if not defined TRAILER_LEGACY_STEP set "TRAILER_LEGACY_STEP=60"
if /I "%~1"=="sparse" set "TRAILER_COLLECT=sparse"
if /I "%~1"=="--sparse" set "TRAILER_COLLECT=sparse"
if /I "%~1"=="legacy" set "TRAILER_COLLECT=sparse"

echo ====================================================
echo   TRAILER-MAKER v3.9 (mp4 mkv m4v avi mov webm wmv na raiz - saida trailers\*.mp4)
echo   TRAILER temp: %TRAILER_TEMP%
if /I "%TRAILER_COLLECT%"=="padrao" echo   COLETA PADRAO: cortes de %TRAILER_PCT_SEG%s + ultimos %TRAILER_TAIL_SEC%s a %vel%x, teto %TRAILER_MAX_OUT_SEC%s de saida ^(video shrinkado: velocidade descontada^)
if /I "%TRAILER_COLLECT%"=="legado" echo   COLETA LEGADO: %TRAILER_LEGACY_SEG%s a cada %TRAILER_LEGACY_STEP%s
if /I "%TRAILER_COLLECT%"=="sparse" echo   COLETA SPARSE
echo ====================================================

if not exist "%TRAILER_TEMP%" mkdir "%TRAILER_TEMP%"
if not exist "%VP_REPO_ROOT%\data" mkdir "%VP_REPO_ROOT%\data" 2>nul
if not exist "trailers" mkdir "trailers"
if not exist "preview" mkdir "preview"

call "%~dp0ffmpeg-on-path.bat"
if errorlevel 1 (
    if not "%SKIP_PAUSE%"=="1" pause
    exit /b 1
)

:: Decide encoder: libx264 (-tune zerolatency: mais rapido em clipes curtos) vs h264_nvenc (%TRAILER_NVENC_PRESET%, cq 26).
:: -bf 0 e -use_editlist 1: sem isto o NVENC (B-frames + start_time) deixa um salto de PTS
:: em cada corte e o concat -c copy engasga na juncao. x264 zerolatency ja nasce sem B-frames.
:: Se o NVENC falhar num corte (GPU ocupada pelo shrink, limite de sessoes...), esse corte e o resto
:: do ficheiro passam para libx264 em vez de se perderem.
set "VENC_CPU_ARGS=-c:v libx264 -preset superfast -tune zerolatency -bf 0 -use_editlist 1"
set "VENC_ARGS=%VENC_CPU_ARGS%"
set "VENC_IS_NVENC=0"
if /I "%USE_NVENC%"=="1" goto :pick_nvenc
if /I not "%USE_NVENC%"=="auto" goto :encoder_done
"%FFMPEG%" -hide_banner -loglevel error -f lavfi -i color=c=black:s=256x144:r=1 -frames:v 1 -c:v h264_nvenc -f null NUL >nul 2>&1
if errorlevel 1 (
    echo [INFO] NVENC indisponivel - a usar libx264 ^(CPU^).
    goto :encoder_done
)
:pick_nvenc
set "VENC_ARGS=-c:v h264_nvenc -preset %TRAILER_NVENC_PRESET% -rc vbr -cq 26 -b:v 0 -bf 0 -rc-lookahead 0 -zerolatency 1 -use_editlist 1"
set "VENC_IS_NVENC=1"
echo [INFO] Encoder de video: h264_nvenc preset %TRAILER_NVENC_PRESET% ^(sem B-frames, fallback libx264 por corte^).
:encoder_done

if defined VP_TRAILER_INPUT (
  for %%F in ("%VP_TRAILER_INPUT%") do call :process_trailer_file "%%~nxF"
) else (
  for %%f in (*.mp4 *.mkv *.m4v *.avi *.mov *.webm *.wmv) do call :process_trailer_file "%%f"
)
goto :after_trailer_files

:: ---------------------------------------------------------------------------
:: Um ficheiro. Codigo plano com goto (sem blocos gigantes entre parenteses):
:: cada corte passa por :enc_seg, que regista o erro real do ffmpeg e tenta libx264 se o NVENC falhar.
:: ---------------------------------------------------------------------------
:process_trailer_file
set "orig=%~1"
for %%N in ("%~1") do set "nome=%%~nN"

setlocal EnableDelayedExpansion
rem zz_ no nome = ignorar (sem findstr: lancar um processo por ficheiro tornava a varredura lenta).
if /I not "!orig:zz_=!"=="!orig!" goto :ptf_end

if /I "!VP_TRAILER_FORCE!"=="1" if exist "trailers\!nome!.mp4" del "trailers\!nome!.mp4" >nul 2>&1
if exist "trailers\!nome!.mp4" goto :ptf_end

echo.
for %%F in ("!orig!") do echo [PROCESSANDO] %%~fF
for %%F in ("!orig!") do >>"%VP_REPO_ROOT%\data\sync-bat-processing.log" echo %%~fF

rem Um so ffprobe: duracao + marca do shrink (vp_shrink_speed). Saida em ficheiro (FOR /F IN['exe entre aspas'] da erro 123).
set "_pout=!TRAILER_TEMP!\probe_!random!_!random!.txt"
"!FFPROBE!" -v error -show_entries format=duration:format_tags=vp_shrink_speed -of default=noprint_wrappers=1 "!orig!" > "!_pout!" 2>nul
set "dur_raw="
set "SHRUNK_SPEED="
for /f "usebackq tokens=1,* delims==" %%a in ("!_pout!") do (
    if /I "%%a"=="duration" set "dur_raw=%%b"
    if /I "%%a"=="TAG:vp_shrink_speed" set "SHRUNK_SPEED=%%b"
)
del "!_pout!" >nul 2>&1
if not defined dur_raw (
    echo [ERRO] ffprobe nao leu a duracao ^(ficheiro corrompido ou ilegivel^).
    goto :ptf_end
)

rem Contas em PowerShell (cmd so tem inteiros):
rem  - vel efetiva = vel / vp_shrink_speed (minimo 1x): video shrinkado a 1.5x nao volta a ser acelerado;
rem  - cortes e bloco final encolhem na mesma proporcao para o trailer continuar com ~TRAILER_MAX_OUT_SEC;
rem  - MAXSRC = segundos de origem que cabem em TRAILER_MAX_OUT_SEC a essa velocidade.
set "ENV_DUR_RAW=!dur_raw!"
set "DUR_INT="
for /f "tokens=1-6" %%a in ('powershell -NoProfile -Command "$ic=[cultureinfo]::InvariantCulture; function num($x,$d){ try { [double]::Parse(([string]$x).Trim().Replace(',','.'),$ic) } catch { $d } }; $dur=num $env:ENV_DUR_RAW 0; $v=num $env:vel 1.5; if ($v -lt 0.5) {$v=1.5}; $s=num $env:SHRUNK_SPEED 1; if ($s -lt 1) {$s=1}; $e=[math]::Max(1.0,$v/$s); $k=$e/$v; $seg=[math]::Max(1,[int][math]::Round((num $env:TRAILER_PCT_SEG 12)*$k)); $tail=[math]::Max(1,[int][math]::Round((num $env:TRAILER_TAIL_SEC 15)*$k)); $maxsrc=[int][math]::Floor((num $env:TRAILER_MAX_OUT_SEC 90)*$e); $e=[math]::Round($e,4); $p=[math]::Round(1/$e,4); '{0} {1} {2} {3} {4} {5}' -f [int][math]::Floor($dur), $e.ToString($ic), $p.ToString($ic), $seg, $tail, $maxsrc"') do (
    set "DUR_INT=%%a"
    set "EFF_VEL=%%b"
    set "EFF_PTS=%%c"
    set "SEG=%%d"
    set "TAIL=%%e"
    set "MAXSRC=%%f"
)
set "ENV_DUR_RAW="
if not defined DUR_INT (
    echo [ERRO] falha a calcular a duracao ^(ffprobe !dur_raw!^).
    goto :ptf_end
)
if !DUR_INT! LEQ 0 (
    echo [ERRO] video com duracao 0 ^(ffprobe !dur_raw!^).
    goto :ptf_end
)
if defined SHRUNK_SPEED echo [INFO] video ja shrinkado ^(vp_shrink_speed=!SHRUNK_SPEED!^) - trailer a !EFF_VEL!x em vez de !vel!x, cortes de !SEG!s.
set "vel=!EFF_VEL!"
set "pts=!EFF_PTS!"

set "tid=!RANDOM!!RANDOM!!RANDOM!"
set "LISTA=!TRAILER_TEMP!\list_!tid!.txt"
set "SEG_COUNT=0"
set "SEG_NV=0"
set "SEG_CPU=0"
if exist "!LISTA!" del "!LISTA!"

rem MKV sem audio ou com codec que atempo nao aceita: falhavam todos os cortes a seguir ao primeiro
set "HAS_A=0"
set "_pout=!TRAILER_TEMP!\probe_!random!_!random!.txt"
"!FFPROBE!" -v error -select_streams a:0 -show_entries stream=index -of csv=p=0 "!orig!" > "!_pout!" 2>nul
for /f "usebackq delims=" %%A in ("!_pout!") do set "HAS_A=1"
del "!_pout!" >nul 2>&1

rem scale so desce (min(ih,H)) e arredonda a altura para par; format=yuv420p converte fontes 10-bit
rem (AV1/HEVC 10-bit): sem isto o h264_nvenc recusa ("10 bit encode not supported") e todos os cortes falhavam.
rem PTS-STARTPTS: cada corte comeca em 0 para o concat -c copy nao herdar o tempo do filme.
set "VF_CHAIN=setpts=!pts!*(PTS-STARTPTS),scale=-2:trunc(min(ih\,!H_TRAILER!)/2)*2:flags=bilinear,format=yuv420p"
set "AF_CHAIN=asetpts=PTS-STARTPTS,atempo=!vel!,aresample=async=1:first_pts=0"

if /I "!TRAILER_COLLECT!"=="padrao" goto :ptf_padrao
if /I "!TRAILER_COLLECT!"=="legado" goto :ptf_legado
if /I "!TRAILER_COLLECT!"=="sparse" goto :ptf_sparse
echo [ERRO] modo TRAILER_COLLECT desconhecido: !TRAILER_COLLECT!
goto :ptf_concat

:ptf_padrao
rem N cortes de SEG s espalhados por igual ate ao bloco final + TAIL s finais, com teto MAXSRC
rem (= TRAILER_MAX_OUT_SEC de saida). Ate 2 h: 100/PCT_STEP cortes; acima: um a cada LONG_STEP s.
set /a "PCT_STEP=TRAILER_PCT_STEP, LONG_MIN=TRAILER_LONG_MIN_SEC, LONG_STEP=TRAILER_LONG_STEP_SEC"
if !PCT_STEP! LSS 1 set /a "PCT_STEP=10"
if !LONG_MIN! LSS 1 set /a "LONG_MIN=7200"
if !LONG_STEP! LSS 60 set /a "LONG_STEP=900"
if !DUR_INT! GTR !LONG_MIN! (
    set /a "N=DUR_INT/LONG_STEP+1"
) else (
    set /a "N=100/PCT_STEP"
)
set /a "NCAP=(MAXSRC-TAIL)/SEG"
if !NCAP! LSS 1 set /a "NCAP=1"
if !N! GTR !NCAP! set /a "N=NCAP"
if !N! LSS 1 set /a "N=1"
set /a "NEED=N*SEG+TAIL"
if !DUR_INT! LEQ !NEED! (
    rem Video mais curto do que o proprio trailer: usa o video inteiro (cortes sobrepostos repetiam cenas).
    set /a "LEN=DUR_INT+1"
    if !LEN! GTR !MAXSRC! set /a "LEN=MAXSRC"
    echo [META] padrao: video curto ~!DUR_INT!s ^(ffprobe !dur_raw!^) - video inteiro a !vel!x
    call :enc_seg 0 !LEN! "!TRAILER_TEMP!\tp_all_!tid!.mp4"
    goto :ptf_concat
)
set /a "TAIL_INI=DUR_INT-TAIL"
set /a "NM1=N-1"
echo [META] padrao: filme ~!DUR_INT!s ^(ffprobe !dur_raw!^) - !N! cortes de !SEG!s + !TAIL!s finais a !vel!x ^(origem !NEED!s, teto saida !TRAILER_MAX_OUT_SEC!s^)
for /L %%i in (0,1,!NM1!) do (
    set /a "st=%%i*TAIL_INI/N"
    call :enc_seg !st! !SEG! "!TRAILER_TEMP!\tp_%%i_!tid!.mp4"
)
set /a "TLEN=TAIL+1"
call :enc_seg !TAIL_INI! !TLEN! "!TRAILER_TEMP!\t_tail_!tid!.mp4"
goto :ptf_concat

:ptf_legado
set /a "MINUTO_SEG=TRAILER_LEGACY_SEG, LEGACY_STEP=TRAILER_LEGACY_STEP"
if !MINUTO_SEG! LSS 1 set /a "MINUTO_SEG=15"
if !LEGACY_STEP! LSS 1 set /a "LEGACY_STEP=60"
rem Bloco final = 6x a duracao do corte (10s vira 60s, 15s vira 90s, 20s vira 120s), dentro do teto.
set /a "TAIL_SRC=MINUTO_SEG*6"
if !TAIL_SRC! GTR !MAXSRC! set /a "TAIL_SRC=MAXSRC"
set /a "BUDGET_SRC=MAXSRC-TAIL_SRC"
set /a "f_ini=DUR_INT-MINUTO_SEG*6"
if !f_ini! LSS 0 set /a "f_ini=0"
set /a "f_len=DUR_INT-f_ini+1"
if !f_len! GTR !TAIL_SRC! set /a "f_len=TAIL_SRC"
set /a "max_m=-1"
if !BUDGET_SRC! GEQ !MINUTO_SEG! set /a "max_m=(BUDGET_SRC-MINUTO_SEG)/LEGACY_STEP"
echo [META] legado: filme ~!DUR_INT!s ^(ffprobe !dur_raw!^) - !MINUTO_SEG!s a cada !LEGACY_STEP!s + !f_len!s finais a !vel!x ^(teto saida !TRAILER_MAX_OUT_SEC!s^)
for /L %%m in (0,1,!max_m!) do (
    set /a "st=%%m*LEGACY_STEP"
    if !st! LSS !f_ini! call :enc_seg !st! !MINUTO_SEG! "!TRAILER_TEMP!\tq_%%m_!tid!.mp4"
)
call :enc_seg !f_ini! !f_len! "!TRAILER_TEMP!\t_fin_!tid!.mp4"
goto :ptf_concat

:ptf_sparse
rem Modo antigo: 25s a cada 90s, com teto MAXSRC.
set /a "tempo=25, STEP=90"
set /a "budget_sparse=MAXSRC-tempo"
if !budget_sparse! LSS 0 set /a "budget_sparse=0"
set /a "max_i=budget_sparse/STEP"
set /a "f_ini=DUR_INT-tempo"
if !f_ini! LSS 0 set /a "f_ini=0"
echo [META] sparse: filme ~!DUR_INT!s ^(ffprobe !dur_raw!^) - cortes de !tempo!s a cada !STEP!s ^(max !max_i!+1^) a !vel!x
for /L %%i in (0,1,!max_i!) do (
    set /a "st=%%i*STEP"
    if !st! LSS !f_ini! call :enc_seg !st! !tempo! "!TRAILER_TEMP!\t_%%i_!tid!.mp4"
)
set /a "f_len=tempo+1"
call :enc_seg !f_ini! !f_len! "!TRAILER_TEMP!\t_fin_!tid!.mp4"
goto :ptf_concat

:ptf_concat
if !SEG_COUNT! LEQ 0 (
    echo [ERRO] nenhum segmento valido foi gerado ^(ver avisos acima^).
    goto :ptf_cleanup
)
if not exist "!LISTA!" (
    echo [ERRO] lista de segmentos nao foi criada.
    goto :ptf_cleanup
)
set "trailOut=trailers\!nome!.mp4"
if not exist "trailers" mkdir "trailers"
if exist "!trailOut!" del "!trailOut!" >nul 2>&1
set "clog=!TRAILER_TEMP!\concat_!tid!.log"
set "CONCAT_OK=0"
rem Cortes NVENC + libx264 misturados tem parametros H.264 diferentes: -c copy daria saltos na juncao.
set "MIXED=0"
if !SEG_NV! GTR 0 if !SEG_CPU! GTR 0 set "MIXED=1"
if "!MIXED!"=="1" goto :ptf_concat_reenc
echo [UNIR] a juntar !SEG_COUNT! segmentos ^(copia rapida -c copy^)...
"!FFMPEG!" -y -hide_banner -loglevel error -fflags +genpts -f concat -safe 0 -i "!LISTA!" -c copy -movflags +faststart "!trailOut!" >"!clog!" 2>&1
if not errorlevel 1 if exist "!trailOut!" (
    "!FFPROBE!" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "!trailOut!" >nul 2>&1
    if not errorlevel 1 set "CONCAT_OK=1"
)
if "!CONCAT_OK!"=="1" goto :ptf_concat_done
echo [AVISO] -c copy falhou - uniao com libx264 ^(demora mais^)...
:ptf_concat_reenc
if "!MIXED!"=="1" echo [UNIR] a juntar !SEG_COUNT! segmentos com re-encoding ^(cortes NVENC e libx264 misturados^)...
if "!HAS_A!"=="1" (
    "!FFMPEG!" -y -hide_banner -loglevel error -fflags +genpts -f concat -safe 0 -i "!LISTA!" -vf "setpts=N/FRAME_RATE/TB,format=yuv420p" -af aresample=async=1:first_pts=0 -c:v libx264 -preset superfast -tune zerolatency -bf 0 -crf 26 -c:a aac -b:a 128k -use_editlist 1 -movflags +faststart "!trailOut!" >"!clog!" 2>&1
) else (
    "!FFMPEG!" -y -hide_banner -loglevel error -fflags +genpts -f concat -safe 0 -i "!LISTA!" -vf "setpts=N/FRAME_RATE/TB,format=yuv420p" -c:v libx264 -preset superfast -tune zerolatency -bf 0 -crf 26 -an -use_editlist 1 -movflags +faststart "!trailOut!" >"!clog!" 2>&1
)
if not errorlevel 1 if exist "!trailOut!" (
    "!FFPROBE!" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "!trailOut!" >nul 2>&1
    if not errorlevel 1 set "CONCAT_OK=1"
)
if "!CONCAT_OK!"=="1" goto :ptf_concat_done
echo [ERRO] falha ao unir segmentos ^(ffmpeg^).
echo [DET] log: !clog!
if exist "!trailOut!" del "!trailOut!" >nul 2>&1
goto :ptf_cleanup

:ptf_concat_done
del "!clog!" >nul 2>&1
set "_tdur="
set "_pout=!TRAILER_TEMP!\probe_!random!_!random!.txt"
"!FFPROBE!" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "!trailOut!" > "!_pout!" 2>nul
for /f "usebackq delims=" %%D in ("!_pout!") do set "_tdur=%%D"
del "!_pout!" >nul 2>&1
echo [OK] !trailOut! criado ^(!_tdur!s, !SEG_COUNT! cortes a !vel!x^).

:ptf_cleanup
del /q "!TRAILER_TEMP!\t_*_!tid!.mp4" "!TRAILER_TEMP!\tq_*_!tid!.mp4" "!TRAILER_TEMP!\tp_*_!tid!.mp4" "!TRAILER_TEMP!\t_fin_!tid!.mp4" "!TRAILER_TEMP!\t_tail_!tid!.mp4" >nul 2>&1
del /q "!LISTA!" >nul 2>&1

:ptf_end
endlocal
exit /b 0

:: ---------------------------------------------------------------------------
:: :enc_seg inicio duracao saida  — codifica um corte e junta-o a LISTA.
:: Usa orig, HAS_A, VF_CHAIN, AF_CHAIN, VENC_ARGS, VENC_IS_NVENC, LISTA (do :process_trailer_file).
:: ---------------------------------------------------------------------------
:enc_seg
set "_st=%~1"
set "_len=%~2"
set "_out=%~3"
if !_len! LEQ 0 exit /b 0
set "_va=!VENC_ARGS!"
call :enc_run
if "!_EOK!"=="1" (
    if "!VENC_IS_NVENC!"=="1" (set /a "SEG_NV+=1") else (set /a "SEG_CPU+=1")
    goto :enc_seg_ok
)
if not "!VENC_IS_NVENC!"=="1" goto :enc_seg_fail
echo [AVISO] NVENC falhou no corte em !_st!s ^(!_ELAST!^) - resto deste video em libx264.
set "VENC_ARGS=!VENC_CPU_ARGS!"
set "VENC_IS_NVENC=0"
set "_va=!VENC_ARGS!"
call :enc_run
if not "!_EOK!"=="1" goto :enc_seg_fail
set /a "SEG_CPU+=1"
:enc_seg_ok
set "_os=!_out:\=/!"
>>"!LISTA!" echo file '!_os!'
set /a "SEG_COUNT+=1"
exit /b 0
:enc_seg_fail
echo [AVISO] corte em !_st!s ^(!_len!s^) falhou: !_ELAST!
exit /b 0

:enc_run
set "_EOK=0"
set "_ELAST="
set "_elog=!_out!.log"
if exist "!_out!" del "!_out!" >nul 2>&1
if "!HAS_A!"=="1" (
    "!FFMPEG!" -y -hide_banner -loglevel error -ss !_st! -t !_len! -i "!orig!" -filter_complex "[0:v]!VF_CHAIN![v];[0:a]!AF_CHAIN![a]" -map "[v]" -map "[a]" !_va! -c:a aac -b:a 128k "!_out!" >"!_elog!" 2>&1
) else (
    "!FFMPEG!" -y -hide_banner -loglevel error -ss !_st! -t !_len! -i "!orig!" -vf "!VF_CHAIN!" -an !_va! "!_out!" >"!_elog!" 2>&1
)
if exist "!_out!" (
    "!FFPROBE!" -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "!_out!" >nul 2>&1
    if not errorlevel 1 set "_EOK=1"
)
if "!_EOK!"=="1" goto :enc_run_end
rem Primeira linha do erro do ffmpeg = causa (as seguintes costumam ser "Conversion failed!").
for /f "usebackq delims=" %%L in ("!_elog!") do if not defined _ELAST set "_ELAST=%%L"
if not defined _ELAST set "_ELAST=ffmpeg nao criou o ficheiro"
if exist "!_out!" del "!_out!" >nul 2>&1
:enc_run_end
del "!_elog!" >nul 2>&1
exit /b 0

:after_trailer_files

if not "%SKIP_PAUSE%"=="1" pause

echo "Trailer finished"
