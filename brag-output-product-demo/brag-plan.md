# Brag Plan — Perpetua Product Flow Demo (`brag-output-product-demo`)

## 9-Question Rubric
1. **What is the product?** Perpetua's live claim lifecycle on NEAR: trading `YES`/`NO` shares on an AMM, reading confidence-highlighted encyclopedia prose, escalating with a NEAR bond, receiving a 3/3 TEE-attested AI jury verdict, and settling on-chain.
2. **Who is it for?** Technical judges, DeFi/prediction-market users, and developers evaluating the end-to-end UX of Perpetua.
3. **What is the core tension?** How does a user go from a contested claim to a verifiable, contract-enforced settlement without trusting a centralized admin?
4. **What is the tone?** `default` — crisp, high-signal product walkthrough. Authentic Perpetua dark UI cards, simulated cursor/button interactions, tabular numbers ticking smoothly.
5. **What is the aspect ratio and duration?** `1920x1080` landscape, `20.5s` (`615` frames at `30fps`).
6. **What actual UI / copy is shown?**
   - Claim #4: `NEAR Intents Verifier contract (intents.near) had zero critical unresolved findings at public release`
   - Trade widget action: `+1.0 Ⓝ YES` -> implied probability climbs `76.0% -> 82.4%`
   - Confidence-highlighted encyclopedia sentence (`76%+` emerald confidence badge)
   - Escalation panel: `Escalate (0.05 Ⓝ Bond)` -> status changes `Open -> Escalated`
   - Jury verdict: `3 / 3 Models · YES` + `NEAR AI Cloud TEE` + `Ed25519 Attested`
   - Settlement: `Challenge Window Closed -> Settled · Next Epoch Open`
7. **What is the visual centerpiece?** A crisp 2-column Perpetua claim workspace mockup (`ConfidenceArticle` + `ProbabilityBar` on the left, `TradeWidget` / `EscalatePanel` / `ResolutionRecord` on the right) with animated state transitions.
8. **What is the audio direction?**
   - Music: `assets/music/happy-beats-business-moves-vol-10-by-ende-dot-app.mp3` (109.96 BPM, subtle bed).
   - SFX: `assets/sfx/click_003.ogg` on simulated button clicks (`+1.0 Ⓝ YES`, `Escalate`, `Settle`), `assets/sfx/switch_007.ogg` on status pill transitions, `assets/sfx/impactSoft_medium_004.ogg` on section shift, `assets/sfx/impactBell_heavy_003.ogg` on `Settled` payoff at `18.01s`.
9. **What is the final call to action?** `PERPETUA` · `Claim -> Market -> TEE Jury -> On-Chain Settlement.`

## Beat-by-Beat Storyboard (20.5s @ 30fps)
- **Beat 1 (0.0s – 3.0s) — Claim #4 Opens:** Perpetua Claim #4 header appears with `Open` badge, `audit_status` tag, and initial probability bar at `76.0% YES`.
- **Beat 2 (3.0s – 7.5s) — Trading on the AMM:** Right-side `TradeWidget` highlights `Buy YES`, amount `1.0 Ⓝ`, button clicks (`click_003`), probability bar and price chart animate smoothly from `76.0%` to `82.4%`.
- **Beat 3 (7.5s – 11.5s) — Confidence-Highlighted Article & Escalation:** Left-side `ConfidenceArticle` illuminates sentence-level emerald confidence highlights; user clicks `Escalate · 0.05 Ⓝ Bond`, status badge switches to amber `Escalated`.
- **Beat 4 (11.5s – 16.5s) — Confidential TEE AI Jury:** `ResolutionRecord` panel reveals 3 independent models voting `YES (3/3)` inside `NEAR AI Cloud TEE` with `Ed25519` signature hash and challenge window countdown.
- **Beat 5 (16.5s – 20.5s) — On-Chain Settlement & Next Epoch (payoff on 18.01s strong beat):** `Settle & Open Next Epoch` triggers `Settled` emerald badge, collateral payout unlocked, and clean `PERPETUA` outro lockup.

