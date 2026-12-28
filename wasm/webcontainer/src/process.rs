use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProcessStatus {
    Running,
    Exited,
    Killed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessRecord {
    pub pid: u32,
    pub ppid: u32,
    pub command: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: BTreeMap<String, String>,
    pub status: ProcessStatus,
    pub exit_code: Option<i32>,
    pub started_at_ms: u64,
    pub ended_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessOutputChunk {
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Default)]
pub struct ProcessTable {
    next_pid: u32,
    processes: HashMap<u32, ProcessRecord>,
    stdout_bufs: HashMap<u32, String>,
    stderr_bufs: HashMap<u32, String>,
}

impl ProcessTable {
    pub fn new() -> Self {
        Self {
            next_pid: 1,
            processes: HashMap::new(),
            stdout_bufs: HashMap::new(),
            stderr_bufs: HashMap::new(),
        }
    }

    pub fn spawn(
        &mut self,
        command: String,
        args: Vec<String>,
        cwd: String,
        env: BTreeMap<String, String>,
        ppid: u32,
        now_ms: u64,
    ) -> ProcessRecord {
        let pid = self.next_pid;
        self.next_pid = self.next_pid.saturating_add(1);
        let rec = ProcessRecord {
            pid,
            ppid,
            command,
            args,
            cwd,
            env,
            status: ProcessStatus::Running,
            exit_code: None,
            started_at_ms: now_ms,
            ended_at_ms: None,
        };
        self.processes.insert(pid, rec.clone());
        self.stdout_bufs.insert(pid, String::new());
        self.stderr_bufs.insert(pid, String::new());
        rec
    }

    pub fn push_stdout(&mut self, pid: u32, chunk: &str) {
        if let Some(buf) = self.stdout_bufs.get_mut(&pid) {
            buf.push_str(chunk);
        }
    }

    pub fn push_stderr(&mut self, pid: u32, chunk: &str) {
        if let Some(buf) = self.stderr_bufs.get_mut(&pid) {
            buf.push_str(chunk);
        }
    }

    pub fn drain_output(&mut self, pid: u32) -> ProcessOutputChunk {
        let stdout = self
            .stdout_bufs
            .get_mut(&pid)
            .map(std::mem::take)
            .unwrap_or_default();
        let stderr = self
            .stderr_bufs
            .get_mut(&pid)
            .map(std::mem::take)
            .unwrap_or_default();
        ProcessOutputChunk { stdout, stderr }
    }

    pub fn finish(&mut self, pid: u32, exit_code: i32, killed: bool, now_ms: u64) -> Option<ProcessRecord> {
        let rec = self.processes.get_mut(&pid)?;
        rec.status = if killed {
            ProcessStatus::Killed
        } else {
            ProcessStatus::Exited
        };
        rec.exit_code = Some(exit_code);
        rec.ended_at_ms = Some(now_ms);
        Some(rec.clone())
    }

    pub fn get(&self, pid: u32) -> Option<ProcessRecord> {
        self.processes.get(&pid).cloned()
    }

    pub fn list(&self) -> Vec<ProcessRecord> {
        let mut all: Vec<ProcessRecord> = self.processes.values().cloned().collect();
        all.sort_by_key(|p| p.pid);
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn process_lifecycle_and_stdio_work() {
        let mut table = ProcessTable::new();
        let proc = table.spawn(
            "node".to_string(),
            vec!["-v".to_string()],
            "/workspace".to_string(),
            BTreeMap::new(),
            0,
            100,
        );
        assert_eq!(proc.pid, 1);
        assert_eq!(proc.status, ProcessStatus::Running);

        table.push_stdout(proc.pid, "v22.0.0\n");
        let out = table.drain_output(proc.pid);
        assert_eq!(out.stdout, "v22.0.0\n");
        assert!(out.stderr.is_empty());

        let finished = table.finish(proc.pid, 0, false, 150).unwrap();
        assert_eq!(finished.status, ProcessStatus::Exited);
        assert_eq!(finished.exit_code, Some(0));
    }
}
