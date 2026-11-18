import threading
import unittest
from unittest.mock import Mock

from setup_checker import DeInsureSetupApp


class SetupCheckerTests(unittest.TestCase):
    def test_worker_log_is_dispatched_to_tk_main_thread(self):
        app = DeInsureSetupApp.__new__(DeInsureSetupApp)
        app.root = Mock()
        app.log_text = Mock()
        worker = threading.Thread(target=app.log_msg, args=("installing",))
        worker.start()
        worker.join()
        app.log_text.insert.assert_not_called()
        app.root.after.assert_called_once_with(0, app.log_msg, "installing")
