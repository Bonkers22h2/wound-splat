from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.local_env import load_local_env

load_local_env()

from app.paths import OUTPUT_DIR, UPLOAD_DIR
from app.upload_limits import UploadBodyLimitMiddleware

app = FastAPI(title="Wound-Splat API", version="1.0.0")
app.add_middleware(UploadBodyLimitMiddleware)


@app.middleware("http")
async def private_clinical_responses(request, call_next):
    response = await call_next(request)
    if request.url.path.split("/")[1] in {"patients", "scans", "reports", "auth", "longitudinal", "patient-portal"}:
        # Applies to errors and FileResponse as well as JSON: an account switch
        # must reauthorize downloads instead of reusing another doctor's cache.
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Vary"] = "Cookie"
    return response

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from app.routes import auth, longitudinal, scans, patients, patient_portal, reports, tissue, wagner
app.include_router(
    patients.router,
    prefix="/patients",
    tags=["patients"],
    dependencies=[Depends(auth.get_current_doctor)],
)

app.include_router(
    scans.router,
    prefix="/scans",
    tags=["scans"],
    dependencies=[Depends(auth.get_current_doctor)],
)

app.include_router(
    reports.router,
    prefix="/reports",
    tags=["reports"],
    dependencies=[Depends(auth.get_current_doctor)],
)

app.include_router(
    tissue.router,
    prefix="/scans",
    tags=["tissue"],
    dependencies=[Depends(auth.get_current_doctor)],
)

app.include_router(wagner.router, prefix="/scans", tags=["wagner"])

app.include_router(
    longitudinal.router,
    prefix="/longitudinal",
    tags=["longitudinal"],
    dependencies=[Depends(auth.get_current_doctor)],
)

app.include_router(auth.router, prefix="/auth", tags=["auth"])
app.include_router(patient_portal.router, prefix="/patient-portal", tags=["patient-portal"])

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

@app.on_event("startup")
def fail_interrupted_scans():
    # mark scans left stuck as queued/processing after a restart as failed
    from app.database import SessionLocal
    from app.models.db import Scan, ScanStatus

    db = SessionLocal()
    try:
        orphaned = db.query(Scan).filter(
            Scan.status.in_([ScanStatus.PROCESSING, ScanStatus.QUEUED])
        ).all()
        for scan in orphaned:
            scan.status = ScanStatus.FAILED
            scan.error_message = "Processing interrupted by server restart"
        if orphaned:
            db.commit()
            print(f"Marked {len(orphaned)} interrupted scan(s) as failed")
    finally:
        db.close()


@app.get("/")
def root():
    # basic message so you can tell the api is up
    return {"message": "Wound-Splat API is running"}

@app.get("/health")
def health():
    # simple health check endpoint
    return {"status": "ok"}
