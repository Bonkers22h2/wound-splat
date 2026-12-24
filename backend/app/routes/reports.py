from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.db import Scan, ScanStatus
from app.access import require_scan
import os

router = APIRouter()

@router.get("/{scan_id}/pdf")
def get_report_pdf(scan_id: str, scan: Scan = Depends(require_scan)):
    # download the generated pdf report for a finished scan
    if scan.status != ScanStatus.RENDERED:
        raise HTTPException(status_code=400, detail="Scan not yet complete")

    if not scan.output_path:
        raise HTTPException(status_code=404, detail="Report not generated yet")

    report_path = os.path.join(scan.output_path, "doctor_report.pdf")
    if not os.path.isfile(report_path):
        report_path = os.path.join(scan.output_path, "report.pdf")
        if not os.path.isfile(report_path):
            raise HTTPException(status_code=404, detail="Report not generated yet")

    return FileResponse(
        report_path,
        media_type="application/pdf",
        filename=f"wound_clinician_report_{scan_id}.pdf"
    )
