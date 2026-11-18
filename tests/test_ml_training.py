import contextlib
import importlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import joblib
import numpy as np
import torch
from sklearn.preprocessing import StandardScaler

from ml import dataset_loader


class MLTrainingTests(unittest.TestCase):
    def test_features_are_measured_from_the_same_temperature_window(self):
        windows = []
        real_mkt = dataset_loader.calculate_mkt

        def record_window(window):
            windows.append(np.array(window, copy=True))
            return real_mkt(window)

        with patch.object(dataset_loader, "calculate_mkt", side_effect=record_window):
            frame = dataset_loader.generate_cold_chain_dataset(samples=20)
        for row, window in zip(frame.to_dict("records"), windows):
            self.assertAlmostEqual(row["max_temp"], float(window.max()))
            self.assertAlmostEqual(row["temp_std"], float(window.std()))
            self.assertEqual(row["critical_spike"], int(window.max() > 15.0))
            self.assertAlmostEqual(row["duration_minutes"], (len(window) - 1) * 5 / 60)

    def test_dataset_generation_does_not_reset_global_numpy_randomness(self):
        np.random.seed(123)
        expected = np.random.random()
        np.random.seed(123)
        dataset_loader.generate_cold_chain_dataset(samples=10)
        self.assertEqual(np.random.random(), expected)

    def test_cv_scalers_fit_training_rows_and_final_artifacts_use_full_data(self):
        # Import as a package is how tests and the service load project modules.
        train = importlib.import_module("ml.train")
        fitted = []

        real_fit = StandardScaler.fit

        def record_fit(scaler, values, y=None, sample_weight=None):
            fitted.append(np.array(values, copy=True))
            return real_fit(scaler, values, y, sample_weight)

        with tempfile.TemporaryDirectory() as folder, \
             patch.object(StandardScaler, "fit", record_fit), \
             contextlib.redirect_stdout(io.StringIO()):
            summary = train.train_pipeline(samples=40, epochs=1, n_splits=2, output_dir=folder)
            self.assertEqual([len(rows) for rows in fitted], [20, 20, 40])
            first_fold = {tuple(row) for row in fitted[0]}
            second_fold = {tuple(row) for row in fitted[1]}
            self.assertFalse(first_fold & second_fold)
            self.assertEqual(first_fold | second_fold, {tuple(row) for row in fitted[2]})
            self.assertEqual(summary["final_training_samples"], 40)
            self.assertEqual(summary["preprocessing"], "fold-local StandardScaler")
            scaler = joblib.load(Path(folder) / "scaler.joblib")
            np.testing.assert_allclose(scaler.mean_, fitted[-1].mean(axis=0))
            model = train.ColdChainSpoilageNN(input_dim=9)
            model.load_state_dict(torch.load(Path(folder) / "spoilage_nn.pth", weights_only=True))
            model.eval()
            with torch.no_grad():
                predictions = model(torch.tensor(scaler.transform(fitted[-1]), dtype=torch.float32))
            self.assertTrue(torch.isfinite(predictions).all())

    def test_retraining_is_reproducible_for_a_fixed_seed(self):
        train = importlib.import_module("ml.train")
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second, \
             contextlib.redirect_stdout(io.StringIO()):
            first_report = train.train_pipeline(samples=40, epochs=1, n_splits=2, output_dir=first)
            second_report = train.train_pipeline(samples=40, epochs=1, n_splits=2, output_dir=second)
            self.assertEqual(first_report, second_report)
            first_state = torch.load(Path(first) / "spoilage_nn.pth", weights_only=True)
            second_state = torch.load(Path(second) / "spoilage_nn.pth", weights_only=True)
            self.assertTrue(all(torch.equal(value, second_state[key]) for key, value in first_state.items()))


if __name__ == "__main__":
    unittest.main()
