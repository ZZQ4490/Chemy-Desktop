@echo off
rem Chemy Local MCP launcher (standalone stdio server; does not start the Electron app).
setlocal
set "CHEMY_ROOT=%~dp0.."
node "%~dp0chemy-local-mcp.mjs" --root "%CHEMY_ROOT%"
