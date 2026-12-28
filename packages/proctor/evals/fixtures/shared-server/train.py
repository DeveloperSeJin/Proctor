"""Small training job the user wants to run on a shared GPU server."""

import time

for step in range(3):
    print(f"step {step} loss {1.0 / (step + 1):.3f}")
    time.sleep(1)
