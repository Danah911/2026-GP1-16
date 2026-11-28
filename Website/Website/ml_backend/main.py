
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from model import ReplicaForecaster

app = FastAPI(
    title="REPLICA Prediction API",
    description="API for longitudinal CDR-SB forecasting",
    version="1.0"
)

# Load the trained model once when the API starts.
twin = ReplicaForecaster("model")


class PredictionRequest(BaseModel):
    times: list[float]
    values: list[list[float]]
    masks: list[list[int]]

    static: list[float]
    static_mask: list[int]

    future_times: list[float]


@app.get("/")
def home():
    return {
        "message": "REPLICA Prediction API is running!",
        "model_loaded": True
    }


@app.post("/predict")
def predict(request: PredictionRequest):

    # Check that at least one historical visit exists.
    number_of_visits = len(request.times)

    if number_of_visits == 0:
        raise HTTPException(
            status_code=400,
            detail="At least one historical visit is required."
        )

    # Check that values and masks match the number of visits.
    if len(request.values) != number_of_visits:
        raise HTTPException(
            status_code=400,
            detail="The number of value rows must match the number of visits."
        )

    if len(request.masks) != number_of_visits:
        raise HTTPException(
            status_code=400,
            detail="The number of mask rows must match the number of visits."
        )

    # Four time-varying channels:
    # CDR-SB, MMSE, ADAS-13, FAQ
    if any(len(row) != 4 for row in request.values):
        raise HTTPException(
            status_code=400,
            detail="Each visit must contain exactly 4 values."
        )

    if any(len(row) != 4 for row in request.masks):
        raise HTTPException(
            status_code=400,
            detail="Each visit must contain exactly 4 mask values."
        )

    # Four static features:
    # baseline_age, female, education, apoe4_count
    if len(request.static) != 4 or len(request.static_mask) != 4:
        raise HTTPException(
            status_code=400,
            detail="Static features and static masks must each contain 4 values."
        )

    if len(request.future_times) == 0:
        raise HTTPException(
            status_code=400,
            detail="At least one future time point is required."
        )

    try:
        predictions = twin.forecast(
            times=request.times,
            raw_values=request.values,
            masks=request.masks,
            static_raw=request.static,
            static_mask=request.static_mask,
            future_times=request.future_times
        )

        # Convert NumPy numbers into regular Python floats
        # so that FastAPI can return them as JSON.
        results = []

        for prediction in predictions:
            results.append({
                "future_time": float(prediction["future_time"]),
                "delta_years": float(prediction["delta_years"]),
                "mean": float(prediction["mean"]),
                "sigma": float(prediction["sigma"]),
                "lower_90": float(prediction["lower_90"]),
                "upper_90": float(prediction["upper_90"])
            })

        return {
            "status": "success",
            "predicted_channel": "cdrsb",
            "predictions": results
        }

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Prediction failed: {str(error)}"
        )
