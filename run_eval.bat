@echo off
REM FARE Evaluation Pipeline - Windows runner
REM Runs Phases 3-8 end-to-end. Assumes:
REM   - Python 3.10+ on PATH
REM   - You're in E:\MINIPROJECT\RAG-Document-System
REM   - backend\.env has your GEMINI_API_KEY set

setlocal
cd /d "%~dp0"

echo ==========================================
echo FARE Evaluation Pipeline
echo ==========================================
echo.

REM --- Step 1: Check .env exists ---
if not exist "backend\.env" (
    echo ERROR: backend\.env not found.
    echo Create it from backend\.env.example, add your GEMINI_API_KEY, then rerun.
    pause
    exit /b 1
)

REM --- Step 2: Set up venv ---
if not exist "backend\venv" (
    echo Creating Python venv...
    cd backend
    python -m venv venv
    cd ..
)

REM --- Step 3: Activate venv and install deps ---
echo Activating venv...
call backend\venv\Scripts\activate.bat

echo Installing dependencies (this may take 5-10 minutes on first run)...
pip install --quiet --upgrade pip
pip install --quiet -r backend\requirements.txt
pip install --quiet google-genai python-dotenv pdfplumber tiktoken rank-bm25 chromadb sentence-transformers

REM --- Step 4: Run all phases ---
cd backend

echo.
echo === Phase 3: Full-document LLM baseline ===
python -I ..\eval\run_baseline_fulldoc.py
if errorlevel 1 ( echo Phase 3 FAILED & pause & exit /b 1 )

echo.
echo === Phase 4: No-document LLM baseline ===
python -I ..\eval\run_baseline_nodoc.py
if errorlevel 1 ( echo Phase 4 FAILED & pause & exit /b 1 )

echo.
echo === Phase 5: FARE system run ===
python -I ..\eval\run_fare_eval.py
if errorlevel 1 ( echo Phase 5 FAILED & pause & exit /b 1 )

echo.
echo === Phase 6: Claim-level faithfulness judging ===
python -I ..\eval\run_claim_judge.py
if errorlevel 1 ( echo Phase 6 FAILED & pause & exit /b 1 )

echo.
echo === Phase 7+8: Comparison and metrics ===
python -I ..\eval\run_comparison.py
if errorlevel 1 ( echo Phase 7-8 FAILED & pause & exit /b 1 )

cd ..

echo.
echo ==========================================
echo All phases 3-8 complete!
echo.
echo Results in: eval\results\
echo   fare_answers.json
echo   baseline_fulldoc_answers.json
echo   baseline_nodoc_answers.json
echo   claims_A_fare.json
echo   claims_B_fulldoc.json
echo   claims_C_nodoc.json
echo   comparison_report.json
echo   metrics_report.json
echo.
echo Next: Phase 9 (human labeling) - see eval\LABELING_GUIDE.md
echo ==========================================
pause
