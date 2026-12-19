@echo off
rem Chord Roulette -> Ableton Live bridge. Double-click and keep this window open while you use "-> Live".
title Chord Roulette - Live bridge
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 "%~dp0live_bridge.py" %*
) else (
  python "%~dp0live_bridge.py" %*
)
pause
