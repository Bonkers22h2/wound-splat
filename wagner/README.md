# ADPM Wagner grade comparison

This local thesis experiment compares how well photo features, tissue predictions,
and their combination predict the four ADPM labels. Grades 0 and 5 are outside
the experiment. The outputs are research predictions for clinician review. They
do not establish infection, bone involvement, or a clinical Wagner grade.

See [the completed comparison](RESULTS.md) for the scores and interpretation.
See [the Grade 2 and 3 follow-up](GRADE_2_3.md) for the clinical references
and the wound-region experiment.
See [the local app integration](APP_INTEGRATION.md) for the model export,
clinical workflow, and report behavior.

## Inputs and evaluation

- **ADPM V3.3 v4.** Local Roboflow export, listed as MIT by the uploader.
  Cite the [original ADPM project](https://universe.roboflow.com/adpm/adpm-v3.3-classification).
  The manifest contains 10,062 exports in 1,794 inferred image groups and
  1,715 split groups. ADPM has no verified patient IDs. The image groups are
  based on filenames and image similarity, and some label or identity questions
  remain unresolved.
- **Outer folds.** Read the five exact archived train/test group assignments and
  validate the file counts, complementary train/test groups, and one-time
  evaluation coverage. Preserve each group's fold assignment for every arm.
  Approximately 80% of the eligible data trains each fold and 20% evaluates it.
  Evaluate once per image group by averaging the probabilities of its exports.
- **Overlap screen.** Verify the 235 training images recorded for Batch 3 fold 5
  against the tissue inventory. Compare file hashes, decoded-pixel hashes under
  flips/right-angle rotations (including a 224-pixel candidate), and approximate
  perceptual hashes. Exclude all ADPM split groups with exact or perceptual
  matches within four bits from all three arms of the primary comparison. If
  groups are excluded, also report the full ADPM comparison as exploratory.
  Perceptual matches may be false positives and this screen cannot establish
  patient independence or rule out overlap.

## Models

| Arm | Inputs |
| --- | --- |
| Photo only | 1,280 pooled features from a frozen ImageNet MobileNetV2. |
| Tissue only | Predicted fibrin, granulation, callus and necrosis/eschar fractions plus a flag for whether the tissue model detected a wound. |
| Photo and tissue | Concatenation of the same photo and tissue features. |

The tissue input is the full ADPM image because the export supplies grade labels
without wound boxes. Tissue fractions use the existing Batch 3 fold 5 model,
checkpoint normalization and the repository's minimum wound detection rule. If
no wound is detected, the four fractions and the detection flag are zero.

All three arms use linear four-class heads trained for 20 epochs with AdamW.
One exported variant per image group is sampled per epoch using the same seed
in all three arms. Compute feature normalization from the training side of
each fold. Use the archived seed and optimizer settings. The photo-only arm in
this comparison uses fixed precomputed embeddings and no extra geometric
augmentation, so the historical MobileNetV2 score is context. Compare the three
new arms directly on matched folds.

## Reproduce locally

From the repository root with the existing tissue environment, choose a new
output directory for each run. CUDA is used for feature extraction and CPU is
used to fit the small heads.

```powershell
$archive = 'data/wagner/retired-runs-f401bb6/adpm-cv-20261021'
$tissueRun = 'experiments/tissue_necrosis_209_vs_batch03'
& .\tissue-venv\Scripts\python.exe -m wagner.compare_features `
  --manifest "$archive/manifest.json" --folds "$archive/folds.json" `
  --checkpoint "$tissueRun/expanded_fold5/checkpoint.pt" `
  --tissue-manifest "$tissueRun/merged_257.json" `
  --tissue-fold "$tissueRun/expanded_fold5/fold.json" `
  --output data/wagner/adpm-comparison-v2 --device cuda
```

Outputs include input SHA-256 hashes, runtime details, overlap findings,
feature arrays, fold metrics, fitted heads, and out-of-fold group predictions.
The first attempt stopped at checkpoint verification before extracting
features because the fold metadata stored the digest under `checkpoint.pt`.
The corrected command writes to `adpm-comparison-v2`.

Keep raw images, private paths, row-level artifacts and model weights in the
ignored local data directory. The app and Runpod deployment are outside this
offline experiment.
