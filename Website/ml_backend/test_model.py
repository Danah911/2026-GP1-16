
from model import ReplicaForecaster

# Load the trained model
twin = ReplicaForecaster("model")

print("Trained model loaded successfully!")

# Example patient data (hypothetical)
# Visit times are measured in years from the first visit.
times = [0.0, 0.5, 1.0]

# Column order: CDR-SB, MMSE, ADAS-13, FAQ
values = [
    [1.5, 27, 14, 3],
    [2.0, 26, 16, 0],
    [2.5, 25, 18, 6]
]

# 1 means measured; 0 means missing
masks = [
    [1, 1, 1, 1],
    [1, 1, 1, 0],
    [1, 1, 1, 1]
]

# Static features:
# baseline_age, female, education, apoe4_count
static = [73, 1, 16, 0]
static_mask = [1, 1, 1, 1]

# Future times: 6, 12 and 24 months after the last visit
future_times = [1.5, 2.0, 3.0]

# Generate predictions
predictions = twin.forecast(
    times=times,
    raw_values=values,
    masks=masks,
    static_raw=static,
    static_mask=static_mask,
    future_times=future_times
)

print("\nFuture CDR-SB predictions:")
for prediction in predictions:
    print(prediction)
