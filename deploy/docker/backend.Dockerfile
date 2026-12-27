# The official Python runtime supplies Python 3.11 while the CUDA image supplies
# the compiler and libraries needed to build the two Gaussian extensions.
FROM python:3.11-slim-bookworm AS python
FROM nvidia/cuda:12.6.3-devel-ubuntu24.04 AS build

ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates colmap ffmpeg git libglm-dev \
    libgl1 libglib2.0-0 libgomp1 libegl1 libxrender1 libxext6 libsm6 \
    libbz2-1.0 libexpat1 libffi8 libgdbm-compat4 libgdbm6t64 liblzma5 \
    libncursesw6 libreadline8t64 libsqlite3-0 libssl3t64 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python /usr/local/ /usr/local/

WORKDIR /app
RUN python3.11 -m venv /opt/backend && python3.11 -m venv /app/tissue-venv
COPY backend/requirements.txt /app/backend/requirements.txt
COPY tissue/requirements.txt /app/tissue/requirements.txt
COPY gaussian-splatting/submodules/ /app/gaussian-splatting/submodules/

# Build on machines without a GPU and support common Runpod/desktop GPU families.
ARG TORCH_CUDA_ARCH_LIST="7.5;8.0;8.6;8.9;9.0"
ARG MAX_JOBS
ENV TORCH_CUDA_ARCH_LIST=${TORCH_CUDA_ARCH_LIST}
WORKDIR /app/backend
# Verify GPU package equality and remove duplicates before Docker saves the layer.
# Each environment retains its other dependencies.
RUN set -eu; \
    /opt/backend/bin/python -m pip install --no-cache-dir --upgrade pip setuptools wheel ninja; \
    /opt/backend/bin/python -m pip install --no-cache-dir \
       torch==2.13.0+cu126 torchvision==0.28.0+cu126 --index-url https://download.pytorch.org/whl/cu126; \
    /opt/backend/bin/python -m pip install --no-cache-dir --no-build-isolation \
       -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cu126; \
    /app/tissue-venv/bin/python -m pip install --no-cache-dir --upgrade pip setuptools wheel; \
    /app/tissue-venv/bin/python -m pip install --no-cache-dir \
       -r /app/tissue/requirements.txt --extra-index-url https://download.pytorch.org/whl/cu126; \
    backend=/opt/backend/lib/python3.11/site-packages; \
    tissue=/app/tissue-venv/lib/python3.11/site-packages; \
    for package in torch torchvision nvidia triton; do \
      test -d "$backend/$package"; test -d "$tissue/$package"; \
      diff -qr -x __pycache__ -x '*.pyc' "$backend/$package" "$tissue/$package"; \
      rm -rf -- "$tissue/$package"; \
      ln -s "$backend/$package" "$tissue/$package"; \
    done

COPY backend/app/ /app/backend/app/
COPY backend/alembic/ /app/backend/alembic/
COPY backend/alembic.ini backend/main.py backend/generate_report.py /app/backend/
COPY gaussian-splatting/*.py /app/gaussian-splatting/
COPY gaussian-splatting/arguments/ /app/gaussian-splatting/arguments/
COPY gaussian-splatting/gaussian_renderer/ /app/gaussian-splatting/gaussian_renderer/
COPY gaussian-splatting/scene/ /app/gaussian-splatting/scene/
COPY gaussian-splatting/utils/ /app/gaussian-splatting/utils/
COPY tissue/*.py /app/tissue/
COPY tissue/lib/ /app/tissue/lib/
COPY tissue/configs/stats.json /app/tissue/configs/stats.json
COPY wagner/__init__.py wagner/inference.py wagner/model.py /app/wagner/
COPY deploy/docker/backend_start.py /app/backend_start.py

RUN groupadd --gid 10001 woundsplat && useradd --uid 10001 --gid 10001 --create-home woundsplat \
    && mkdir -p /var/lib/woundsplat/db /var/lib/woundsplat/data \
       /app/gaussian-splatting/data /app/gaussian-splatting/output /app/tissue/checkpoints \
    && chown -R woundsplat:woundsplat /var/lib/woundsplat /app/gaussian-splatting/data /app/gaussian-splatting/output

# Leave compilers, CUDA headers, and build intermediates in the build stage.
FROM nvidia/cuda:12.6.3-runtime-ubuntu24.04 AS runtime
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates colmap ffmpeg \
    libgl1 libglib2.0-0 libgomp1 libegl1 libxrender1 libxext6 libsm6 \
    libbz2-1.0 libexpat1 libffi8 libgdbm-compat4 libgdbm6t64 liblzma5 \
    libncursesw6 libreadline8t64 libsqlite3-0 libssl3t64 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python /usr/local/ /usr/local/
COPY --from=build /opt/backend/ /opt/backend/
COPY --from=build /app/tissue-venv/ /app/tissue-venv/
COPY --from=build /app/backend/ /app/backend/
COPY --from=build /app/gaussian-splatting/*.py /app/gaussian-splatting/
COPY --from=build /app/gaussian-splatting/arguments/ /app/gaussian-splatting/arguments/
COPY --from=build /app/gaussian-splatting/gaussian_renderer/ /app/gaussian-splatting/gaussian_renderer/
COPY --from=build /app/gaussian-splatting/scene/ /app/gaussian-splatting/scene/
COPY --from=build /app/gaussian-splatting/utils/ /app/gaussian-splatting/utils/
COPY --from=build /app/tissue/ /app/tissue/
COPY --from=build /app/wagner/ /app/wagner/
COPY --from=build /app/backend_start.py /app/backend_start.py

RUN groupadd --gid 10001 woundsplat && useradd --uid 10001 --gid 10001 --create-home woundsplat \
    && mkdir -p /var/lib/woundsplat/db /var/lib/woundsplat/data \
       /app/gaussian-splatting/data /app/gaussian-splatting/output /app/tissue/checkpoints \
    && chown -R woundsplat:woundsplat /var/lib/woundsplat /app/gaussian-splatting/data /app/gaussian-splatting/output

WORKDIR /app/backend
ENV PATH="/opt/backend/bin:${PATH}" \
    SQLITE_DATABASE_PATH=/var/lib/woundsplat/db/woundsplat.db \
    BACKEND_DATA_DIR=/var/lib/woundsplat/data \
    COLMAP_SIFT_MATCH_GPU=0 QT_QPA_PLATFORM=offscreen TRAIN_RESOLUTION=2
USER woundsplat
EXPOSE 8000
ENTRYPOINT ["python", "/app/backend_start.py"]
