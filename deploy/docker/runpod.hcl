target "backend" {
  context    = "."
  dockerfile = "deploy/docker/backend.Dockerfile"
  args = {
    MAX_JOBS = "2"
  }
}

target "frontend" {
  context    = "."
  dockerfile = "deploy/docker/frontend.Dockerfile"
  args = {
    BACKEND_ORIGIN = "http://127.0.0.1:8000"
  }
}

target "runpod" {
  context    = "."
  dockerfile = "deploy/docker/runpod.Dockerfile"
  platforms  = ["linux/amd64"]
  args = {
    BACKEND_IMAGE  = "runpod-backend"
    FRONTEND_IMAGE = "runpod-frontend"
  }
  contexts = {
    runpod-backend  = "target:backend"
    runpod-frontend = "target:frontend"
  }
}
