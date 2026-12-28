# Wagner assessment in the app

In **Longitudinal → Scan history → Details**, or on the standalone **Tissue
composition** page, a signed-in clinician can generate a photo-based estimate
for a completed scan and independently save a Wagner grade of 0–5. Selecting
**Not assessed** clears the recorded grade. Generating another estimate does
not modify a grade saved by the clinician. The feature uses the sharpest
opening frame and does not require another 3D reconstruction or a scale marker.

The experimental estimate covers grades 1–4 and returns no grade when the tissue
model finds too little wound tissue. It does not assess hidden infection or
establish a clinical grade. The clinician uses their own findings and may
leave the grade unassessed.

The scan review and **clinician PDF** show the model's necrosis/eschar finding
beside the estimate, as a percentage of the estimated wound area when detected.
This finding does not change either Wagner grade. Regenerate an older estimate
to fill in a missing tissue finding. The **bilingual patient PDF** shows the
recorded grade once available.
Download again to see subsequent edits. Existing scans start with no estimate
and no recorded grade.

## Local setup

Use the existing backend and tissue environments. For an existing local database,
back it up, then run the migration from the `backend` directory:

```powershell
.\venv\Scripts\python.exe -m alembic upgrade head
```

Revision: `5a0c19e46cb2`. The model is optional. Clinicians can record a grade
with no model installed. The default local checkpoint locations are:

| Setting | Default relative to the project root |
| --- | --- |
| `WAGNER_CHECKPOINT` | `data/wagner/adpm-grade23-v1/app-checkpoint.pt` |
| `WAGNER_TISSUE_CHECKPOINT` | `experiments/tissue_necrosis_209_vs_batch03/expanded_fold5/checkpoint.pt` |

Set these environment variables to absolute paths to use different locations.
The estimator verifies that the tissue checkpoint matches its bundle and runs
on CPU in the tissue environment. The bundle includes the photo encoder so
prediction does not download pretrained weights at runtime.

## Recreate the local estimate model

The app checkpoint refits the selected photo, region, and tissue architecture
on all 9,977 screened ADPM exports. The published fold scores apply to the
held-out experimental models. This refit has no separate test score.

```powershell
& .\tissue-venv\Scripts\python.exe -m wagner.export_estimator `
  --manifest data/wagner/retired-runs-f401bb6/adpm-cv-20261021/manifest.json `
  --baseline data/wagner/adpm-comparison-v2 `
  --refinement data/wagner/adpm-grade23-v1 `
  --output data/wagner/adpm-grade23-v1/app-checkpoint.pt
```

The export refuses to overwrite an existing checkpoint. The local artifact
has SHA-256 `da356d6cc57edb64850c067ff55c39f704679dc39ce64813f4df4236d688f492`.
Raw data and model weights remain local and are excluded from Git and Docker.
