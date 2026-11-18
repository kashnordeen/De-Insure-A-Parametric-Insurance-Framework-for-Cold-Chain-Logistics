"""Reproducible synthetic-data cross-validation and final model training."""

import json
from pathlib import Path

import joblib
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, TensorDataset
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import precision_score, recall_score, f1_score, roc_auc_score, confusion_matrix

if __package__:
    from .dataset_loader import generate_cold_chain_dataset
    from .model import ColdChainSpoilageNN
else:
    from dataset_loader import generate_cold_chain_dataset
    from model import ColdChainSpoilageNN

EPOCHS = 50
BATCH_SIZE = 32
LEARNING_RATE = 0.005
N_SPLITS = 5
SEED = 42
FEATURE_COLUMNS = [
    "mean_temp", "max_temp", "min_temp", "temp_std", "mkt", "humidity",
    "duration_minutes", "excursion_ratio", "critical_spike",
]


def _fit_model(features, labels, epochs, seed):
    torch.manual_seed(seed)
    model = ColdChainSpoilageNN(input_dim=len(FEATURE_COLUMNS))
    dataset = TensorDataset(torch.tensor(features, dtype=torch.float32),
                            torch.tensor(labels, dtype=torch.float32).unsqueeze(1))
    batch_size = min(BATCH_SIZE, len(dataset))
    # BatchNorm requires at least two rows, including the last batch.
    while batch_size > 2 and len(dataset) % batch_size == 1:
        batch_size -= 1
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True,
                        generator=torch.Generator().manual_seed(seed))
    criterion = nn.BCELoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=LEARNING_RATE, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=5)
    for _ in range(epochs):
        model.train()
        loss_sum = 0.0
        for batch_x, batch_y in loader:
            optimizer.zero_grad()
            loss = criterion(model(batch_x), batch_y)
            loss.backward()
            optimizer.step()
            loss_sum += loss.item() * len(batch_x)
        # Held-out fold labels never influence model fitting or scheduling.
        scheduler.step(loss_sum / len(dataset))
    model.eval()
    return model


def train_pipeline(*, samples=2500, epochs=EPOCHS, n_splits=N_SPLITS, seed=SEED, output_dir=None):
    if epochs < 1 or n_splits < 2 or samples < 2 * n_splits:
        raise ValueError("Training needs positive epochs and at least two samples per fold")
    frame = generate_cold_chain_dataset(samples=samples, seed=seed)
    features = frame[FEATURE_COLUMNS].values
    labels = frame["spoilage_label"].values
    folds = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=seed)
    fold_metrics = []
    previous_threads = torch.get_num_threads()
    # These small CPU matrices are faster and deterministic with one worker.
    torch.set_num_threads(1)
    try:
        with torch.random.fork_rng(devices=[]):
            for fold, (train_indices, validation_indices) in enumerate(folds.split(features, labels), 1):
                scaler = StandardScaler().fit(features[train_indices])
                model = _fit_model(scaler.transform(features[train_indices]), labels[train_indices], epochs, seed + fold)
                validation = torch.tensor(scaler.transform(features[validation_indices]), dtype=torch.float32)
                with torch.no_grad():
                    probabilities = model(validation).numpy().flatten()
                predictions = (probabilities >= 0.5).astype(int)
                truth = labels[validation_indices]
                metrics = {
                    "fold": fold,
                    "precision": round(float(precision_score(truth, predictions, zero_division=0)), 4),
                    "recall": round(float(recall_score(truth, predictions, zero_division=0)), 4),
                    "f1_score": round(float(f1_score(truth, predictions, zero_division=0)), 4),
                    "roc_auc": round(float(roc_auc_score(truth, probabilities)), 4),
                    "confusion_matrix": confusion_matrix(truth, predictions).tolist(),
                }
                fold_metrics.append(metrics)
                print(f"Fold {fold}/{n_splits}: {metrics}")

            # CV estimates performance; the deployable pair is fitted separately
            # on all synthetic training rows rather than selecting a lucky fold.
            final_scaler = StandardScaler().fit(features)
            final_model = _fit_model(final_scaler.transform(features), labels, epochs, seed)
    finally:
        torch.set_num_threads(previous_threads)

    summary = {
        "dataset_samples": len(frame), "features": FEATURE_COLUMNS,
        "epochs": epochs, "k_folds": n_splits, "seed": seed,
        "data_source": "synthetic generated scenarios; not field validation",
        "preprocessing": "fold-local StandardScaler",
        "final_training_samples": len(frame),
        "final_model": "retrained on all synthetic rows after cross-validation",
        "mean_metrics": {name: round(float(np.mean([fold[name] for fold in fold_metrics])), 4)
                         for name in ("precision", "recall", "f1_score", "roc_auc")},
        "fold_details": fold_metrics,
    }
    destination = Path(output_dir) if output_dir is not None else Path(__file__).resolve().parent
    destination.mkdir(parents=True, exist_ok=True)
    torch.save(final_model.state_dict(), destination / "spoilage_nn.pth")
    joblib.dump(final_scaler, destination / "scaler.joblib")
    (destination / "metrics_report.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"Saved matched model, scaler, and synthetic-data metrics to {destination}")
    return summary


if __name__ == "__main__":
    train_pipeline()
