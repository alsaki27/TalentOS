"""Find new recordings in the synced SharePoint Calls folder, transcribe them and send them to TalentOS.

    python pickup.py --root "C:\\TalentOS Call Intelligence" [--send]        (fetches new recordings through TalentOS)
    python pickup.py --root ... --source "<synced Calls folder>" [--send]     (reads a synced folder instead)

Meant to run on a schedule on the transcription PC. A synced folder is only ever read: it syncs
back to SharePoint. Without --send no call data leaves the PC. Only call ids are printed.
The key is CALL_INGEST_TOKEN, or upload-key.txt in the root folder.

Recordings that last changed before the cut-off in since.txt are ignored. The first run sets it to that
moment, so old meetings are never picked up. Only --since moves it.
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
import urllib.parse
import urllib.request
from datetime import datetime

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


def cut_off(root, since=None, now=None):
    """The time before which recordings are ignored: saved on the first run, changed only by --since."""
    path = root / "since.txt"
    if since:
        moment = datetime.fromisoformat(since)
    elif path.is_file():
        return datetime.fromisoformat(path.read_text(encoding="utf-8").strip()).timestamp()
    else:
        moment = datetime.fromtimestamp(time.time() if now is None else now)
    moment = moment.astimezone()
    path.write_text(moment.isoformat(), encoding="utf-8")
    return moment.timestamp()


def recordings(source):
    """One recording per meeting folder, audio.m4a before anything else."""
    found = {}
    for path in source.rglob("*"):
        if path.suffix.lower() in AUDIO and path.is_file():
            found.setdefault(path.parent, []).append(path)
    return [min(files, key=lambda p: (p.name.lower() != "audio.m4a", p.name.lower())) for _, files in sorted(found.items())]


def add_new(source, root, duration=seconds_of, now=None, since=0):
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
    for audio in recordings(source):
        if audio.stat().st_mtime < since:
            continue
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


def download(url, path):
    host = urllib.parse.urlsplit(url).hostname or ""
    if not (url.startswith("https://") and host.endswith(".sharepoint.com")):
        raise ValueError("Refusing a download address that is not SharePoint")
    # A file cut off part way must never look like a recording.
    part = path.with_name(path.name + ".part")
    with urllib.request.urlopen(url, timeout=600) as response, open(part, "wb") as out:
        shutil.copyfileobj(response, out)
    part.replace(path)


def fetch(api, inbox, get=download, since=0):
    """Brings recordings not yet here into inbox/<meeting folder>/, keeping SharePoint's change times."""
    status, listing = api("GET", "/recordings")
    if status != 200:
        raise SystemExit(f"TalentOS could not list the recordings ({status})")
    for folder in listing["folders"]:
        # The name comes from SharePoint: keep it one plain folder level.
        name = folder["name"]
        if name in ("", ".", "..") or "/" in name or "\\" in name or ":" in name:
            continue
        target = inbox / name
        if (target / ".done").is_file():
            continue
        status, found = api("GET", "/recordings/" + folder["id"])
        if status != 200:
            print(f"one folder could not be read ({status})", flush=True)
            continue
        try:
            fetch_folder(found["files"], target, get, since)
        except (OSError, ValueError, KeyError) as error:
            # Messages can carry names or links: print the status only, and try this folder again next time.
            print(f"one folder could not be downloaded ({getattr(error, 'code', None) or type(error).__name__})", flush=True)


def fetch_folder(files, target, get, since):
    """One meeting's recording and transcript, unless it is older than the cut-off."""
    files = {f["name"]: f for f in files}
    audio = files.get("audio.m4a") or files.get("audio.wav")
    if not audio:
        return
    changed = lambda f: datetime.fromisoformat(f["modified"].replace("Z", "+00:00")).timestamp()
    if changed(audio) < since:
        return
    target.mkdir(parents=True, exist_ok=True)
    for file in (audio, files.get("transcript.txt")):
        if not file:
            continue
        path = target / file["name"]
        if not path.is_file() or path.stat().st_size != file["size"]:
            get(file["url"], path)
            os.utime(path, (changed(file), changed(file)))
    # A recording that has settled is not asked about again. The transcript is written with it.
    if all(time.time() - p.stat().st_mtime >= SETTLE for p in target.iterdir() if p.suffix != ".part"):
        (target / ".done").touch()


def run(args):
    key = args.root / "upload-key.txt"
    if not os.environ.get("CALL_INGEST_TOKEN") and key.is_file():
        os.environ["CALL_INGEST_TOKEN"] = key.read_text(encoding="utf-8").strip()
    since = cut_off(args.root, args.since)
    if args.source is None:
        if not os.environ.get("CALL_INGEST_TOKEN"):
            raise SystemExit("Set CALL_INGEST_TOKEN first")
        args.source = args.root / "inbox"
        args.source.mkdir(parents=True, exist_ok=True)
        fetch(up.Api(args.base, os.environ["CALL_INGEST_TOKEN"]), args.source, since=since)
    else:
        if not args.source.is_dir():
            raise SystemExit("The synced Calls folder was not found")
        if args.root.resolve() in (args.source.resolve(), *args.source.resolve().parents):
            raise SystemExit("The synced folder must be outside the working folder")
    (args.root / "calls").mkdir(parents=True, exist_ok=True)
    added = add_new(args.source, args.root, since=since)
    print(f"{len(added)} new: {' '.join(added)}", flush=True)
    # Only calls this script added are sent: never the older ones already in calls/.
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
    parser.add_argument("--source", type=pathlib.Path, help="a synced Calls folder; left out, TalentOS is asked")
    parser.add_argument("--since", help="ignore recordings changed before this date or time (ISO), and remember it")
    parser.add_argument("--base", default=os.environ.get("TALENTOS_BASE_URL", "https://talent.skarion.com"))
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
