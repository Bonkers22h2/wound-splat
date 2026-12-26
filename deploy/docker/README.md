# Run Wound-Splat with Docker

This setup is for local testing with an NVIDIA GPU. It creates a **new, separate**
database and does not change the existing Windows database. The current tissue
model is mounted read-only; model weights and credentials are never built into
the images.

The reconstruction and tissue environments retain separate Python packages.
To save space, the image shares their identical, pinned GPU-library files after
checking that they match. Rebuild the image to update dependencies rather than
installing packages inside a running container.

## Requirements

- Docker Desktop running Linux containers with its WSL 2 backend and NVIDIA GPU
  support, or a Linux Docker host configured for NVIDIA GPUs.
- Enough disk space for CUDA, PyTorch, the images, and scan data. The first
  build downloads several gigabytes and compiles CUDA extensions.
- The existing `tissue/checkpoints/tissue_custom_80_20.pt` model file. It is
  not included in Git. Alternatively set `TISSUE_MODEL_DIR` in `.env` to the
  directory containing it.
- Gmail SMTP credentials for signup and password recovery. Login also requires
  a stable `AUTH_CODE_SECRET` of at least 32 bytes.

## Start locally

From the repository root in PowerShell:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Fill in a long, random `AUTH_CODE_SECRET`, the Gmail address and its app
password. For example, run `py -3.11 -c "import secrets; print(secrets.token_urlsafe(48))"`
locally and paste the result into `.env`. Keep the same secret on restarts.
Never share or commit `.env`.

```powershell
docker compose up --build
```

Open <http://localhost:3000>. The backend is reachable only from the container
network; the frontend binds to local loopback. The first start creates a fresh
database and applies its migrations. Stop the containers with Ctrl+C, then run
`docker compose up` to start them again. Docker volumes retain the data.

The defaults are **local development only**: HTTP and non-secure cookies are
used for localhost. For a public deployment, configure HTTPS and set
`APP_ENV=production` and `COOKIE_SECURE=true`; also review access, storage,
backups and the host's handling of patient data.

## Database and existing data

Named volumes hold the database, uploads, generated results and reconstruction
files. Do not run `docker compose down -v` unless you intend to delete them.
Back up all volumes together before an upgrade. The backend refuses to start
if an existing database needs a migration; after a verified backup, run:

```powershell
docker compose run --rm --entrypoint python backend -m alembic upgrade head
docker compose up
```

The pre-existing Windows database stores absolute Windows file paths. Copying
that database into a Linux container alone will not migrate its uploads or
scan paths. Plan and test a separate data migration before using old records.

## Tests and troubleshooting

Verify Docker can access the GPU, the model file is mounted, and the backend
and frontend start. Test signup, password recovery and tissue analysis with
test data. Finally run a full test reconstruction; a successful image build
does not prove the complete GPU pipeline works.

If the model file is missing, the site can start but tissue analysis will fail.
If Gmail is not configured or the host blocks outbound SMTP, email delivery
will fail. CI validates the Compose configuration and builds the frontend
image. It does not build the GPU backend or run a GPU reconstruction.
