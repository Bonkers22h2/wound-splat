import os
import glob
from math import isfinite
from datetime import datetime
from xml.sax.saxutils import escape
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import cm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image, HRFlowable
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT


# Brand colors
TEAL = colors.HexColor('#0F6E56')
TEAL_LIGHT = colors.HexColor('#E1F5EE')
TEAL_MID = colors.HexColor('#1D9E75')
AMBER = colors.HexColor('#f59e0b')
AMBER_LIGHT = colors.HexColor('#fffbeb')
RED_LIGHT = colors.HexColor('#fee2e2')
RED = colors.HexColor('#991b1b')
GREEN_LIGHT = colors.HexColor('#d1fae5')
GREEN = colors.HexColor('#065f46')
GRAY = colors.HexColor('#6b7280')
LIGHT_GRAY = colors.HexColor('#f9fafb')
BORDER = colors.HexColor('#e5e7eb')

def tissue_traceability_flowables(tissue):
    box_values = (
        tissue.get("box_left"),
        tissue.get("box_top"),
        tissue.get("box_right"),
        tissue.get("box_bottom"),
    )
    box = ", ".join(
        "N/A" if value is None else str(value)
        for value in box_values
    )
    rows = [
        ["Analyzed frame", tissue.get("frame_filename") or "Not recorded"],
        ["Selected box (L, T, R, B)", box],
        ["Model checkpoint", tissue.get("model_checkpoint_filename") or "Not recorded"],
        ["Checkpoint SHA-256", tissue.get("model_checkpoint_sha256") or "Not recorded"],
        ["Model contract version", tissue.get("model_contract_version") or "Not recorded"],
    ]
    table = Table(rows, colWidths=[6*cm, 11.5*cm])
    table.setStyle(TableStyle([
        ('FONTSIZE', (0, 0), (-1, -1), 8),
        ('TEXTCOLOR', (0, 0), (0, -1), GRAY),
        ('FONTNAME', (1, 0), (1, -1), 'Helvetica-Bold'),
        ('ROWBACKGROUNDS', (0, 0), (-1, -1), [colors.white, LIGHT_GRAY]),
        ('PADDING', (0, 0), (-1, -1), 5),
        ('GRID', (0, 0), (-1, -1), 0.5, BORDER),
    ]))
    return [
        Spacer(1, 0.2*cm),
        Paragraph(
            '<font color="#0F6E56"><b>TISSUE MODEL TRACEABILITY</b></font>',
            ParagraphStyle('traceability_title', fontSize=9, spaceAfter=4),
        ),
        table,
    ]


def tissue_flowables(tissue, clinician_report=False):
    """Build the tissue section, with traceability details for clinician reports."""
    if not tissue:
        return []

    styles = getSampleStyleSheet()
    body = ParagraphStyle(
        'tissue_body',
        parent=styles['Normal'],
        fontSize=8.5,
        textColor=GRAY,
        leading=11,
    )
    flowables = [
        Spacer(1, 0.3*cm),
        Paragraph(
            '<font color="#0F6E56"><b>WOUND TISSUE COMPOSITION</b></font>',
            ParagraphStyle('tissue_title', fontSize=10, spaceAfter=4),
        ),
        HRFlowable(width="100%", thickness=1.5, color=TEAL),
        Spacer(1, 0.2*cm),
    ]
    frame = tissue.get("frame_filename") or "unknown frame"

    if tissue.get("no_wound_detected"):
        flowables.append(Paragraph(
            "<b>No wound tissue was detected in the selected area.</b> Less than "
            "1% of the selection was identified as wound, so no percentages are "
            f"reported. Analysed frame: {frame}.",
            body,
        ))
        if clinician_report:
            flowables.extend(tissue_traceability_flowables(tissue))
        return flowables

    rows = [
        ["Tissue type", "Share of wound", "Description"],
        ["Granulation", f"{tissue.get('granulation_percent') or 0:.1f}%",
         "Healthy healing tissue"],
        ["Fibrin", f"{tissue.get('fibrin_percent') or 0:.1f}%",
         "Yellow slough"],
        ["Callus", f"{tissue.get('callus_percent') or 0:.1f}%",
         "Thickened skin at the wound edge"],
    ]
    necrosis = tissue.get("necrosis_eschar_percent")
    if necrosis is not None:
        rows.append(["Necrosis/eschar", f"{necrosis:.1f}%", "Model estimate"])
    table = Table(rows, colWidths=[4.5*cm, 3.5*cm, 9.5*cm])
    table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), TEAL_LIGHT),
        ('TEXTCOLOR', (0, 0), (-1, 0), TEAL),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTNAME', (0, 1), (1, -1), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, -1), 9),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('TEXTCOLOR', (2, 1), (2, -1), GRAY),
        ('BOX', (0, 0), (-1, -1), 0.5, BORDER),
        ('INNERGRID', (0, 0), (-1, -1), 0.5, BORDER),
        ('PADDING', (0, 0), (-1, -1), 5),
    ]))
    flowables.append(table)
    flowables.append(Spacer(1, 0.2*cm))

    wound_share = tissue.get("wound_fraction_of_box")
    share_note = (
        f" Of the selected area, {wound_share * 100:.0f}% was identified as wound "
        "tissue; unlike the percentages above, that figure does depend on how the "
        "area was drawn."
        if wound_share is not None else ""
    )
    flowables.append(Paragraph(
        "The three values are shares of the wound itself and total 100%, so they "
        "do not change with the size of the selected area." + share_note +
        f" Analysed frame: {frame}. Tissue types are estimated by a model trained "
        "on the DFUTissue dataset and are indicative, not a clinical diagnosis.",
        body,
    ))

    if clinician_report:
        flowables.extend(tissue_traceability_flowables(tissue))

    return flowables


def recommendation_flowables(recommendations, clinician_report=False):
    if clinician_report:
        return []

    flowables = [
        Spacer(1, 0.3*cm),
        Paragraph(
            '<font color="#0F6E56"><b>RECOMMENDATIONS</b></font>',
            ParagraphStyle('recommendations_title', fontSize=10, spaceAfter=4),
        ),
        HRFlowable(width="100%", thickness=1.5, color=TEAL),
        Spacer(1, 0.2*cm),
    ]
    for title, body in recommendations:
        rec_data = [[
            Paragraph(
                f'<b>{title}</b><br/><font size="8" color="#78350f">{body}</font>',
                ParagraphStyle(
                    'rec',
                    fontSize=9,
                    leading=13,
                    textColor=colors.HexColor('#92400e'),
                ),
            )
        ]]
        rec_table = Table(rec_data, colWidths=[17.5*cm])
        rec_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), AMBER_LIGHT),
            ('PADDING', (0, 0), (-1, -1), 10),
            ('BOX', (0, 0), (-1, -1), 0.5, AMBER),
            ('LEFTPADDING', (0, 0), (-1, -1), 12),
        ]))
        flowables.append(rec_table)
        flowables.append(Spacer(1, 0.15*cm))

    return flowables


def _general_notes():
    """Context that applies to any diabetic foot ulcer, stated as context.

    These appear on every report, so they must read as background a clinician
    already knows, not as instructions issued to them about a patient this
    system has never examined.
    """
    return [
        ("Pressure offloading",
         "Offloading with total contact casting or therapeutic footwear is widely used "
         "to reduce plantar pressure, and is associated with faster healing and lower "
         "recurrence in diabetic foot ulcers."),
        ("Blood glucose",
         "For patients with diabetes, poor glycaemic control is associated with slower "
         "healing and higher infection risk; guidelines commonly reference an HbA1c "
         "target below 7%. This system does not measure blood glucose."),
        ("Follow-up scanning",
         "Repeat scans at 7-14 day intervals allow volume change to be tracked over "
         "time. A reduction of more than 20% per week is commonly regarded as a "
         "positive healing trend."),
    ]


def get_recommendation(surface_area, volume, max_depth, scale_calibrated=True,
                       measurement_mode='geometry'):
    """Describe what was measured and what it is commonly associated with.

    Wound-Splat is decision support: it reports observations, and a clinician
    decides what they mean. Nothing here is phrased as an instruction, a
    severity verdict, or a diagnosis.

    When `scale_calibrated` is False there was no size reference in the video,
    so the measurements are in arbitrary units. Size-dependent notes are then
    withheld entirely — advice derived from an unmeasured depth would be
    worse than no advice.
    """
    if not scale_calibrated:
        return (
            "unknown",
            "Size not assessed — scale not calibrated",
            GRAY, LIGHT_GRAY,
            "No size reference (such as a coin or bank card) was found in the video, "
            "so this scan is uncalibrated and its dimensions are relative rather than "
            "absolute. Shape and tissue observations remain usable; size-dependent "
            "notes are omitted. Include a size reference when filming to obtain "
            "absolute measurements.",
            _general_notes(),
        )

    if measurement_mode in ('auto', 'surface'):
        return ('unknown', 'Size assessment withheld — experimental method', GRAY, LIGHT_GRAY,
                'These measurements use an experimental method whose physical accuracy is not validated. '
                'Depth-based assessments are withheld pending independent verification.', _general_notes())
    if measurement_mode != 'geometry':
        return ('unknown', 'Measurement method unavailable', GRAY, LIGHT_GRAY,
                'The saved measurement method could not be verified. Depth-based assessments are withheld.',
                _general_notes())
    if any(value is None for value in (surface_area, volume, max_depth)):
        return ('unknown', 'Size assessment unavailable', GRAY, LIGHT_GRAY,
                'One or more geometric measurements are unavailable. Missing measurements are not zero.',
                _general_notes())
    measured = (
        f"Measured maximum depth {max_depth:.1f} mm, surface area "
        f"{surface_area:.2f} cm², estimated volume {volume:.2f} cm³. "
    )
    recs = []

    if max_depth > 20:
        severity = "severe"
        severity_label = "Deep — greater than 20 mm"
        severity_color = RED
        severity_bg = RED_LIGHT
        assessment = measured + (
            "Depths beyond 20 mm are commonly associated with deeper tissue "
            "involvement."
        )
        recs.append(("Depth beyond 20 mm",
            "Wounds of this depth are commonly reviewed by a podiatrist or wound-care "
            "specialist. In people with diabetes, deep wounds carry a raised risk of "
            "bone involvement."))
        recs.append(("Imaging sometimes used at this depth",
            "X-ray or MRI is sometimes used to look for osteomyelitis when a wound is "
            "this deep. Whether that applies here is a clinical judgement."))
    elif max_depth > 10:
        severity = "moderate"
        severity_label = "Intermediate — 10 to 20 mm"
        severity_color = colors.HexColor('#92400e')
        severity_bg = colors.HexColor('#fef3c7')
        assessment = measured + (
            "This range is commonly associated with moderate tissue involvement."
        )
        recs.append(("Typical monitoring interval",
            "Wounds in this range are commonly reassessed every 3-5 days. Signs "
            "commonly watched for include increased redness, warmth, swelling or "
            "purulent discharge."))
        recs.append(("Dressing and therapy options",
            "A moist wound-healing environment is commonly maintained, with dressings "
            "chosen for the exudate level. Negative pressure wound therapy is "
            "sometimes considered for volumes beyond about 2 cm³."))
    else:
        severity = "mild"
        severity_label = "Shallow — under 10 mm"
        severity_color = GREEN
        severity_bg = GREEN_LIGHT
        assessment = measured + (
            "This range is commonly associated with a superficial wound."
        )
        recs.append(("Typical management at this depth",
            "Wounds in this range are commonly managed with standard care: cleaning "
            "with saline and an appropriate dressing, with review at the next "
            "scheduled visit."))

    if surface_area > 10:
        recs.append(("Surface area beyond 10 cm²",
            f"A surface area of {surface_area:.2f} cm² is larger than typical for "
            "diabetic foot ulcers. Advanced therapies such as bioengineered skin "
            "substitutes or growth factors are sometimes considered at this size."))

    recs.extend(_general_notes())
    return severity, severity_label, severity_color, severity_bg, assessment, recs


def write_patient_report(destination, *, patient_name, assessment_date, measurements,
                         scale_calibrated, measurement_status=None, wagner_grade=None):
    """Write the English and Tagalog patient summary to a path or binary stream."""
    body = ParagraphStyle("PatientBody", fontSize=12, leading=17, spaceAfter=10,
                          textColor=colors.HexColor("#24354A"))
    heading = ParagraphStyle("PatientHeading", parent=body, fontName="Helvetica-Bold",
                             fontSize=15, leading=20, spaceBefore=12, textColor=TEAL)
    title = ParagraphStyle("PatientTitle", parent=heading, fontSize=25, leading=30)
    def bilingual(english, tagalog, style=body, *, translation_size=11):
        return Paragraph(
            f'{english}<br/><font color="#315E55" size="{translation_size}">'
            f'{tagalog}</font>',
            style,
        )

    date = (
        Paragraph(assessment_date.strftime("%B %d, %Y"), body)
        if assessment_date else bilingual("Date unavailable", "Walang petsang nakatala")
    )
    details = Table([
        [bilingual("<b>Patient</b>", "Pasyente"), Paragraph(escape(patient_name), body)],
        [bilingual("<b>Scan date</b>", "Petsa ng scan"), date],
    ], colWidths=[4.3*cm, 12.7*cm], hAlign="LEFT", style=TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    story = [
        bilingual("Your wound scan", "Scan ng iyong sugat", title, translation_size=17),
        details,
        bilingual("About this scan", "Tungkol sa scan na ito", heading, translation_size=12),
        bilingual("This summary shows the size estimates available from your wound video.",
                  "Makikita rito ang mga tinatayang sukat ng sugat batay sa iyong video."),
    ]
    fields = (
        ("Width", "Lapad", "width_cm", "cm"),
        ("Height", "Taas", "height_cm", "cm"),
        ("Deepest point", "Pinakamalalim na bahagi", "max_depth_mm", "mm"),
        ("Surface area", "Lawak ng ibabaw", "surface_area_cm2", "cm²"),
        ("Volume", "Bolumen ng sugat", "volume_cm3", "cm³"),
    )
    can_show = scale_calibrated and measurement_status != "boundary_review_required"
    rows = [[bilingual("<b>Measurement</b>", "Sukat"),
             bilingual("<b>Estimated size</b>", "Tinatayang sukat")]]
    for label, translation, key, unit in fields:
        value = measurements.get(key)
        if can_show and value is not None and isfinite(value):
            rows.append([bilingual(label, translation), Paragraph(f"{value:.2f} {unit}", body)])
    if len(rows) > 1:
        story.append(Table(rows, colWidths=[9*cm, 8*cm], style=TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), TEAL_LIGHT),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT_GRAY]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ])))
    else:
        story.append(bilingual("Size estimates are unavailable for this scan.",
                               "Walang maipakitang tinatayang sukat ng sugat para sa scan na ito."))
    if wagner_grade is not None:
        story.append(bilingual(f"Wagner grade recorded by your doctor: {wagner_grade}",
                               "Antas ng Wagner na itinala ng iyong doktor."))
    story.extend([
        bilingual("Talk with your care team", "Kausapin ang iyong doktor o nars", heading,
                  translation_size=12),
        bilingual("Your care team can explain what the scan means for you. "
                  "Bring this summary to your next visit or contact your clinic if you have questions.",
                  "Maipapaliwanag ng iyong doktor o nars ang resulta ng scan. "
                  "Dalhin ang buod na ito sa susunod mong pagbisita, o makipag-ugnayan sa klinika kung may tanong ka."),
    ])
    SimpleDocTemplate(destination, pagesize=A4, leftMargin=2*cm, rightMargin=2*cm,
                      topMargin=1.8*cm, bottomMargin=1.8*cm,
                      title="Your wound scan / Scan ng iyong sugat").build(story)


def generate_report(scan_id, patient_name, patient_code, video_filename,
                    output_dir, measurements, template_dir=None, registration_rate=None,
                    render_iteration=15000, tissue=None, scale_calibrated=True,
                    measurement_mode='geometry', pdf_filename='report.pdf',
                    clinician_report=False, assessment_date=None, wound_label=None,
                    wound_location=None, measurement_status=None, wagner=None, destination=None):

    # build the full pdf report for a scan and save it to the output folder
    pdf_path = destination if destination is not None else os.path.join(output_dir, pdf_filename)
    if not clinician_report:
        write_patient_report(
            pdf_path, patient_name=patient_name, assessment_date=assessment_date,
            measurements=measurements, scale_calibrated=scale_calibrated,
            measurement_status=measurement_status,
            wagner_grade=wagner.get("reviewed_grade") if wagner else None,
        )
        return pdf_path

    doc = SimpleDocTemplate(pdf_path, pagesize=A4,
                            rightMargin=1.8*cm, leftMargin=1.8*cm,
                            topMargin=1.5*cm, bottomMargin=1.5*cm)

    styles = getSampleStyleSheet()
    story = []

    # ── HEADER ──────────────────────────────────────────────────────
    report_title = "Clinician Technical Report"
    header_data = [[
        Paragraph(
            '<font color="white"><b>⚕ Wound-Splat</b></font><br/>'
            f'<font color="#9FE1CB" size="9">{report_title}</font>',
            styles['Normal'],
        ),
        Paragraph(f'<font color="white" size="9">Report generated<br/>'
                  f'<b>{datetime.now().strftime("%B %d, %Y")}</b><br/>'
                  f'Scan: {scan_id[:8]}...</font>', ParagraphStyle('r', alignment=TA_RIGHT))
    ]]
    header_table = Table(header_data, colWidths=[10*cm, 7.5*cm])
    header_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), TEAL),
        ('PADDING', (0,0), (-1,-1), 14),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 0.5*cm))

    # ── SECTION HELPER ──────────────────────────────────────────────
    def section_title(text):
        # add a styled section heading to the report
        story.append(Spacer(1, 0.3*cm))
        story.append(Paragraph(f'<font color="#0F6E56"><b>{text.upper()}</b></font>',
                               ParagraphStyle('st', fontSize=10, spaceAfter=4)))
        story.append(HRFlowable(width="100%", thickness=1.5, color=TEAL))
        story.append(Spacer(1, 0.2*cm))

    # ── PATIENT INFO ─────────────────────────────────────────────────
    section_title("Patient Information")
    assessment_date_display = (
        assessment_date.strftime("%B %d, %Y")
        if assessment_date else "Not recorded"
    )
    info_data = [
        ['Patient Name', patient_name, 'Patient Code', patient_code],
        ['Wound', wound_label or 'Not linked',
         'Anatomical Site', wound_location or 'Not recorded'],
        ['Assessment Date', assessment_date_display, 'Video File', video_filename],
        ['Reconstruction', '3D Gaussian Splatting', 'Status', 'Completed'],
    ]
    info_table = Table(info_data, colWidths=[4*cm, 6*cm, 3.5*cm, 4*cm])
    info_table.setStyle(TableStyle([
        ('FONTSIZE', (0,0), (-1,-1), 9),
        ('TEXTCOLOR', (0,0), (0,-1), GRAY),
        ('TEXTCOLOR', (2,0), (2,-1), GRAY),
        ('FONTNAME', (1,0), (1,-1), 'Helvetica-Bold'),
        ('FONTNAME', (3,0), (3,-1), 'Helvetica-Bold'),
        ('ROWBACKGROUNDS', (0,0), (-1,-1), [colors.white, LIGHT_GRAY]),
        ('PADDING', (0,0), (-1,-1), 6),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER),
    ]))
    story.append(info_table)

    # ── MEASUREMENTS ─────────────────────────────────────────────────
    section_title("Geometric Assessment")
    surface_area = measurements.get("surface_area_cm2")
    volume = measurements.get("volume_cm3")
    max_depth = measurements.get("max_depth_mm")
    width = measurements.get("width_cm")
    height = measurements.get("height_cm")
    def metric(value, decimals=2):
        return f'{value:.{decimals}f}' if scale_calibrated and value is not None else 'N/A'

    metric_style = ParagraphStyle('m', fontSize=22, leading=26, spaceAfter=4, textColor=TEAL,
                                  fontName='Helvetica-Bold', alignment=TA_CENTER)
    unit_style = ParagraphStyle('u', fontSize=9, leading=12, textColor=GRAY, alignment=TA_CENTER)
    label_style = ParagraphStyle('l', fontSize=8, textColor=colors.HexColor('#374151'),
                                 fontName='Helvetica-Bold', alignment=TA_CENTER)

    metrics_data = [[
        [Paragraph(metric(surface_area), metric_style),
         Paragraph('cm²', unit_style),
         Paragraph('SURFACE AREA', label_style)],
        [Paragraph(metric(volume), metric_style),
         Paragraph('cm³', unit_style),
         Paragraph('VOLUME', label_style)],
        [Paragraph(metric(max_depth, 1), metric_style),
         Paragraph('mm', unit_style),
         Paragraph('MAX DEPTH', label_style)],
    ]]
    metrics_table = Table(metrics_data, colWidths=[5.8*cm, 5.8*cm, 5.8*cm])
    metrics_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), TEAL_LIGHT),
        ('BOX', (0,0), (-1,-1), 1, colors.HexColor('#bbf7d0')),
        ('INNERGRID', (0,0), (-1,-1), 1, colors.HexColor('#bbf7d0')),
        ('PADDING', (0,0), (-1,-1), 14),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
    ]))
    story.append(metrics_table)
    story.append(Spacer(1, 0.2*cm))

    accuracy_display = f'{registration_rate:.1f}%' if registration_rate is not None else 'N/A'
    secondary_data = [
        ['Wound Width', f'{metric(width)} cm', 'Wound Height', f'{metric(height)} cm'],
        [
            'Frame Registration Rate',
            accuracy_display,
            'Points Reconstructed',
            measurements.get("point_count", "N/A"),
        ],
    ]
    sec_table = Table(secondary_data, colWidths=[4*cm, 4*cm, 4*cm, 5.5*cm])
    sec_table.setStyle(TableStyle([
        ('FONTSIZE', (0,0), (-1,-1), 9),
        ('TEXTCOLOR', (0,0), (0,-1), GRAY),
        ('TEXTCOLOR', (2,0), (2,-1), GRAY),
        ('FONTNAME', (1,0), (1,-1), 'Helvetica-Bold'),
        ('FONTNAME', (3,0), (3,-1), 'Helvetica-Bold'),
        ('ROWBACKGROUNDS', (0,0), (-1,-1), [colors.white, LIGHT_GRAY]),
        ('PADDING', (0,0), (-1,-1), 6),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER),
    ]))
    story.append(sec_table)
    if clinician_report:
        section_title("Measurement Quality and Provenance")
        quality_data = [
            ["Scale Calibration", "Calibrated" if scale_calibrated else "Not calibrated"],
            ["Measurement Method", measurement_mode],
        ]
        quality_table = Table(quality_data, colWidths=[6*cm, 11.5*cm])
        quality_table.setStyle(TableStyle([
            ('FONTSIZE', (0, 0), (-1, -1), 9),
            ('TEXTCOLOR', (0, 0), (0, -1), GRAY),
            ('FONTNAME', (1, 0), (1, -1), 'Helvetica-Bold'),
            ('ROWBACKGROUNDS', (0, 0), (-1, -1), [colors.white, LIGHT_GRAY]),
            ('PADDING', (0, 0), (-1, -1), 6),
            ('GRID', (0, 0), (-1, -1), 0.5, BORDER),
        ]))
        story.append(quality_table)
        story.append(Spacer(1, 0.1*cm))
        story.append(Paragraph(
            "Frame registration rate is the proportion of video frames used in "
            "the 3D reconstruction; it is not a measure of dimensional accuracy.",
            ParagraphStyle('quality_note', fontSize=8, textColor=GRAY, leading=11),
        ))

    # ── TISSUE COMPOSITION ───────────────────────────────────────────
    # Empty unless the scan has been through tissue analysis, which is a
    # separate user-triggered step after the pipeline finishes.
    story.extend(tissue_flowables(tissue, clinician_report=clinician_report))
    if wagner is not None:
        section_title("Wagner classification")
        estimate = wagner.get("estimated_grade")
        reviewed = wagner.get("reviewed_grade")
        estimate_text = f"Grade {estimate}" if estimate is not None else (
            "No estimate available" if wagner.get("estimate_model") else "Not generated"
        )
        reviewed_text = f"Grade {reviewed}" if reviewed is not None else "Not assessed"
        story.append(Paragraph(f"<b>Photo-based estimate:</b> {estimate_text}", styles["Normal"]))
        if wagner.get("estimate_model"):
            necrosis = wagner.get("necrosis_eschar_percent")
            if necrosis is None:
                finding = "Unavailable"
            elif necrosis == 0:
                finding = "Not detected"
            else:
                amount = "&lt;0.1" if necrosis < 0.1 else f"{necrosis:.1f}"
                finding = f"Detected ({amount}% of estimated wound area)"
            story.append(Paragraph(f"<b>Model-detected necrosis/eschar:</b> {finding}", styles["Normal"]))
        story.append(Paragraph(f"<b>Clinician-recorded Wagner grade:</b> {reviewed_text}", styles["Normal"]))
        story.append(Paragraph("The photo-based estimate is experimental and requires clinician review.",
                               styles["Normal"]))

    # ── RENDER IMAGES ────────────────────────────────────────────────
    renders_base = os.path.join(output_dir, "train")
    renders_dir = None
    if os.path.isdir(renders_base):
        candidates = sorted(glob.glob(os.path.join(renders_base, "ours_*", "renders")))
        if candidates:
            renders_dir = candidates[-1]
    if renders_dir and os.path.exists(renders_dir):
        section_title("3D Reconstructed Views")
        image_files = sorted(glob.glob(os.path.join(renders_dir, "*.png")))[:3]
        if image_files:
            img_cells = []
            for img_path in image_files:
                img_cells.append(Image(img_path, width=5.5*cm, height=4*cm))
            while len(img_cells) < 3:
                img_cells.append(Paragraph('No image', styles['Normal']))
            img_table = Table([img_cells], colWidths=[5.8*cm, 5.8*cm, 5.8*cm])
            img_table.setStyle(TableStyle([
                ('ALIGN', (0,0), (-1,-1), 'CENTER'),
                ('PADDING', (0,0), (-1,-1), 4),
                ('BOX', (0,0), (-1,-1), 0.5, BORDER),
                ('INNERGRID', (0,0), (-1,-1), 0.5, BORDER),
            ]))
            story.append(img_table)

    # ── ASSESSMENT ───────────────────────────────────────────────────
    section_title("Clinical Assessment")
    severity, severity_label, severity_color, severity_bg, assessment, recs = \
        get_recommendation(surface_area, volume, max_depth, scale_calibrated, measurement_mode)

    badge_data = [[Paragraph(f'<b>{severity_label}</b>',
                             ParagraphStyle('b', fontSize=10, textColor=severity_color,
                                           alignment=TA_CENTER))]]
    badge_table = Table(badge_data, colWidths=[17.5*cm])
    badge_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), severity_bg),
        ('PADDING', (0,0), (-1,-1), 8),
        ('BOX', (0,0), (-1,-1), 1, severity_color),
        ('ROUNDEDCORNERS', [6]),
    ]))
    story.append(badge_table)
    story.append(Spacer(1, 0.2*cm))
    story.append(Paragraph(assessment, ParagraphStyle('a', fontSize=9, leading=14,
                                                       textColor=colors.HexColor('#374151'))))

    story.extend(recommendation_flowables(recs, clinician_report=clinician_report))

    story.append(Spacer(1, 0.3*cm))
    story.append(HRFlowable(width="100%", thickness=0.5, color=BORDER))
    story.append(Spacer(1, 0.2*cm))
    registration_note = (
        f"The frame registration rate was {registration_rate:.1f}%, based on the "
        "proportion of source video frames used in the 3D reconstruction. It is "
        "not a measure of dimensional accuracy. "
        if registration_rate is not None else
        "The frame registration rate could not be determined. "
    )
    disclaimer = (
        "<b>Disclaimer:</b> This report is generated automatically by the "
        "Wound-Splat 3D reconstruction system for monitoring purposes only. It is "
        "not a substitute for professional clinical diagnosis or treatment. "
        "Measurements are estimates based on 3D Gaussian Splatting reconstruction. "
        f"{registration_note}"
        "Please consult a qualified healthcare provider for clinical decisions."
    )
    story.append(Paragraph(
        disclaimer,
        ParagraphStyle('d', fontSize=8, textColor=GRAY, leading=12),
    ))
    story.append(Spacer(1, 0.2*cm))
    story.append(Paragraph(
        "Wound-Splat v1.0 — GPU-Accelerated 3D Wound Monitoring System — "
        "Technological Institute of the Philippines",
        ParagraphStyle('f', fontSize=8, textColor=GRAY, alignment=TA_CENTER),
    ))

    doc.build(story)
    print(f"Report generated: {pdf_path}")
    return pdf_path


if __name__ == "__main__":
    from app.paths import GAUSSIAN_SPLATTING_DIR

    output_dir = GAUSSIAN_SPLATTING_DIR / "output" / "wound_test2"
    measurements = {
        "surface_area_cm2": 3.26,
        "volume_cm3": 0.27,
        "max_depth_mm": 7.36,
        "width_cm": 1.34,
        "height_cm": 1.79,
        "point_count": "12,450"
    }
    generate_report(
        scan_id="test-scan-001",
        patient_name="Juan dela Cruz",
        patient_code="PT-001",
        video_filename="wound_video.mp4",
        output_dir=str(output_dir),
        measurements=measurements
    )
