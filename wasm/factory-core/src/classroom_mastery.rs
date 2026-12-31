use serde::{Deserialize, Serialize};

const MS_PER_DAY: f64 = 86_400_000.0;
const MS_PER_HOUR: f64 = 3_600_000.0;
const RETENTION_REVIEW_THRESHOLD: f64 = 0.7;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ZpdBand {
    Low,
    Mid,
    High,
}

impl ZpdBand {
    pub fn from_mastery(mastery: f64) -> Self {
        if mastery < 0.35 {
            Self::Low
        } else if mastery < 0.70 {
            Self::Mid
        } else {
            Self::High
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Mid => "mid",
            Self::High => "high",
        }
    }

    pub fn directive(self) -> &'static str {
        match self {
            Self::Low => {
                "ZPD LOW (<0.35): Use a concise worked example grounded in the KB and keep prompts gentle and scaffolded."
            }
            Self::Mid => {
                "ZPD MID (0.35-0.70): Use Socratic hints and let Sam test the learner with a plausible misconception."
            }
            Self::High => {
                "ZPD HIGH (>=0.70): Reduce scaffolding and ask an extension, comparison, or transfer question."
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveMasteryRequest {
    pub raw_mastery: f64,
    #[serde(default = "default_stability")]
    pub stability_days: f64,
    #[serde(default)]
    pub last_reviewed_at: Option<u64>,
    pub now_ms: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveMasteryResult {
    pub effective_mastery: f64,
    pub retention: f64,
    pub days_elapsed: f64,
    pub is_due: bool,
    pub zpd_band: String,
    pub zpd_directive: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasteryTransitionRequest {
    pub current_mastery: f64,
    #[serde(default)]
    pub current_confidence: f64,
    #[serde(default = "default_stability")]
    pub current_stability: f64,
    #[serde(default)]
    pub current_attempts: u32,
    #[serde(default = "default_difficulty")]
    pub difficulty: f64,
    pub event: String,
    pub now_ms: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MasteryTransitionResult {
    pub mastery: f64,
    pub confidence: f64,
    pub stability: f64,
    pub attempts: u32,
    pub last_reviewed_at: u64,
    pub next_review_at: u64,
    pub delta: f64,
    pub zpd_band: String,
    pub zpd_directive: String,
}

fn default_stability() -> f64 {
    1.0
}

fn default_difficulty() -> f64 {
    0.5
}

fn clamp01(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    v.clamp(0.0, 1.0)
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// Computes dynamic Ebbinghaus forgetting-curve retention R(t) = e^(-dt / S)
/// without mutating stored raw mastery.
pub fn compute_effective_mastery(req: EffectiveMasteryRequest) -> EffectiveMasteryResult {
    let raw = clamp01(req.raw_mastery);
    let stability = if req.stability_days.is_finite() {
        req.stability_days.max(0.25)
    } else {
        1.0
    };

    let (days_elapsed, retention) = match req.last_reviewed_at {
        Some(last_ms) if req.now_ms > last_ms => {
            let days = (req.now_ms - last_ms) as f64 / MS_PER_DAY;
            let r = (-days / stability).exp().clamp(0.0, 1.0);
            (days, r)
        }
        _ => (0.0, 1.0),
    };

    let effective = clamp01(raw * retention);
    let is_due = req.last_reviewed_at.is_some()
        && raw > 0.0
        && (retention < RETENTION_REVIEW_THRESHOLD || effective < 0.5);
    let band = ZpdBand::from_mastery(effective);

    EffectiveMasteryResult {
        effective_mastery: round3(effective),
        retention: round3(retention),
        days_elapsed: round3(days_elapsed),
        is_due,
        zpd_band: band.as_str().to_string(),
        zpd_directive: band.directive().to_string(),
    }
}

/// Applies an AgentSchool-style deterministic state transition to concept mastery
/// and schedules the next spaced-repetition review via Ebbinghaus stability.
pub fn evaluate_mastery_transition(req: MasteryTransitionRequest) -> MasteryTransitionResult {
    let cur_m = clamp01(req.current_mastery);
    let cur_c = clamp01(req.current_confidence);
    let cur_s = if req.current_stability.is_finite() {
        req.current_stability.max(0.5)
    } else {
        1.0
    };
    let difficulty = clamp01(req.difficulty);
    let diff_scale = 1.2 - 0.4 * difficulty;

    let (m_delta, c_delta, next_s, count_attempt) = match req.event.as_str() {
        "misconception_resolved" => (
            0.24 * diff_scale,
            0.20,
            (cur_s * 1.6).max(cur_s + 0.9),
            true,
        ),
        "strong_explanation" => (
            0.18 * diff_scale,
            0.15,
            (cur_s * 1.4).max(cur_s + 0.6),
            true,
        ),
        "struggled" => (-0.06, -0.08, (cur_s * 0.85).max(0.5), true),
        "reflection_boost" => (0.06 * diff_scale, 0.05, cur_s + 0.35, false),
        _ => (0.08 * diff_scale, 0.06, cur_s + 0.25, true), // "learner_turn"
    };

    let next_m = clamp01(cur_m + m_delta);
    let next_c = clamp01(cur_c + c_delta);
    let clamped_s = next_s.clamp(0.5, 60.0);
    let next_attempts = if count_attempt {
        req.current_attempts.saturating_add(1)
    } else {
        req.current_attempts
    };

    // Days until R(t) = 0.7 -> t = -S * ln(0.7)
    let review_days = -clamped_s * RETENTION_REVIEW_THRESHOLD.ln();
    let review_ms = (review_days * MS_PER_DAY).max(MS_PER_HOUR).round() as u64;
    let next_review_at = req.now_ms.saturating_add(review_ms);
    let band = ZpdBand::from_mastery(next_m);

    MasteryTransitionResult {
        mastery: round3(next_m),
        confidence: round3(next_c),
        stability: round3(clamped_s),
        attempts: next_attempts,
        last_reviewed_at: req.now_ms,
        next_review_at,
        delta: round3(next_m - cur_m),
        zpd_band: band.as_str().to_string(),
        zpd_directive: band.directive().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ebbinghaus_decay_preserves_zero_and_decays_positive_mastery() {
        let now = 1_700_000_000_000u64;
        let fresh = compute_effective_mastery(EffectiveMasteryRequest {
            raw_mastery: 0.8,
            stability_days: 2.0,
            last_reviewed_at: Some(now),
            now_ms: now,
        });
        assert_eq!(fresh.effective_mastery, 0.8);
        assert_eq!(fresh.retention, 1.0);
        assert!(!fresh.is_due);
        assert_eq!(fresh.zpd_band, "high");

        let two_days = now + (2.0 * MS_PER_DAY) as u64;
        let decayed = compute_effective_mastery(EffectiveMasteryRequest {
            raw_mastery: 0.8,
            stability_days: 2.0,
            last_reviewed_at: Some(now),
            now_ms: two_days,
        });
        // R = e^(-1) ~= 0.368, effective ~= 0.294
        assert!((decayed.retention - 0.368).abs() < 0.01);
        assert!(decayed.is_due);
        assert_eq!(decayed.zpd_band, "low");
    }

    #[test]
    fn transitions_update_mastery_stability_and_zpd_bands() {
        let now = 1_700_000_000_000u64;
        let t1 = evaluate_mastery_transition(MasteryTransitionRequest {
            current_mastery: 0.2,
            current_confidence: 0.1,
            current_stability: 1.0,
            current_attempts: 1,
            difficulty: 0.5,
            event: "misconception_resolved".to_string(),
            now_ms: now,
        });
        assert!(t1.mastery > 0.4);
        assert!(t1.stability > 1.5);
        assert_eq!(t1.attempts, 2);
        assert_eq!(t1.zpd_band, "mid");
        assert!(t1.next_review_at > now);

        let t2 = evaluate_mastery_transition(MasteryTransitionRequest {
            current_mastery: t1.mastery,
            current_confidence: t1.confidence,
            current_stability: t1.stability,
            current_attempts: t1.attempts,
            difficulty: 0.5,
            event: "struggled".to_string(),
            now_ms: now + 1000,
        });
        assert!(t2.mastery < t1.mastery);
        assert!(t2.stability < t1.stability);
    }

    #[test]
    fn zpd_band_thresholds_match_spec() {
        assert_eq!(ZpdBand::from_mastery(0.0), ZpdBand::Low);
        assert_eq!(ZpdBand::from_mastery(0.349), ZpdBand::Low);
        assert_eq!(ZpdBand::from_mastery(0.35), ZpdBand::Mid);
        assert_eq!(ZpdBand::from_mastery(0.699), ZpdBand::Mid);
        assert_eq!(ZpdBand::from_mastery(0.70), ZpdBand::High);
        assert_eq!(ZpdBand::from_mastery(1.0), ZpdBand::High);
    }
}
