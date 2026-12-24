"""Copy private runtime data into a fresh NZ checkout without importing old source.

The caller must have stopped the service. Active/archived SQLite DBs are
transferred separately using SQLite .backup, so WAL/SHM are skipped here.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

def copy_runtime(old, new):
    old = Path(old).resolve()
    new = Path(new).resolve()
    source = old / "backend/data"
    target = new / "backend/data"
    tracked = set(subprocess.check_output(
        ["git", "-C", str(new), "ls-files", "-z"], text=True
    ).split("\0"))
    active = {"pagermonitor.db", "archive.db"}
    for current, dirs, files in os.walk(source, followlinks=False):
        base = Path(current)
        for directory in dirs:
            if (base / directory).is_symlink():
                raise RuntimeError("Data-directory symlink requires a separate migration")
            if directory == ".git":
                raise RuntimeError("Nested Git data directory requires review")
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for filename in files:
            src = base / filename
            rel = src.relative_to(source)
            if src.is_symlink() or not src.is_file():
                raise RuntimeError(f"Unsupported file in runtime data: {rel}")
            if rel.as_posix() in active or rel.as_posix() in {
                n + suffix for n in active for suffix in ("-wal", "-shm", "-journal")
            }:
                continue
            git_path = "backend/data/" + rel.as_posix()
            if git_path in tracked or src.suffix in (".py", ".pyc"):
                continue  # The canonical checkout supplies source/seed resources.
            dst = target / rel
            if dst.exists() or dst.is_symlink():
                raise RuntimeError(f"Unexpected existing runtime destination: {rel}")
            # Never accidentally turn private data into an untracked Git source file.
            if subprocess.run(["git", "-C", str(new), "check-ignore", "-q", "--", git_path]).returncode != 0:
                raise RuntimeError(f"Runtime data path is not ignored by NZ Git: {rel}")
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
    print("Copied private runtime data; canonical source retained.")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: copy-runtime-data.py OLD_ROOT NEW_CHECKOUT")
    copy_runtime(sys.argv[1], sys.argv[2])
