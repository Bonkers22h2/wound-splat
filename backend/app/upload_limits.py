"""Bound upload requests before multipart parsing can fill temporary storage."""
from fastapi import HTTPException
from starlette.responses import JSONResponse

MAX_VIDEO_BYTES = 100 * 1024 * 1024
# Allow a small amount of multipart framing and ordinary form fields.
MAX_UPLOAD_REQUEST_BYTES = MAX_VIDEO_BYTES + 1024 * 1024


class UploadBodyLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        is_upload = (path == "/patient-portal/scans/upload" or path.startswith("/scans/upload/"))
        if scope["type"] != "http" or scope["method"] != "POST" or not is_upload:
            return await self.app(scope, receive, send)
        lengths = [value for name, value in scope.get("headers", []) if name.lower() == b"content-length"]
        if len(lengths) > 1:
            return await JSONResponse({"detail": "Invalid content length."}, status_code=400)(scope, receive, send)
        if lengths:
            try:
                declared = int(lengths[0])
                if declared < 0:
                    raise ValueError
            except ValueError:
                return await JSONResponse({"detail": "Invalid content length."}, status_code=400)(scope, receive, send)
            if declared > MAX_UPLOAD_REQUEST_BYTES:
                return await JSONResponse({"detail": "Upload is too large."}, status_code=413)(scope, receive, send)
        received = 0

        async def limited_receive():
            nonlocal received
            event = await receive()
            if event["type"] == "http.request":
                received += len(event.get("body", b""))
                if received > MAX_UPLOAD_REQUEST_BYTES:
                    raise HTTPException(status_code=413, detail="Upload is too large.")
            return event

        return await self.app(scope, limited_receive, send)
