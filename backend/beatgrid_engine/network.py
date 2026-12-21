"""Forward pass of rekordbox's detect_beat networks (madmom BLSTM folds 7/8)."""

from __future__ import annotations

from functools import lru_cache

import numpy as np

from .features import resolve_models_dir


def sigmoid(x: np.ndarray) -> np.ndarray:
    out = np.empty_like(x, dtype=np.float32)
    positive = x >= 0
    out[positive] = 1.0 / (1.0 + np.exp(-x[positive]))
    ex = np.exp(x[~positive])
    out[~positive] = ex / (1.0 + ex)
    return out


def lstm_forward(x: np.ndarray, cell: dict[str, np.ndarray]) -> np.ndarray:
    """One direction of a peephole LSTM over x (frames, inputs)."""
    kernel = cell["kernel"]
    recurrent = cell["recurrent_kernel"]
    bias = cell["bias"]
    peep_i = cell["input_gate_peephole_weights"]
    peep_f = cell["forget_gate_peephole_weights"]
    peep_o = cell["output_gate_peephole_weights"]
    hidden = recurrent.shape[0]
    projected = x @ kernel + bias
    h = np.zeros(hidden, dtype=np.float32)
    c = np.zeros(hidden, dtype=np.float32)
    out = np.empty((x.shape[0], hidden), dtype=np.float32)
    for t in range(x.shape[0]):
        p = projected[t]
        i = sigmoid(p[:hidden] + h @ recurrent[:, :hidden] + peep_i * c)
        f = sigmoid(
            p[hidden : 2 * hidden] + h @ recurrent[:, hidden : 2 * hidden] + peep_f * c
        )
        g = np.tanh(
            p[2 * hidden : 3 * hidden] + h @ recurrent[:, 2 * hidden : 3 * hidden]
        )
        c = g * i + c * f
        o = sigmoid(p[3 * hidden :] + h @ recurrent[:, 3 * hidden :] + peep_o * c)
        h = np.tanh(c) * o
        out[t] = h
    return out


def bidirectional(
    x: np.ndarray, layer: dict[str, np.ndarray], index: int
) -> np.ndarray:
    base = f"bidirectional_{index}"
    forward = lstm_forward(
        x,
        {
            k.split("/")[-1]: v
            for k, v in layer.items()
            if k.startswith(f"{base}/forward_rnn_")
        },
    )
    backward = lstm_forward(
        x[::-1],
        {
            k.split("/")[-1]: v
            for k, v in layer.items()
            if k.startswith(f"{base}/backward_rnn_")
        },
    )[::-1]
    return np.hstack((forward, backward))


@lru_cache(maxsize=4)
def _load_model_weights(model: str) -> dict[str, np.ndarray]:
    weights_path = resolve_models_dir() / f"{model}_weights.npz"
    if not weights_path.is_file():
        raise FileNotFoundError(f"Model weights not found: {weights_path}")
    weights = np.load(weights_path)
    return {k: weights[k] for k in weights.files}


def activations(features: np.ndarray, model: str = "model8") -> np.ndarray:
    """Return (frames, 3) softmax probabilities; columns 1:3 are beat/downbeat."""
    layer = _load_model_weights(model)

    out = features.astype(np.float32)
    for index in (21, 22, 23):
        out = bidirectional(out, layer, index)
    logits = out @ layer["dense_7/kernel"] + layer["dense_7/bias"]
    probs = np.exp(logits - logits.max(axis=1, keepdims=True))
    probs /= probs.sum(axis=1, keepdims=True)
    return probs.astype(np.float32)
