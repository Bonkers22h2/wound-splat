# Wound-Splat

3D Wound Monitoring System using Structure-from-Motion (COLMAP) and 3D Gaussian Splatting for diabetic foot ulcer assessment from smartphone video.

Developed as a thesis project at the Technological Institute of the Philippines, College of Computer Science and Information Technology.

---

## Overview

Wound-Splat reconstructs a 3D model of a wound from a smartphone video, then automatically computes clinical measurements (surface area, volume, max depth) and generates a PDF report.

It is **decision support, not diagnosis.** The report states what was measured and what findings of that kind are commonly associated with; a clinician decides what it means. Nothing in the system diagnoses a patient, and an uncalibrated scan produces no size-dependent observations at all.

```
Smartphone video
      ↓
COLMAP (Structure-from-Motion)
      ↓
3D Gaussian Splatting (3DGS)
      ↓
Wound segmentation + measurement
      ↓
PDF report + interactive 3D viewer
```

**Measurement geometry validated** against synthetic wound phantoms with analytic ground truth using a 10% tolerance — see [Validation](#validation). This checks the measurement mathematics. SALVE scanner comparisons assess surface agreement separately; **end-to-end wound area, volume and depth accuracy remains unvalidated**. Absolute scale is calibrated from a bank card or coin placed next to the wound during capture.

---

## Requirements

### Hardware
- **NVIDIA GPU with 6GB+ VRAM** and CUDA support (tested on RTX 4050). An NVIDIA GPU is mandatory — the 3DGS training and CUDA extensions will not run on CPU or non-NVIDIA hardware.
- ~2–3 GB free disk per scan (point clouds and renders).

### Software (Windows 10/11)
| Component | Version | Notes |
|---|---|---|
| **Python** | **3.11.x** | Version used by the project's backend and tissue environments. |
| **Node.js** | **20.9+** | Minimum required by the installed Next.js 16 package; includes `npm`. |
| **NVIDIA driver** | Latest for your GPU | Must support CUDA 12.6. |
| **CUDA Toolkit** | **12.6** | Must match the `+cu126` PyTorch wheels below. |
| **Visual Studio 2022 Build Tools** | C++ workload | Needed to compile the 3DGS CUDA extensions (see below). |
| **COLMAP** | 3.x / 4.x | Added to system `PATH`. |
| **ffmpeg and ffprobe** | any recent | Both executables added to system `PATH`; ffprobe validates uploads. |
| **Git** | any | To clone the repo. |

---

## Prerequisite Installation (fresh machine)

Do these **before** the project setup. Order matters: Build Tools and CUDA must be in place before compiling the CUDA extensions.

### 1. Python 3.11
Download **Python 3.11.x (64-bit)** from <https://www.python.org/downloads/release/python-3119/>.
During install, check **"Add python.exe to PATH."**
Verify:
```powershell
python --version   # should print 3.11.x
```

### 2. Node.js 20.9+
Download the **LTS** installer from <https://nodejs.org/> and install with defaults.
Verify:
```powershell
node --version
npm --version
```

### 3. Visual Studio 2022 Build Tools (C++ compiler)
The `diff-gaussian-rasterization` and `simple-knn` CUDA extensions are compiled from source with MSVC — you need the C++ toolchain.

1. Download **Build Tools for Visual Studio 2022** from
   <https://visualstudio.microsoft.com/downloads/> → *Tools for Visual Studio* → **Build Tools for Visual Studio 2022**.
2. In the installer, select the **"Desktop development with C++"** workload. Ensure these are ticked:
   - **MSVC v143 – VS 2022 C++ x64/x86 build tools**
   - **Windows 11 SDK** (or Windows 10 SDK)
   - **C++ CMake tools for Windows**
3. Install. This provides `cl.exe` and `vcvars64.bat` used later.

> If you already have Visual Studio 2022 (Community/Pro) with the C++ workload, that works too — you don't need the separate Build Tools.

### 4. CUDA Toolkit 12.6
Download **CUDA Toolkit 12.6** from
<https://developer.nvidia.com/cuda-12-6-0-download-archive> and install (Express is fine).
Verify:
```powershell
nvcc --version    # should report release 12.6
nvidia-smi        # should list your GPU and a driver supporting CUDA 12.6+
```

### 5. COLMAP (added to PATH)
1. Download the **CUDA build** of COLMAP from <https://github.com/colmap/colmap/releases> (e.g. `colmap-x64-windows-cuda.zip`).
2. Extract to a permanent folder, e.g. `C:\tools\colmap`.
3. Add that folder to your **PATH** (System Properties → Environment Variables → Path → New).
Verify in a **new** terminal:
```powershell
colmap --help
```

### 6. ffmpeg (added to PATH)
1. Download a Windows build from <https://www.gyan.dev/ffmpeg/builds/> (e.g. `ffmpeg-release-essentials.zip`).
2. Extract and add its `bin\` folder to **PATH**.
Verify in a **new** terminal:
```powershell
ffmpeg -version
```

---

## Project Setup

### 1. Clone the repository
```powershell
git clone https://github.com/Bonkers22h2/wound-splat.git
cd wound-splat
```

### 2. Create the backend virtual environment
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1     # PowerShell  (use venv\Scripts\activate.bat in cmd.exe)
python -m pip install --upgrade pip
```

### 3. Install PyTorch (CUDA 12.6 build) — do this FIRST
`requirements.txt` pins the CUDA wheels `torch==2.13.0+cu126` (and matching `torchvision`). These are **not** on the default PyPI index, so install them from the PyTorch CUDA index before anything else:

```powershell
pip install torch==2.13.0+cu126 torchvision==0.28.0+cu126 `
  --index-url https://download.pytorch.org/whl/cu126
```

Verify CUDA is visible to PyTorch:
```powershell
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"
# expect: 2.13.0+cu126 True
```

### 4. Install the remaining Python dependencies
```powershell
pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cu126
```
> The `--extra-index-url` flag lets pip re-resolve the pinned `+cu126` torch lines without error.
>
> **Note:** `requirements.txt` references `diff-gaussian-rasterization` and `simple-knn` via **relative paths** (`../gaussian-splatting/submodules/...`), so it is portable — but that means you must run `pip install -r requirements.txt` **from the `backend/` directory** for them to resolve. These are the CUDA extensions; because they build with MSVC, pip may fail to compile them at this step (the build environment is loaded in Step 5). If so, that's expected — let Step 5 build them. To install only the Python deps here and defer the extensions, you can temporarily comment out those two lines and rely on Step 5.

After changing the PyTorch version, rebuild both CUDA extensions and verify a
complete reconstruction and tissue analysis on the target GPU before use.

### 5. Compile the 3DGS CUDA extensions
These must be built with the MSVC + CUDA toolchain. Open a **"x64 Native Tools Command Prompt for VS 2022"**, or initialize the environment manually, then activate the venv and build:

```bat
rem Load the MSVC build environment (adjust path for a full Visual Studio install):
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"

cd C:\Users\<you>\Documents\wound-splat\backend
call venv\Scripts\activate.bat
set DISTUTILS_USE_SDK=1

cd ..\gaussian-splatting\submodules\diff-gaussian-rasterization
pip install --no-build-isolation .

cd ..\simple-knn
pip install --no-build-isolation .
```

Verify both imported cleanly:
```powershell
python -c "import diff_gaussian_rasterization, simple_knn; print('CUDA extensions OK')"
```

> **Fresh-clone prerequisite:** the rasterizer's `third_party/glm/` headers are excluded from Git but required by its build script. Restore the matching upstream headers before compiling, using the [upstream repository](https://github.com/graphdeco-inria/gaussian-splatting) and its submodule revisions. The excluded desktop `SIBR_viewers/` is optional; it is separate from these build dependencies.

### 6. Initialize or upgrade the database
```powershell
cd ..\..\..\backend
python -m alembic upgrade head
```
This creates a fresh SQLite database or applies pending schema migrations to
an existing one (`woundsplat.db` by default). The Windows and pod launchers
run this migration step before starting the backend.

### 7. Frontend setup
```powershell
cd ..\frontend
npm install
```

### 8. Environment variables
The backend resolves all paths automatically relative to the project root. Override only if you keep a directory outside the repo:

| Variable | Default | Description |
|---|---|---|
| `GAUSSIAN_SPLATTING_DIR` | `<repo>/gaussian-splatting` | Path to the gaussian-splatting directory |
| `BACKEND_DATA_DIR` | `<repo>/backend/data` | Where scan output files are stored |
| `SQLITE_DATABASE_PATH` | `<repo>/backend/woundsplat.db` | SQLite database file path |

#### Signup verification and password recovery

For small-scale testing, Wound-Splat can send authentication messages through a
dedicated Gmail account using Gmail SMTP. Enable 2-Step Verification on that
Google account, then create an app password in its Google Account security
settings. App passwords may not be available for some work, school, or Advanced
Protection accounts. Configure the backend process with these variables:

| Variable | Purpose |
|---|---|
| `GMAIL_ADDRESS` | Gmail account used to send authentication email. |
| `GMAIL_APP_PASSWORD` | Google app password for that account, not its normal password; store it as a secret. |
| `AUTH_CODE_SECRET` | A stable, randomly generated secret of at least 32 bytes required for login, verification codes, and rate-limit identifiers. Store it separately from the database. |

Use a secret manager or protected environment configuration; do not commit these
values. Keep the same `AUTH_CODE_SECRET` across backend workers and restarts.
Rotating it invalidates outstanding codes and existing rate-limit counters.
Back up the database and run `python -m alembic upgrade head` before deploying
the new backend. The migration scopes patient identifiers to each clinician and
preserves existing ownership. A downgrade is blocked if different clinicians
have since created patients with the same identifier.

For local development, copy `.env.example` to `.env` at the repository root and
fill in the required values. The backend and Alembic load this file automatically
in development. Environment variables set by the shell or the deployment take
precedence. Restart the backend after editing `.env`.

You can also set the values in the PowerShell window that starts the backend:

```powershell
$env:GMAIL_ADDRESS = Read-Host "Wound-Splat Gmail address"
$appPassword = Read-Host "Gmail app password" -AsSecureString
$env:GMAIL_APP_PASSWORD = [System.Net.NetworkCredential]::new("", $appPassword).Password
Remove-Variable appPassword
$env:AUTH_CODE_SECRET = python -c "import secrets; print(secrets.token_urlsafe(48))"
```

The generated secret above is temporary and changes if the command is run
again. For deployment, use a stable secret saved in protected configuration.

New clinicians must verify their email before creating an account. Existing
clinicians can continue signing in and should use the dashboard prompt to verify
their email before relying on password recovery. A legacy account that has lost
its password before verification requires an administrator-assisted process;
the app does not automatically trust its unverified address. A successful
password reset revokes all active clinician sessions.

Verification and recovery require working Gmail SMTP credentials. Missing
configuration returns a service-unavailable message. Codes expire after ten
minutes; sending, verification, and login are rate-limited in the application
database. Login fails closed if `AUTH_CODE_SECRET` is absent or too short, but
does not require SMTP to be working. Requests are limited to 10 login attempts
per email and 100 per connecting IP in a 15-minute window. Patient-code
redemption is limited to 30 attempts per connecting IP in that window.
The application uses the connecting IP for rate limits: configure your proxy to
preserve an appropriate trusted client IP, or requests behind a single proxy
will share the same IP limit. Do not trust unvalidated forwarded headers.
The backend connects to `smtp.gmail.com:465` over TLS; its host must allow
outbound connections to that port. App passwords grant access to the Google
account and are revoked when the Google account password changes. Keep the app
password in protected configuration and use a dedicated Gmail account. Do not
include patient data in authentication messages. Google may limit or block
sending, and SMTP acceptance does not guarantee inbox delivery. Test real
delivery and provide an administrator-assisted recovery process before relying
on Gmail for clinical operations.

Video uploads are limited to 100 MiB and 10 minutes. They must contain a valid
video stream in an MP4, M4V, or MOV container, and cannot exceed 8K pixel area.
The backend requires `ffprobe` on PATH and rejects uploads when it is unavailable.
The processing queue holds at most eight waiting scans per backend process.
Apply matching upload-size and rate limits at the HTTPS proxy; multipart uploads
can otherwise use bandwidth and temporary storage before authentication.

---

## Running the System

For a local container setup, see the [Docker guide](deploy/docker/README.md).
For a disposable Runpod test, see the [Runpod guide](deploy/docker/RUNPOD.md).

### Tissue analysis setup

From the repository root, create the separate tissue environment:

```powershell
py -3.11 -m venv tissue-venv
.\tissue-venv\Scripts\python.exe -m pip install -r tissue/requirements.txt --extra-index-url https://download.pytorch.org/whl/cu126
```

Supply the trained checkpoint at `tissue/checkpoints/tissue_custom_80_20.pt`.
It is not included in Git. The backend invokes `tissue.segment_image` through
this environment; the dataset is needed for training, not for inference.
See [tissue setup](tissue/README.md) for data access and training instructions.

### Start the application

Two terminals are required. The frontend proxies all `/api/*` requests to the backend on port **8000** (configured in `frontend/next.config.ts`), so both must be running.

**Terminal 1 — Backend (FastAPI, port 8000)**
Open Command Prompt (`cmd.exe`) at the repository root:

```bat
rem Load the MSVC environment so the CUDA extensions can be imported at runtime:
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
cd backend
call venv\Scripts\activate.bat
python -m alembic upgrade head
uvicorn main:app --reload --port 8000
```

**Terminal 2 — Frontend (Next.js, port 3000)**
```powershell
cd frontend
npm run dev
```

Open the app at **http://localhost:3000**

- **Patient Portal** (`/patient`) — patients redeem a clinic-issued one-time access code, upload a wound video, view scan status, 3D model, and report
- **Clinical Admin** (`/admin`) — view processing queue, register patients, and generate patient access codes

Clinicians generate a patient access code from the patient record. The code is shown once, remains valid until redeemed or revoked, and expires after 24 hours by default. Redeeming it creates a separate patient session (7 days by default); patient sessions do not grant access to clinician routes. Configure the expiry periods with `PATIENT_ACCESS_CODE_TTL_HOURS` and `PATIENT_PORTAL_SESSION_TTL_HOURS`. Set `COOKIE_SECURE=true` when serving the application over HTTPS.

For a Linux GPU pod behind an HTTPS proxy, `deploy/pod-start.sh` starts a
production frontend and a loopback-only backend. Set `AUTH_CODE_SECRET`,
`GMAIL_ADDRESS`, and `GMAIL_APP_PASSWORD` in protected host configuration first.
The launcher sets `APP_ENV=production` and `COOKIE_SECURE=true`; it refuses to
terminate unrelated processes occupying its ports. The old launcher did not
write PID files, so stop any old server or Jupyter process manually before the
first run. Verify the proxy, outbound SMTP, persistent storage, and backups.
These settings alone do not establish that a deployment is safe for patient
data: access control, encryption, monitoring, backups, and clinical validation
must also be assessed in the actual environment.

---

## How It Works

When a patient uploads a video, the backend automatically runs a 7-step pipeline in a background thread:

| Step | Tool | Description |
|---|---|---|
| 1 | ffmpeg | Extract frames from video |
| 2 | COLMAP | Structure-from-Motion — compute camera poses + sparse point cloud |
| 3 | 3D Gaussian Splatting | Train 3D model (30,000 iterations) |
| 4 | render.py | Generate rendered preview images |
| 5 | wound_segment.py | Isolate wound tissue from point cloud |
| 6 | estimate_scale.py + wound_measure.py | Calibrate absolute scale from the card/coin in frame, then measure relative to a plane fitted to the surrounding skin: planar area, cavity volume, max depth, PCA-aligned width/height |
| 7 | generate_report.py | Generate PDF assessment report |

Processing time: ~30–60 minutes per scan depending on GPU and video length.

---

## Project Structure

Research material in `docs/`, `experiments/`, and `tissue/results/` is kept
locally and excluded from Git. These folders are not included in a fresh clone
and are not required to run the application. Root-level thesis Word documents
and the thesis-editing utilities in `tools/thesis/` were removed during cleanup;
the ignore rules also exclude future copies and generated document previews.

Tissue source code, tests, and runtime configuration remain tracked because the
application depends on them. Datasets, trained weights, virtual environments,
uploads, and generated scan outputs are excluded and must be supplied or
generated separately. Keep backups of research evidence and model checkpoints.

```
wound-splat/
├── backend/                  FastAPI app, database, pipeline
│   ├── app/
│   │   ├── models/db.py      SQLAlchemy models (Patient, Scan, Measurement)
│   │   ├── paths.py          Configurable directory paths (env var overrides)
│   │   ├── routes/           API endpoints
│   │   └── tasks/
│   │       └── pipeline_direct.py   Main pipeline runner
│   ├── generate_report.py    PDF report generator (ReportLab)
│   ├── init_db.py            Database initializer
│   ├── requirements.txt      Python dependencies
│   └── main.py               FastAPI entry point
├── frontend/                  Next.js app
│   ├── next.config.ts         Dev proxy: /api/* → http://localhost:8000
│   └── src/app/
│       ├── patient/           Patient portal
│       ├── admin/              Clinical admin dashboard
│       └── viewer/[scanId]/    Interactive 3D point cloud viewer
├── gaussian-splatting/        3DGS pipeline + custom measurement scripts
│   ├── wound_segment.py      Isolate the wound in a 3D point cloud
│   ├── estimate_scale.py     Card/coin scale calibration
│   ├── wound_measure.py      Reference-plane wound measurement
│   ├── validate_accuracy.py  Synthetic geometry validation
│   └── validate_salve.py     SALVE scanner surface comparison
├── tissue/                   Separate 2D tissue segmentation package
│   ├── segment_image.py      Inference entry point used by the backend
│   ├── lib/                  Model, data, inference, training and metrics
│   ├── configs/stats.json    Required normalization and class-weight config
│   ├── compare_models.py     Paired five-fold architecture comparison
│   └── tests/                Tissue regression tests
├── deploy/                   Linux GPU pod scripts
└── CITATIONS.md              Dataset and software attribution
```

---

## Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| `torch.cuda.is_available()` is `False` | Wrong torch build or driver. Reinstall torch from the `cu126` index (Step 3) and update your NVIDIA driver. |
| `pip install -r requirements.txt` fails on `torch==2.13.0+cu126` | You skipped Step 3 / the `--extra-index-url` flag. Add `--extra-index-url https://download.pytorch.org/whl/cu126`. |
| Compiling extensions fails with `cl.exe not found` | The MSVC environment isn't loaded. Run `vcvars64.bat` (or use the *x64 Native Tools Command Prompt*) before `pip install --no-build-isolation .`. |
| `colmap` / `ffmpeg` "not recognized" | Not on PATH. Add their folders to PATH and open a **new** terminal. |
| Frontend loads but data/3D model never appears | Backend not running on port 8000, or started without the MSVC env. Check Terminal 1 for CUDA-extension import errors. |

---

## Validation

### Regression tests

GitHub Actions runs backend CPU tests, dependency audits, and frontend tests, lint, and a production
build on pushes and pull requests. The workflow can also be started manually
from the repository's Actions tab. It uses `backend/requirements-ci.txt`; keep
shared dependency versions aligned with `backend/requirements.txt`. No email
credentials are needed: the email tests use simulated delivery.

These checks do not run the GPU reconstruction pipeline, the tissue model, or
live email delivery. Test those separately in the intended runtime environment.
The Python CI audit covers the installed CPU test environment, pinned direct
tissue dependencies, and the corresponding upstream PyTorch release versions.
It cannot fully check CUDA-specific wheels or all tissue runtime transitive packages.
It temporarily ignores `CVE-2026-137940` in Pillow
13.0.0 because no patched PyPI release was available when configured and this
application does not use the affected ImageMath operation. Remove that exception
and update Pillow once a fixed release is available.

Run from the repository root with the existing environments (`pytest` must
also be installed in the backend environment):

```powershell
.\backend\venv\Scripts\python.exe -m pytest backend/tests -q
.\tissue-venv\Scripts\python.exe -m pytest tissue/tests -q
node --test frontend/src/app/tissue/[scanId]/selection.test.mjs
```

These test code behavior; passing them does not establish clinical accuracy.
The architecture comparison runner is `python -m tissue.compare_models` in the
tissue environment. It writes results to the ignored experiments directory.

### Measurement geometry (automated)

`python gaussian-splatting/validate_accuracy.py` generates synthetic wound phantoms — craters of known opening area, cavity volume, depth and extents, rotated and noised — and runs the real `wound_measure.py` on them:

| Phantom | Area | Volume | Depth | Width | Height |
|---|---|---|---|---|---|
| Spherical cap (r=1.5cm, 8mm deep) | 3.9% | 0.8% | 1.4% | 2.7% | 2.7% |
| Half-ellipsoid (4×2cm, 6mm deep) | 3.4% | 1.3% | 2.3% | 2.5% | 1.5% |
| Shallow crater (r=2cm, 3mm deep) | 7.2% | 0.5% | 6.3% | 0.7% | 0.5% |

(Errors vs analytic ground truth; the suite also verifies the `--scale` calibration path reproduces identical real-world values.)

This validates the measurement math, **not** the 3D reconstruction. End-to-end accuracy also depends on capture quality and scale calibration.

### SALVE surface comparison

[validate_salve.py](gaussian-splatting/validate_salve.py) compares reconstructed
surfaces with SALVE scanner ground truth, using the supplied transform and
evaluation polygon. Runs without the official polygon are marked provisional.
The local PIS3 study is recorded under `experiments/night2/`; those artifacts
are intentionally excluded from Git. See [CITATIONS.md](CITATIONS.md) for SALVE.

Surface agreement does not establish wound area, volume, or depth accuracy.
The available PIS3 polygon bounds the scan region, not an independently
annotated wound outline with clinical reference measurements.

The [scanner-derived measurement study](benchmarks/salve/README.md) now provides
a reproducible comparison using explicit **draft** wound outlines and skin
patches, input hashes, coverage checks and sensitivity analysis. PIS3 shows
large disagreement and strong skin-margin sensitivity; no correction factor
has been applied, and withheld-phantom/clinical validation remains outstanding.
Run `python benchmarks/salve/run_study.py` with the local SALVE data and saved
PIS3 reconstruction to reproduce it.

An [experimental opening correction](benchmarks/salve/OPENING_FIX.md) raises
PIS3 opening Dice from 31.18% to 84.44% against the draft outline. It is available
through `wound_measure.py --boundary-mode auto`; the application retains the
default geometric mode. Area remains overestimated, width worsens, and depth
and volume are unchanged. This single development case is not a dataset score.

The [measurement follow-up](benchmarks/salve/FOLLOWUP.md) adds an experimental
camera-oriented surface method with boundary-support and coverage checks,
fixes coin edge/focal-length calibration, and distinguishes the 25 mm NGC and
27 mm older BSP five-peso coins. The new surface method rejects the current
PIS3 reconstruction as insufficiently supported; its candidate scores are
diagnostic only. `WOUND_MEASUREMENT_MODE` permits explicit server-side
experiments while retaining `geometry` by default. Physical sizes are hidden
when scale is missing, and experimental methods are labeled in the viewer.

### Physical wound-measurement accuracy — still outstanding

> **Status: outstanding.** End-to-end wound-measurement accuracy is not established.
> Every number in the table above comes from computer-generated geometry handed
> straight to `wound_measure.py`. SALVE surface comparisons are separate from
> validation against independently measured wound area, volume and depth.
>
> This is the largest open gap in the project's validation. The section below is
> the procedure for closing it, not a record of it having been done.

To close it, film a real object of known size with a card/coin beside it and run it as a normal scan:

- **Rubik's cube** (measure yours; standard ≈ 57 mm/side) — validates scale, dimensions and surface area. It is convex, so it **cannot** validate depth or volume.
- **Bowl or measuring cup with a known volume of water** (e.g. 100 ml marked, filmed empty) — validates cavity depth and volume, which convex objects cannot.

Every figure this produces rests on the reference constant used for scale. Before
trusting a result, confirm the `card`/`coin:*` entry passed to `estimate_scale.py`
matches the physical reference actually in frame — a reference whose real diameter
differs from the table in that script biases every millimetre by the same ratio.

---

## Known Limitations

- **End-to-end wound-measurement accuracy is unvalidated.** The synthetic 10% tolerance describes the measurement routine, not the full system. SALVE surface comparisons do not supply clinical wound-dimension ground truth. See [Validation](#validation).
- **Tissue percentages depend on region selection.** The model was trained on tightly cropped wound images. A background class and a low-wound-fraction rejection rule exist, but neither guarantees reliable behavior on wider photographs. See [tissue results](tissue/RESULTS.md).
- **The tissue model has three tissue classes plus background** — fibrin, granulation and callus. It has no dedicated necrosis, eschar, slough, tendon or bone label and no general unknown-tissue detector.
- Single-user, local execution — no concurrent scan processing (single GPU)
- Absolute scale requires a bank card or coin placed flat next to the wound during capture; without one (or when detection refuses), measurements fall back to an uncalibrated 1 unit = 1 cm assumption and are flagged as approximate in the viewer
- Depth and volume need 1–2 cm of healthy skin around the wound in frame — the reference plane is fitted to that margin
- ArUco marker support (higher-accuracy printed reference) would require swapping `opencv-python` for `opencv-contrib-python`; deliberately deferred
- Each scan generates ~1GB of output data (point clouds, renders)

---

## License

This project builds on [3D Gaussian Splatting](https://github.com/graphdeco-inria/gaussian-splatting) (Kerbl et al., SIGGRAPH 2023), used under its original license (see `gaussian-splatting/LICENSE.md`).

## Citation

Dataset references, software papers, project usage and permission records are
listed in [CITATIONS.md](CITATIONS.md). Cite the original sources when reporting
results; local experiment outputs are not published benchmark results.

```
Kerbl, B., Kopanas, G., Leimkühler, T., & Drettakis, G. (2023).
3D Gaussian Splatting for Real-Time Radiance Field Rendering.
ACM Transactions on Graphics, 42(4).
```
