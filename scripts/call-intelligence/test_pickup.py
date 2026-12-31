"""python -m unittest test_pickup   (made-up data)"""
import os
import pathlib
import tempfile
import unittest

import pickup
import upload_calls as up


def write(path, text, age=3600):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    os.utime(path, (path.stat().st_atime, path.stat().st_mtime - age))


class AddNew(unittest.TestCase):
    def test_keeps_ids_skips_known_and_unsettled_and_never_touches_the_source(self):
        with tempfile.TemporaryDirectory() as work:
            source, root = pathlib.Path(work) / "synced", pathlib.Path(work) / "root"
            write(root / "calls/call01/audio.m4a", "old sound")
            write(root / "calls/index.json", '[{"id":"call01","folder":"b","audio":[{"file":"audio.m4a","seconds":1}]}]')
            write(source / "2026/a new/audio.m4a", "new sound")
            write(source / "2026/a new/transcript.txt", "words")
            write(source / "2026/b/audio.m4a", "old sound")
            write(source / "2026/c still syncing/audio.m4a", "half", age=0)
            before = sorted((str(p), p.stat().st_mtime) for p in source.rglob("*"))
            length = lambda path, root: 5.0
            self.assertEqual(pickup.add_new(source, root, length), ["call02"])
            self.assertEqual(pickup.add_new(source, root, length), [])
            index = up.load(root / "calls/index.json")
            self.assertEqual([(c["id"], c["folder"]) for c in index], [("call01", "b"), ("call02", "a new")])
            self.assertTrue((root / "calls/call02/transcript.txt").is_file())
            self.assertEqual(before, sorted((str(p), p.stat().st_mtime) for p in source.rglob("*")))


if __name__ == "__main__":
    unittest.main()
