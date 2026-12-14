import os
from pathlib import Path
from secrets import token_urlsafe


def jwt_secret():
    configured = os.getenv("JWT_SECRET")
    if configured:
        if len(configured) < 32:
            raise RuntimeError("JWT_SECRET requiere al menos 32 caracteres")
        return configured
    directory = Path(os.getenv("STATE_DIR", ".state"))
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "jwt.key"
    try:
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as key:
            key.write(token_urlsafe(48))
    except FileExistsError:
        pass
    return path.read_text()
