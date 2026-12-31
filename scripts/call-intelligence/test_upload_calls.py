"""python -m unittest test_upload_calls   (made-up data, a local stand-in for TalentOS)"""
import contextlib
import hashlib
import io
import json
import os
import pathlib
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import upload_calls as up

SECRET_WORDS = ("Sam Example", "Demo consultation", "spoken words")


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value if isinstance(value, str) else json.dumps(value), encoding="utf-8")


def tree(root):
    write(root / "calls/index.json", [{"id": "call01", "folder": "2026-01-02 2204 Demo consultation (7)",
                                       "audio": [{"file": "audio.m4a", "seconds": 12.0}]},
                                      {"id": "call02", "folder": "2026-01-03 1000 Demo consultation (8)", "audio": []}])
    write(root / "calls/call01/audio.m4a", "not really audio")
    write(root / "calls/call01/transcript.txt",
          "\ufeffMeeting of 2 January 2026, 22:04 (UTC+06:00)\n\n[22:04:05] Sam Example: spoken words\n[22:04:30] Speaker: more\n")
    write(root / "results/call01/segments.json", [{"id": "s0000", "start": 16000, "end": 96000},
                                                  {"id": "s0001", "start": 480000, "end": 560000}])
    write(root / "results/call01/multi_d.json", {"segments": [
        {"id": "s0000", "language": "en", "probability": 0.99, "text": "spoken words"},
        {"id": "s0001", "language": "en", "probability": 0.5, "text": "more"}]})
    for model in ("bn_a", "bn_b", "bn_c"):
        entry = {"id": "s0001", "text": "", "error": "x"} if model == "bn_c" else {"id": "s0001", "text": "আরও"}
        write(root / f"results/call01/{model}.json", {"segments": [entry]})


class Fake(BaseHTTPRequestHandler):
    """Behaves like the worker API for one call."""
    seen, state, chunks, audio, expected, fail_audio = [], "receiving", set(), False, [], False

    def log_message(self, *args):
        pass

    def answer(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self):
        cls = Fake
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        cls.seen.append((self.command, self.path, body, self.headers))
        missing = [n for n in range(len(cls.expected)) if n not in cls.chunks]
        if self.path.endswith("/ingest"):
            cls.expected = json.loads(body)["chunk_sha256"]
            missing = [n for n in range(len(cls.expected)) if n not in cls.chunks] if cls.state == "receiving" else []
            return self.answer(202, {"run_id": "r1", "state": cls.state, "missing_chunks": missing})
        if "/hypotheses/" in self.path:
            n = int(self.path.rsplit("/", 1)[1])
            assert hashlib.sha256(body).hexdigest() == cls.expected[n] == self.headers["X-Content-SHA256"]
            cls.chunks.add(n)
            return self.answer(200, {})
        if self.path.endswith("/audio"):
            if cls.fail_audio:
                return self.answer(415, {})
            cls.audio = True
            return self.answer(200, {})
        if self.path.endswith("/finalize"):
            cls.state = "queued"
            return self.answer(202, {"state": "queued"})
        return self.answer(200, {"state": cls.state, "missing_chunks": missing, "has_audio": cls.audio})

    do_GET = do_POST = do_PUT = handle_any


class Uploader(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        tree(self.root)
        Fake.seen, Fake.state, Fake.chunks, Fake.audio, Fake.expected, Fake.fail_audio = [], "receiving", set(), False, [], False
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        os.environ["CALL_INGEST_TOKEN"] = "test-token"
        os.environ["no_proxy"] = "127.0.0.1"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def run_main(self, *extra):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = up.main(["--root", str(self.root), "--base", f"http://127.0.0.1:{self.server.server_port}", *extra])
        for secret in SECRET_WORDS:
            self.assertNotIn(secret, out.getvalue())
        return code, out.getvalue()

    def test_dry_run_sends_nothing(self):
        code, out = self.run_main()
        self.assertEqual((code, Fake.seen), (0, []))
        self.assertIn("call01: would send 2 segments in 1 parts", out)
        self.assertIn("call02: skipped: not transcribed yet", out)

    def test_upload_then_rerun(self):
        code, out = self.run_main("--send", "--only", "call01")
        self.assertEqual((code, out.strip()), (0, "call01: uploaded"))
        ingest = json.loads(Fake.seen[0][2])
        self.assertEqual(ingest["title"], "Demo consultation")
        self.assertEqual(ingest["started_at"], "2026-01-02T22:04:00+06:00")
        self.assertEqual(ingest["attendees"], [{"name": "Sam Example", "attendance": "actual"}])
        self.assertTrue(ingest["source_key"].startswith("notetaker:7:"))
        self.assertEqual(Fake.seen[0][3]["User-Agent"], "talentos-call-uploader/1")
        first, second = json.loads(Fake.seen[1][2])["segments"]
        self.assertEqual((first["language"], first["start_ms"], first["speaker"]), ("en", 1000, "Sam Example"))
        self.assertEqual((second["language"], second["speaker"]), ("mixed", "Speaker"))
        self.assertEqual([h["status"] for h in second["hypotheses"]], ["ok", "ok", "failed", "ok"])
        before = len(Fake.seen)
        self.assertEqual(self.run_main("--send", "--only", "call01")[1].strip(), "call01: already uploaded")
        self.assertEqual([m for m, *_ in Fake.seen[before:]], ["POST", "GET"])

    def test_failed_audio_is_not_finalized(self):
        Fake.fail_audio = True
        code, out = self.run_main("--send", "--only", "call01")
        self.assertEqual((code, Fake.state), (1, "receiving"))
        self.assertIn("audio answered 415", out)

    def test_long_calls_get_a_lower_bitrate(self):
        self.assertEqual((up.bitrate(0), up.bitrate(3600), up.bitrate(5 * 3600)), (32, 32, None))
        for hours in (1.5, 2, 3):
            self.assertLess(up.bitrate(hours * 3600) * 1000 / 8 * hours * 3600, up.MAX_AUDIO)

    def test_parts_respect_both_limits(self):
        big = [{"segment_id": str(i), "text": "x" * 30000} for i in range(120)]
        bodies = up.chunked(big)
        self.assertTrue(all(len(b) <= up.CHUNK_BYTES for b in bodies))
        self.assertEqual(sum(len(json.loads(b)["segments"]) for b in bodies), 120)
        self.assertEqual(len(up.chunked([{"segment_id": "a"}] * 101)), 3)


if __name__ == "__main__":
    unittest.main()
