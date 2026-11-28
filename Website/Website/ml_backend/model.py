
import json
import math
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn


class GRUODEBayes(nn.Module):
    def __init__(
        self,
        n_channels,
        n_static,
        hidden_size,
        ode_step_years,
        max_substeps,
        logvar_min,
        logvar_max
    ):
        super().__init__()

        self.n_channels = n_channels
        self.hidden_size = hidden_size
        self.ode_step_years = ode_step_years
        self.max_substeps = max_substeps
        self.logvar_min = logvar_min
        self.logvar_max = logvar_max

        self.h0_net = nn.Sequential(
            nn.Linear(2 * n_static, hidden_size),
            nn.Tanh(),
            nn.Linear(hidden_size, hidden_size),
            nn.Tanh()
        )

        self.ode_gate_r, self.ode_gate_z, self.ode_gate_g = (
            nn.Linear(hidden_size, hidden_size) for _ in range(3)
        )

        bayes_input = 2 * n_channels + hidden_size

        self.bayes_gate_r, self.bayes_gate_z, self.bayes_gate_g = (
            nn.Linear(bayes_input, hidden_size) for _ in range(3)
        )

        self.head = nn.Linear(hidden_size, 2 * n_channels)

    def initial_state(self, static, static_mask):
        return self.h0_net(
            torch.cat([static * static_mask, static_mask], dim=1)
        )

    def predict(self, h):
        out = self.head(h)

        return (
            out[:, :self.n_channels],
            torch.clamp(
                out[:, self.n_channels:],
                self.logvar_min,
                self.logvar_max
            )
        )

    def ode_derivative(self, h):
        r = torch.sigmoid(self.ode_gate_r(h))
        z = torch.sigmoid(self.ode_gate_z(h))
        g = torch.tanh(self.ode_gate_g(r * h))

        return (1 - z) * (g - h)

    def evolve(self, h, delta_t):
        n_steps = int(
            min(
                self.max_substeps,
                max(
                    1,
                    math.ceil(
                        float(delta_t.max()) / self.ode_step_years
                    )
                )
            )
        )

        dt = (delta_t / n_steps).unsqueeze(1)

        for _ in range(n_steps):
            k1 = self.ode_derivative(h)
            k2 = self.ode_derivative(h + 0.5 * dt * k1)
            h = h + dt * k2

        return h

    def bayes_update(self, h, mean, logvar, values, masks):
        error = (
            (values - mean)
            * torch.exp(-0.5 * logvar)
            * masks
        )

        x = torch.cat([error, masks, h], dim=1)

        r = torch.sigmoid(self.bayes_gate_r(x))
        z = torch.sigmoid(self.bayes_gate_z(x))

        g = torch.tanh(
            self.bayes_gate_g(
                torch.cat([error, masks, r * h], dim=1)
            )
        )

        h_new = (1 - z) * h + z * g

        observed = (masks.sum(dim=1, keepdim=True) > 0).float()

        return observed * h_new + (1 - observed) * h

    def forward(self, batch):
        times = batch["times"]
        values = batch["values"]
        masks = batch["masks"]

        h = self.initial_state(
            batch["static"],
            batch["static_mask"]
        )

        means = []
        logvars = []
        states = []

        previous_t = torch.zeros_like(times[:, 0])

        for k in range(times.shape[1]):
            h = self.evolve(h, times[:, k] - previous_t)

            mean, logvar = self.predict(h)

            h = self.bayes_update(
                h, mean, logvar,
                values[:, k], masks[:, k]
            )

            means.append(mean)
            logvars.append(logvar)
            states.append(h)

            previous_t = times[:, k]

        return (
            torch.stack(means, dim=1),
            torch.stack(logvars, dim=1),
            torch.stack(states, dim=1)
        )

    def forecast(self, h, delta_t):
        return self.predict(self.evolve(h, delta_t))


class ReplicaForecaster:
    def __init__(self, folder):
        folder = Path(folder)

        self.spec = json.loads(
            (folder / "model_config.json").read_text()
        )

        self.channels = self.spec["channel_order"]
        self.statics = self.spec["static_order"]

        normalization = self.spec["normalization"]

        self.channel_mean = np.array(
            [
                normalization["channels"][c]["mean"]
                for c in self.channels
            ],
            dtype=np.float32
        )

        self.channel_std = np.array(
            [
                normalization["channels"][c]["std"]
                for c in self.channels
            ],
            dtype=np.float32
        )

        self.static_mean = np.array(
            [
                normalization["static"].get(s, {"mean": 0.0})["mean"]
                for s in self.statics
            ],
            dtype=np.float32
        )

        self.static_std = np.array(
            [
                normalization["static"].get(s, {"std": 1.0})["std"]
                for s in self.statics
            ],
            dtype=np.float32
        )

        self.sigma_scale = (
            self.spec["calibration"]["sigma_scale_by_horizon_months"]
        )

        self.z = self.spec["calibration"]["z"]

        arch = self.spec["architecture"]

        self.model = GRUODEBayes(
            len(self.channels),
            len(self.statics),
            arch["hidden_size"],
            arch["ode_step_years"],
            arch["max_substeps"],
            arch["logvar_min"],
            arch["logvar_max"]
        )

        weights_path = folder / "gru_ode_bayes.pt"

        state_dict = torch.load(
            weights_path,
            map_location="cpu"
        )

        self.model.load_state_dict(state_dict)
        self.model.eval()

    def _calibration(self, delta_years):
        horizons = np.array(
            sorted(int(h) for h in self.sigma_scale)
        )

        return float(
            np.interp(
                delta_years,
                horizons / 12,
                [
                    self.sigma_scale[str(h)]
                    for h in horizons
                ]
            )
        )

    def forecast(
        self,
        times,
        raw_values,
        masks,
        static_raw,
        static_mask,
        future_times,
        channel="cdrsb"
    ):
        times = np.asarray(times, dtype=np.float32)
        masks = np.asarray(masks, dtype=np.float32)

        raw_values = np.asarray(raw_values, dtype=np.float32)

        values = np.where(
            masks > 0,
            (raw_values - self.channel_mean) / self.channel_std,
            0.0
        ).astype(np.float32)

        static_mask = np.asarray(static_mask, dtype=np.float32)
        static_raw = np.asarray(static_raw, dtype=np.float32)

        static = np.where(
            static_mask > 0,
            (static_raw - self.static_mean) / self.static_std,
            0.0
        ).astype(np.float32)

        batch = {
            "times": torch.as_tensor(times[None]),
            "values": torch.as_tensor(values[None]),
            "masks": torch.as_tensor(masks[None]),
            "static": torch.as_tensor(static[None]),
            "static_mask": torch.as_tensor(static_mask[None])
        }

        c = self.channels.index(channel)

        lower_bound, upper_bound = (
            self.spec["calibration"]["valid_range"].get(
                channel, [-np.inf, np.inf]
            )
        )

        rows = []

        with torch.no_grad():
            _, _, states = self.model(batch)

            h = states[:, -1]

            for future in np.asarray(
                future_times, dtype=np.float32
            ):
                delta = float(future - times[-1])

                if delta <= 0:
                    raise ValueError(
                        "Each future time must be after the last visit."
                    )

                mean, logvar = self.model.forecast(
                    h,
                    torch.as_tensor(
                        np.array([delta], dtype=np.float32)
                    )
                )

                mu = (
                    float(mean[0, c]) * self.channel_std[c]
                    + self.channel_mean[c]
                )

                sigma = (
                    float(torch.exp(0.5 * logvar[0, c]))
                    * self.channel_std[c]
                    * self._calibration(delta)
                )

                rows.append({
                    "future_time": float(future),
                    "delta_years": delta,
                    "mean": mu,
                    "sigma": sigma,
                    "lower_90": max(
                        mu - self.z * sigma, lower_bound
                    ),
                    "upper_90": min(
                        mu + self.z * sigma, upper_bound
                    )
                })

        return rows
