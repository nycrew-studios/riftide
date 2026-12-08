"""Atomic state tracking, input hashing, disk checks, and timeout-safe subprocesses."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import signal
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, sort_keys=False)
            fh.write("\n")
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_json(obj: Any) -> str:
    payload = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def free_disk_gib(path: Path) -> float:
    usage = shutil.disk_usage(path)
    return usage.free / (1024 ** 3)


def check_disk_reserve(path: Path, reserve_gib: float) -> tuple[bool, float]:
    avail = free_disk_gib(path)
    return avail >= reserve_gib, round(avail, 2)


def run_subprocess(
    cmd: list[str],
    *,
    timeout_s: int,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    log_path: Path | None = None,
) -> dict[str, Any]:
    """Run a subprocess in its own process group with strict timeout & log capture."""
    started = time.monotonic()
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)

    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=merged_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    timed_out = False
    try:
        stdout, stderr = proc.communicate(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            time.sleep(2.0)
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except ProcessLookupError:
            pass
        stdout, stderr = proc.communicate()

    elapsed = round(time.monotonic() - started, 2)
    result = {
        "cmd": cmd,
        "returncode": proc.returncode,
        "timed_out": timed_out,
        "elapsed_s": elapsed,
        "stdout_tail": (stdout or "")[-4000:],
        "stderr_tail": (stderr or "")[-4000:],
    }
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open("w", encoding="utf-8") as fh:
            fh.write(f"# Command: {' '.join(cmd)}\n")
            fh.write(f"# Return code: {proc.returncode} | Timed out: {timed_out} | Elapsed: {elapsed}s\n\n")
            fh.write("=== STDOUT ===\n")
            fh.write(stdout or "")
            fh.write("\n=== STDERR ===\n")
            fh.write(stderr or "")
    return result


class JobStateStore:
    """Tracks per-asset stage states (pending/running/succeeded/failed/skipped)."""

    def __init__(self, state_path: Path) -> None:
        self.path = state_path
        if state_path.is_file():
            self.data: dict[str, Any] = json.loads(state_path.read_text(encoding="utf-8"))
        else:
            self.data = {"version": "2.0", "updated_utc": utc_now_iso(), "jobs": {}}

    def get_stage(self, asset_id: str, stage: str) -> dict[str, Any]:
        return self.data.get("jobs", {}).get(asset_id, {}).get(stage, {"status": "pending"})

    def set_stage(
        self,
        asset_id: str,
        stage: str,
        status: str,
        *,
        input_hash: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        jobs = self.data.setdefault("jobs", {})
        asset_entry = jobs.setdefault(asset_id, {})
        asset_entry[stage] = {
            "status": status,
            "input_hash": input_hash,
            "timestamp_utc": utc_now_iso(),
            "details": details or {},
        }
        self.data["updated_utc"] = utc_now_iso()
        atomic_write_json(self.path, self.data)
