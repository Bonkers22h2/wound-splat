"""Lets the pipeline call the standalone generate_report.py script."""
import os
import sys
from io import BytesIO

from app.paths import BACKEND_DIR


def generate_scan_report(scan_id: str, **report_kwargs) -> bool:
    # build the pdf report, returning False instead of crashing if it fails
    try:
        backend_dir = str(BACKEND_DIR)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from generate_report import generate_report
        from app.services.measurements import saved_measurement_metadata

        metadata = saved_measurement_metadata(report_kwargs.get("output_dir"))
        report_kwargs.setdefault("measurement_mode", metadata["measurement_mode"])
        report_kwargs.setdefault("measurement_status", metadata.get("measurement_status"))
        report_path = generate_report(scan_id=scan_id, **report_kwargs)
        if not isinstance(report_path, (str, os.PathLike)) or not os.path.isfile(report_path):
            raise RuntimeError("Patient report PDF was not created.")

        doctor_report_kwargs = {
            **report_kwargs,
            "pdf_filename": "doctor_report.pdf",
            "clinician_report": True,
        }
        doctor_report_path = generate_report(scan_id=scan_id, **doctor_report_kwargs)
        if not isinstance(doctor_report_path, (str, os.PathLike)) or not os.path.isfile(
            doctor_report_path
        ):
            raise RuntimeError("Clinician report PDF was not created.")
        return True
    except Exception as exc:
        print(f"[{scan_id}] Report generation failed (non-critical): {exc}")
        return False


def rebuild_report_with_tissue(scan, tissue_result) -> bool:
    """Regenerate a scan's PDF so it includes the tissue section.

    The report is written during the pipeline, before the user has drawn a
    box, so it cannot contain tissue results at that point. Rebuilding here
    keeps a valid report on disk whether or not tissue analysis is ever run.

    Returns False rather than raising: a stale PDF is a much smaller problem
    than losing a tissue result that has already been computed and stored.
    """
    if not scan.output_path:
        return False
    return generate_scan_report(**scan_report_inputs(scan, tissue_result))


def current_clinician_report(scan):
    """Render from saved results so a later grade edit is visible on download."""
    from generate_report import generate_report
    from app.services.measurements import saved_measurement_metadata

    pdf = BytesIO()
    metadata = saved_measurement_metadata(scan.output_path)
    generate_report(**scan_report_inputs(scan, scan.tissue_result), clinician_report=True,
                    measurement_mode=metadata["measurement_mode"],
                    measurement_status=metadata.get("measurement_status"), destination=pdf)
    return pdf.getvalue()


def scan_report_inputs(scan, tissue_result):
    measurements = scan.measurements
    return dict(
        scan_id=scan.id,
        patient_name=scan.patient.name,
        patient_code=scan.patient.patient_code,
        video_filename=scan.video_filename,
        output_dir=scan.output_path,
        measurements={
            "surface_area_cm2": getattr(measurements, "surface_area_cm2", None),
            "volume_cm3": getattr(measurements, "volume_cm3", None),
            "max_depth_mm": getattr(measurements, "max_depth_mm", None),
            "width_cm": getattr(measurements, "width_cm", None),
            "height_cm": getattr(measurements, "height_cm", None),
            "point_count": "N/A",
        },
        registration_rate=scan.registration_rate,
        assessment_date=scan.assessed_at or scan.created_at,
        wound_label=scan.wound.label if scan.wound else None,
        wound_location=(
            scan.wound.anatomical_location if scan.wound else None
        ),
        # Carried through on the rebuild too, so a report regenerated after
        # tissue analysis does not quietly regain size-dependent notes that the
        # original correctly withheld.
        scale_calibrated=scan.scale_cm_per_unit is not None,
        wagner={
            "estimated_grade": scan.wagner_estimated_grade,
            "estimate_model": scan.wagner_estimate_model,
            "necrosis_eschar_percent": scan.wagner_necrosis_eschar_percent,
            "reviewed_grade": scan.wagner_reviewed_grade,
        } if scan.wagner_estimate_model or scan.wagner_reviewed_at else None,
        tissue={
            "fibrin_percent": tissue_result.fibrin_percent,
            "granulation_percent": tissue_result.granulation_percent,
            "callus_percent": tissue_result.callus_percent,
            "necrosis_eschar_percent": tissue_result.necrosis_eschar_percent,
            "no_wound_detected": tissue_result.no_wound_detected,
            "wound_fraction_of_box": tissue_result.wound_fraction_of_box,
            "frame_filename": tissue_result.frame_filename,
            "box_left": tissue_result.box_left,
            "box_top": tissue_result.box_top,
            "box_right": tissue_result.box_right,
            "box_bottom": tissue_result.box_bottom,
            "model_checkpoint_filename": tissue_result.model_checkpoint_filename,
            "model_checkpoint_sha256": tissue_result.model_checkpoint_sha256,
            "model_contract_version": tissue_result.model_contract_version,
        } if tissue_result else None,
    )
