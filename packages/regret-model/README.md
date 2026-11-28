<!-- Copyright (c) the project owner -->
# @open-instinct/regret-model

Transparent veto & regret predictor trained on replayed owner history (`approved`, `vetoed`, `post_hoc_regret`), outputting `vetoProbability`, `expectedRegret`, human-readable `factorBreakdown`, and a recommended action (`proceed_autonomous` vs `ask_owner`), with owner-configurable floors (`enforceHardFloors: false` by default via `@open-instinct/owner-policy`).
