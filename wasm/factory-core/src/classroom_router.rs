use serde::{Deserialize, Serialize};

use crate::classroom_fsm::ClassroomStage;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerCounts {
    #[serde(default)]
    pub teacher: usize,
    #[serde(default)]
    pub peer_inquisitive: usize,
    #[serde(default)]
    pub peer_misconception: usize,
    #[serde(default)]
    pub learner: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextSpeakerRequest {
    pub stage: String,
    #[serde(default)]
    pub learner_message: String,
    #[serde(default)]
    pub speaker_counts: SpeakerCounts,
    #[serde(default)]
    pub last_speaker: Option<String>,
    #[serde(default)]
    pub has_active_misconception: bool,
    #[serde(default)]
    pub misconception_resolved: bool,
    #[serde(default)]
    pub silence_ms: Option<u64>,
    #[serde(default)]
    pub inactivity_nudge_sent: bool,
    #[serde(default)]
    pub zpd_band: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NextSpeakerResult {
    pub speaker: String,
    pub speaker_label: String,
    pub reason: String,
    pub should_trigger: bool,
    pub detected_mention: Option<String>,
    pub cleaned_message: String,
}

fn speaker_label(speaker: &str) -> &'static str {
    match speaker {
        "peer_inquisitive" => "Alex",
        "peer_misconception" => "Sam",
        _ => "Teacher",
    }
}

fn parse_mention(message: &str) -> (Option<String>, String) {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return (None, String::new());
    }

    let aliases: &[(&str, &str)] = &[
        ("@teacher", "teacher"),
        ("@prof", "teacher"),
        ("@alex", "peer_inquisitive"),
        ("@inquisitive", "peer_inquisitive"),
        ("@peera", "peer_inquisitive"),
        ("@sam", "peer_misconception"),
        ("@skeptic", "peer_misconception"),
        ("@misconception", "peer_misconception"),
        ("@peerb", "peer_misconception"),
    ];

    let lower = trimmed.to_ascii_lowercase();
    for (token, role) in aliases {
        if let Some(idx) = lower.find(token) {
            let after_idx = idx + token.len();
            let boundary_before = idx == 0 || !trimmed.as_bytes()[idx - 1].is_ascii_alphanumeric();
            let boundary_after = after_idx >= trimmed.len()
                || !trimmed.as_bytes()[after_idx].is_ascii_alphanumeric();
            if boundary_before && boundary_after {
                let mut cleaned = String::with_capacity(trimmed.len());
                cleaned.push_str(&trimmed[..idx]);
                cleaned.push_str(&trimmed[after_idx..]);
                let normalized = cleaned
                    .trim()
                    .trim_start_matches([',', ':', '-', '—'])
                    .trim()
                    .to_string();
                let final_msg = if normalized.is_empty() {
                    trimmed.to_string()
                } else {
                    normalized
                };
                return (Some((*role).to_string()), final_msg);
            }
        }
    }

    (None, trimmed.to_string())
}

fn pick_least_used<'a>(
    candidates: &[(&'a str, usize)],
    last_speaker: Option<&str>,
) -> &'a str {
    let filtered: Vec<(&str, usize)> = candidates
        .iter()
        .copied()
        .filter(|(role, _)| last_speaker != Some(*role))
        .collect();
    let pool = if filtered.is_empty() {
        candidates
    } else {
        &filtered
    };
    pool.iter()
        .min_by_key(|(_, count)| *count)
        .map(|(role, _)| *role)
        .unwrap_or("teacher")
}

pub fn route_next_speaker(req: NextSpeakerRequest) -> NextSpeakerResult {
    let stage = ClassroomStage::parse(&req.stage).unwrap_or(ClassroomStage::Introduce);
    let last = req.last_speaker.as_deref();

    // Handle MathVC-style inactivity silence timer (15s peer nudge, 60s teacher check-in).
    if let Some(silence_ms) = req.silence_ms {
        if req.inactivity_nudge_sent {
            return NextSpeakerResult {
                speaker: "teacher".to_string(),
                speaker_label: "Teacher".to_string(),
                reason: "nudge_already_sent".to_string(),
                should_trigger: false,
                detected_mention: None,
                cleaned_message: String::new(),
            };
        }
        if silence_ms >= 60_000 {
            return NextSpeakerResult {
                speaker: "teacher".to_string(),
                speaker_label: "Teacher".to_string(),
                reason: "inactivity_teacher_checkin".to_string(),
                should_trigger: true,
                detected_mention: None,
                cleaned_message: String::new(),
            };
        }
        if silence_ms >= 15_000 {
            let chosen = if req.has_active_misconception && !req.misconception_resolved {
                "peer_misconception"
            } else {
                "peer_inquisitive"
            };
            return NextSpeakerResult {
                speaker: chosen.to_string(),
                speaker_label: speaker_label(chosen).to_string(),
                reason: "inactivity_peer_nudge".to_string(),
                should_trigger: true,
                detected_mention: None,
                cleaned_message: String::new(),
            };
        }
        return NextSpeakerResult {
            speaker: "teacher".to_string(),
            speaker_label: "Teacher".to_string(),
            reason: "below_threshold".to_string(),
            should_trigger: false,
            detected_mention: None,
            cleaned_message: String::new(),
        };
    }

    // Explicit @mention routing takes highest precedence.
    let (mention, cleaned_message) = parse_mention(&req.learner_message);
    if let Some(target_role) = mention {
        return NextSpeakerResult {
            speaker: target_role.clone(),
            speaker_label: speaker_label(&target_role).to_string(),
            reason: "mention".to_string(),
            should_trigger: true,
            detected_mention: Some(target_role),
            cleaned_message,
        };
    }

    // Deterministic stage-aware speaker routing.
    let (chosen, reason) = match stage {
        ClassroomStage::Introduce => {
            if last == Some("teacher") && req.speaker_counts.peer_inquisitive == 0 {
                ("peer_inquisitive", "intro_peer_icebreaker")
            } else {
                ("teacher", "stage_default")
            }
        }
        ClassroomStage::Explore => {
            if req.zpd_band.as_deref() == Some("low") && req.speaker_counts.teacher <= 1 {
                ("teacher", "zpd_worked_example")
            } else if req.has_active_misconception
                && !req.misconception_resolved
                && req.speaker_counts.peer_misconception == 0
            {
                ("peer_misconception", "misconception_intro")
            } else {
                let pick = pick_least_used(
                    &[
                        ("peer_inquisitive", req.speaker_counts.peer_inquisitive),
                        ("peer_misconception", req.speaker_counts.peer_misconception),
                        ("teacher", req.speaker_counts.teacher),
                    ],
                    last,
                );
                (pick, "turn_balance")
            }
        }
        ClassroomStage::Practice => {
            if req.has_active_misconception
                && !req.misconception_resolved
                && last != Some("peer_misconception")
            {
                ("peer_misconception", "misconception_challenge")
            } else if last == Some("peer_misconception") {
                ("teacher", "misconception_verify")
            } else {
                let pick = pick_least_used(
                    &[
                        ("teacher", req.speaker_counts.teacher),
                        ("peer_inquisitive", req.speaker_counts.peer_inquisitive),
                    ],
                    last,
                );
                (pick, "turn_balance")
            }
        }
        ClassroomStage::Reflect => {
            if last == Some("teacher")
                && req.speaker_counts.peer_inquisitive < req.speaker_counts.teacher
            {
                ("peer_inquisitive", "reflect_peer_summary")
            } else {
                ("teacher", "stage_default")
            }
        }
    };

    NextSpeakerResult {
        speaker: chosen.to_string(),
        speaker_label: speaker_label(chosen).to_string(),
        reason: reason.to_string(),
        should_trigger: true,
        detected_mention: None,
        cleaned_message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_req(stage: &str, msg: &str) -> NextSpeakerRequest {
        NextSpeakerRequest {
            stage: stage.to_string(),
            learner_message: msg.to_string(),
            speaker_counts: SpeakerCounts::default(),
            last_speaker: None,
            has_active_misconception: false,
            misconception_resolved: false,
            silence_ms: None,
            inactivity_nudge_sent: false,
            zpd_band: None,
        }
    }

    #[test]
    fn mention_routes_directly_and_cleans_text() {
        let req = base_req("introduce", "@Sam, why do you think that?");
        let res = route_next_speaker(req);
        assert_eq!(res.speaker, "peer_misconception");
        assert_eq!(res.speaker_label, "Sam");
        assert_eq!(res.reason, "mention");
        assert_eq!(res.cleaned_message, "why do you think that?");
    }

    #[test]
    fn explore_triggers_sam_for_unresolved_misconception() {
        let mut req = base_req("explore", "Tell me more about this.");
        req.has_active_misconception = true;
        let res = route_next_speaker(req);
        assert_eq!(res.speaker, "peer_misconception");
        assert_eq!(res.reason, "misconception_intro");
    }

    #[test]
    fn silence_timers_respect_15s_and_60s_thresholds() {
        let mut req = base_req("explore", "");
        req.silence_ms = Some(10_000);
        assert!(!route_next_speaker(req.clone()).should_trigger);

        req.silence_ms = Some(16_000);
        let peer_res = route_next_speaker(req.clone());
        assert!(peer_res.should_trigger);
        assert_eq!(peer_res.speaker, "peer_inquisitive");
        assert_eq!(peer_res.reason, "inactivity_peer_nudge");

        req.silence_ms = Some(61_000);
        let teacher_res = route_next_speaker(req.clone());
        assert!(teacher_res.should_trigger);
        assert_eq!(teacher_res.speaker, "teacher");
        assert_eq!(teacher_res.reason, "inactivity_teacher_checkin");

        req.inactivity_nudge_sent = true;
        assert!(!route_next_speaker(req).should_trigger);
    }
}
