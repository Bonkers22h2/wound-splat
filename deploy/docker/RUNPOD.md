# Temporary Runpod test

This is a disposable test using **test data only**, not a clinical deployment.
The image runs the website and backend in one GPU Pod. It exposes only port
3000; the backend listens on loopback. The database, model, uploads, and scan
outputs live under `/workspace/woundsplat-test` on a mounted volume.

The test image does **not** contain the tissue model, datasets, local database,
or credentials. Do not upload any of those to the container registry. The model
is transferred privately to the Pod after it starts.

## 1. Build locally

From the repository root in PowerShell, with Docker Desktop running:

```powershell
docker compose build backend
docker tag wound-splat-backend:latest wound-splat-backend:runpod-base
docker build --build-arg BACKEND_ORIGIN=http://127.0.0.1:8000 -f deploy/docker/frontend.Dockerfile -t wound-splat-frontend:runpod-base .
docker build -f deploy/docker/runpod.Dockerfile -t wound-splat-runpod:test .
```

If the smaller backend image is already built and up to date, the first build
uses the local cache. Never bake `.env`, patient data, or checkpoints into the
image. The build fails if the frontend is not configured for loopback.

## 2. Publish a private test image

GitHub Container Registry is one option. Create a short-lived **classic**
GitHub token with `write:packages`; do not grant `repo` access unless needed.
GitHub's [package-token guide](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-with-a-personal-access-token-classic)
explains the scopes. Never paste a token into chat or commit it.

In PowerShell, enter the token at the hidden prompt:

```powershell
$packageToken = Read-Host 'GitHub package token' -AsSecureString
[System.Net.NetworkCredential]::new('', $packageToken).Password | docker login ghcr.io -u Bonkers22h2 --password-stdin
Remove-Variable packageToken
docker tag wound-splat-runpod:test ghcr.io/bonkers22h2/wound-splat-runpod-test:trial
docker push ghcr.io/bonkers22h2/wound-splat-runpod-test:trial
```

Confirm the new package is **private** on GitHub before using it. Create a
separate short-lived `read:packages` token for Runpod's private-registry
credential. Enter that token directly into Runpod, not into chat.

## 3. Configure a temporary Pod

1. Add a Runpod container-registry credential for `ghcr.io`, using the GitHub
   username and the read-only token. Select the private image above.
2. Choose an on-demand NVIDIA GPU with at least 6 GB VRAM, a CUDA 12.6
   compatible driver, and compute capability **7.5, 8.0, 8.6, 8.9, or 9.0**.
   Check the current hourly price before launching; availability varies.
3. Start with 50 GB container disk and a **new temporary 20 GB volume disk**
   mounted at `/workspace`. Increase only if the test needs more space. A
   volume disk is deleted when its Pod is terminated; a network volume is
   separate and would need to be deleted separately. Do not use a Runpod
   global volume for the SQLite database: it does not provide file locking.
4. Expose **3000 as HTTP** through Runpod's HTTPS proxy. Do not expose port
   8000. Keep the image's default startup command. A custom domain is not
   needed for this test.
5. Store the authentication secret and Gmail app password as Runpod secrets.
   Map them to the application's expected environment variables:

   ```text
   AUTH_CODE_SECRET={{ RUNPOD_SECRET_WOUNDSPLAT_AUTH }}
   GMAIL_APP_PASSWORD={{ RUNPOD_SECRET_WOUNDSPLAT_GMAIL }}
   GMAIL_ADDRESS=your-sender-address
   ```

   `AUTH_CODE_SECRET` must be a stable random value of at least 32 bytes. Use
   a **new** secret for this disposable test and keep it unchanged if the Pod
   is restarted. Enter secrets only in Runpod's interface. The image enforces
   production mode and secure cookies.

Review the Pod's GPU and storage charges before starting it. Set a reminder
to stop the Pod after the test: an app process exiting does not automatically
stop Pod billing.

## 4. Transfer the model privately

The website starts without a model, but tissue analysis needs
`tissue_custom_80_20.pt`. Transfer the existing local file to
`/workspace/woundsplat-test/models/` through an encrypted, authenticated
file-transfer method. Runpod's `runpodctl send` / `receive` is one option;
keep its one-time transfer code out of chat and logs.

Open the Pod web terminal. If `runpodctl` is absent, this installs a pinned
official release into temporary storage and checks its checksum:

```bash
curl -fL https://github.com/runpod/runpodctl/releases/download/v3.2.0/runpodctl-linux-amd64 -o /tmp/runpodctl
echo '0e309c582d0434708dbbff4222849de278949646ac71b33e2b32975727d51604  /tmp/runpodctl' | sha256sum -c -
chmod 700 /tmp/runpodctl
```

Install `runpodctl` on Windows using the [official instructions](https://docs.runpod.io/runpodctl/overview).
In a local PowerShell terminal at the repository root, run:

```powershell
runpodctl send .\tissue\checkpoints\tissue_custom_80_20.pt
```

Keep this terminal open. It shows a one-time code; don't post that code in
chat. In the Pod web terminal, run the following and enter the code at the
hidden prompt:

```bash
cd /workspace/woundsplat-test/models
if command -v runpodctl >/dev/null; then transfer_tool=runpodctl; else transfer_tool=/tmp/runpodctl; fi
read -r -s -p 'Transfer code: ' code; echo
"$transfer_tool" receive "$code"
unset code
if [ "$(stat -c %a /workspace)" != 777 ]; then
    chown 10001:10001 tissue_custom_80_20.pt
    chmod 600 tissue_custom_80_20.pt
fi
sha256sum tissue_custom_80_20.pt
```

Runpod shared volumes with fixed permissions can reject ownership changes.
On those volumes the app checks access as its unprivileged user. Other Pod
processes may also have access, so use only disposable test data. Compare the
printed hash with `Get-FileHash .\tissue\checkpoints\tissue_custom_80_20.pt`
on your computer. Both transfers must finish successfully before tissue testing.

## 5. Test and clean up

Open the Runpod-provided HTTPS address. Test signup and recovery using an email
address you control, then test tissue analysis and one full reconstruction with
non-sensitive test data. Verify upload size and timeout behavior through the
actual Runpod proxy. The local tests use a synthetic scene; they do not replace
a full reconstruction on the selected Pod.

When finished, terminate only the temporary Pod after confirming its test
results are disposable. Its volume disk is deleted with it. If a separate
network volume was created for the test, delete that volume separately after
confirming it is disposable; it continues to incur storage charges while
present. Stop or remove any temporary registry credentials and test image when
they are no longer needed. Never delete existing Pods, volumes, or data as part
of this cleanup.
