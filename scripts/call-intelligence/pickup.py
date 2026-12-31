"""Find new recordings in the synced SharePoint Calls folder, transcribe them and send them to TalentOS.

    python pickup.py --source "<synced Calls folder>" --root "C:\\TalentOS Call Intelligence" [--send]

Meant to run on a schedule on the transcription PC. The synced folder is only ever read: it syncs
back to SharePoint. Without --send nothing leaves the PC. Only call ids are printed.
"""
import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

import upload_calls as up

AUDIO = {".m4a", ".wav"}
SETTLE = 10 * 60  # a file changed more recently than this may still be syncing
DURATION = re.compile(r"Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)")


def seconds_of(path, root):
    ffmpeg = next((root / "ffmpeg").rglob("ffmpeg.exe"), None) or shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("ffmpeg was not found")
    found = DURATION.search(subprocess.run([str(ffmpeg), "-nostdin", "-i", str(path)], capture_output=True,
                                           text=True, errors="replace").stderr)
    return round(int(found[1]) * 3600 + int(found[2]) * 60 + float(found[3]), 1) if found else 0


def save(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    temp.replace(path)


def add_new(source, root, duration=seconds_of, now=None):
    """Copies recordings not seen before into calls/. A call keeps its id for ever; new ones go on the end."""
    index_path = root / "calls" / "index.json"
    index = up.load(index_path) if index_path.is_file() else []
    # A recording is known by its content, so a renamed or re-downloaded folder is not transcribed twice.
    seen = set()
    for call in index:
        if not call.get("sha256") and call.get("audio"):
            path = root / "calls" / call["id"] / call["audio"][0]["file"]
            call["sha256"] = up.sha256_file(path) if path.is_file() else None
        seen.add(call.get("sha256"))
    number = max((int(c["id"][4:]) for c in index), default=0)
    added = []
    now = time.time() if now is None else now
    for audio in sorted(p for p in source.rglob("*") if p.suffix.lower() in AUDIO and p.is_file()):
        transcript = audio.parent / "transcript.txt"
        if any(now - p.stat().st_mtime < SETTLE for p in (audio, transcript) if p.is_file()):
            continue
        digest = up.sha256_file(audio)
        if digest in seen:
            continue
        number += 1
        name, file = f"call{number:02d}", "audio" + audio.suffix.lower()
        target = root / "calls" / name
        target.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(audio, target / file)
        if transcript.is_file():
            shutil.copyfile(transcript, target / "transcript.txt")
        index.append({"id": name, "folder": audio.parent.name, "sha256": digest,
                      "audio": [{"file": file, "bytes": audio.stat().st_size, "seconds": duration(target / file, root)}],
                      "transcript_bytes": transcript.stat().st_size if transcript.is_file() else None})
        seen.add(digest)
        added.append(name)
        save(index_path, index)
    return added


def run(args):
    if not args.source.is_dir():
        raise SystemExit("The synced Calls folder was not found")
    if args.root.resolve() in (args.source.resolve(), *args.source.resolve().parents):
        raise SystemExit("The synced folder must be outside the working folder")
    (args.root / "calls").mkdir(parents=True, exist_ok=True)
    added = add_new(args.source, args.root)
    print(f"{len(added)} new: {' '.join(added)}", flush=True)
    # Only calls this script added are sent. Older ones go through --backfill, which emails nobody.
    # The list is kept, so a failed upload is tried again; TalentOS never stores a call twice.
    state = args.root / "pickup.json"
    waiting = sorted(set((up.load(state) if state.is_file() else []) + added))
    save(state, waiting)
    # Picks up anything unfinished too, such as after a restart; finished calls are skipped.
    python = args.root / "venv" / "Scripts" / "python.exe"
    done = subprocess.run([str(python), "-u", "-X", "utf8", str(args.root / "scripts" / "batch.py")])
    if done.returncode:
        return done.returncode
    if not waiting:
        return 0
    command = ["--root", str(args.root)] + [x for name in waiting for x in ("--only", name)]
    return up.main(command + (["--send"] if args.send else []))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True, type=pathlib.Path)
    parser.add_argument("--root", required=True, type=pathlib.Path)
    parser.add_argument("--send", action="store_true", help="upload to TalentOS (needs CALL_INGEST_TOKEN)")
    args = parser.parse_args(argv)
    args.root.mkdir(parents=True, exist_ok=True)
    # One run at a time: a long transcription must not be started twice. The system drops the lock if it dies.
    with open(args.root / "pickup.lock", "w") as lock:
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("Already running")
            return 0
        return run(args)


if __name__ == "__main__":
    sys.exit(main())
