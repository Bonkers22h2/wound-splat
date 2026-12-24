import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.report_service import generate_scan_report
from generate_report import generate_report, recommendation_flowables, tissue_flowables


def test_report_can_use_a_custom_filename(tmp_path):
    path = generate_report(
        scan_id="test-scan",
        patient_name="Test Patient",
        patient_code="PT-001",
        video_filename="wound.mp4",
        output_dir=str(tmp_path),
        measurements={},
        pdf_filename="doctor_report.pdf",
        clinician_report=True,
    )

    assert path == str(tmp_path / "doctor_report.pdf")
    assert (tmp_path / "doctor_report.pdf").is_file()


def test_report_service_generates_patient_and_clinician_pdfs(tmp_path):
    assert generate_scan_report(
        scan_id="test-scan",
        patient_name="Test Patient",
        patient_code="PT-001",
        video_filename="wound.mp4",
        output_dir=str(tmp_path),
        measurements={},
        scale_calibrated=False,
    )

    assert (tmp_path / "report.pdf").is_file()
    assert (tmp_path / "doctor_report.pdf").is_file()


def _text(flowables):
    """All readable text, from paragraphs and from table cells alike."""
    parts = []
    for flowable in flowables:
        if hasattr(flowable, "text"):
            parts.append(flowable.text)
        for row in getattr(flowable, "_cellvalues", []) or []:
            parts.extend(str(cell) for cell in row)
    return " ".join(parts)


def test_recommendations_are_omitted_from_clinician_report_only():
    recommendations = [("Monitoring", "Example recommendation text")]

    assert recommendation_flowables(
        recommendations,
        clinician_report=True,
    ) == []
    assert "Example recommendation text" in _text(
        recommendation_flowables(recommendations)
    )


def test_no_tissue_section_when_the_scan_was_never_analysed():
    # Tissue analysis is optional and user-triggered, so most reports have
    # none. The section must be absent, not empty or full of dashes.
    assert tissue_flowables(None) == []


def test_the_section_lists_all_three_tissues_with_their_percentages():
    tissue = {"fibrin_percent": 2.6, "granulation_percent": 93.4,
              "callus_percent": 4.0, "no_wound_detected": False,
              "wound_fraction_of_box": 0.18, "frame_filename": "0004.jpg"}

    text = _text(tissue_flowables(tissue))

    assert "Granulation" in text and "93.4%" in text
    assert "Fibrin" in text and "2.6%" in text
    assert "Callus" in text and "4.0%" in text


def test_the_section_says_the_percentages_are_of_the_wound_not_the_box():
    # A reader seeing "93.4% granulation" needs to know what the denominator
    # is, or they may read it as 93.4% of the photograph.
    tissue = {"fibrin_percent": 2.6, "granulation_percent": 93.4,
              "callus_percent": 4.0, "no_wound_detected": False,
              "wound_fraction_of_box": 0.18, "frame_filename": "0004.jpg"}

    text = _text(tissue_flowables(tissue)).lower()

    assert "wound" in text and "100" in text


def test_a_no_wound_result_is_stated_plainly_instead_of_showing_zeroes():
    tissue = {"fibrin_percent": None, "granulation_percent": None,
              "callus_percent": None, "no_wound_detected": True,
              "wound_fraction_of_box": 0.002, "frame_filename": "0001.jpg"}

    text = _text(tissue_flowables(tissue)).lower()

    assert "no wound" in text
    assert "0.0%" not in text


def test_the_section_records_which_frame_was_analysed():
    # The report must be traceable back to the photo it describes.
    tissue = {"fibrin_percent": 2.6, "granulation_percent": 93.4,
              "callus_percent": 4.0, "no_wound_detected": False,
              "wound_fraction_of_box": 0.18, "frame_filename": "0004.jpg"}

    assert "0004.jpg" in _text(tissue_flowables(tissue))


def test_tissue_traceability_is_only_in_the_clinician_report():
    tissue = {
        "fibrin_percent": 2.6,
        "granulation_percent": 93.4,
        "callus_percent": 4.0,
        "no_wound_detected": False,
        "wound_fraction_of_box": 0.18,
        "frame_filename": "0004.jpg",
        "box_left": 11,
        "box_top": 12,
        "box_right": 31,
        "box_bottom": 42,
        "model_checkpoint_filename": "model-v3.pth",
        "model_checkpoint_sha256": "test-sha256",
        "model_contract_version": "test-contract-v1",
    }

    clinician_text = _text(tissue_flowables(tissue, clinician_report=True))
    patient_text = _text(tissue_flowables(tissue))

    assert "model-v3.pth" in clinician_text
    assert "test-sha256" in clinician_text
    assert "test-contract-v1" in clinician_text
    assert "11, 12, 31, 42" in clinician_text
    assert "test-sha256" not in patient_text


def test_no_wound_result_still_includes_clinician_traceability():
    tissue = {
        "no_wound_detected": True,
        "frame_filename": "0001.jpg",
        "box_left": 1,
        "box_top": 2,
        "box_right": 3,
        "box_bottom": 4,
        "model_checkpoint_sha256": "no-wound-sha256",
    }

    text = _text(tissue_flowables(tissue, clinician_report=True))

    assert "No wound tissue was detected" in text
    assert "no-wound-sha256" in text
