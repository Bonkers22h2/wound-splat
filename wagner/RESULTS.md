# ADPM Wagner comparison results

The two feature extractors ran locally on an NVIDIA RTX 4050 Laptop GPU. The
classification heads trained on CPU. The corrected run completed in **144
seconds** using Python 3.11.9, PyTorch 2.12.0+cu126, torchvision 0.27.0+cu126,
NumPy 2.4.6 and Pillow 12.2.0. See the [method and command](README.md).

## Primary comparison

The overlap screen verified 235 tissue training photos. It found zero exact
matches and flagged five ADPM files as possible matches in one split group.
Keeping that entire split group out removed 85 exports from 13 inferred
image groups. All three arms evaluated the same **1,781 image groups** from
9,977 files. The folds kept their archived assignments.

| Arm | Accuracy | Macro F1 | Grade 1 recall | Grade 2 recall | Grade 3 recall | Grade 4 recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Photo only | 57.83% | 0.5781 | 60.31% | 53.48% | 51.02% | 66.44% |
| Tissue only | 46.83% | 0.4602 | 21.97% | 67.42% | 39.95% | 57.94% |
| Photo and tissue | **59.97%** | **0.5995** | 60.99% | 57.30% | 51.92% | 69.57% |

Combining features improved accuracy by **2.13 percentage points** and macro
F1 by **0.0214** over photo-only on the primary comparison. It improved macro
F1 in all five screened folds. Grade 3 recall stayed near 52%.

## Sensitivity check using all ADPM groups

This check includes the flagged split group. The three arms each evaluated
1,794 image groups. The combined model improved macro F1 in four of five folds.
Its Grade 2 recall fell from 56.70% to 55.80%, while Grade 3 recall went from
51.79% to 52.69%. The per-grade effects depend on the comparison cohort.

| Arm | Accuracy | Macro F1 |
| --- | ---: | ---: |
| Photo only | 57.80% | 0.5781 |
| Tissue only | 46.66% | 0.4585 |
| Photo and tissue | 58.97% | 0.5894 |

These results show a modest improvement from adding tissue features on ADPM.
They do not establish performance on independent patients or newer coin-free
captures. The tissue segmenter detected too little wound area to calculate
percentages on 364 of the 10,062 exports. Clinician confirmation still governs
any recorded Wagner grade.

## Verification and artifacts

- All 26 Wagner tests passed, including fold isolation and a test that changing
  held-out values cannot affect the fitted head or feature normalization.
- Verified identical held-out group coverage across all three arms in each
  cohort, finite features and probability scores, and all 30 saved fold heads.
- The local run directory is `data/wagner/adpm-comparison-v2/`. Its `run.json`
  records the source and input hashes and runtime details. Each cohort has
  `results.json`, `fold_metrics.json`, grouped predictions, and the fitted
  heads. `overlap_audit.json` and `features.npz` remain local.

| Reused input | SHA-256 |
| --- | --- |
| Archived ADPM manifest | `844c34b6113016f5d6ac1d9854fcebadbeb8bb0aa771b4edbc4b9945cc93ad2b` |
| Exact archived folds | `7b44d5146218d8db756992e60652b36f7399a1a5926788b72a4e82dedde458f5` |
| Batch 3 fold 5 checkpoint | `6b485705e1cf2d4b9493eebe18faa845b3b1986ba08b7e4e4c8ce7891834674c` |
