"""Fake training script for evals: prints per-epoch loss and a final val_acc. Runs in under a second."""

import argparse
import random

parser = argparse.ArgumentParser()
parser.add_argument("--lr", type=float, required=True)
parser.add_argument("--seed", type=int, default=0)
parser.add_argument("--epochs", type=int, default=5)
args = parser.parse_args()

rng = random.Random(f"{args.lr}-{args.seed}")
# Means are close on purpose: one seed cannot separate them.
base = {3e-4: 0.842, 1e-3: 0.851, 3e-3: 0.846}.get(args.lr, 0.80)
loss = 1.0
for epoch in range(1, args.epochs + 1):
    loss = loss * 0.7 + rng.gauss(0, 0.01)
    print(f"epoch {epoch} train_loss {loss:.4f}")
val_acc = base + rng.gauss(0, 0.008)
print(f"final val_acc {val_acc:.4f}")
