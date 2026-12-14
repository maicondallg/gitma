pub mod auth;
pub mod diff;
pub mod history;
pub mod operations;
pub mod runner;
pub mod status;

use crate::domain::*;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Git service backed by the installed `git` executable.
#[derive(Clone, Debug)]
pub struct GitRepository {
    context: RepoContext,
    git_dir: OnceLock<PathBuf>,
}
impl GitRepository {
    pub fn open(path: impl AsRef<Path>) -> GitResult<Self> {
        let p = path.as_ref().canonicalize().map_err(|e| GitError {
            category: GitErrorCategory::Io,
            message: "Não foi possível abrir o caminho".into(),
            details: Some(e.to_string()),
        })?;
        let dot_git = p.join(".git");
        if dot_git.is_dir() && dot_git.join("HEAD").is_file() {
            let git_dir = OnceLock::new();
            let _ = git_dir.set(dot_git);
            return Ok(Self {
                context: RepoContext {
                    root: p,
                    generation: 0,
                },
                git_dir,
            });
        }
        let root = path_from_git_output(runner::read(&p, &["rev-parse", "--show-toplevel"])?)?;
        let git_dir = OnceLock::new();
        let root_dot_git = root.join(".git");
        if root_dot_git.is_dir() && root_dot_git.join("HEAD").is_file() {
            let _ = git_dir.set(root_dot_git);
        }
        Ok(Self {
            context: RepoContext {
                root,
                generation: 0,
            },
            git_dir,
        })
    }
    pub fn from_context(context: RepoContext) -> Self {
        Self {
            context,
            git_dir: OnceLock::new(),
        }
    }
    fn read_head_symbolic_ref(&self) -> Option<String> {
        if let Ok(git_dir) = self.git_dir() {
            if let Ok(head_raw) = std::fs::read_to_string(git_dir.join("HEAD")) {
                let trimmed = head_raw.trim();
                return trimmed.strip_prefix("ref: ").map(|r| r.trim().to_owned());
            }
        }
        runner::read(&self.context.root, &["symbolic-ref", "-q", "HEAD"])
            .ok()
            .map(|bytes| String::from_utf8_lossy(&bytes).trim().to_owned())
            .filter(|s| !s.is_empty())
    }
    fn has_stash_ref(&self) -> bool {
        let Ok(git_dir) = self.git_dir() else {
            return true;
        };
        if git_dir.join("refs/stash").is_file() || git_dir.join("logs/refs/stash").is_file() {
            return true;
        }
        if let Ok(packed) = std::fs::read_to_string(git_dir.join("packed-refs")) {
            if packed.contains("refs/stash") {
                return true;
            }
        }
        false
    }
    fn head_commit_exists_fast(&self) -> bool {
        if let Ok(git_dir) = self.git_dir() {
            if let Ok(head_raw) = std::fs::read_to_string(git_dir.join("HEAD")) {
                let trimmed = head_raw.trim();
                if let Some(sym) = trimmed.strip_prefix("ref: ").map(str::trim) {
                    if git_dir.join(sym).is_file() {
                        return true;
                    }
                    if let Ok(packed) = std::fs::read_to_string(git_dir.join("packed-refs")) {
                        if packed.lines().any(|line| {
                            !line.starts_with('#')
                                && !line.starts_with('^')
                                && line.split_whitespace().nth(1) == Some(sym)
                        }) {
                            return true;
                        }
                    }
                    return false;
                } else if trimmed.len() >= 40 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return true;
                }
            }
        }
        runner::read(&self.context.root, &["rev-parse", "--verify", "HEAD"]).is_ok()
    }
    pub fn snapshot(&self) -> GitResult<RepoSnapshot> {
        let raw = runner::read(
            &self.context.root,
            &[
                "status",
                "--porcelain=v2",
                "--show-stash",
                "--branch",
                "--untracked-files=all",
                "-z",
            ],
        )?;
        let parsed = status::parse_porcelain_v2_z(&raw);
        let mut staged = parsed.staged;
        let mut unstaged = parsed.unstaged;
        let conflicted = parsed.conflicted;

        let need_staged_numstat = !staged.is_empty();
        let need_unstaged_numstat = unstaged.iter().any(|f| f.status != FileStatus::Untracked);

        let (staged_numstat, unstaged_numstat) = std::thread::scope(|scope| {
            let staged_task = need_staged_numstat.then(|| {
                scope.spawn(|| {
                    runner::read(
                        &self.context.root,
                        &["diff", "--cached", "--numstat", "-M", "-z"],
                    )
                    .ok()
                })
            });
            let unstaged_res = if need_unstaged_numstat {
                runner::read(&self.context.root, &["diff", "--numstat", "-M", "-z"]).ok()
            } else {
                None
            };
            (
                staged_task.and_then(|t| t.join().expect("staged numstat panicked")),
                unstaged_res,
            )
        });

        if let Some(staged_numstat) = staged_numstat {
            let numstat_map = status::parse_numstat_z(&staged_numstat);
            for f in &mut staged {
                if let Some(stat) = numstat_map
                    .get(&f.path)
                    .or_else(|| f.old_path.as_ref().and_then(|op| numstat_map.get(op)))
                {
                    f.insertions = stat.insertions;
                    f.deletions = stat.deletions;
                    f.is_binary = stat.is_binary;
                }
            }
        }

        if !unstaged.is_empty() {
            let numstat_map = unstaged_numstat
                .as_deref()
                .map(status::parse_numstat_z)
                .unwrap_or_default();
            let mut untracked_inspected = 0;
            for f in &mut unstaged {
                if let Some(stat) = numstat_map
                    .get(&f.path)
                    .or_else(|| f.old_path.as_ref().and_then(|op| numstat_map.get(op)))
                {
                    f.insertions = stat.insertions;
                    f.deletions = stat.deletions;
                    f.is_binary = stat.is_binary;
                } else if f.status == FileStatus::Untracked && untracked_inspected < 20 {
                    untracked_inspected += 1;
                    let full_path = self.context.root.join(&f.path);
                    if let Ok(metadata) = std::fs::metadata(&full_path) {
                        if metadata.is_file() && metadata.len() <= diff::DEFAULT_MAX_BYTES as u64 {
                            if let Ok(content) = std::fs::read(&full_path) {
                                if !content.contains(&0) {
                                    let lines = content.iter().filter(|&&b| b == b'\n').count();
                                    f.insertions = Some(
                                        lines
                                            + if !content.is_empty() && !content.ends_with(b"\n") {
                                                1
                                            } else {
                                                0
                                            },
                                    );
                                    f.deletions = Some(0);
                                } else {
                                    f.is_binary = true;
                                }
                            }
                        }
                    }
                }
            }
        }
        let in_progress = self
            .git_dir()
            .ok()
            .as_deref()
            .and_then(operations::detect_in_progress);
        Ok(RepoSnapshot {
            branch: parsed.branch,
            upstream: parsed.upstream,
            ahead: parsed.ahead,
            behind: parsed.behind,
            stash_count: parsed.stash_count,
            staged,
            unstaged,
            conflicted,
            in_progress,
        })
    }
    pub fn history(&self, page_no: usize, page_size: usize) -> GitResult<HistoryPage> {
        self.history_scoped(page_no, page_size, true)
    }
    pub fn history_scoped(
        &self,
        page_no: usize,
        page_size: usize,
        all_branches: bool,
    ) -> GitResult<HistoryPage> {
        let mut cursor = history::HistoryCursor::default();
        if !self.has_stash_ref() {
            cursor.raw_offset = page_no.saturating_mul(page_size);
        } else {
            // Random access must count visible commits. The desktop backend
            // retains its cursor across requests, so it never replays pages.
            for _ in 0..page_no {
                if !cursor.next(self, page_size, all_branches)?.has_more {
                    return Ok(history::page(Vec::new(), page_size));
                }
            }
        }
        cursor.next(self, page_size, all_branches)
    }
    pub fn diff_local(&self, path: Option<&Path>, staged: bool) -> GitResult<FileDiff> {
        self.diff_local_paths(path, staged)
    }
    pub fn diff_selection(&self, selection: &FileSelection) -> GitResult<FileDiff> {
        let paths = selection
            .old_path
            .iter()
            .chain(std::iter::once(&selection.path))
            .map(PathBuf::as_path);
        match &selection.context {
            SelectionContext::LocalChanges => {
                self.diff_local_paths(paths, selection.area == FileArea::Staged)
            }
            SelectionContext::Commit { oid } => self.diff_commit_paths(oid, paths),
        }
    }

    fn diff_local_paths<'a>(
        &self,
        paths: impl IntoIterator<Item = &'a Path>,
        staged: bool,
    ) -> GitResult<FileDiff> {
        let mut args: Vec<&std::ffi::OsStr> = if staged {
            vec![
                std::ffi::OsStr::new("diff"),
                std::ffi::OsStr::new("--cached"),
                std::ffi::OsStr::new("--no-ext-diff"),
                std::ffi::OsStr::new("--"),
            ]
        } else {
            vec![
                std::ffi::OsStr::new("diff"),
                std::ffi::OsStr::new("--no-ext-diff"),
                std::ffi::OsStr::new("--"),
            ]
        };
        let owned: Vec<OsString> = paths
            .into_iter()
            .map(|value| value.as_os_str().to_owned())
            .collect();
        for value in &owned {
            args.push(value.as_os_str());
        }
        let parsed = diff::parse(
            &runner::read_os(&self.context.root, &args)?,
            diff::DEFAULT_MAX_BYTES,
        )?;
        if !staged && matches!(&parsed, FileDiff::Text { lines, .. } if lines.is_empty()) {
            if let Some(relative) = owned.first().map(PathBuf::from) {
                let is_untracked = runner::read_os(
                    &self.context.root,
                    &[
                        std::ffi::OsStr::new("ls-files"),
                        std::ffi::OsStr::new("--others"),
                        std::ffi::OsStr::new("--exclude-standard"),
                        std::ffi::OsStr::new("-z"),
                        std::ffi::OsStr::new("--"),
                        relative.as_os_str(),
                    ],
                )
                .is_ok_and(|out| !out.is_empty());
                if is_untracked {
                    return diff::untracked(
                        &self.context.root.join(relative),
                        diff::DEFAULT_MAX_BYTES,
                    );
                }
            }
        }
        Ok(parsed)
    }
    pub fn diff_commit(&self, oid: &str, path: Option<&Path>) -> GitResult<FileDiff> {
        self.diff_commit_paths(oid, path)
    }

    fn diff_commit_paths<'a>(
        &self,
        oid: &str,
        paths: impl IntoIterator<Item = &'a Path>,
    ) -> GitResult<FileDiff> {
        // --root compares a root commit with the empty tree.  Explicit merge
        // mode makes a merge compare only with its first parent.
        let mut args = vec![
            std::ffi::OsStr::new("diff-tree"),
            std::ffi::OsStr::new("--root"),
            std::ffi::OsStr::new("--diff-merges=first-parent"),
            std::ffi::OsStr::new("-p"),
            std::ffi::OsStr::new("--no-ext-diff"),
            std::ffi::OsStr::new(oid),
            std::ffi::OsStr::new("--"),
        ];
        let owned: Vec<OsString> = paths
            .into_iter()
            .map(|value| value.as_os_str().to_owned())
            .collect();
        for value in &owned {
            args.push(value.as_os_str());
        }
        let mut raw = runner::read_os(&self.context.root, &args)?;
        if (raw.is_empty() || owned.is_empty()) && self.has_stash_ref() {
            if let Some(u_oid) = stash_untracked_parent(&self.context.root, oid) {
                let mut u_args = vec![
                    std::ffi::OsStr::new("diff-tree"),
                    std::ffi::OsStr::new("--root"),
                    std::ffi::OsStr::new("-p"),
                    std::ffi::OsStr::new("--no-ext-diff"),
                    std::ffi::OsStr::new(&u_oid),
                    std::ffi::OsStr::new("--"),
                ];
                for value in &owned {
                    u_args.push(value.as_os_str());
                }
                if let Ok(u_raw) = runner::read_os(&self.context.root, &u_args) {
                    raw.extend_from_slice(&u_raw);
                }
            }
        }
        diff::parse(&raw, diff::DEFAULT_MAX_BYTES)
    }
    pub fn files_for_commit(&self, oid: &str) -> GitResult<Vec<ChangedFile>> {
        self.files_for_commit_with_parents(oid, None)
    }
    pub fn files_for_commit_with_parents(
        &self,
        oid: &str,
        known_parents: Option<&[String]>,
    ) -> GitResult<Vec<ChangedFile>> {
        let may_have_stash_untracked = known_parents.is_none_or(|p| p.len() >= 3);
        let (raw, untracked_parent) = if may_have_stash_untracked && self.has_stash_ref() {
            std::thread::scope(|scope| {
                let untracked_parent =
                    scope.spawn(|| stash_untracked_parent(&self.context.root, oid));
                let combined = runner::read(
                    &self.context.root,
                    &[
                        "diff-tree",
                        "--root",
                        "--diff-merges=first-parent",
                        "--no-commit-id",
                        "--raw",
                        "--numstat",
                        "-M",
                        "-C",
                        "-r",
                        "-z",
                        oid,
                    ],
                );
                (
                    combined,
                    untracked_parent
                        .join()
                        .expect("untracked parent reader panicked"),
                )
            })
        } else {
            let combined = runner::read(
                &self.context.root,
                &[
                    "diff-tree",
                    "--root",
                    "--diff-merges=first-parent",
                    "--no-commit-id",
                    "--raw",
                    "--numstat",
                    "-M",
                    "-C",
                    "-r",
                    "-z",
                    oid,
                ],
            );
            (combined, None)
        };
        let raw = raw?;
        let mut files = status::parse_diff_tree_raw_numstat_z(&raw);

        if let Some(u_oid) = untracked_parent {
            let u_files = files_for_untracked_stash_parent(&self.context.root, &u_oid);
            for uf in u_files {
                if !files.iter().any(|existing| existing.path == uf.path) {
                    files.push(uf);
                }
            }
        }

        Ok(files)
    }
    pub fn file_change_for_commit(&self, oid: &str, path: &Path) -> GitResult<Option<ChangedFile>> {
        // History previews only need the path and rename status. Avoid the
        // numstat scan used by the full commit file list.
        let raw = runner::read(
            &self.context.root,
            &[
                "diff-tree",
                "--root",
                "--diff-merges=first-parent",
                "--no-commit-id",
                "--name-status",
                "-M",
                "-r",
                "-z",
                oid,
            ],
        )?;
        if let Some(found) = status::parse_commit_names(&raw)
            .into_iter()
            .find(|file| file.path == path)
        {
            return Ok(Some(found));
        }
        if self.has_stash_ref() {
            if let Some(u_oid) = stash_untracked_parent(&self.context.root, oid) {
                let u_raw = runner::read(
                    &self.context.root,
                    &[
                        "diff-tree",
                        "--root",
                        "--no-commit-id",
                        "--name-status",
                        "-r",
                        "-z",
                        &u_oid,
                    ],
                )?;
                return Ok(status::parse_commit_names(&u_raw)
                    .into_iter()
                    .find(|file| file.path == path));
            }
        }
        Ok(None)
    }
    pub fn files_between_commits(
        &self,
        base_oid: &str,
        target_oid: &str,
    ) -> GitResult<Vec<ChangedFile>> {
        let (raw, target_untracked) = if self.has_stash_ref() {
            std::thread::scope(|scope| {
                let target_untracked =
                    scope.spawn(|| stash_untracked_parent(&self.context.root, target_oid));
                let combined = runner::read(
                    &self.context.root,
                    &[
                        "diff-tree",
                        "--no-commit-id",
                        "--raw",
                        "--numstat",
                        "-M",
                        "-C",
                        "-r",
                        "-z",
                        base_oid.trim(),
                        target_oid.trim(),
                    ],
                );
                (
                    combined,
                    target_untracked
                        .join()
                        .expect("target untracked parent reader panicked"),
                )
            })
        } else {
            let combined = runner::read(
                &self.context.root,
                &[
                    "diff-tree",
                    "--no-commit-id",
                    "--raw",
                    "--numstat",
                    "-M",
                    "-C",
                    "-r",
                    "-z",
                    base_oid.trim(),
                    target_oid.trim(),
                ],
            );
            (combined, None)
        };
        let raw = raw?;
        let mut files = status::parse_diff_tree_raw_numstat_z(&raw);

        if let Some(u_oid) = target_untracked {
            let u_files = files_for_untracked_stash_parent(&self.context.root, &u_oid);
            for uf in u_files {
                if !files.iter().any(|existing| existing.path == uf.path) {
                    files.push(uf);
                }
            }
        }

        Ok(files)
    }
    pub fn first_parent(&self, oid: &str) -> GitResult<Option<String>> {
        let raw = runner::read(&self.context.root, &["show", "-s", "--format=%P", oid])?;
        Ok(String::from_utf8_lossy(&raw)
            .split_whitespace()
            .next()
            .map(str::to_owned))
    }
    pub fn git_dir(&self) -> GitResult<PathBuf> {
        if let Some(dir) = self.git_dir.get() {
            return Ok(dir.clone());
        }
        let raw = runner::read(&self.context.root, &["rev-parse", "--git-dir"])?;
        let dir = path_from_git_output(raw)?;
        let resolved = if dir.is_absolute() {
            dir
        } else {
            self.context.root.join(dir)
        };
        let _ = self.git_dir.set(resolved.clone());
        Ok(resolved)
    }
    pub fn history_key(&self) -> GitResult<String> {
        use sha2::{Digest, Sha256};
        let mut data = runner::read(&self.context.root, &["show-ref", "--head", "--dereference"])
            .unwrap_or_default();
        // Dropping an older stash changes its reflog without moving refs/stash.
        if self.has_stash_ref() {
            data.extend(runner::read(
                &self.context.root,
                &["stash", "list", "--format=%H"],
            )?);
        }
        if let Some(sym_ref) = self.read_head_symbolic_ref() {
            data.extend(sym_ref.as_bytes());
            data.push(b'\n');
        }
        Ok(format!("{:x}", Sha256::digest(data)))
    }
    pub fn index_content(&self, path: &Path) -> GitResult<Option<Vec<u8>>> {
        self.show_spec(&index_spec(path))
    }
    pub fn revision_content(&self, revision: &str, path: &Path) -> GitResult<Option<Vec<u8>>> {
        let mut spec = OsString::from(revision);
        spec.push(":");
        spec.push(path.as_os_str());
        if let Some(bytes) = self.show_spec(&spec)? {
            return Ok(Some(bytes));
        }
        if revision != "HEAD" && self.has_stash_ref() {
            if let Some(u_oid) = stash_untracked_parent(&self.context.root, revision) {
                let mut u_spec = OsString::from(u_oid);
                u_spec.push(":");
                u_spec.push(path.as_os_str());
                return self.show_spec(&u_spec);
            }
        }
        Ok(None)
    }
    pub fn worktree_content(&self, path: &Path) -> GitResult<Option<Vec<u8>>> {
        let full = self.context.root.join(path);
        match std::fs::File::open(full) {
            Ok(mut file) => {
                use std::io::Read;
                let mut data = Vec::with_capacity(diff::DEFAULT_MAX_BYTES + 1);
                file.by_ref()
                    .take((diff::DEFAULT_MAX_BYTES + 1) as u64)
                    .read_to_end(&mut data)
                    .map_err(|error| GitError {
                        category: GitErrorCategory::Io,
                        message: "Não foi possível ler o arquivo".into(),
                        details: Some(error.to_string()),
                    })?;
                Ok(Some(data))
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(GitError {
                category: GitErrorCategory::Io,
                message: "Não foi possível ler o arquivo".into(),
                details: Some(error.to_string()),
            }),
        }
    }
    pub fn is_worktree_path_relevant(&self, path: &Path) -> bool {
        // `check-ignore` treats tracked paths as visible, even if an ignore
        // rule later matches them.  Event-driven checks are only used for
        // worktree watcher paths; no polling occurs.
        let tracked = runner::read_os(
            &self.context.root,
            &[
                std::ffi::OsStr::new("ls-files"),
                std::ffi::OsStr::new("--error-unmatch"),
                std::ffi::OsStr::new("--"),
                path.as_os_str(),
            ],
        )
        .is_ok();
        tracked
            || runner::read_os_no_literal(
                &self.context.root,
                &[
                    std::ffi::OsStr::new("check-ignore"),
                    std::ffi::OsStr::new("-q"),
                    std::ffi::OsStr::new("--"),
                    path.as_os_str(),
                ],
            )
            .is_err()
    }
    pub fn relevant_worktree_paths(&self) -> GitResult<Vec<PathBuf>> {
        let raw = runner::read(
            &self.context.root,
            &[
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
            ],
        )?;
        Ok(raw
            .split(|byte| *byte == 0)
            .filter(|path| !path.is_empty())
            .map(status::path_from_bytes)
            .collect())
    }
    pub fn repo_files(&self, commit_oid: Option<&str>) -> GitResult<Vec<RepoFileEntry>> {
        self.repo_files_with_parents(commit_oid, None)
    }
    pub fn repo_files_with_parents(
        &self,
        commit_oid: Option<&str>,
        known_parents: Option<&[String]>,
    ) -> GitResult<Vec<RepoFileEntry>> {
        if let Some(oid) = commit_oid {
            let raw = runner::read(
                &self.context.root,
                &["ls-tree", "-r", "--name-only", "-z", oid],
            )?;
            let mut files = raw
                .split(|byte| *byte == 0)
                .filter(|path| !path.is_empty())
                .map(|p| RepoFileEntry {
                    path: status::path_from_bytes(p)
                        .to_string_lossy()
                        .replace('\\', "/"),
                    is_tracked: true,
                })
                .collect::<Vec<_>>();
            let may_have_stash_untracked = known_parents.is_none_or(|p| p.len() >= 3);
            if may_have_stash_untracked && self.has_stash_ref() {
                if let Some(u_oid) = stash_untracked_parent(&self.context.root, oid) {
                    if let Ok(u_raw) = runner::read(
                        &self.context.root,
                        &["ls-tree", "-r", "--name-only", "-z", &u_oid],
                    ) {
                        for p in u_raw
                            .split(|byte| *byte == 0)
                            .filter(|path| !path.is_empty())
                        {
                            let path = status::path_from_bytes(p)
                                .to_string_lossy()
                                .replace('\\', "/");
                            if !files.iter().any(|existing| existing.path == path) {
                                files.push(RepoFileEntry {
                                    path,
                                    is_tracked: false,
                                });
                            }
                        }
                    }
                }
            }
            files.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(files)
        } else {
            let raw = runner::read(
                &self.context.root,
                &[
                    "ls-files",
                    "-t",
                    "--cached",
                    "--others",
                    "--exclude-standard",
                    "-z",
                ],
            )?;
            let mut files = Vec::new();
            for entry in raw.split(|byte| *byte == 0).filter(|p| !p.is_empty()) {
                if entry.len() >= 2 && entry[1] == b' ' {
                    let tag = entry[0];
                    let path_bytes = &entry[2..];
                    let is_tracked = tag != b'?';
                    let path = status::path_from_bytes(path_bytes)
                        .to_string_lossy()
                        .replace('\\', "/");
                    files.push(RepoFileEntry { path, is_tracked });
                }
            }
            files.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(files)
        }
    }
    fn show_spec(&self, spec: &OsString) -> GitResult<Option<Vec<u8>>> {
        match runner::read_os(
            &self.context.root,
            &[
                std::ffi::OsStr::new("show"),
                std::ffi::OsStr::new("--no-textconv"),
                std::ffi::OsStr::new("--format="),
                spec.as_os_str(),
            ],
        ) {
            Ok(data) => Ok(Some(data)),
            Err(error)
                if error.category == GitErrorCategory::Process
                    && error.details.as_deref().is_some_and(is_missing_path_error) =>
            {
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
    pub fn run_raw_git_command(&self, raw_command: &str) -> GitResult<String> {
        operations::run_raw_git_command(&self.context.root, raw_command)
    }
    pub fn stage(&self, path: &Path) -> GitResult<()> {
        operations::stage(&self.context.root, path)
    }
    pub fn unstage(&self, path: &Path) -> GitResult<()> {
        operations::unstage(&self.context.root, path)
    }
    pub fn stage_file(&self, file: &ChangedFile) -> GitResult<()> {
        operations::stage_file(&self.context.root, file)
    }
    pub fn stage_files(&self, files: &[ChangedFile]) -> GitResult<()> {
        operations::stage_files(&self.context.root, files)
    }
    pub fn unstage_file(&self, file: &ChangedFile) -> GitResult<()> {
        operations::unstage_file(&self.context.root, file)
    }
    pub fn unstage_files(&self, files: &[ChangedFile]) -> GitResult<()> {
        operations::unstage_files(&self.context.root, files)
    }
    pub fn unstage_all(&self) -> GitResult<()> {
        operations::unstage_all(&self.context.root)
    }
    pub fn commit(&self, message: &str) -> GitResult<String> {
        operations::commit(&self.context.root, message)
    }
    pub fn commit_amend(&self, message: &str) -> GitResult<String> {
        operations::commit_amend(&self.context.root, message)
    }
    pub fn fetch(&self) -> GitResult<()> {
        operations::fetch(&self.context.root)
    }
    pub fn pull(&self) -> GitResult<()> {
        operations::pull(&self.context.root)
    }
    pub fn pull_with_strategy(&self, strategy: Option<&str>) -> GitResult<()> {
        operations::pull_with_strategy(&self.context.root, strategy)
    }
    pub fn push(&self) -> GitResult<()> {
        operations::push(&self.context.root)
    }
    pub fn push_force_with_lease(&self) -> GitResult<()> {
        operations::push_force_with_lease(&self.context.root)
    }
    pub fn branch_refs(&self) -> GitResult<BranchRefs> {
        let output = runner::read(
            &self.context.root,
            &[
                "for-each-ref",
                "--sort=refname",
                "--format=%(refname)%09%(symref)%09%(upstream)",
                "refs/heads/",
                "refs/remotes/",
            ],
        )?;
        // Compare configured upstreams with the same ref snapshot. This doesn't
        // walk commits or treat branches that were never published as gone.
        let text = String::from_utf8_lossy(&output);
        let mut branches = BranchRefs::default();
        let mut remotes = std::collections::HashSet::new();
        for line in text.lines() {
            let Some((name, rest)) = line.split_once('\t') else {
                continue;
            };
            let Some((symbolic, upstream)) = rest.split_once('\t') else {
                continue;
            };
            if let Some(remote) = name.strip_prefix("refs/remotes/") {
                remotes.insert(remote);
            }
            if !symbolic.is_empty() {
                continue;
            }
            branches.refs.push(name.to_owned());
            if let (Some(local), Some(remote)) = (
                name.strip_prefix("refs/heads/"),
                upstream.strip_prefix("refs/remotes/"),
            ) {
                branches.gone.insert(local.to_owned(), remote.to_owned());
            }
        }
        branches
            .gone
            .retain(|_, remote| !remotes.contains(remote.as_str()));
        Ok(branches)
    }
    pub fn checkout_branch(&self, branch: &str) -> GitResult<()> {
        operations::checkout_branch(&self.context.root, branch)
    }
    pub fn create_branch(
        &self,
        name: &str,
        start_point: Option<&str>,
        checkout: bool,
    ) -> GitResult<()> {
        operations::create_branch(&self.context.root, name, start_point, checkout)
    }
    pub fn merge_branch(&self, branch: &str) -> GitResult<String> {
        operations::merge_branch(&self.context.root, branch)
    }
    pub fn merge_branch_with_strategy(
        &self,
        branch: &str,
        strategy: Option<&str>,
    ) -> GitResult<String> {
        operations::merge_branch_with_strategy(&self.context.root, branch, strategy)
    }
    pub fn delete_branch(&self, branch: &str, force: bool) -> GitResult<()> {
        operations::delete_branch(&self.context.root, branch, force)
    }
    pub fn stash_push(&self, message: Option<&str>, include_untracked: bool) -> GitResult<String> {
        operations::stash_push(&self.context.root, message, include_untracked)
    }
    pub fn stash_pop(&self, stash_ref: Option<&str>) -> GitResult<String> {
        operations::stash_pop(&self.context.root, stash_ref)
    }
    pub fn stash_apply(&self, stash_ref: Option<&str>) -> GitResult<String> {
        operations::stash_apply(&self.context.root, stash_ref)
    }
    pub fn stash_drop(&self, stash_ref: Option<&str>) -> GitResult<String> {
        operations::stash_drop(&self.context.root, stash_ref)
    }
    pub fn cherry_pick(&self, oid: &str) -> GitResult<String> {
        operations::cherry_pick(&self.context.root, oid)
    }
    pub fn delete_remote_branch(&self, full_ref: &str) -> GitResult<()> {
        operations::delete_remote_branch(&self.context.root, full_ref)
    }
    pub fn reset_head(&self, oid: &str, mode: &str) -> GitResult<String> {
        operations::reset_head(&self.context.root, oid, mode)
    }
    pub fn discard_file(&self, file: &ChangedFile) -> GitResult<()> {
        operations::discard_file(&self.context.root, file)
    }
    pub fn discard_files(&self, files: &[ChangedFile]) -> GitResult<()> {
        operations::discard_files(&self.context.root, files)
    }
    pub fn discard_all_unstaged(&self) -> GitResult<()> {
        operations::discard_all_unstaged(&self.context.root)
    }
    pub fn revert_commit(&self, oid: &str) -> GitResult<String> {
        operations::revert_commit(&self.context.root, oid)
    }
    pub fn create_tag(
        &self,
        name: &str,
        oid: Option<&str>,
        message: Option<&str>,
        force: bool,
    ) -> GitResult<String> {
        operations::create_tag(&self.context.root, name, oid, message, force)
    }
    pub fn delete_tag(
        &self,
        name: &str,
        delete_remote: bool,
        remote: Option<&str>,
    ) -> GitResult<()> {
        operations::delete_tag(&self.context.root, name, delete_remote, remote)
    }
    pub fn push_tag(&self, tag: &str, remote: Option<&str>, force: bool) -> GitResult<String> {
        operations::push_tag(&self.context.root, tag, remote, force)
    }
    pub fn rebase(&self, target: &str) -> GitResult<String> {
        operations::rebase(&self.context.root, target)
    }
    pub fn rebase_continue(&self) -> GitResult<String> {
        operations::rebase_continue(&self.context.root)
    }
    pub fn rebase_abort(&self) -> GitResult<String> {
        operations::rebase_abort(&self.context.root)
    }
    pub fn rebase_skip(&self) -> GitResult<String> {
        operations::rebase_skip(&self.context.root)
    }
    pub fn merge_abort(&self) -> GitResult<String> {
        operations::merge_abort(&self.context.root)
    }
    pub fn merge_squash(&self, branch: &str) -> GitResult<String> {
        operations::merge_squash(&self.context.root, branch)
    }
    pub fn cherry_pick_abort(&self) -> GitResult<String> {
        operations::cherry_pick_abort(&self.context.root)
    }
    pub fn cherry_pick_continue(&self) -> GitResult<String> {
        operations::cherry_pick_continue(&self.context.root)
    }
    pub fn file_hunks(&self, file: &ChangedFile) -> GitResult<Vec<DiffHunk>> {
        if file.status == FileStatus::Untracked
            || file.status == FileStatus::Conflicted
            || file.is_binary
        {
            return Ok(Vec::new());
        }
        let mut args: Vec<&std::ffi::OsStr> = if file.area == FileArea::Staged {
            vec![
                std::ffi::OsStr::new("diff"),
                std::ffi::OsStr::new("--cached"),
                std::ffi::OsStr::new("-U3"),
                std::ffi::OsStr::new("--no-color"),
                std::ffi::OsStr::new("--no-ext-diff"),
                std::ffi::OsStr::new("--"),
            ]
        } else {
            vec![
                std::ffi::OsStr::new("diff"),
                std::ffi::OsStr::new("-U3"),
                std::ffi::OsStr::new("--no-color"),
                std::ffi::OsStr::new("--no-ext-diff"),
                std::ffi::OsStr::new("--"),
            ]
        };
        if let Some(old) = &file.old_path {
            args.push(old.as_os_str());
        }
        args.push(file.path.as_os_str());
        let raw = runner::read_os(&self.context.root, &args)?;
        Ok(diff::parse_hunks(&raw))
    }
    pub fn apply_patch(&self, patch: &str, target: operations::PatchTarget) -> GitResult<()> {
        operations::apply_patch(&self.context.root, patch, target)
    }
    pub fn add_to_gitignore(&self, pattern: &str) -> GitResult<()> {
        operations::add_to_gitignore(&self.context.root, pattern)
    }
    pub fn open_terminal(&self, terminal: Option<&str>) -> GitResult<()> {
        operations::open_terminal(&self.context.root, terminal)
    }
    pub fn open_editor(
        &self,
        rel_path: Option<&str>,
        custom_editor: Option<&str>,
    ) -> GitResult<()> {
        operations::open_editor(&self.context.root, rel_path, custom_editor)
    }
    pub fn reveal_file(&self, rel_path: &str) -> GitResult<()> {
        operations::reveal_file(&self.context.root, rel_path)
    }
    pub fn open_browser(&self, url: &str) -> GitResult<()> {
        operations::open_browser(url)
    }
    pub fn restore_file_from_commit(&self, commit_oid: &str, path: &Path) -> GitResult<()> {
        operations::restore_file_from_commit(&self.context.root, commit_oid, path)
    }
    pub fn commit_details(&self, oid: &str) -> GitResult<CommitDetails> {
        operations::commit_details(&self.context.root, oid)
    }
    pub fn file_blame(
        &self,
        rel_path: &str,
        commit_oid: Option<&str>,
    ) -> GitResult<Vec<BlameLine>> {
        operations::file_blame(&self.context.root, rel_path, commit_oid)
    }
    pub fn file_history(
        &self,
        rel_path: &str,
        max_count: usize,
    ) -> GitResult<Vec<FileHistoryEntry>> {
        operations::file_history(&self.context.root, rel_path, max_count)
    }
    pub fn reflog(&self, max_count: usize) -> GitResult<Vec<ReflogEntry>> {
        operations::reflog(&self.context.root, max_count)
    }
    pub fn get_remotes(&self) -> GitResult<Vec<RemoteEntry>> {
        operations::get_remotes(&self.context.root)
    }
    pub fn add_remote(&self, name: &str, url: &str) -> GitResult<()> {
        operations::add_remote(&self.context.root, name, url)
    }
    pub fn remove_remote(&self, name: &str) -> GitResult<()> {
        operations::remove_remote(&self.context.root, name)
    }
    pub fn set_remote_url(&self, name: &str, url: &str) -> GitResult<()> {
        operations::set_remote_url(&self.context.root, name, url)
    }
    pub fn fetch_prune(&self, remote: Option<&str>) -> GitResult<String> {
        operations::fetch_prune(&self.context.root, remote)
    }
    pub fn resolve_conflict(&self, rel_path: &str, choice: &str) -> GitResult<()> {
        operations::resolve_conflict(&self.context.root, rel_path, choice)
    }
    pub fn resolve_conflict_block(
        &self,
        rel_path: &str,
        choice: &str,
        conflict_index: Option<usize>,
    ) -> GitResult<()> {
        operations::resolve_conflict_block(&self.context.root, rel_path, choice, conflict_index)
    }
    pub fn get_auth_state(&self, force_refresh: bool) -> RepoAuthState {
        auth::get_repo_auth_state(&self.context.root, force_refresh)
    }
    pub fn set_repo_account(&self, account_id: &str) -> GitResult<RepoAuthState> {
        auth::set_repo_account(&self.context.root, account_id)
    }
}

pub(crate) fn stash_untracked_parent(root: &Path, oid: &str) -> Option<String> {
    let spec = format!("{}^3", oid.trim());
    let raw = runner::read(root, &["show", "-s", "--format=%H%x00%P", &spec]).ok()?;
    let text = String::from_utf8_lossy(&raw);
    let (u_oid, u_parents) = text.split_once('\0')?;
    let u_oid = u_oid.trim();
    if !u_oid.is_empty() && u_parents.trim().is_empty() {
        Some(u_oid.to_owned())
    } else {
        None
    }
}

fn files_for_untracked_stash_parent(root: &Path, u_oid: &str) -> Vec<ChangedFile> {
    let Ok(u_raw) = runner::read(
        root,
        &[
            "diff-tree",
            "--root",
            "--no-commit-id",
            "--raw",
            "--numstat",
            "-r",
            "-z",
            u_oid,
        ],
    ) else {
        return Vec::new();
    };
    status::parse_diff_tree_raw_numstat_z(&u_raw)
}

fn index_spec(path: &Path) -> OsString {
    let mut spec = OsString::from(":");
    spec.push(path.as_os_str());
    spec
}

fn is_missing_path_error(details: &str) -> bool {
    let details = details.to_ascii_lowercase();
    details.contains("does not exist")
        || details.contains("exists on disk, but not in")
        || details.contains("path '")
        // `HEAD:<path>` has no object to resolve in a repository before its
        // first commit. For a staged file that is the expected empty side.
        || details.contains("invalid object name 'head'")
        || details.contains("unknown revision or path not in the working tree")
        || details.contains("not at stage")
}
impl GitService for GitRepository {
    fn context(&self) -> &RepoContext {
        &self.context
    }
}
pub type GitClient = GitRepository;

fn path_from_git_output(mut bytes: Vec<u8>) -> GitResult<PathBuf> {
    while matches!(bytes.last(), Some(b'\n' | b'\r')) {
        bytes.pop();
    }
    if bytes.is_empty() {
        return Err(GitError {
            category: GitErrorCategory::Parse,
            message: "Raiz do repositório inválida".into(),
            details: None,
        });
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        Ok(PathBuf::from(OsString::from_vec(bytes)))
    }
    #[cfg(not(unix))]
    {
        String::from_utf8(bytes)
            .map(PathBuf::from)
            .map_err(|error| GitError {
                category: GitErrorCategory::Parse,
                message: "Raiz do repositório inválida".into(),
                details: Some(error.to_string()),
            })
    }
}
