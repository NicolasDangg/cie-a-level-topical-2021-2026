"""Syllabus units for the additional subjects; numbers 11–45 encode 9231 sections 1.1–4.5."""
import re

LABELS = {
    "9231": {
        11: "Roots of polynomial equations", 12: "Rational functions and graphs",
        13: "Summation of series", 14: "Matrices (Further Pure 1)", 15: "Polar coordinates",
        16: "Vectors", 17: "Proof by induction", 21: "Hyperbolic functions",
        22: "Matrices (Further Pure 2)", 23: "Differentiation", 24: "Integration",
        25: "Complex numbers", 26: "Differential equations", 31: "Motion of a projectile",
        32: "Equilibrium of a rigid body", 33: "Circular motion", 34: "Hooke's law",
        35: "Linear motion under a variable force", 36: "Momentum",
        41: "Continuous random variables", 42: "Inference using normal and t-distributions",
        43: "Chi-squared tests", 44: "Non-parametric tests", 45: "Probability generating functions",
    },
    "9700": {
        12: "Energy and respiration", 13: "Photosynthesis", 14: "Homeostasis",
        15: "Control and coordination", 16: "Inheritance", 17: "Selection and evolution",
        18: "Classification, biodiversity and conservation", 19: "Genetic technology",
    },
    "9701": {
        23: "Chemical energetics", 24: "Electrochemistry", 25: "Equilibria",
        26: "Reaction kinetics", 27: "Group 2", 28: "Chemistry of transition elements",
        29: "An introduction to A Level organic chemistry", 30: "Hydrocarbons",
        31: "Halogen compounds", 32: "Hydroxy compounds", 33: "Carboxylic acids and derivatives",
        34: "Nitrogen compounds", 35: "Polymerisation", 36: "Organic synthesis",
        37: "Analytical techniques",
    },
}

# Reviewed against official schemes: choose the unit with the greatest assessed marks.
TOPIC_OVERRIDES = {
    f"9701-{session}-{variant}-q{question:02d}": unit
    for session, question, unit in (
        ("2021-mj", 6, 33), ("2021-mj", 9, 36), ("2022-on", 7, 34),
        ("2023-mj", 2, 34), ("2023-mj", 4, 36), ("2023-on", 8, 36),
        ("2024-mj", 7, 36), ("2024-on", 6, 37), ("2024-on", 7, 36),
    )
    for variant in ("41", "43")
}
TOPIC_OVERRIDES.update({
    f"9700-{session}-{variant}-q{question:02d}": unit
    for session, question, unit in (("2022-on", 6, 17), ("2023-on", 3, 14), ("2025-on", 9, 14))
    for variant in ("41", "43")
})
TOPIC_OVERRIDES.update({
    f"9231-{session}-{variant}-q{question:02d}": unit
    for session, variants, question, unit in (
        ("2021-mj", ("21", "22"), 8, 24), ("2023-mj", ("21", "22"), 7, 24),
        ("2023-on", ("21", "23"), 8, 25), ("2024-mj", ("41", "42"), 6, 42),
        ("2024-on", ("31", "33"), 7, 36),
    )
    for variant in variants
})

TOPICS = {subject: [(n, label, re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-"))
                    for n, label in labels.items()] for subject, labels in LABELS.items()}
SUBJECTS = {
    "9231": {
        "name": "Further Mathematics", "slug": "Mathematics-Further-9231",
        "allowed": {p + v for p in "1234" for v in "1234"},
        "sessions": {"s": "May/June", "w": "Oct/Nov"}, "bucket": None,
        "expected_questions": {},
        "syllabus_url": "https://www.cambridgeinternational.org/Images/697357-2026-2027-syllabus.pdf",
    },
    **{subject: {
        "name": name, "slug": f"{name}-{subject}",
        "allowed": {p + v for p in "45" for v in "1234"},
        "sessions": {"m": "March", "s": "May/June", "w": "Oct/Nov"},
        "bucket": ("experimental-skills", "Planning, analysis and evaluation"),
        "expected_questions": {},
        "syllabus_url": f"https://www.cambridgeinternational.org/Images/{syllabus}-2025-2027-syllabus.pdf",
    } for subject, name, syllabus in (("9700", "Biology", "664560"), ("9701", "Chemistry", "664563"))},
}
