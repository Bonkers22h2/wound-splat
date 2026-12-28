# Wagner Grades 2 and 3

## Clinical distinction

| Grade | What a photo may show | What the grade depends on |
| --- | --- | --- |
| **2** | A deep opening, sometimes with exposed tendon or other deep tissue. The base may be obscured or outside the camera's view. | The ulcer extends to deep soft tissue, such as tendon or joint capsule, without a deep abscess or osteomyelitis in the grading definition used here. |
| **3** | The ulcer can resemble Grade 2. Visible drainage, redness, swelling, or exposed bone may prompt further assessment. A deep infection can also be hidden in the photo. | Deep ulcer with an abscess, osteomyelitis, or joint infection. |

Sources: [Wagner reference table](https://www.ncbi.nlm.nih.gov/books/NBK621254/table/Infections.T.classification_of_diabetic/),
[clinical research protocol with grade definitions](https://cdn.clinicaltrials.gov/large-docs/23/NCT01898923/Prot_SAP_000.pdf#page=30),
and [IWGDF/IDSA guideline on diabetic foot infections](https://www.idsociety.org/practice-guideline/diabetic-foot-infections/).
The guideline identifies visible bone as a reason to suspect osteomyelitis
and describes clinical assessment and diagnostic tests for suspected cases.
The percent of necrosis or the color of an apparent structure does not
establish those findings.

Two studies put the limits of photo-only grading in context. In a
[photographic Meggitt-Wagner grading study](https://pubmed.ncbi.nlm.nih.gov/33175625/),
experienced wound-care doctors had interobserver agreement of 0.52
(Krippendorff's alpha). In a [study of 50 wounds assessed in person and from
mobile-phone images](https://www.nature.com/articles/s41598-017-09828-4), the
authors found variable agreement across the findings assessed. Neither
result establishes an accuracy ceiling for ADPM.

A [2025 image-model study](https://www.frontiersin.org/journals/endocrinology/articles/10.3389/fendo.2025.1543192/full)
used expert annotations of features including tendons, bone, infection, and
gangrene. Its grading experiment combined Grades 1 and 2 and lacked external
validation. Its AUCs measure a different task from our four-class accuracy.
Our Batch 3 model segments visible tissue categories and supplies a crop for
the experiment. It has no classes for tendon, bone, abscess or joint infection.

## ADPM follow-up

The original combined model recognized 230 of 443 Grade 3 groups. It
assigned 80 to Grade 2 and 77 to Grade 1. The new experiment reused the same
screened cohort, archived folds and ADPM labels. All training, including
normalization, used the training side of each fold. We did not derive labels
from appearance, tissue percentages, or the output of either model.

We compared three candidates with the existing linear photo-and-tissue model:

1. A regularized nonlinear head on the whole-photo embedding and tissue features.
2. The same head with an added embedding from a wound crop. The crop retains
   surrounding tissue, and the whole-image embedding preserves the wider context.
   When Batch 3 finds too little tissue, the crop falls back to the whole image.
3. The same inputs plus a training-loss term focused on distinguishing Grades 2
   and 3. Its weight is fixed at 0.35. All models still predict all four grades.

All three candidates use a 128-unit hidden layer, dropout, AdamW, 25 epochs,
and one exported image per source group per epoch. The image encoders stay
frozen. The comparison tracks accuracy, macro F1, Grade 2 and Grade 3 recall,
and errors between the grades. This is an exploratory follow-up on previously
used folds. A subsequent performance claim needs a fresh, independently
grouped evaluation with clinically supported labels.

### Reproduce locally

```powershell
$archive = 'data/wagner/retired-runs-f401bb6/adpm-cv-20261021'
& .\tissue-venv\Scripts\python.exe -m wagner.refine_grades `
  --baseline data/wagner/adpm-comparison-v2 --manifest "$archive/manifest.json" `
  --folds "$archive/folds.json" `
  --checkpoint experiments/tissue_necrosis_209_vs_batch03/expanded_fold5/checkpoint.pt `
  --output data/wagner/adpm-grade23-v1 --device cuda
```

The local output records the input hashes, fold metrics, grouped predictions,
and fitted heads. Raw images and model weights stay in the ignored experiment
directory. The research model is separate from the running app.

## Results on ADPM

All candidates evaluated the same 1,781 screened source-image groups and
9,977 exported photos. The refinement ran locally in 301 seconds with CUDA
feature extraction and CPU training. All 28 Wagner tests passed. Reloading
all 15 fitted heads reproduced the saved out-of-fold probabilities.

| Model | Group accuracy | Macro F1 | Grade 2 recall | Grade 3 recall | Mean Grade 2/3 recall | Exported-photo accuracy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Previous linear photo and tissue | 59.97% | 0.5995 | 57.30% | 51.92% | 54.61% | 56.21% |
| Nonlinear photo and tissue | 61.37% | 0.6144 | 57.98% | **57.11%** | 57.54% | **59.00%** |
| Nonlinear with wound-region features | 60.92% | 0.6099 | 60.22% | 56.43% | 58.33% | 58.72% |
| Nonlinear with wound-region features and focused loss | **61.37%** | 0.6143 | **61.12%** | 56.66% | **58.89%** | 58.95% |

The focused candidate found 251 of 443 Grade 3 groups, compared with 230
for the existing model. Grade 3 predictions of Grade 1 or 2 fell from 157
to 132. The number of Grade 2 groups predicted as Grade 3 rose from 58 to 67.
Grade 3 precision rose from 55.56% to 56.92%. The simpler nonlinear model
had slightly higher Grade 3 recall than the focused model.

Use the focused model as the candidate for a later **offline** evaluation
when both middle grades matter. It improved their mean recall by 4.28
percentage points on this dataset. Grade 3 recall remains too low to use
the model as the recorded grade, and the evaluation excludes Grades 0 and 5.
The clinician-entered grade remains the intended recorded value.
