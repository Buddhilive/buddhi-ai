use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClassroomStage {
    Introduce,
    Explore,
    Practice,
    Reflect,
}

impl ClassroomStage {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "introduce" | "intro" => Some(Self::Introduce),
            "explore" | "discuss" => Some(Self::Explore),
            "practice" | "collaborate" => Some(Self::Practice),
            "reflect" | "quiz" => Some(Self::Reflect),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Introduce => "introduce",
            Self::Explore => "explore",
            Self::Practice => "practice",
            Self::Reflect => "reflect",
        }
    }

    pub fn next(self) -> Self {
        match self {
            Self::Introduce => Self::Explore,
            Self::Explore => Self::Practice,
            Self::Practice => Self::Reflect,
            Self::Reflect => Self::Reflect,
        }
    }

    pub fn suggested_moves(self) -> Vec<String> {
        match self {
            Self::Introduce => vec![
                "frame_key_concept".to_string(),
                "ask_prior_knowledge_check".to_string(),
            ],
            Self::Explore => vec![
                "ask_socratic_why".to_string(),
                "connect_to_kb_example".to_string(),
                "invite_peer_question".to_string(),
            ],
            Self::Practice => vec![
                "challenge_misconception".to_string(),
                "worked_example_hint".to_string(),
                "apply_concept".to_string(),
            ],
            Self::Reflect => vec![
                "summarize_takeaway".to_string(),
                "verify_misconception_resolved".to_string(),
                "preview_next_slide".to_string(),
            ],
        }
    }

    pub fn all_labels() -> Vec<String> {
        vec![
            "introduce".to_string(),
            "explore".to_string(),
            "practice".to_string(),
            "reflect".to_string(),
        ]
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassroomStageRequest {
    pub current_stage: String,
    #[serde(default)]
    pub stage_turns: usize,
    #[serde(default)]
    pub learner_turns_in_stage: usize,
    #[serde(default)]
    pub has_active_misconception: bool,
    #[serde(default)]
    pub misconception_resolved: bool,
    #[serde(default)]
    pub manual_target_stage: Option<String>,
    #[serde(default)]
    pub advance_hint: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClassroomStageResult {
    pub next_stage: String,
    pub changed: bool,
    pub reason: String,
    pub allowed_stages: Vec<String>,
    pub suggested_moves: Vec<String>,
}

pub fn evaluate_classroom_stage(req: ClassroomStageRequest) -> ClassroomStageResult {
    let current = ClassroomStage::parse(&req.current_stage).unwrap_or(ClassroomStage::Introduce);

    if let Some(target_raw) = req.manual_target_stage.as_deref() {
        if let Some(target) = ClassroomStage::parse(target_raw) {
            let changed = target != current;
            return ClassroomStageResult {
                next_stage: target.as_str().to_string(),
                changed,
                reason: if changed {
                    "manual_override".to_string()
                } else {
                    "manual_same_stage".to_string()
                },
                allowed_stages: ClassroomStage::all_labels(),
                suggested_moves: target.suggested_moves(),
            };
        }
    }

    let (next, reason) = match current {
        ClassroomStage::Introduce => {
            if req.learner_turns_in_stage >= 1 || req.advance_hint {
                (ClassroomStage::Explore, "introduce_complete")
            } else {
                (ClassroomStage::Introduce, "awaiting_learner_intro")
            }
        }
        ClassroomStage::Explore => {
            if req.learner_turns_in_stage >= 2 || (req.advance_hint && req.learner_turns_in_stage >= 1) {
                (ClassroomStage::Practice, "explore_threshold_met")
            } else {
                (ClassroomStage::Explore, "continuing_exploration")
            }
        }
        ClassroomStage::Practice => {
            if (req.misconception_resolved && req.learner_turns_in_stage >= 1)
                || req.learner_turns_in_stage >= 2
                || (!req.has_active_misconception && req.advance_hint)
            {
                (ClassroomStage::Reflect, "practice_complete")
            } else {
                (ClassroomStage::Practice, "continuing_practice")
            }
        }
        ClassroomStage::Reflect => (ClassroomStage::Reflect, "terminal_stage"),
    };

    ClassroomStageResult {
        next_stage: next.as_str().to_string(),
        changed: next != current,
        reason: reason.to_string(),
        allowed_stages: ClassroomStage::all_labels(),
        suggested_moves: next.suggested_moves(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_req(stage: &str) -> ClassroomStageRequest {
        ClassroomStageRequest {
            current_stage: stage.to_string(),
            stage_turns: 0,
            learner_turns_in_stage: 0,
            has_active_misconception: false,
            misconception_resolved: false,
            manual_target_stage: None,
            advance_hint: false,
        }
    }

    #[test]
    fn manual_override_jumps_immediately() {
        let mut req = base_req("introduce");
        req.manual_target_stage = Some("reflect".to_string());
        let res = evaluate_classroom_stage(req);
        assert_eq!(res.next_stage, "reflect");
        assert!(res.changed);
        assert_eq!(res.reason, "manual_override");
    }

    #[test]
    fn introduce_advances_after_first_learner_turn() {
        let mut req = base_req("introduce");
        req.learner_turns_in_stage = 1;
        let res = evaluate_classroom_stage(req);
        assert_eq!(res.next_stage, "explore");
        assert!(res.changed);
    }

    #[test]
    fn practice_advances_early_when_misconception_resolved() {
        let mut req = base_req("practice");
        req.has_active_misconception = true;
        req.misconception_resolved = true;
        req.learner_turns_in_stage = 1;
        let res = evaluate_classroom_stage(req);
        assert_eq!(res.next_stage, "reflect");
        assert!(res.changed);
        assert_eq!(res.reason, "practice_complete");
    }

    #[test]
    fn reflect_is_terminal() {
        let mut req = base_req("reflect");
        req.learner_turns_in_stage = 10;
        req.advance_hint = true;
        let res = evaluate_classroom_stage(req);
        assert_eq!(res.next_stage, "reflect");
        assert!(!res.changed);
        assert_eq!(res.reason, "terminal_stage");
    }
}
