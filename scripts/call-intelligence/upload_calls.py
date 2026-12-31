"""Send the GPU PC's transcription results to TalentOS (/api/call-intelligence/v1).

    python upload_calls.py --root "C:\\TalentOS Call Intelligence"            (dry run: nothing is sent)
    python upload_calls.py --root ... --send [--only call03]                  (needs CALL_INGEST_TOKEN)

Standard library only; ffmpeg is used when a recording is too large or is a WAV.
Only call ids such as call01 are printed, never titles, names or transcript text.
Safe to run again: TalentOS keeps one record per meeting and recording, and never overwrites a finalized one.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

MODELS = ("bn_a", "bn_b", "bn_c", "multi_d")
RATE = 16  # samples per millisecond at 16 kHz
CHUNK_SEGMENTS, CHUNK_BYTES = 50, 512 * 1024
MAX_AUDIO = 20 * 1024 * 1024
NEAR = 15_000  # ms: how far a live transcript line may be from a segment and still name its speaker
FOLDER = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2})(\d{2}) (.*?)(?: \((\d+)\))?$")
HEAD = re.compile(r"^Meeting of .*\(UTC([+-])(\d{2}):(\d{2})\)")
LINE = re.compile(r"^\[(\d{2}):(\d{2}):(\d{2})\] ([^:]{1,200}): ")


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def read_transcript(path):
    """(utc offset or None, [(seconds after midnight, speaker)]) from the notetaker's transcript.txt."""
    if not path.is_file():
        return None, []
    offset, lines = None, []
    for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        head, found = HEAD.match(line), LINE.match(line)
        if head:
            sign = 1 if head[1] == "+" else -1
            offset = timezone(sign * timedelta(hours=int(head[2]), minutes=int(head[3])))
        elif found:
            h, m, s, speaker = found.groups()
            lines.append((int(h) * 3600 + int(m) * 60 + int(s), speaker.strip()))
    return offset, lines


def speakers_for(starts_ms, lines):
    """A speaker per segment. The first transcript line is taken to be the first speech in the recording."""
    if not lines or not starts_ms:
        return ["Speaker"] * len(starts_ms)
    first = lines[0][0]
    # A call that runs past midnight wraps the clock.
    timed = [(((seconds - first) % 86400) * 1000 + starts_ms[0], name) for seconds, name in lines]
    named = []
    for start in starts_ms:
        before = [t for t in timed if t[0] <= start + 2000]
        at, name = before[-1] if before else timed[0]
        named.append(name if abs(start - at) <= NEAR else "Speaker")
    return named


def build_segments(spans, results, lines):
    """The API's segments, from the VAD spans and each model's results."""
    by_model = {m: {s["id"]: s for s in results[m]["segments"]} for m in MODELS}
    spans = sorted(spans, key=lambda s: (s["start"], s["id"]))
    names = speakers_for([s["start"] // RATE for s in spans], lines)
    out = []
    for span, speaker in zip(spans, names):
        hypotheses = []
        for model in MODELS:
            found = by_model[model].get(span["id"])
            if found:
                hypotheses.append({"model_id": model, "text": found.get("text", "")[:20000],
                                   "status": "failed" if "error" in found else "repetitive" if found.get("repetitive") else "ok"})
        if not any(h["text"].strip() for h in hypotheses):
            continue
        heard = by_model["multi_d"].get(span["id"], {})
        sure_english = heard.get("language") == "en" and heard.get("probability", 0) >= 0.80
        if heard.get("language") == "bn":
            language = "bn"
        elif sure_english:
            language = "en"
        else:
            language = "mixed" if len(hypotheses) > 1 else "unknown"
        out.append({"segment_id": span["id"], "start_ms": span["start"] // RATE, "end_ms": span["end"] // RATE,
                    "speaker": speaker, "language": language, "hypotheses": hypotheses})
    return out


def chunked(segments):
    """Request bodies of at most 50 segments and 512 KiB. A call with no speech still sends one."""
    bodies, batch = [], []
    for segment in segments:
        if batch and (len(batch) == CHUNK_SEGMENTS or len(dumps({"segments": batch + [segment]})) > CHUNK_BYTES):
            bodies.append(dumps({"segments": batch}))
            batch = []
        batch.append(segment)
    bodies.append(dumps({"segments": batch}))
    return bodies


def prepare(root, call):
    """Everything to send for one call, or a reason it is not ready."""
    name = call["id"]
    source, results_dir = root / "calls" / name, root / "results" / name
    missing = [f for f in ("segments", *MODELS) if not (results_dir / f"{f}.json").is_file()]
    if missing:
        return None, "not transcribed yet (" + ", ".join(missing) + ")"
    audio = next((p for p in (source / "audio.m4a", source / "audio.wav") if p.is_file()), None)
    if audio is None:
        return None, "no audio file"
    spans = load(results_dir / "segments.json")
    offset, lines = read_transcript(source / "transcript.txt")
    segments = build_segments(spans, {m: load(results_dir / f"{m}.json") for m in MODELS}, lines)

    folder = FOLDER.match(call["folder"])
    title, started, number = call["folder"], None, "0"
    if folder:
        day, hour, minute, title, number = folder.groups()
        number = number or "0"
        # The folder's clock time means nothing without the time zone the transcript states.
        if offset:
            started = datetime.fromisoformat(f"{day}T{hour}:{minute}:00").replace(tzinfo=offset).isoformat()
    seconds = sum(a.get("seconds", 0) for a in call.get("audio", [])[:1])
    bodies = chunked(segments)
    people = sorted({speaker for _, speaker in lines if speaker != "Speaker"})
    ingest = {
        "source_key": f"notetaker:{number}:{sha256_file(audio)[:32]}",
        "title": title[:500],
        "started_at": started,
        "duration_ms": int(seconds * 1000),
        "attendees": [{"name": p, "attendance": "actual"} for p in people[:200]],
        "sharepoint_url": None,
        "expected_chunks": len(bodies),
        "chunk_sha256": [hashlib.sha256(b).hexdigest() for b in bodies],
    }
    return {"id": name, "ingest": ingest, "bodies": bodies, "audio": audio, "segments": len(segments)}, None


def bitrate(seconds):
    """32 kbit/s, or what fits a longer call into the upload limit. None below what speech needs."""
    fits = int(MAX_AUDIO * 8 * 0.93 / max(seconds, 1) / 1000)
    return min(32, fits) if fits >= 12 else None


def small_audio(path, work, seconds=0):
    """(path, content type) of audio within the upload limit, or (None, reason)."""
    if path.suffix == ".m4a" and path.stat().st_size <= MAX_AUDIO:
        return path, "audio/mp4"
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None, "ffmpeg is needed to make the recording smaller"
    rate = bitrate(seconds)
    if rate is None:
        return None, "the recording is too long to upload"
    out = pathlib.Path(work) / "audio.m4a"
    done = subprocess.run([ffmpeg, "-nostdin", "-loglevel", "error", "-y", "-i", str(path),
                           "-ac", "1", "-ar", "16000", "-b:a", f"{rate}k", "-movflags", "+faststart", str(out)], capture_output=True)
    if done.returncode or not out.is_file():
        return None, "ffmpeg could not convert the recording"
    if out.stat().st_size > MAX_AUDIO:
        return None, "the recording is too long to upload"
    return out, "audio/mp4"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Api:
    def __init__(self, base, token):
        if not (base.startswith("https://") or base.startswith("http://127.0.0.1:")):
            raise SystemExit("The TalentOS address must use https")
        self.base = base.rstrip("/") + "/api/call-intelligence/v1"
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect)

    def __call__(self, method, path, data=None, kind="application/json", checksum=None):
        # Cloudflare in front of TalentOS refuses Python's own User-Agent.
        headers = {"Authorization": "Bearer " + self.token, "User-Agent": "talentos-call-uploader/1"}
        if data is not None:
            headers["Content-Type"] = kind
        if checksum:
            headers["X-Content-SHA256"] = checksum
        for attempt in range(4):
            try:
                request = urllib.request.Request(self.base + path, data, headers, method=method)
                with self.opener.open(request, timeout=300) as response:
                    return response.status, json.loads(response.read() or b"{}")
            except urllib.error.HTTPError as error:
                if error.code in (429, 500, 502, 503, 504) and attempt < 3:
                    wait = error.headers.get("Retry-After", "")
                    time.sleep(min(int(wait), 60) if wait.isdigit() else 2 ** attempt)
                    continue
                return error.code, {}
            except OSError:
                if attempt == 3:
                    return 0, {}
                time.sleep(2 ** attempt)


def send(api, item):
    """Uploads one call. Returns a short outcome."""
    status, run = api("POST", "/ingest", dumps(item["ingest"]))
    if status not in (200, 202):
        return f"failed: ingest answered {status}"
    run_id, note = run["run_id"], ""
    if run["state"] == "receiving":
        for n in run.get("missing_chunks", []):
            body = item["bodies"][n]
            status, _ = api("PUT", f"/runs/{run_id}/hypotheses/{n}", body, checksum=item["ingest"]["chunk_sha256"][n])
            if status != 200:
                return f"failed: part {n} answered {status}"
    status, state = api("GET", f"/runs/{run_id}")
    if status != 200:
        return f"failed: status answered {status}"
    if not state.get("has_audio"):
        with tempfile.TemporaryDirectory() as work:
            path, kind = small_audio(item["audio"], work, item["ingest"]["duration_ms"] / 1000)
            if path is None:
                note = f", without audio: {kind}"
            else:
                status, _ = api("PUT", f"/runs/{run_id}/audio", path.read_bytes(), kind, sha256_file(path))
                # 409 means it already has audio. Anything else: stop before finalizing, so a rerun can add it.
                if status not in (200, 409):
                    return f"failed: audio answered {status}"
    if state.get("state") == "receiving":
        status, _ = api("POST", f"/runs/{run_id}/finalize", b"{}")
        if status not in (200, 202):
            return f"failed: finalize answered {status}"
        return "uploaded" + note
    return "already uploaded" + note


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", required=True, type=pathlib.Path)
    parser.add_argument("--send", action="store_true", help="actually upload; without it nothing leaves this PC")
    parser.add_argument("--only", action="append", help="a call id such as call03; may be repeated")
    parser.add_argument("--base", default=os.environ.get("TALENTOS_BASE_URL", "https://talent.skarion.com"))
    args = parser.parse_args(argv)
    api = None
    if args.send:
        token = os.environ.get("CALL_INGEST_TOKEN")
        if not token:
            raise SystemExit("Set CALL_INGEST_TOKEN first")
        api = Api(args.base, token)

    failures = 0
    for call in load(args.root / "calls" / "index.json"):
        if args.only and call["id"] not in args.only:
            continue
        try:
            item, reason = prepare(args.root, call)
            if item is None:
                outcome = "skipped: " + reason
            elif api is None:
                outcome = f"would send {item['segments']} segments in {len(item['bodies'])} parts"
            else:
                outcome = send(api, item)
        except (OSError, ValueError, KeyError) as error:
            outcome = f"failed: {type(error).__name__}"  # messages can carry folder names
        failures += outcome.startswith("failed")
        print(f"{call['id']}: {outcome}", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
