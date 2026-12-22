import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from runner.app import safe_path, user_workspace


class WorkspacePathTests(unittest.TestCase):
    def test_user_workspace_is_scoped(self):
        with tempfile.TemporaryDirectory() as temp:
            with patch.dict(os.environ, {"AETHER_WORKSPACE_ROOT": temp}):
                # app constants are loaded at import time, so verify traversal
                # protection against the configured root in the running module.
                from runner import app
                old_root = app.WORKSPACE_ROOT
                try:
                    app.WORKSPACE_ROOT = Path(temp).resolve()
                    path = user_workspace("student_1")
                    self.assertEqual(path.parent, Path(temp).resolve())
                finally:
                    app.WORKSPACE_ROOT = old_root

    def test_path_traversal_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            from runner import app
            old_root = app.WORKSPACE_ROOT
            try:
                app.WORKSPACE_ROOT = Path(temp).resolve()
                with self.assertRaises(Exception):
                    safe_path("student_1", "../../outside.txt")
            finally:
                app.WORKSPACE_ROOT = old_root


if __name__ == "__main__":
    unittest.main()
